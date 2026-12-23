/**
 * SyncMerge - merges the edits of one video from two devices. No screen, no
 * network: only data in, data out.
 *
 * A video is a list of records: { [key]: { ...fields } }, e.g.
 * 'events/ev-1': { typeId, time, ... }. See SyncRecords for how they are made.
 *
 * merge(base, a, b): `base` is the last state both devices had. Each field that
 * only one side changed goes to the other side. Returns
 *   { a, b, base, conflicts }
 * the new state of each device and the new base. In a conflict each device
 * keeps its own value, and the base keeps the old one. So the next merge finds
 * the same conflict again, until resolve() is called.
 *
 * A conflict: { key, field, base, a, b, held, other }
 *   field: null = the whole record (one side deleted it: null there)
 *   held:  records that wait for this decision (e.g. events of a deleted type)
 *   other: the key of b's record, if two records want the same place
 */
const SyncMerge = {
    SAME_TIME: 0.05, // s: closer than this is the same moment

    /** One text for equal values. A missing field is the same as null. */
    text(value) {
        if (value === undefined || value === null) return 'null';
        if (Array.isArray(value)) return `[${value.map(SyncMerge.text).join()}]`;
        if (typeof value !== 'object') return JSON.stringify(value);
        const keys = Object.keys(value).filter(k => value[k] !== undefined && value[k] !== null).sort();
        return `{${keys.map(k => `${JSON.stringify(k)}:${SyncMerge.text(value[k])}`).join()}}`;
    },

    inOrder(records, own, other) {
        const keys = new Set([...Object.keys(own), ...Object.keys(other), ...Object.keys(records)]);
        return Object.fromEntries([...keys].filter(k => records[k]).map(k => [k, records[k]]));
    },

    same(x, y) {
        return SyncMerge.text(x) === SyncMerge.text(y);
    },

    copy(value) {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    },

    /** Lists where each side can add and remove items on its own. */
    SETS: { collections: ['events', 'dropped'], imported: ['ids'] },

    /** What a record needs: the keys of other records. Without them it cannot be shown. */
    needs(key, record) {
        const [, scope, kind] = key.match(/^(.*\|)?([^/|]+)\//).map(x => x || '');
        const out = [];
        const need = (what, id) => { if (id) out.push(`${scope}${what}/${id}`); };
        if (kind === 'types') need('groups', record.groupId);
        if (kind === 'players' || kind === 'lineups') need('teams', record.teamId);
        if (kind === 'shapes') need('freezes', record.freezeId);
        if (kind === 'events') {
            if (record.groupId) need('groups', record.groupId); // the end of a phase
            else need('types', record.typeId);
            need('teams', record.teamId);
            (record.players || []).forEach(p => need('teams', p.split(':')[0]));
        }
        if (scope) out.push(`tags/${scope.slice(0, -1)}`); // drawings of a live scene
        return out;
    },

    merge(base, a, b) {
        const out = { a: {}, b: {}, base: {}, conflicts: [] };
        const keys = new Set([...Object.keys(base), ...Object.keys(a), ...Object.keys(b)]);
        for (const key of [...keys].sort()) SyncMerge.record(out, key, base[key], a[key], b[key]);
        SyncMerge.joinDrawings(out, base);
        SyncMerge.samePlace(out, { base, a, b });
        SyncMerge.keepNeeded(out, { base, a, b });
        SyncMerge.dropDone(out);
        // The order of the own records, then that of the other side: bars and events are shown in it
        out.a = SyncMerge.inOrder(out.a, a, b);
        out.b = SyncMerge.inOrder(out.b, b, a);
        return out;
    },

    /** Put a record into one state; undefined: it is not there. */
    put(state, key, record) {
        if (record === undefined) delete state[key];
        else state[key] = SyncMerge.copy(record);
    },

    record(out, key, base, a, b) {
        const all = (record) => ['a', 'b', 'base'].forEach(side => SyncMerge.put(out[side], key, record));
        if (SyncMerge.same(a, b)) return all(a);
        if (SyncMerge.same(base, a)) return all(b);
        if (SyncMerge.same(base, b)) return all(a);
        if (!a || !b) {
            // Deleted on one side, changed on the other
            SyncMerge.put(out.a, key, a);
            SyncMerge.put(out.b, key, b);
            SyncMerge.put(out.base, key, base);
            out.conflicts.push({ key, field: null, base: base ?? null, a: a ?? null, b: b ?? null, held: [] });
            return undefined;
        }
        return SyncMerge.fields(out, key, base || {}, a, b);
    },

    fields(out, key, base, a, b) {
        const merged = { a: {}, b: {}, base: {} };
        const set = (side, field, value) => { if (value !== undefined && value !== null) merged[side][field] = SyncMerge.copy(value); };
        const sets = SyncMerge.SETS[key.replace(/^.*\|/, '').split('/')[0]] || [];
        for (const field of [...new Set([...Object.keys(base), ...Object.keys(a), ...Object.keys(b)])].sort()) {
            const [old, x, y] = [base[field], a[field], b[field]];
            let value;
            if (SyncMerge.same(x, y) || SyncMerge.same(old, y)) value = x;
            else if (SyncMerge.same(old, x)) value = y;
            else if (sets.includes(field)) value = SyncMerge.list(old || [], x || [], y || []);
            else {
                set('a', field, x);
                set('b', field, y);
                set('base', field, old);
                out.conflicts.push({ key, field, base: old ?? null, a: x ?? null, b: y ?? null, held: [] });
                continue;
            }
            ['a', 'b', 'base'].forEach(side => set(side, field, value));
        }
        ['a', 'b', 'base'].forEach(side => { out[side][key] = merged[side]; });
    },

    /** A list both changed: what one side added is in, what one side removed is out. */
    list(base, a, b) {
        const removed = new Set(base.filter(x => !a.includes(x) || !b.includes(x)));
        return [...new Set([...a, ...b])].filter(x => !removed.has(x));
    },

    // ── Two new drawings at the same moment ─────────────────────────────────

    /** Both devices made a drawing at the same moment: one drawing with the shapes of both. */
    joinDrawings(out, base) {
        const isNew = (key) => /(^|\|)freezes\//.test(key) && !base[key];
        const scope = (key) => key.slice(0, key.lastIndexOf('freezes/'));
        const added = Object.keys(out.base).filter(isNew).sort();
        for (const [i, key] of added.entries()) {
            for (const second of added.slice(i + 1)) {
                const [x, y] = [out.base[key], out.base[second]];
                if (!x || !y || scope(key) !== scope(second) || Math.abs(x.time - y.time) > SyncMerge.SAME_TIME) continue;
                const joined = { ...y, ...x };
                const ids = [key, second].map(k => k.slice(k.lastIndexOf('/') + 1));
                for (const side of ['a', 'b', 'base']) {
                    out[side][key] = SyncMerge.copy(joined);
                    delete out[side][second];
                    Object.values(out[side]).filter(r => r.freezeId === ids[1]).forEach(r => { r.freezeId = ids[0]; });
                }
            }
        }
    },

    // ── Two records that want the same place ────────────────────────────────

    /** The place only one record can have: a phase in its bar, the players of a team on the court. */
    place(state, key, record) {
        const [, scope, kind] = key.match(/^(.*\|)?([^/|]+)\//).map(x => x || '');
        if (kind === 'lineups') return `${scope}court ${record.teamId}`;
        if (kind !== 'events') return null;
        const groupId = record.groupId || state[`${scope}types/${record.typeId}`]?.groupId;
        return state[`${scope}groups/${groupId}`]?.kind === 'phase' ? `${scope}phase ${groupId}` : null;
    },

    samePlace(out, input) {
        const changed = (side) => Object.keys(out.base).filter(key => input[side][key] && !SyncMerge.same(input[side][key]?.time, input.base[key]?.time));
        const fromB = changed('b');
        for (const key of changed('a')) {
            const x = out.a[key];
            const place = x && SyncMerge.place(out.a, key, x);
            if (!place) continue;
            for (const other of fromB) {
                const y = out.b[other];
                if (other === key || !y || !out.a[key] || SyncMerge.place(out.b, other, y) !== place || Math.abs(x.time - y.time) > SyncMerge.SAME_TIME) continue;
                const plain = ({ time, ...rest }) => rest;
                if (SyncMerge.same(plain(x), plain(y)) && !input.base[key] && !input.base[other]) {
                    // The same on both: one is enough
                    const drop = key < other ? other : key;
                    ['a', 'b', 'base'].forEach(side => delete out[side][drop]);
                    const keep = drop === key ? other : key;
                    ['a', 'b', 'base'].forEach(side => SyncMerge.put(out[side], keep, keep === key ? x : y));
                    continue;
                }
                SyncMerge.put(out.b, key, input.b[key]);
                SyncMerge.put(out.a, other, input.a[other]);
                SyncMerge.put(out.base, key, input.base[key]);
                SyncMerge.put(out.base, other, input.base[other]);
                out.conflicts.push({ key, other, field: null, base: input.base[key] ?? null, a: SyncMerge.copy(x), b: SyncMerge.copy(y), held: [] });
            }
        }
    },

    // ── Deleted here, but needed there ──────────────────────────────────────

    /**
     * One side deleted something (e.g. an event type), the other side used it
     * for a new record: a conflict too. Until it is solved, the record stays
     * only where it was made.
     */
    keepNeeded(out, input) {
        const sides = [['a', 'b'], ['b', 'a']];
        for (let again = true; again;) {
            again = false;
            for (const [side, from] of sides) {
                for (const key of Object.keys(out[side]).sort()) {
                    const record = out[side][key];
                    for (const parent of record ? SyncMerge.needs(key, record) : []) {
                        if (out[side][parent]) continue;
                        // Who still has the parent?
                        const owner = input[from][parent] ? from : side;
                        if (!input[owner][parent]) continue; // nobody: an old leftover
                        const gone = owner === 'a' ? 'b' : 'a';
                        let conflict = out.conflicts.find(c => c.field === null && (c.key === parent || c.other === parent));
                        if (!conflict) {
                            conflict = { key: parent, field: null, base: input.base[parent] ?? null, a: input.a[parent] ?? null, b: input.b[parent] ?? null, held: [] };
                            out.conflicts.push(conflict);
                        }
                        SyncMerge.put(out[owner], parent, input[owner][parent]);
                        SyncMerge.put(out[gone], parent, input[gone][parent]);
                        SyncMerge.put(out.base, parent, input.base[parent]);
                        // The record goes back to what each side had
                        if (!conflict.held.includes(key)) conflict.held.push(key);
                        ['a', 'b', 'base'].forEach(s => SyncMerge.put(out[s], key, input[s][key]));
                        again = true; // no break: it can need two deleted things
                    }
                }
            }
        }
    },

    /**
     * A record that waits for another decision has no own conflict in the list.
     * What waits for it waits for the other decision too (bar → type → event).
     */
    dropDone(out) {
        // All that is only on one side and needs what the other side deleted: one decision for all
        for (const c of out.conflicts.filter(x => x.field === null && !x.other)) {
            const [mine, theirs] = c.a ? [out.a, out.b] : [out.b, out.a];
            Object.keys(mine).filter(k => !theirs[k] && !c.held.includes(k) && SyncMerge.needs(k, mine[k]).includes(c.key)).forEach(k => c.held.push(k));
        }
        for (const conflict of out.conflicts) {
            for (const key of conflict.held) { // it grows while it runs
                const next = out.conflicts.find(c => c !== conflict && c.key === key);
                if (next) conflict.held.push(...next.held.filter(k => !conflict.held.includes(k)));
            }
        }
        const held = new Set(out.conflicts.flatMap(c => c.held));
        out.conflicts = out.conflicts.filter(c => !held.has(c.key));
    },

    // ── The decision ────────────────────────────────────────────────────────

    /**
     * Keep the value of `side` ('a' or 'b') in a conflict. Returns the new base:
     * it says that the other side did not change anything here. The next merge
     * then takes the chosen value. `states`: { a, b }, as they are now.
     */
    resolve(base, conflict, side, states) {
        const next = SyncMerge.copy(base);
        const loser = side === 'a' ? 'b' : 'a';
        const { key, field, other, held } = conflict;
        if (field !== null) {
            next[key] = { ...next[key], [field]: SyncMerge.copy(states[loser][key]?.[field] ?? null) };
            return next;
        }
        const lost = other ? (side === 'a' ? other : key) : key;
        SyncMerge.put(next, lost, states[loser][lost]);
        held.forEach(k => SyncMerge.put(next, k, states[loser][k]));
        return next;
    }
};
