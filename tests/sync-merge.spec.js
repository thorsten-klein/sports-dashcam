const { test, expect } = require('./test-config');

// The merge of two devices (js/sync-merge.js): each kind of conflict from both
// sides, and thousands of random edits. No connection here: see device-sync.spec.js.

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
});

test('each kind of conflict: one question, and the chosen side wins on both', async ({ page }) => {
    const wrong = await page.evaluate(() => {
        const start = {
            'groups/p': { name: 'P', kind: 'phase' }, 'groups/m': { name: 'M', kind: 'moment' },
            'types/off': { groupId: 'p', name: 'O' }, 'types/def': { groupId: 'p', name: 'D' }, 'types/goal': { groupId: 'm', name: 'G' },
            'teams/A': { name: 'A' }, 'freezes/f1': { time: 3 }, 'events/e1': { typeId: 'goal', time: 5 }
        };
        const has = (s, ...keys) => keys.filter(k => s[k]).join();
        // [edit on one side, edit on the other, what to look at, value if the first wins, if the second wins]
        const cases = {
            'same field': [s => { s['events/e1'].time = 6; }, s => { s['events/e1'].time = 7; }, s => s['events/e1'].time, 6, 7],
            'deleted and changed': [s => { delete s['events/e1']; }, s => { s['events/e1'].time = 7; }, s => s['events/e1']?.time ?? 'gone', 'gone', 7],
            'type deleted, used there': [s => { delete s['types/goal']; delete s['events/e1']; }, s => { s['events/n'] = { typeId: 'goal', time: 9 }; }, s => has(s, 'types/goal', 'events/n'), '', 'types/goal,events/n'],
            'drawing deleted, shape added there': [s => { delete s['freezes/f1']; }, s => { s['shapes/s'] = { freezeId: 'f1' }; }, s => has(s, 'freezes/f1', 'shapes/s'), '', 'freezes/f1,shapes/s'],
            'two phases at the same moment': [s => { s['events/x'] = { typeId: 'off', time: 4 }; }, s => { s['events/y'] = { typeId: 'def', time: 4 }; }, s => has(s, 'events/x', 'events/y'), 'events/x', 'events/y'],
            'two lineups at the same moment': [s => { s['lineups/x'] = { teamId: 'A', time: 4, players: ['1'] }; }, s => { s['lineups/y'] = { teamId: 'A', time: 4, players: ['2'] }; }, s => has(s, 'lineups/x', 'lineups/y'), 'lineups/x', 'lineups/y']
        };
        const problems = [];
        for (const [name, [first, second, look, ifFirst, ifSecond]] of Object.entries(cases)) {
            for (const swap of [false, true]) for (const side of ['a', 'b']) {
                const [a, b] = [SyncMerge.copy(start), SyncMerge.copy(start)];
                first(swap ? b : a);
                second(swap ? a : b);
                let r = SyncMerge.merge(start, a, b);
                const count = r.conflicts.length;
                if (count) r = SyncMerge.merge(SyncMerge.resolve(r.base, r.conflicts[0], side, r), r.a, r.b);
                const want = (side === 'a') !== swap ? ifFirst : ifSecond;
                if (count !== 1 || r.conflicts.length || look(r.a) !== want || look(r.b) !== want) problems.push({ name, swap, side, count, left: r.conflicts, a: look(r.a), b: look(r.b), want });
            }
        }
        return problems;
    });
    expect(wrong).toEqual([]);
});

test('random edits on both sides: nothing gets lost, both are equal at the end', async ({ page }) => {
    const { conflicts, problems } = await page.evaluate(() => {
        let seed = 20261223;
        const random = () => { // mulberry32: the same numbers each time
            seed = (seed + 0x6D2B79F5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const whole = (n) => Math.floor(random() * n);
        const pick = (list) => list[whole(list.length)];
        const start = () => ({
            'video/v': { filename: 'x' }, 'groups/p': { name: 'P', kind: 'phase' }, 'groups/m': { name: 'M', kind: 'moment' },
            'types/off': { groupId: 'p', name: 'O' }, 'types/def': { groupId: 'p', name: 'D' }, 'types/goal': { groupId: 'm', name: 'G' }, 'types/foul': { groupId: 'm', name: 'F' },
            'teams/A': { name: 'A' }, 'teams/B': { name: 'B' },
            'events/e1': { typeId: 'goal', time: 5, teamId: 'A', players: ['A:1'] }, 'events/e2': { typeId: 'off', time: 1 }, 'events/e3': { typeId: 'def', time: 9 },
            'freezes/f1': { time: 3 }, 'shapes/s1': { freezeId: 'f1', color: 'r' }, 'lineups/l1': { teamId: 'A', time: 0, players: ['1', '2'] }, 'collections/c1': { name: 'C', events: ['e1'] }
        });
        const FIELDS = { video: ['filename', 'notes'], groups: ['name'], types: ['name', 'color'], teams: ['name', 'color'], events: ['time', 'note', 'teamId'], freezes: ['time', 'duration'], shapes: ['color', 'size'], lineups: ['time'], collections: ['name'] };
        const broken = (s) => Object.keys(s).filter(k => SyncMerge.needs(k, s[k]).some(p => !s[p]));
        let nr = 0;
        // One edit, as the app does it
        const edit = (s) => {
            const keys = Object.keys(s);
            const ids = (kind) => keys.filter(k => k.startsWith(`${kind}/`)).map(k => k.split('/')[1]);
            const r = random();
            if (r < 0.35) {
                const key = pick(keys);
                const field = pick(FIELDS[key.split('/')[0]]);
                s[key][field] = field === 'time' ? whole(12) : field === 'teamId' ? pick(ids('teams')) ?? null : `v${whole(4)}`;
            } else if (r < 0.7) {
                const id = `n${++nr}`;
                const time = whole(12);
                const kind = pick(['events', 'shapes', 'freezes', 'lineups', 'types']);
                if (kind === 'events' && ids('types').length) s[`events/${id}`] = { typeId: pick(ids('types')), time };
                if (kind === 'freezes' && !ids('freezes').some(f => s[`freezes/${f}`].time === time)) s[`freezes/${id}`] = { time };
                if (kind === 'shapes' && ids('freezes').length) s[`shapes/${id}`] = { freezeId: pick(ids('freezes')), color: 'g' };
                if (kind === 'lineups' && ids('teams').length) s[`lineups/${id}`] = { teamId: pick(ids('teams')), time, players: [String(whole(5))] };
                if (kind === 'types' && ids('groups').length) s[`types/${id}`] = { groupId: pick(ids('groups')), name: id };
            } else if (r < 0.8 && s['collections/c1']) {
                const c = s['collections/c1'];
                c.events = random() < 0.5 ? [...new Set([...c.events, `x${whole(9)}`])] : c.events.slice(1);
            } else {
                const key = pick(keys);
                if (key !== 'video/v') delete s[key];
                for (let gone = broken(s); gone.length; gone = broken(s)) gone.forEach(k => delete s[k]);
            }
            // Only one phase of a bar and one lineup of a team at a moment
            const places = new Set();
            for (const key of Object.keys(s)) {
                const place = SyncMerge.place(s, key, s[key]);
                if (!place) continue;
                const moment = `${place}@${s[key].time}`;
                if (places.has(moment)) delete s[key];
                places.add(moment);
            }
        };
        const found = [];
        const check = (ok, what, data) => { if (!ok && found.length < 5) found.push({ what, ...data }); };
        let count = 0;
        for (let run = 0; run < 1500; run++) {
            let [base, a, b] = [start(), start(), start()];
            for (let round = 0; round < 3; round++) {
                for (let i = 0; i < 1 + random() * 5; i++) edit(a);
                for (let i = 0; i < 1 + random() * 5; i++) edit(b);
                const was = SyncMerge.copy({ base, a, b });
                let r = SyncMerge.merge(base, a, b);
                check(SyncMerge.same({ base, a, b }, was), 'the input was changed', { run });
                const again = SyncMerge.merge(r.base, r.a, r.b);
                check(SyncMerge.same([again.a, again.b, again.conflicts.length], [r.a, r.b, r.conflicts.length]), 'a second merge changes something', { run });
                check(r.conflicts.length || SyncMerge.same(r.a, r.b), 'different, but no conflict', { run });
                for (const [mine, out] of [[was.a, r.a], [was.b, r.b]]) {
                    for (const key of Object.keys(mine)) for (const field of Object.keys(mine[key])) {
                        if (SyncMerge.same(mine[key][field], was.base[key]?.[field])) continue;
                        // Gone: only what became one with that of the other side
                        if (!out[key]) check(/^(freezes|events|lineups)/.test(key), 'an own change is lost', { run, key, field });
                        else if (field !== 'events' && field !== 'freezeId') check(SyncMerge.same(out[key][field], mine[key][field]), 'an own value is lost', { run, key, field });
                    }
                }
                check(!broken(r.a).length && !broken(r.b).length, 'something that is needed is missing', { run });
                count += r.conflicts.length;
                for (let i = 0; r.conflicts.length && i < 60; i++) {
                    const [c] = r.conflicts;
                    r = SyncMerge.merge(SyncMerge.resolve(r.base, c, pick(['a', 'b']), r), r.a, r.b);
                    check(!r.conflicts.some(x => x.key === c.key && x.field === c.field && x.other === c.other), 'a solved conflict came back', { run, key: c.key });
                }
                check(!r.conflicts.length && SyncMerge.same(r.a, r.b) && SyncMerge.same(r.a, r.base), 'not equal at the end', { run });
                ({ base, a, b } = r);
            }
        }
        return { conflicts: count, problems: found };
    });
    expect(problems).toEqual([]);
    expect(conflicts).toBeGreaterThan(500); // the edits do meet
});

test('old data without ids: lineups, drawings and shapes get ids once, and keep them', async ({ page }) => {
    const [first, second] = await page.evaluate(() => {
        const a = Analysis.load('old');
        const saved = a.toJSON();
        saved.lineups = [{ teamId: a.teams[0].id, time: 0, players: ['1'] }];
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify({ old: saved }));
        localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify({ old: { freezes: [{ time: 3, duration: 1 }], drawings: [{ tool: 'arrow', time: 3, points: [[0, 0], [1, 1]] }], calibration: null } }));
        const ids = () => [Analysis.load('old').lineups[0].id, EditorDrawing.stored('old').freezes[0].id, EditorDrawing.stored('old').drawings[0].id];
        return [ids(), ids()];
    });
    expect(first.every(Boolean)).toBe(true);
    expect(second).toEqual(first);
});
