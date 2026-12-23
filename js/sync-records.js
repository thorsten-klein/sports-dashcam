/**
 * SyncRecords - one video as records for SyncMerge, and back.
 *
 *   'video/main'                    { filename, notes }
 *   'groups/<id>', 'types/<id>'     the bars and the events and phases to pick
 *   'teams/<id>'                    { name, color, library }
 *   'players/<team>:<number>'       { teamId, number, name, sid }
 *   'events/<id>', 'lineups/<id>', 'collections/<id>', 'imported/main'
 *   'freezes/<id>', 'shapes/<id>'   drawings and their shapes (a shape knows its drawing)
 *   'field/main'                    { calibration }
 *   'voices/<id>'                   without the sound
 *   'tags/<id>'                     a live scene; 'tags/<id>' + '|' + a key from above: its own Studio and drawings
 *
 * Not in here, so never synced: the filter of the Studio.
 */
const SyncRecords = {
    /** A list with ids → records, in the same order. */
    add(records, prefix, kind, list, idOf = (item) => item.id) {
        (list || []).forEach(item => {
            const { id, ...fields } = item;
            records[`${prefix}${kind}/${idOf(item)}`] = SyncMerge.copy(fields);
        });
    },

    /** The records of { analysis, editor, voices } (see VideoMetadata.own). `prefix`: for a live scene. */
    own({ analysis, editor, voices }, prefix = '') {
        const records = {};
        const add = (kind, list, idOf) => SyncRecords.add(records, prefix, kind, list, idOf);
        if (analysis) {
            add('groups', analysis.groups);
            add('types', analysis.types);
            add('teams', analysis.teams.map(({ players, ...team }) => team));
            analysis.teams.forEach(team => add('players', team.players.map(p => ({ ...p, teamId: team.id })), p => `${team.id}:${p.number}`));
            add('events', analysis.events);
            add('lineups', analysis.lineups);
            add('collections', analysis.collections);
            records[`${prefix}imported/main`] = { ids: [...(analysis.imported || [])] };
        }
        if (editor) {
            add('freezes', editor.freezes);
            const drawingOf = (shape) => editor.freezes.find(f => Math.abs(f.time - shape.time) <= SyncMerge.SAME_TIME);
            // Its time is the one of its drawing: a moved drawing is one change
            add('shapes', (editor.drawings || []).map(shape => {
                const drawing = drawingOf(shape);
                const { time, ...rest } = shape;
                return drawing ? { ...rest, freezeId: drawing.id } : shape;
            }));
            if (editor.calibration) records[`${prefix}field/main`] = { calibration: SyncMerge.copy(editor.calibration) };
        }
        add('voices', (voices || []).map(({ blob, data, clipId, ...voice }) => voice));
        return records;
    },

    /** All records of a kind, as a list with their ids. */
    list(records, prefix, kind) {
        const start = `${prefix}${kind}/`;
        return Object.keys(records).filter(k => k.startsWith(start)).map(k => ({ id: k.slice(start.length), ...SyncMerge.copy(records[k]) }));
    },

    /** Items in the order they have in `now` (what this device shows); new ones at the end, as they come. */
    ordered(list, now = []) {
        const at = new Map(now.map((item, i) => [item.id, i]));
        const place = (item) => at.get(item.id) ?? Infinity;
        return list.sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
    },

    /** Back to { analysis, editor, voices }. `now`: what this device has (for the order and the filter). */
    toOwn(records, now = {}, prefix = '') {
        const list = (kind, before) => SyncRecords.ordered(SyncRecords.list(records, prefix, kind), before);
        const old = now.analysis || {};
        const groups = list('groups', old.groups);
        let analysis = null;
        if (groups.length || records[`${prefix}imported/main`]) {
            const players = SyncRecords.list(records, prefix, 'players');
            analysis = new Analysis({
                groups,
                types: list('types', old.types),
                teams: list('teams', old.teams).map(team => ({
                    ...team,
                    players: players.filter(p => p.teamId === team.id).map(({ id, teamId, ...p }) => p)
                        .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
                })),
                events: list('events'),
                lineups: list('lineups'),
                collections: list('collections', old.collections),
                filter: old.filter,
                imported: records[`${prefix}imported/main`]?.ids || []
            }).toJSON();
        }
        const freezes = list('freezes').sort((a, b) => a.time - b.time);
        const drawings = list('shapes', now.editor?.drawings).map(({ freezeId, ...shape }) => (
            freezeId ? { ...shape, time: freezes.find(f => f.id === freezeId).time } : shape));
        const calibration = records[`${prefix}field/main`]?.calibration || null;
        const editor = freezes.length || drawings.length || calibration ? { freezes, drawings, calibration } : null;
        return { analysis, editor, voices: list('voices').sort((a, b) => a.time - b.time) };
    }
};
