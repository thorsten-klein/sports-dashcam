/**
 * Analysis - the event timeline of one video (Studio tab).
 * Data, scenes and filters only: no DOM here.
 *
 * Groups: each is one bar on the timeline.
 *   kind 'phase':  one phase at a time. A phase lasts until the next event
 *                  of its group (another phase, or "end").
 *   kind 'moment': single points in time (Goal, Foul, ...).
 *   endKey: the hotkey that ends the phase (phase bars).
 * Event types: belong to a group.
 *   key: hotkey. pre / post: seconds before and after for the export
 *   (null: the default from the settings). goal: it is a goal (not used now).
 *   ask: after setting it, ask who was involved.
 *   opposite: the type it is for the other team (Offense <-> Defense).
 * Teams: a name, a color and players { number, name }. library: the team of
 *   the settings it comes from (TeamLibrary); then a player's sid is its
 *   player in the squad there.
 * Events: { id, typeId, teamId, time, players, note }. players: involved
 *   players as "teamId:number". typeId Analysis.END ends a phase (its group
 *   in `groupId`). Only if set: name (shown instead of the type), and for
 *   moments pre / post (seconds of the scene before and after).
 * Lineups: { teamId, time, players }: who is on the court from `time` on.
 * imported: ids of the live scenes whose details are events now (see addSceneDetails).
 * Times are in seconds of the video.
 */
class Analysis {
    static FORMAT = 'sports-dashcam-analysis';
    static VERSION = 1;
    static STORAGE_KEY = 'sportsDashcam_analysis'; // { clipId: data }
    static SETUP_KEY = 'sportsDashcam_analysisSetup'; // groups, types, teams for the next video
    static LINEUPS_KEY = 'sportsDashcam_analysisLineups'; // players by team name: { name: [player] }
    static NAMES_KEY = 'sportsDashcam_analysisNames'; // all player names to pick from
    static HIGHLIGHT_KEY = 'sportsDashcam_analysisHighlight'; // set: addHighlight() is done
    static STANDARDS_KEY = 'sportsDashcam_analysisStandards'; // set: replaceStandard() is done
    static PAUSED_KEY = 'sportsDashcam_analysisPaused'; // set: addPaused() is done
    static NEW_KEYS_KEY = 'sportsDashcam_analysisPhaseKeys'; // set: newKeys() is done
    static FILTERS_KEY = 'sportsDashcam_analysisFilters'; // saved filters: [{ name, filter }]
    static END = 'end';
    static SAME_TIME = 0.05; // s: closer than this counts as the same moment
    static MAX_SECONDS = 300; // s: at most this much before and after a moment

    /** The Futsal setup: a Phases bar and an Events bar, two teams. */
    static futsal() {
        const type = (id, groupId, name, color, key, extra = {}) => ({ id, groupId, name, color, key, pre: null, post: null, goal: false, ask: false, opposite: null, ...extra });
        return {
            groups: [
                { id: 'phases', name: 'Phases', kind: 'phase', endKey: 'w' },
                { id: 'events', name: 'Events', kind: 'moment', endKey: null }
            ],
            types: [
                type('offense', 'phases', 'Offense', '#22c55e', 'a', { opposite: 'defense' }),
                type('defense', 'phases', 'Defense', '#ef4444', 'd', { opposite: 'offense' }),
                type('transition-offense', 'phases', 'Transition Offense', '#84cc16', 'q', { opposite: 'transition-defense' }),
                type('transition-defense', 'phases', 'Transition Defense', '#f97316', 'e', { opposite: 'transition-offense' }),
                type('paused', 'phases', 'Paused', '#6b7280', 's'),
                type('kick-in', 'events', 'Kick-in', '#a855f7', null),
                type('free-kick', 'events', 'Free-kick', '#8b5cf6', null),
                type('corner-kick', 'events', 'Corner-kick', '#6366f1', null),
                type('throw-in', 'events', 'Throw-in', '#3b82f6', null),
                type('kick-off', 'events', 'Kick-off', '#06b6d4', null),
                type('penalty', 'events', 'Penalty', '#d946ef', null, { ask: true }),
                type('foul', 'events', 'Foul', '#f59e0b', null, { ask: true }),
                type('goal', 'events', 'Goal', '#facc15', null, { goal: true, ask: true }),
                type('highlight', 'events', 'Highlight', '#ec4899', null)
            ],
            teams: [
                { id: 'team-a', name: 'Team A', color: '#0ea5e9', players: Analysis.numbered(1, 14) },
                { id: 'team-b', name: 'Team B', color: '#f43f5e', players: Analysis.numbered(1, 14) }
            ]
        };
    }

    /**
     * Once: add a default type from Futsal to saved videos and the saved setup
     * when it did not exist yet. Not where its bar is gone. Its key only if free.
     */
    static addDefaultType(storageKey, typeId, used) {
        if (localStorage.getItem(storageKey)) return;
        const item = Analysis.futsal().types.find(t => t.id === typeId);
        const add = ({ groups, types }) => {
            if (!groups.some(g => g.id === item.groupId) || types.some(t => t.id === item.id)) return;
            const keys = [...used, ...types.map(t => t.key), ...groups.map(g => g.endKey)];
            types.push({ ...item, key: item.key && !keys.includes(item.key) ? item.key : null });
        };
        const all = Analysis.readAll();
        Object.values(all).filter(data => data.groups && data.types).forEach(add);
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        const setup = Analysis.loadSetup();
        add(setup);
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
        localStorage.setItem(storageKey, '1');
    }

    /** Once: the event "Highlight" also for what was saved before it existed. */
    static addHighlight(used) {
        Analysis.addDefaultType(Analysis.HIGHLIGHT_KEY, 'highlight', used);
    }

    /** Once: the phase "Paused" also for what was saved before it existed. */
    static addPaused(used) {
        Analysis.addDefaultType(Analysis.PAUSED_KEY, 'paused', used);
    }

    /**
     * Once: replace the old generic "Standard" event type in saved setups with
     * the specific set-piece standards (Kick-in, Free-kick, Corner-kick, Throw-in,
     * Kick-off, Penalty). Keeps "standard" if an existing video already has events of it.
     */
    static replaceStandard(used) {
        if (localStorage.getItem(Analysis.STANDARDS_KEY)) return;
        const standardIds = ['kick-in', 'free-kick', 'corner-kick', 'throw-in', 'kick-off', 'penalty'];
        const standards = Analysis.futsal().types.filter(t => standardIds.includes(t.id));
        const migrate = (data) => {
            const { groups, types, events = [] } = data;
            if (!groups?.some(g => g.id === 'events') || !types) return;
            const idx = types.findIndex(t => t.id === 'standard');
            if (idx === -1) return;
            const hasEvents = events.some(e => e.typeId === 'standard');
            if (!hasEvents) types.splice(idx, 1);
            const keys = new Set([...used, ...types.map(t => t.key), ...groups.map(g => g.endKey)].filter(Boolean));
            const toInsert = standards
                .filter(s => !types.some(t => t.id === s.id))
                .map(s => {
                    const key = s.key && !keys.has(s.key) ? s.key : null;
                    if (key) keys.add(key);
                    return { ...s, key };
                });
            types.splice(hasEvents ? idx + 1 : idx, 0, ...toInsert);
        };
        const all = Analysis.readAll();
        Object.values(all).forEach(migrate);
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        const setup = Analysis.loadSetup();
        migrate(setup);
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
        localStorage.setItem(Analysis.STANDARDS_KEY, '1');
    }

    /**
     * Once: the new default keys also in what is saved: letters for the phases,
     * none for the events (Ctrl+E picks them). Only free keys; own keys stay.
     */
    static newKeys(used) {
        if (localStorage.getItem(Analysis.NEW_KEYS_KEY)) return;
        // The default keys before. Paused first: its old Q is a new key
        const events = { 'kick-in': '5', 'free-kick': '9', 'corner-kick': 'v', 'throw-in': '4w', 'kick-off': 'x', penalty: 'y', foul: '6', goal: '7', highlight: '8' };
        const phases = { paused: [null, 'q'], offense: ['1'], defense: ['2'], 'transition-offense': ['3'], 'transition-defense': ['4'] };
        const { types: defaults, groups: [{ endKey }] } = Analysis.futsal();
        const add = ({ groups, types }) => {
            types.filter(t => t.key && events[t.id]?.includes(t.key)).forEach(t => { t.key = null; });
            const free = (key) => ![...used, ...types.map(t => t.key), ...groups.map(g => g.endKey)].includes(key);
            Object.entries(phases).forEach(([id, before]) => {
                const type = types.find(t => t.id === id);
                const { key } = defaults.find(t => t.id === id);
                if (type && before.includes(type.key || null) && free(key)) type.key = key;
            });
            const bar = groups.find(g => g.id === 'phases');
            if (bar?.endKey === '0' && free(endKey)) bar.endKey = endKey;
        };
        const all = Analysis.readAll();
        Object.values(all).filter(data => data.groups && data.types).forEach(add);
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        const setup = Analysis.loadSetup();
        add(setup);
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
        localStorage.setItem(Analysis.NEW_KEYS_KEY, '1');
    }

    /** Players with the numbers `from` to `to`, no names. */
    static numbered(from, to) {
        const list = [];
        for (let n = from; n <= to; n++) list.push({ number: String(n), name: '' });
        return list;
    }

    static newId(prefix) {
        return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    }

    /** One key as stored: lower case, one character (or null). */
    static key(value) {
        const key = String(value ?? '').trim().toLowerCase();
        return key.length === 1 ? key : null;
    }

    constructor(data = {}) {
        const own = data.groups && data.types && data.teams;
        const setup = own ? data : Analysis.nextSetup();
        const lineups = own ? {} : Analysis.lineups(); // a new analysis: the saved players
        this.groups = setup.groups.map(g => ({
            id: String(g.id),
            name: String(g.name || ''),
            kind: g.kind === 'phase' ? 'phase' : 'moment',
            endKey: g.kind === 'phase' ? Analysis.key(g.endKey) : null
        }));
        const groupIds = new Set(this.groups.map(g => g.id));
        this.types = setup.types.filter(t => groupIds.has(t.groupId)).map(t => ({
            id: String(t.id),
            groupId: String(t.groupId),
            name: String(t.name || ''),
            color: String(t.color || '#94a3b8'),
            key: Analysis.key(t.key),
            pre: Analysis.seconds(t.pre),
            post: Analysis.seconds(t.post),
            goal: Boolean(t.goal),
            ask: Boolean(t.ask),
            opposite: t.opposite ? String(t.opposite) : null
        }));
        this.teams = setup.teams.map(t => ({
            id: String(t.id),
            name: String(t.name || ''),
            color: String(t.color || '#94a3b8'),
            ...(t.library && { library: String(t.library) }),
            // Older data: plain numbers
            players: (lineups[t.name] || t.players || []).map(p => (typeof p === 'object'
                ? { number: String(p.number), name: String(p.name || ''), ...(p.sid && { sid: String(p.sid) }) }
                : { number: String(p), name: '' }))
        }));
        const typeIds = new Set(this.types.map(t => t.id));
        const teamIds = new Set(this.teams.map(t => t.id));
        this.events = (data.events || [])
            .filter(e => Number.isFinite(Number(e.time)) && (typeIds.has(e.typeId) || (e.typeId === Analysis.END && this.group(e.groupId)?.kind === 'phase')))
            .map(e => {
                const event = {
                    id: String(e.id || Analysis.newId('ev')),
                    typeId: String(e.typeId),
                    teamId: teamIds.has(e.teamId) ? String(e.teamId) : null,
                    time: Number(e.time),
                    players: (e.players || []).map(String).filter(p => teamIds.has(p.split(':')[0])),
                    note: String(e.note || '')
                };
                if (e.typeId === Analysis.END) event.groupId = String(e.groupId);
                if (e.name) event.name = String(e.name);
                ['pre', 'post'].forEach(side => {
                    if (Analysis.seconds(e[side]) !== null) event[side] = Analysis.seconds(e[side]);
                });
                return event;
            });
        this.lineups = (data.lineups || [])
            .filter(l => Number.isFinite(Number(l.time)) && teamIds.has(l.teamId))
            .map(l => ({ id: String(l.id || Analysis.newId('lu')), teamId: String(l.teamId), time: Number(l.time), players: (l.players || []).map(String), ...(l.full && { full: true }), ...(l.wrong && { wrong: { out: l.wrong.out.map(String), into: l.wrong.into.map(String) } }) }));
        // Only what was filled, created or changed: see allCollections(). hidden: one of a player that was deleted
        this.collections = (data.collections || []).map(c => ({
            id: String(c.id), name: String(c.name || '').slice(0, Analysis.NAME_MAX), events: (c.events || []).map(String), ...(c.hidden && { hidden: true }),
            ...(c.rule && { rule: c.rule, dropped: (c.dropped || []).map(String) })
        }));
        this.filter = data.filter && data.filter.items ? data.filter : Analysis.emptyFilter();
        this.imported = (data.imported || []).map(String);
        this.sort();
    }

    /** null for "default", else a number 0..300. */
    static seconds(value) {
        if (value === null || value === undefined || value === '') return null;
        const n = Number(value);
        return Number.isFinite(n) ? Math.min(Analysis.MAX_SECONDS, Math.max(0, n)) : null;
    }

    sort() {
        this.events.sort((a, b) => a.time - b.time);
        this.lineups.sort((a, b) => a.time - b.time);
    }

    group(id) { return this.groups.find(g => g.id === id) || null; }
    type(id) { return this.types.find(t => t.id === id) || null; }
    team(id) { return this.teams.find(t => t.id === id) || null; }
    typesOf(groupId) { return this.types.filter(t => t.groupId === groupId); }

    /** A player of a team, or null. */
    player(teamId, number) {
        return this.team(teamId)?.players.find(p => p.number === number) || null;
    }

    /**
     * Another number for a player of a team. Its events, court changes and
     * collection go along. Returns false if the number is taken.
     */
    renumber(teamId, from, to) {
        const team = this.team(teamId);
        const player = this.player(teamId, from);
        if (!player || from === to || this.player(teamId, to)) return false;
        player.number = to;
        team.players.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
        const [oldKey, newKey] = [`${teamId}:${from}`, `${teamId}:${to}`];
        this.events.forEach(e => { e.players = e.players.map(p => (p === oldKey ? newKey : p)); });
        const swap = (list) => list.map(n => (n === from ? to : n));
        this.lineups.filter(l => l.teamId === teamId).forEach(l => {
            l.players = swap(l.players);
            if (l.wrong) l.wrong = { out: swap(l.wrong.out), into: swap(l.wrong.into) };
        });
        this.collections.forEach(c => { if (c.id === oldKey) c.id = newKey; });
        // The filter: its parts for this player
        const walk = (node) => {
            if (!node || typeof node !== 'object') return;
            if (node.team === teamId && node.value === from) node.value = to;
            Object.values(node).forEach(walk);
        };
        walk(this.filter);
        return true;
    }

    /** "teamId:7" -> "#7 Tom" (with the team if `withTeam`). */
    playerLabel(key, withTeam = false) {
        const [teamId, number] = key.split(':');
        const p = this.player(teamId, number);
        const text = `#${number}${p && p.name ? ` ${p.name}` : ''}`;
        return withTeam ? `${text} (${this.team(teamId).name})` : text;
    }

    /** The group of an event (also of an "end" event). */
    groupOf(event) {
        return event.typeId === Analysis.END ? this.group(event.groupId) : this.group(this.type(event.typeId).groupId);
    }

    isEmpty() {
        return this.events.length === 0 && this.lineups.length === 0;
    }

    /** What a key does: { type } or { endGroup }, or null. */
    keyAction(key) {
        const k = Analysis.key(key);
        if (!k) return null;
        const type = this.types.find(t => t.key === k);
        if (type) return { type };
        const group = this.groups.find(g => g.endKey === k);
        return group ? { endGroup: group } : null;
    }

    // ── Events ─────────────────────────────────────────────────────────────

    /**
     * Add an event at `time`. In a phase bar an event at the same moment is
     * replaced: there is one phase at a time.
     */
    addEvent(typeId, teamId, time) {
        const groupId = this.type(typeId).groupId;
        return this.insert({ id: Analysis.newId('ev'), typeId, teamId: teamId || null, time: Math.max(0, time), players: [], note: '' }, groupId);
    }

    /**
     * The details of a live scene (long press) at `time`: its event, with the
     * team and players. A type this video does not have: none. Returns the event or null.
     */
    addSceneDetails({ typeId = null, teamId = null, players = [] }, time) {
        const type = this.type(typeId);
        if (!type || this.group(type.groupId).kind !== 'moment') return null;
        const event = this.addEvent(type.id, this.team(teamId) ? teamId : null, time);
        event.players = players.map(String).filter(p => this.team(p.split(':')[0]));
        return event;
    }

    /** End the phase of a bar at `time`. */
    endPhase(groupId, time) {
        return this.insert({ id: Analysis.newId('ev'), typeId: Analysis.END, groupId, teamId: null, time: Math.max(0, time), players: [], note: '' }, groupId);
    }

    insert(event, groupId) {
        if (this.group(groupId).kind === 'phase') {
            this.events = this.events.filter(e => !(this.groupOf(e).id === groupId && Math.abs(e.time - event.time) < Analysis.SAME_TIME));
        }
        this.events.push(event);
        this.sort();
        return event;
    }

    event(id) {
        return this.events.find(e => e.id === id) || null;
    }

    removeEvent(id) {
        this.events = this.events.filter(e => e.id !== id);
    }

    /**
     * The collections of scenes: your own, then one for each player (its id
     * is the player's "teamId:number"; not the deleted ones): [{ id, name, events }].
     * name of a player's: the one you gave it, else the player. events: the ids of
     * the events and phases, and of scenes ("tag:" id: the Studio knows if they still exist).
     * rule (if it has one): it fills itself from a filter (the Studio knows the items);
     * dropped: the items taken out of it by hand.
     */
    allCollections() {
        const players = this.teams.flatMap(team => team.players.map(p => `${team.id}:${p.number}`));
        return [
            ...this.collections.filter(c => !Analysis.ofPlayer(c.id)),
            ...players.map(id => this.collections.find(c => c.id === id) || { id, name: '', events: [] }).filter(c => !c.hidden)
        ].map(({ id, name, events, rule, dropped }) => ({
            id, name: name || this.playerLabel(id, this.teams.length > 1), events: events.filter(e => this.event(e) || Analysis.isScene(e)),
            ...(rule && { rule, dropped })
        }));
    }

    /** Is it the id of a scene in a collection? */
    static isScene(id) { return id.startsWith('scene:'); }

    /** Is it the collection of a player? */
    static ofPlayer(id) { return id.includes(':'); }

    /** The saved collection. One of a player is saved with its first change. */
    collection(id) {
        let collection = this.collections.find(c => c.id === id);
        if (!collection) {
            collection = { id, name: '', events: [] };
            this.collections.push(collection);
        }
        return collection;
    }

    static NAME_MAX = 80; // a collection's name: at most this many characters

    /** A new collection; with a rule it fills itself (see allCollections). Returns its id. */
    addCollection(name, rule = null) {
        const id = Analysis.newId('collection');
        this.collections.push({ id, name: name.slice(0, Analysis.NAME_MAX), events: [], ...(rule && { rule, dropped: [] }) });
        return id;
    }

    renameCollection(id, name) {
        this.collection(id).name = name.slice(0, Analysis.NAME_MAX);
    }

    /** A new rule for a collection that fills itself (the items taken out stay out). */
    setCollectionRule(id, rule) {
        this.collection(id).rule = rule;
    }

    /** One of a player would come back by itself: keep in mind that it is deleted. */
    removeCollection(id) {
        this.collections = this.collections.filter(c => c.id !== id);
        if (Analysis.ofPlayer(id)) this.collections.push({ id, name: '', events: [], hidden: true });
    }

    /** Put events into a collection (each one only once). */
    collect(id, eventIds) {
        const collection = this.collection(id);
        collection.events = [...new Set([...collection.events, ...eventIds])];
        if (collection.rule) collection.dropped = collection.dropped.filter(e => !eventIds.includes(e)); // back in
        // Parts of a match: deleted in one part, but used in another one
        if (collection.events.length > 0) delete collection.hidden;
    }

    /** Take an event out of a collection. The event itself stays. */
    uncollect(id, eventId) {
        const collection = this.collections.find(c => c.id === id);
        collection.events = collection.events.filter(e => e !== eventId);
        if (collection.rule) collection.dropped = [...new Set([...collection.dropped, eventId])]; // its rule does not bring it back
    }

    /** Change an event: typeId (same bar), teamId, time, pre, post, players, note, name (empty: the type's). */
    updateEvent(id, patch) {
        const event = this.event(id);
        if (patch.typeId !== undefined && this.type(patch.typeId)?.groupId === this.groupOf(event).id) event.typeId = patch.typeId;
        if (patch.teamId !== undefined) event.teamId = this.team(patch.teamId) ? patch.teamId : null;
        if (patch.time !== undefined) event.time = Math.max(0, patch.time);
        ['pre', 'post'].forEach(side => { if (patch[side] !== undefined) event[side] = patch[side]; });
        if (patch.players !== undefined) event.players = [...new Set(patch.players)];
        if (patch.note !== undefined) event.note = String(patch.note).trim();
        if (patch.name !== undefined) {
            event.name = String(patch.name).trim();
            if (!event.name) delete event.name;
        }
        this.sort();
        return event;
    }

    /** The event of the same phase bar before and after an event (null: none). */
    neighbors(event) {
        const list = this.events.filter(e => this.groupOf(e).id === this.groupOf(event).id);
        return { previous: list.findLast(e => e.time < event.time) || null, next: list.find(e => e.time > event.time) || null };
    }

    /**
     * How far the begin and the end of a phase can move: { begin: { min, max }, end: { min, max } }.
     * It stays between its neighbors. (Moments: see AnalysisAdjust.limits.)
     */
    sceneLimits(id, duration) {
        const event = this.event(id);
        const { previous, next } = this.neighbors(event);
        const after = next && this.neighbors(next).next;
        return {
            begin: { min: previous ? previous.time + Analysis.SAME_TIME : 0, max: duration },
            end: { min: 0, max: after ? after.time - Analysis.SAME_TIME : duration }
        };
    }

    /**
     * Set the begin and the end of a phase: its time, and the time of what
     * comes next (nothing yet: the phase ends there).
     */
    setPhase(id, begin, end, duration) {
        const event = this.event(id);
        const group = this.groupOf(event);
        const { next } = this.neighbors(event);
        event.time = begin;
        if (next) next.time = end;
        else if (end < duration - Analysis.SAME_TIME) this.endPhase(group.id, end);
        this.sort();
    }

    /** The seconds shown before and after an event: its own, of its type, or the `defaults` (see scenes()). */
    secondsAround(event, defaults = {}) {
        const type = this.type(event.typeId);
        const d = defaults[this.group(type.groupId).kind] || {};
        return { pre: event.pre ?? type.pre ?? d.pre ?? 0, post: event.post ?? type.post ?? d.post ?? 0 };
    }

    /**
     * How far a change of players or the end of a phase can move: { min, max }.
     * It stays between the ones before and after it (same team, or same bar).
     */
    pointLimits(point, duration) {
        const list = point.typeId
            ? this.events.filter(e => this.groupOf(e).id === this.groupOf(point).id)
            : this.lineups.filter(l => l.teamId === point.teamId);
        const at = list.indexOf(point);
        return {
            min: at > 0 ? list[at - 1].time + Analysis.SAME_TIME : 0,
            max: at < list.length - 1 ? list[at + 1].time - Analysis.SAME_TIME : duration
        };
    }

    /** Another time for a change of players, inside its pointLimits(): the same players go out and come in. */
    moveLineup(lineup, time) {
        lineup.time = time;
        this.sort();
    }

    /** The phase of a bar at `time`: its event, or null. */
    phaseAt(groupId, time) {
        let current = null;
        for (const e of this.events) {
            if (e.time > time + 1e-6) break;
            if (this.groupOf(e).id === groupId) current = e;
        }
        return current && current.typeId !== Analysis.END ? current : null;
    }

    // ── Who is on the court ────────────────────────────────────────────────

    /** Players (numbers) of a team on the court at `time`. */
    onCourt(teamId, time) {
        let players = [];
        for (const l of this.lineups) {
            if (l.time > time + 1e-6) break;
            if (l.teamId === teamId) players = l.players;
        }
        return [...players];
    }

    /**
     * Set who is on the court from `time` on (a change at the same moment is replaced).
     * `full`: a whole new lineup. Edits before it do not change it: see editCourt().
     */
    setOnCourt(teamId, time, players, full = false) {
        time = Math.max(0, time);
        this.lineups = this.lineups.filter(l => !(l.teamId === teamId && Math.abs(l.time - time) < Analysis.SAME_TIME));
        const before = this.onCourt(teamId, time);
        const list = [...new Set(players.map(String))];
        const same = before.length === list.length && before.every(p => list.includes(p));
        if (!same) this.lineups.push({ id: Analysis.newId('lu'), teamId, time, players: list, ...(full && { full: true }) });
        this.sort();
    }

    /** A substitution at `time`: `out` leave, `into` come on. Another one at the same moment: both count. */
    substitute(teamId, time, out, into) {
        const same = this.lineupAt(teamId, time);
        const on = same ? same.players : this.onCourt(teamId, time);
        this.setOnCourt(teamId, time, [...on.filter(p => !out.includes(p)), ...into], same?.full);
    }

    /** The substitution of a team at this moment, or null. */
    lineupAt(teamId, time) {
        return this.lineups.find(l => l.teamId === teamId && Math.abs(l.time - time) < Analysis.SAME_TIME) || null;
    }

    /** Who was on the court just before a substitution. */
    playersBefore(lineup) {
        return this.onCourt(lineup.teamId, lineup.time - Analysis.SAME_TIME / 2);
    }

    /**
     * Who goes out and who comes in with a substitution: { first, out, into, wrong }.
     * The first lineup: all come in. wrong: { out, into }: those of them that
     * do not fit: out, but not on the court; in, but already on the court.
     */
    substitutionOf(lineup) {
        const before = this.playersBefore(lineup);
        const wrong = lineup.wrong || { out: [], into: [] };
        return {
            first: before.length === 0,
            out: [...before.filter(p => !lineup.players.includes(p)), ...wrong.out],
            into: [...lineup.players.filter(p => !before.includes(p)), ...wrong.into],
            wrong
        };
    }

    /** The substitutions that do not fit (after an edit of an earlier one). */
    wrongSubstitutions() {
        return this.lineups.filter(l => l.wrong);
    }

    /** Does this phase repeat the immediately preceding phase (same type and team) in the same bar? */
    isDuplicatePhase(event) {
        if (!event || event.typeId === Analysis.END) return false;
        const group = this.groupOf(event);
        if (!group || group.kind !== 'phase') return false;
        const before = this.phaseAt(group.id, event.time - Analysis.SAME_TIME / 2);
        return before !== null && before.typeId === event.typeId && (before.teamId || null) === (event.teamId || null);
    }

    /** Duplicate consecutive phases (optionally in one phase bar `groupId`). */
    wrongPhases(groupId = null) {
        const prev = new Map();
        const wrong = [];
        for (const e of this.events) {
            if (e.typeId === Analysis.END) {
                prev.delete(e.groupId);
                continue;
            }
            const group = this.groupOf(e);
            if (!group || group.kind !== 'phase') continue;
            const before = prev.get(group.id);
            if (before && before.typeId === e.typeId && (before.teamId || null) === (e.teamId || null) && (!groupId || group.id === groupId)) {
                wrong.push(e);
            }
            prev.set(group.id, e);
        }
        return wrong;
    }

    /**
     * `edit()` sets, changes or removes the substitution of a team at `time`. A
     * substitution is saved as who is on the court after it. So the later ones are
     * made again here: the same players go out and come in as before. Who does
     * not fit any more is kept in `wrong`: it is shown, and it fits again when
     * the earlier substitution is corrected. A whole new lineup stays as it is.
     */
    editCourt(teamId, time, edit) {
        const later = this.lineups.filter(l => l.teamId === teamId && l.time - time >= Analysis.SAME_TIME).map(lineup => ({ lineup, ...this.substitutionOf(lineup) }));
        edit();
        for (const { lineup, first, out, into } of later) {
            const before = this.playersBefore(lineup);
            if (first || lineup.full) return;
            delete lineup.wrong;
            if (before.length === 0) return; // the first lineup now
            const wrong = { out: out.filter(p => !before.includes(p)), into: into.filter(p => before.includes(p)) };
            if (wrong.out.length || wrong.into.length) lineup.wrong = wrong;
            lineup.players = [...new Set([...before.filter(p => !out.includes(p)), ...into])];
        }
    }

    /** Players of a team on the court at any time from `from` to `to`. */
    onCourtDuring(teamId, from, to) {
        const set = new Set(this.onCourt(teamId, from));
        this.lineups.filter(l => l.teamId === teamId && l.time > from && l.time < to).forEach(l => l.players.forEach(p => set.add(p)));
        return [...set];
    }

    removeLineup(lineup) {
        this.lineups = this.lineups.filter(l => l !== lineup);
    }

    // ── Scenes ─────────────────────────────────────────────────────────────

    /**
     * One scene for each event (not for "end"):
     * { event, type, group, team, start, end, from, to, players, involved, views }.
     * Phase: from its start to the next event of its bar (or the end of the video).
     * Moment: a point. from / to: with the seconds before and after
     * (`defaults` for types without their own: { moment: {pre, post}, phase: {pre, post} }).
     * players: "teamId:number" of everyone on the court in the scene.
     * involved: the players set on the event.
     * phases: the phases going on at its start (other ones than itself): [{ typeId, teamId, opposite }].
     * views: the event as marked, and as the other team sees it (opposite
     * type, other team), if the type has an opposite and there are 2 teams.
     */
    scenes(duration, defaults = {}) {
        const list = [];
        this.events.forEach((event, i) => {
            if (event.typeId === Analysis.END) return;
            const type = this.type(event.typeId);
            const group = this.group(type.groupId);
            const start = event.time;
            let end = event.time;
            if (group.kind === 'phase') {
                let next = null;
                for (let j = i + 1; j < this.events.length; j++) {
                    const e = this.events[j];
                    if (e.time > event.time && this.groupOf(e).id === group.id) {
                        next = e;
                        break;
                    }
                }
                end = next ? next.time : Math.max(start, duration);
            }
            const { pre, post } = this.secondsAround(event, defaults);
            const players = [];
            this.teams.forEach(team => {
                const on = group.kind === 'phase' ? this.onCourtDuring(team.id, start, end) : this.onCourt(team.id, start);
                on.forEach(p => players.push(`${team.id}:${p}`));
            });
            const team = this.team(event.teamId);
            const views = [{ type, team }];
            const opposite = this.type(type.opposite);
            if (opposite && team && this.teams.length === 2) {
                views.push({ type: opposite, team: this.teams.find(t => t.id !== team.id) });
            }
            const phases = this.groups.filter(g => g.kind === 'phase').map(g => this.phaseAt(g.id, start))
                .filter(p => p && p !== event)
                .map(p => ({ typeId: p.typeId, teamId: p.teamId, opposite: this.type(p.typeId)?.opposite || null }));
            list.push({
                event, type, group, team, start, end, players, views, phases,
                from: Math.max(0, start - pre),
                to: Math.min(duration, end + post),
                involved: event.players
            });
        });
        return list;
    }

    /** Scenes to time ranges: sorted, overlapping ones joined. [{ from, to, scenes }] */
    static ranges(scenes) {
        const sorted = [...scenes].filter(s => s.to - s.from > 0.05).sort((a, b) => a.from - b.from);
        const out = [];
        for (const s of sorted) {
            const last = out[out.length - 1];
            if (last && s.from <= last.to) {
                last.to = Math.max(last.to, s.to);
                last.scenes.push(s);
            } else {
                out.push({ from: s.from, to: s.to, scenes: [s] });
            }
        }
        return out;
    }

    // ── Filter ─────────────────────────────────────────────────────────────
    // A group: { op: 'all' | 'any' | 'one', not, items: [...] }
    //   all: AND, any: OR, one: XOR (exactly one is true).
    // A condition: { field, value, team, not }
    //   type: event type id; group: bar id; team: team id of the event ('' no team);
    //   player: number `value` of team `team` is on the court;
    //   involved: number `value` of team `team` is involved in the event;
    //   note: the event has a note.

    static emptyFilter() {
        return { op: 'all', not: false, items: [] };
    }

    /**
     * Does the filter ask for phases? (A condition on a phase type or a
     * phase bar.) If not, only the moments (goals, fouls, ...) are listed:
     * all phases together are just the whole match.
     */
    wantsPhases(node) {
        if (node.items) return node.items.some(item => this.wantsPhases(item));
        if (node.field === 'group') return this.group(node.value)?.kind === 'phase';
        if (node.field === 'type') return this.group(this.type(node.value)?.groupId)?.kind === 'phase';
        return false;
    }

    /**
     * A phase as a team sees it: the other team's Offense is its Defense.
     * No team: as marked.
     */
    static seenAs(phase, teamId) {
        return teamId && phase.teamId && phase.teamId !== teamId && phase.opposite ? phase.opposite : phase.typeId;
    }

    /** Does a scene match the filter? (As marked, or as the other team sees it.) */
    static matches(node, scene) {
        return scene.views.some(view => Analysis.test(node, scene, view));
    }

    static test(node, scene, view) {
        let result;
        if (node.items) {
            const results = node.items.map(item => Analysis.test(item, scene, view));
            if (results.length === 0) result = true;
            else if (node.op === 'any') result = results.some(Boolean);
            else if (node.op === 'one') result = results.filter(Boolean).length === 1;
            else result = results.every(Boolean);
        } else if (node.field === 'type') {
            result = view.type.id === node.value;
        } else if (node.field === 'group') {
            result = scene.group.id === node.value;
        } else if (node.field === 'team') {
            result = (view.team ? view.team.id : '') === (node.value || '');
        } else if (node.field === 'player') {
            result = scene.players.includes(`${node.team}:${node.value}`);
        } else if (node.field === 'involved') {
            result = scene.involved.includes(`${node.team}:${node.value}`);
        } else if (node.field === 'during') {
            result = (scene.phases || []).some(p => Analysis.seenAs(p, node.team) === node.value);
        } else {
            result = scene.event.note !== '';
        }
        return node.not ? !result : result;
    }

    /** Saved filters (for all videos): [{ name, filter }]. */
    static savedFilters() {
        try {
            return JSON.parse(localStorage.getItem(Analysis.FILTERS_KEY)) || [];
        } catch (error) {
            return [];
        }
    }

    static storeFilters(list) {
        localStorage.setItem(Analysis.FILTERS_KEY, JSON.stringify(list));
    }

    // ── Joining ────────────────────────────────────────────────────────────

    /**
     * One analysis from the parts of a match: [{ analysis, offset }] in
     * order. The setup of the first; events and changes shifted by `offset` (s).
     */
    static merge(parts) {
        const data = { ...parts[0].analysis.toJSON(), events: [], lineups: [], collections: [] };
        parts.forEach(({ analysis, offset }) => {
            analysis.events.forEach(e => data.events.push({ ...e, time: e.time + offset }));
            // The first lineup of a part is a whole new one
            analysis.lineups.forEach(l => data.lineups.push({ ...l, time: l.time + offset, ...(analysis.substitutionOf(l).first && { full: true }) }));
        });
        const merged = new Analysis(data);
        // The same player or the same name: one collection
        parts.forEach(({ analysis }) => analysis.collections.forEach(c => {
            const same = merged.collections.find(m => m.id === c.id || (c.name && m.name === c.name));
            if (same) merged.collect(same.id, c.events);
            else merged.collections.push({ ...c });
        }));
        return merged;
    }

    // ── Saving ─────────────────────────────────────────────────────────────

    toJSON() {
        return {
            groups: this.groups,
            types: this.types,
            teams: this.teams,
            events: this.events,
            lineups: this.lineups,
            collections: this.collections,
            filter: this.filter,
            imported: this.imported
        };
    }

    /** The setup only: groups, types and teams. */
    setup() {
        return { groups: this.groups, types: this.types, teams: this.teams };
    }

    static readAll() {
        try {
            return JSON.parse(localStorage.getItem(Analysis.STORAGE_KEY)) || {};
        } catch (error) {
            return {};
        }
    }

    /** The saved players of each team name, for all videos: { name: [player] }. */
    static lineups() {
        try {
            return JSON.parse(localStorage.getItem(Analysis.LINEUPS_KEY)) || {};
        } catch (error) {
            return {};
        }
    }

    /**
     * Save what changed in the players of a team, for the next videos. Only
     * the changes: an old video without names does not remove the saved ones.
     */
    static saveLineup(teamName, before, after) {
        const all = Analysis.lineups();
        const find = (list, number) => list.find(p => p.number === number);
        const players = new Map((all[teamName] || after).map(p => [p.number, p]));
        before.filter(p => !find(after, p.number)).forEach(p => players.delete(p.number));
        after.filter(p => JSON.stringify(p) !== JSON.stringify(find(before, p.number))).forEach(p => players.set(p.number, p));
        all[teamName] = [...players.values()].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
        localStorage.setItem(Analysis.LINEUPS_KEY, JSON.stringify(all));
        Analysis.saveNames([...Analysis.names(), ...before.map(p => p.name), ...after.map(p => p.name)]);
    }

    /** All saved player names, for all teams and videos. */
    static names() {
        try {
            return JSON.parse(localStorage.getItem(Analysis.NAMES_KEY)) || [];
        } catch (error) {
            return [];
        }
    }

    static saveNames(names) {
        const list = [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b));
        localStorage.setItem(Analysis.NAMES_KEY, JSON.stringify(list));
    }

    /**
     * A team of a video becomes a team of the settings (`library`): its name,
     * color and squad with the default numbers. null: an own team again.
     */
    static takeTeam(team, library) {
        if (!library) {
            delete team.library;
            team.players.forEach(p => delete p.sid);
            return;
        }
        Object.assign(team, { library: library.id, name: library.name, color: library.color });
        team.players = library.squad.filter(p => /^[^\s:]+$/.test(p.number))
            .filter((p, i, all) => all.findIndex(o => o.number === p.number) === i)
            .map(p => ({ number: p.number, name: p.name, sid: p.id }))
            .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    }

    /** The videos (clip ids) with a team that comes from this team of the settings. */
    static usingTeam(libraryId) {
        return Object.entries(Analysis.readAll())
            .filter(([, data]) => (data.teams || []).some(t => t.library === libraryId))
            .map(([clipId]) => clipId);
    }

    /**
     * A team of the settings was deleted: it goes from all videos (and from the
     * setup for the next video). Their events stay, without a team.
     */
    static dropTeam(libraryId) {
        const all = Analysis.readAll();
        Analysis.usingTeam(libraryId).forEach(clipId => {
            const data = all[clipId];
            all[clipId] = new Analysis({ ...data, teams: data.teams.filter(t => t.library !== libraryId) }).toJSON();
        });
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        try {
            const setup = JSON.parse(localStorage.getItem(Analysis.SETUP_KEY));
            if (setup?.teams?.some(t => t.library === libraryId)) {
                setup.teams = setup.teams.filter(t => t.library !== libraryId);
                localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
            }
        } catch (error) {
            // No setup saved: nothing to change
        }
    }

    /** Is there a saved analysis for this video? */
    static has(clipId) {
        return Boolean(Analysis.readAll()[clipId]);
    }

    /** The analysis of a video, or a new one with the last setup. */
    static load(clipId) {
        const all = Analysis.readAll();
        const analysis = new Analysis(all[clipId] || {});
        // Saved before the changes of players had ids: keep the new ids, a sync needs them
        if (all[clipId]?.lineups?.some(l => !l.id)) {
            all[clipId] = analysis.toJSON();
            localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        }
        return analysis;
    }

    save(clipId) {
        const all = Analysis.readAll();
        all[clipId] = this.toJSON();
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(this.setup()));
    }

    /** Forget the analysis of a video (it was deleted). */
    static remove(clipId) {
        const all = Analysis.readAll();
        delete all[clipId];
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
    }

    /** The setup used last, or Futsal. */
    static loadSetup() {
        try {
            const saved = JSON.parse(localStorage.getItem(Analysis.SETUP_KEY));
            if (saved && saved.groups && saved.types && saved.teams) return saved;
        } catch (error) {
            // Use Futsal
        }
        return Analysis.futsal();
    }

    /** For a new video: the preset picked in the settings, with the teams used last. None picked: all as used last. */
    static nextSetup() {
        const setup = Analysis.loadSetup();
        const preset = PresetLibrary.active();
        return preset ? { ...setup, groups: preset.groups, types: preset.types } : setup;
    }

    /** The content of an analysis file. */
    toFile(video) {
        return { format: Analysis.FORMAT, version: Analysis.VERSION, video, ...this.toJSON() };
    }

    /** Read an analysis file. Throws with a clear message if it is not one. */
    static fromFile(text) {
        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            throw new Error('This is not an analysis file (no JSON).');
        }
        if (!data || data.format !== Analysis.FORMAT) throw new Error('This is not an analysis file.');
        if (data.version > Analysis.VERSION) throw new Error('This analysis file is from a newer version of the app.');
        if (!Array.isArray(data.groups) || !Array.isArray(data.types) || !Array.isArray(data.teams)) {
            throw new Error('The analysis file is damaged.');
        }
        return { analysis: new Analysis(data), video: data.video || null };
    }
}
