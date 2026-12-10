/**
 * Analysis - the event timeline of one video (Editor "Analysis Mode").
 * Data, scenes and filters only: no DOM here.
 *
 * Groups: each is one bar on the timeline.
 *   kind 'phase':  one phase at a time. A phase lasts until the next event
 *                  of its group (another phase, or "end").
 *   kind 'moment': single points in time (Goal, Foul, ...).
 * Event types: belong to a group. `pre` / `post`: seconds before and after
 *   for the export; null: the default from the settings.
 * Teams: a name, a color and player numbers.
 * Events: { id, typeId, teamId, time }. typeId Analysis.END ends a phase
 *   (its group in `groupId`).
 * Lineups: { teamId, time, players }: who is on the court from `time` on.
 * Times are in seconds of the video.
 */
class Analysis {
    static FORMAT = 'sports-dashcam-analysis';
    static VERSION = 1;
    static STORAGE_KEY = 'sportsDashcam_analysis'; // { clipId: data }
    static SETUP_KEY = 'sportsDashcam_analysisSetup'; // groups, types, teams for the next video
    static END = 'end';
    static SAME_TIME = 0.05; // s: closer than this counts as the same moment

    /** The Futsal setup: a Phases bar and an Events bar, two teams. */
    static futsal() {
        return {
            groups: [
                { id: 'phases', name: 'Phases', kind: 'phase' },
                { id: 'events', name: 'Events', kind: 'moment' }
            ],
            types: [
                { id: 'offense', groupId: 'phases', name: 'Offense', color: '#22c55e', pre: null, post: null },
                { id: 'defense', groupId: 'phases', name: 'Defense', color: '#ef4444', pre: null, post: null },
                { id: 'transition-offense', groupId: 'phases', name: 'Transition Offense', color: '#84cc16', pre: null, post: null },
                { id: 'transition-defense', groupId: 'phases', name: 'Transition Defense', color: '#f97316', pre: null, post: null },
                { id: 'standard', groupId: 'events', name: 'Standard', color: '#a855f7', pre: null, post: null },
                { id: 'foul', groupId: 'events', name: 'Foul', color: '#f59e0b', pre: null, post: null },
                { id: 'goal', groupId: 'events', name: 'Goal', color: '#facc15', pre: null, post: null }
            ],
            teams: [
                { id: 'team-a', name: 'Team A', color: '#0ea5e9', players: Analysis.range(1, 14) },
                { id: 'team-b', name: 'Team B', color: '#f43f5e', players: Analysis.range(1, 14) }
            ]
        };
    }

    static range(from, to) {
        const list = [];
        for (let n = from; n <= to; n++) list.push(String(n));
        return list;
    }

    /** "1-5, 7, 10" -> ['1','2','3','4','5','7','10']. Also names without numbers. */
    static parsePlayers(text) {
        const list = [];
        String(text || '').split(/[,;\s]+/).filter(Boolean).forEach(part => {
            const m = part.match(/^(\d+)-(\d+)$/);
            if (m && Number(m[2]) >= Number(m[1]) && Number(m[2]) - Number(m[1]) < 100) {
                list.push(...Analysis.range(Number(m[1]), Number(m[2])));
            } else {
                list.push(part);
            }
        });
        return [...new Set(list)];
    }

    static newId(prefix) {
        return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    }

    constructor(data = {}) {
        const setup = (data.groups && data.types && data.teams) ? data : Analysis.loadSetup();
        this.groups = (setup.groups || []).map(g => ({ id: String(g.id), name: String(g.name || ''), kind: g.kind === 'phase' ? 'phase' : 'moment' }));
        const groupIds = new Set(this.groups.map(g => g.id));
        this.types = (setup.types || []).filter(t => groupIds.has(t.groupId)).map(t => ({
            id: String(t.id),
            groupId: String(t.groupId),
            name: String(t.name || ''),
            color: String(t.color || '#94a3b8'),
            pre: Analysis.seconds(t.pre),
            post: Analysis.seconds(t.post)
        }));
        this.teams = (setup.teams || []).map(t => ({
            id: String(t.id),
            name: String(t.name || ''),
            color: String(t.color || '#94a3b8'),
            players: (t.players || []).map(String)
        }));
        const typeIds = new Set(this.types.map(t => t.id));
        this.events = (data.events || [])
            .filter(e => Number.isFinite(Number(e.time)) && (typeIds.has(e.typeId) || (e.typeId === Analysis.END && this.group(e.groupId)?.kind === 'phase')))
            .map(e => ({
                id: String(e.id || Analysis.newId('ev')),
                typeId: String(e.typeId),
                groupId: e.typeId === Analysis.END ? String(e.groupId) : undefined,
                teamId: e.teamId ? String(e.teamId) : null,
                time: Number(e.time)
            }));
        this.lineups = (data.lineups || [])
            .filter(l => Number.isFinite(Number(l.time)) && this.team(l.teamId))
            .map(l => ({ teamId: String(l.teamId), time: Number(l.time), players: (l.players || []).map(String) }));
        this.filter = data.filter && data.filter.items ? data.filter : Analysis.emptyFilter();
        this.sort();
    }

    /** null for "default", else a number 0..300. */
    static seconds(value) {
        if (value === null || value === undefined || value === '') return null;
        const n = Number(value);
        return Number.isFinite(n) ? Math.min(300, Math.max(0, n)) : null;
    }

    sort() {
        this.events.sort((a, b) => a.time - b.time);
        this.lineups.sort((a, b) => a.time - b.time);
    }

    group(id) { return this.groups.find(g => g.id === id) || null; }
    type(id) { return this.types.find(t => t.id === id) || null; }
    team(id) { return this.teams.find(t => t.id === id) || null; }
    typesOf(groupId) { return this.types.filter(t => t.groupId === groupId); }

    /** The group of an event (also of an "end" event). */
    groupOf(event) {
        return event.typeId === Analysis.END ? this.group(event.groupId) : this.group(this.type(event.typeId)?.groupId);
    }

    isEmpty() {
        return this.events.length === 0 && this.lineups.length === 0;
    }

    // ── Events ─────────────────────────────────────────────────────────────

    /**
     * Add an event at `time`. In a phase group an event at the same moment
     * is replaced: there is one phase at a time.
     */
    addEvent(typeId, teamId, time) {
        const groupId = this.type(typeId)?.groupId;
        if (!groupId) return null;
        return this.insert({ id: Analysis.newId('ev'), typeId, teamId: teamId || null, time: Math.max(0, time) }, groupId);
    }

    /** End the phase of a group at `time`. */
    endPhase(groupId, time) {
        if (this.group(groupId)?.kind !== 'phase') return null;
        return this.insert({ id: Analysis.newId('ev'), typeId: Analysis.END, groupId, teamId: null, time: Math.max(0, time) }, groupId);
    }

    insert(event, groupId) {
        if (this.group(groupId).kind === 'phase') {
            this.events = this.events.filter(e => !(this.groupOf(e)?.id === groupId && Math.abs(e.time - event.time) < Analysis.SAME_TIME));
        }
        this.events.push(event);
        this.sort();
        return event;
    }

    removeEvent(id) {
        this.events = this.events.filter(e => e.id !== id);
    }

    updateEvent(id, patch) {
        const event = this.events.find(e => e.id === id);
        if (!event) return null;
        if (patch.typeId !== undefined && this.type(patch.typeId)?.groupId === this.groupOf(event)?.id) event.typeId = patch.typeId;
        if (patch.teamId !== undefined) event.teamId = patch.teamId || null;
        if (patch.time !== undefined && Number.isFinite(patch.time)) event.time = Math.max(0, patch.time);
        this.sort();
        return event;
    }

    /** The phase of a group at `time`: its event, or null. */
    phaseAt(groupId, time) {
        let current = null;
        for (const e of this.events) {
            if (e.time > time + 1e-6) break;
            if (this.groupOf(e)?.id === groupId) current = e;
        }
        return current && current.typeId !== Analysis.END ? current : null;
    }

    // ── Who is on the court ────────────────────────────────────────────────

    /** Players of a team on the court at `time`. */
    onCourt(teamId, time) {
        let players = [];
        for (const l of this.lineups) {
            if (l.time > time + 1e-6) break;
            if (l.teamId === teamId) players = l.players;
        }
        return [...players];
    }

    /** Set who is on the court from `time` on (a change at the same moment is replaced). */
    setOnCourt(teamId, time, players) {
        time = Math.max(0, time);
        this.lineups = this.lineups.filter(l => !(l.teamId === teamId && Math.abs(l.time - time) < Analysis.SAME_TIME));
        const before = this.onCourt(teamId, time);
        const list = [...new Set(players.map(String))];
        const same = before.length === list.length && before.every(p => list.includes(p));
        if (!same) this.lineups.push({ teamId, time, players: list });
        this.sort();
    }

    /** Players of a team on the court at any time from `from` to `to`. */
    onCourtDuring(teamId, from, to) {
        const set = new Set(this.onCourt(teamId, from));
        this.lineups.filter(l => l.teamId === teamId && l.time > from && l.time < to).forEach(l => l.players.forEach(p => set.add(p)));
        return [...set];
    }

    /** Remove a lineup change (by team and time). */
    removeLineup(teamId, time) {
        this.lineups = this.lineups.filter(l => !(l.teamId === teamId && Math.abs(l.time - time) < 1e-6));
    }

    // ── Scenes ─────────────────────────────────────────────────────────────

    /**
     * One scene for each event (not for "end"):
     * { event, type, group, team, start, end, from, to, players }.
     * Phase: from its start to the next event of its group (or the end of the video).
     * Moment: a point. from / to: with the seconds before and after
     * (`defaults` for types without their own: { moment: {pre, post}, phase: {pre, post} }).
     * players: "teamId:number" of everyone on the court in the scene.
     */
    scenes(duration, defaults = {}) {
        const list = [];
        this.events.forEach((event, i) => {
            if (event.typeId === Analysis.END) return;
            const type = this.type(event.typeId);
            const group = this.group(type.groupId);
            let start = event.time;
            let end = event.time;
            if (group.kind === 'phase') {
                const next = this.events.slice(i + 1).find(e => this.groupOf(e)?.id === group.id && e.time > event.time);
                end = next ? next.time : duration;
            }
            const d = defaults[group.kind] || {};
            const pre = type.pre ?? d.pre ?? 0;
            const post = type.post ?? d.post ?? 0;
            const from = Math.max(0, start - pre);
            const to = Math.min(duration, end + post);
            const players = [];
            this.teams.forEach(team => {
                const on = group.kind === 'phase' ? this.onCourtDuring(team.id, start, end) : this.onCourt(team.id, start);
                on.forEach(p => players.push(`${team.id}:${p}`));
            });
            list.push({ event, type, group, team: this.team(event.teamId), start, end, from, to, players });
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
    // A condition: { field: 'type' | 'group' | 'team' | 'player', value, team, not }
    //   type: event type id; group: group id; team: team id of the event;
    //   player: number `value` of team `team` is on the court.

    static emptyFilter() {
        return { op: 'all', not: false, items: [] };
    }

    /** Does a scene match the filter? An empty group matches everything. */
    static matches(node, scene) {
        let result;
        if (node.items) {
            const results = node.items.map(item => Analysis.matches(item, scene));
            if (results.length === 0) result = true;
            else if (node.op === 'any') result = results.some(Boolean);
            else if (node.op === 'one') result = results.filter(Boolean).length === 1;
            else result = results.every(Boolean);
        } else if (node.field === 'type') {
            result = scene.type.id === node.value;
        } else if (node.field === 'group') {
            result = scene.group.id === node.value;
        } else if (node.field === 'team') {
            result = (scene.team?.id || null) === (node.value || null);
        } else if (node.field === 'player') {
            result = scene.players.includes(`${node.team}:${node.value}`);
        } else {
            result = true;
        }
        return node.not ? !result : result;
    }

    // ── Saving ─────────────────────────────────────────────────────────────

    toJSON() {
        return {
            groups: this.groups,
            types: this.types,
            teams: this.teams,
            events: this.events.map(e => {
                const out = { id: e.id, typeId: e.typeId, teamId: e.teamId, time: e.time };
                if (e.typeId === Analysis.END) out.groupId = e.groupId;
                return out;
            }),
            lineups: this.lineups,
            filter: this.filter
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

    /** The analysis of a video, or a new one with the last setup. */
    static load(clipId) {
        const saved = Analysis.readAll()[clipId];
        return new Analysis(saved || {});
    }

    save(clipId) {
        const all = Analysis.readAll();
        all[clipId] = this.toJSON();
        try {
            localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
            localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(this.setup()));
        } catch (error) {
            console.warn('Could not save the analysis:', error);
        }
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
