/**
 * Analysis - the event timeline of one video (Studio tab).
 * Data, scenes, filters and stats only: no DOM here.
 *
 * Groups: each is one bar on the timeline.
 *   kind 'phase':  one phase at a time. A phase lasts until the next event
 *                  of its group (another phase, or "end").
 *   kind 'moment': single points in time (Goal, Foul, ...).
 *   endKey: the hotkey that ends the phase (phase bars).
 * Event types: belong to a group.
 *   key: hotkey. pre / post: seconds before and after for the export
 *   (null: the default from the settings). goal: counts as a goal (stats).
 *   ask: after setting it, ask who was involved.
 *   opposite: the type it is for the other team (Offense <-> Defense).
 * Teams: a name, a color and players { number, name, keeper }.
 * Events: { id, typeId, teamId, time, players, note }. players: involved
 *   players as "teamId:number". typeId Analysis.END ends a phase (its group
 *   in `groupId`).
 * Lineups: { teamId, time, players }: who is on the court from `time` on.
 * Times are in seconds of the video.
 */
class Analysis {
    static FORMAT = 'sports-dashcam-analysis';
    static VERSION = 1;
    static STORAGE_KEY = 'sportsDashcam_analysis'; // { clipId: data }
    static SETUP_KEY = 'sportsDashcam_analysisSetup'; // groups, types, teams for the next video
    static FILTERS_KEY = 'sportsDashcam_analysisFilters'; // saved filters: [{ name, filter }]
    static END = 'end';
    static SAME_TIME = 0.05; // s: closer than this counts as the same moment

    /** The Futsal setup: a Phases bar and an Events bar, two teams. */
    static futsal() {
        const type = (id, groupId, name, color, key, extra = {}) => ({ id, groupId, name, color, key, pre: null, post: null, goal: false, ask: false, opposite: null, ...extra });
        return {
            groups: [
                { id: 'phases', name: 'Phases', kind: 'phase', endKey: '0' },
                { id: 'events', name: 'Events', kind: 'moment', endKey: null }
            ],
            types: [
                type('offense', 'phases', 'Offense', '#22c55e', '1', { opposite: 'defense' }),
                type('defense', 'phases', 'Defense', '#ef4444', '2', { opposite: 'offense' }),
                type('transition-offense', 'phases', 'Transition Offense', '#84cc16', '3', { opposite: 'transition-defense' }),
                type('transition-defense', 'phases', 'Transition Defense', '#f97316', '4', { opposite: 'transition-offense' }),
                type('standard', 'events', 'Standard', '#a855f7', '5'),
                type('foul', 'events', 'Foul', '#f59e0b', '6', { ask: true }),
                type('goal', 'events', 'Goal', '#facc15', '7', { goal: true, ask: true })
            ],
            teams: [
                { id: 'team-a', name: 'Team A', color: '#0ea5e9', players: Analysis.numbered(1, 14) },
                { id: 'team-b', name: 'Team B', color: '#f43f5e', players: Analysis.numbered(1, 14) }
            ]
        };
    }

    /** Players with the numbers `from` to `to`, no names. */
    static numbered(from, to) {
        const list = [];
        for (let n = from; n <= to; n++) list.push({ number: String(n), name: '', keeper: false });
        return list;
    }

    /**
     * Players from text, one or more per line or comma:
     * "1-5" (numbers), "7 Tom", "1 GK Paul" (goalkeeper).
     */
    static parsePlayers(text) {
        const list = [];
        String(text || '').split(/[\n,;]+/).map(p => p.trim()).filter(Boolean).forEach(part => {
            const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
            if (range && Number(range[2]) >= Number(range[1]) && Number(range[2]) - Number(range[1]) < 100) {
                list.push(...Analysis.numbered(Number(range[1]), Number(range[2])));
                return;
            }
            const m = part.match(/^(\S+)\s*(.*)$/);
            let name = m[2];
            const keeper = /^(GK|TW)\b\s*/i.test(name);
            if (keeper) name = name.replace(/^(GK|TW)\b\s*/i, '');
            list.push({ number: m[1], name: name.trim(), keeper });
        });
        const seen = new Set();
        return list.filter(p => !seen.has(p.number) && seen.add(p.number));
    }

    /** Players to text for the setup: "1 GK Paul, 2, 3, 7 Tom" (plain numbers in ranges). */
    static formatPlayers(players) {
        const parts = [];
        let i = 0;
        const plain = (p) => p && !p.name && !p.keeper && /^\d+$/.test(p.number);
        while (i < players.length) {
            const p = players[i];
            let j = i;
            while (plain(players[j]) && plain(players[j + 1]) && Number(players[j + 1].number) === Number(players[j].number) + 1) j++;
            if (j - i >= 2) {
                parts.push(`${p.number}-${players[j].number}`);
                i = j + 1;
                continue;
            }
            parts.push([p.number, p.keeper ? 'GK' : '', p.name].filter(Boolean).join(' '));
            i++;
        }
        return parts.join(', ');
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
        const setup = (data.groups && data.types && data.teams) ? data : Analysis.loadSetup();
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
            // Older data: plain numbers
            players: (t.players || []).map(p => (typeof p === 'object'
                ? { number: String(p.number), name: String(p.name || ''), keeper: Boolean(p.keeper) }
                : { number: String(p), name: '', keeper: false }))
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
                return event;
            });
        this.lineups = (data.lineups || [])
            .filter(l => Number.isFinite(Number(l.time)) && teamIds.has(l.teamId))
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

    /** A player of a team, or null. */
    player(teamId, number) {
        return this.team(teamId)?.players.find(p => p.number === number) || null;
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

    /** Change an event: typeId (same bar), teamId, time, players, note. */
    updateEvent(id, patch) {
        const event = this.event(id);
        if (patch.typeId !== undefined && this.type(patch.typeId)?.groupId === this.groupOf(event).id) event.typeId = patch.typeId;
        if (patch.teamId !== undefined) event.teamId = this.team(patch.teamId) ? patch.teamId : null;
        if (patch.time !== undefined) event.time = Math.max(0, patch.time);
        if (patch.players !== undefined) event.players = [...new Set(patch.players)];
        if (patch.note !== undefined) event.note = String(patch.note).trim();
        this.sort();
        return event;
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

    /** The events before / after `time` (for the arrow keys). */
    previousEvent(time) {
        return [...this.events].reverse().find(e => e.time < time - Analysis.SAME_TIME) || null;
    }

    nextEvent(time) {
        return this.events.find(e => e.time > time + Analysis.SAME_TIME) || null;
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

    /** A substitution at `time`: `out` leave, `into` come on. */
    substitute(teamId, time, out, into) {
        const on = this.onCourt(teamId, time).filter(p => !out.includes(p));
        this.setOnCourt(teamId, time, [...on, ...into]);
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
                const next = this.events.slice(i + 1).find(e => this.groupOf(e).id === group.id && e.time > event.time);
                end = next ? next.time : Math.max(start, duration);
            }
            const d = defaults[group.kind] || {};
            const pre = type.pre ?? d.pre ?? 0;
            const post = type.post ?? d.post ?? 0;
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
            list.push({
                event, type, group, team, start, end, players, views,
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

    // ── Stats ──────────────────────────────────────────────────────────────

    /**
     * Numbers for the coach:
     * phases: [{ group, type, team, count, seconds }] (time in each phase, per team)
     * moments: [{ type, team, count }]
     * players: [{ team, player, seconds, involved, goalsFor, goalsAgainst }]
     *   seconds: time on the court; goals while on the court.
     */
    stats(duration) {
        const scenes = this.scenes(duration);
        const phases = new Map();
        const moments = new Map();
        scenes.forEach(s => {
            const key = `${s.type.id}|${s.team ? s.team.id : ''}`;
            const map = s.group.kind === 'phase' ? phases : moments;
            const row = map.get(key) || { group: s.group, type: s.type, team: s.team, count: 0, seconds: 0 };
            row.count++;
            row.seconds += s.end - s.start;
            map.set(key, row);
        });
        const goals = scenes.filter(s => s.type.goal && s.team);
        const players = [];
        this.teams.forEach(team => {
            team.players.forEach(player => {
                let seconds = 0;
                const changes = this.lineups.filter(l => l.teamId === team.id);
                changes.forEach((l, i) => {
                    const until = i + 1 < changes.length ? changes[i + 1].time : duration;
                    if (l.players.includes(player.number)) seconds += Math.max(0, until - l.time);
                });
                const key = `${team.id}:${player.number}`;
                const involved = scenes.filter(s => s.involved.includes(key)).length;
                const on = goals.filter(g => this.onCourt(team.id, g.start).includes(player.number));
                const goalsFor = on.filter(g => g.team.id === team.id).length;
                const goalsAgainst = on.length - goalsFor;
                if (seconds > 0 || involved > 0) players.push({ team, player, seconds, involved, goalsFor, goalsAgainst });
            });
        });
        return { phases: [...phases.values()], moments: [...moments.values()], players };
    }

    /** The stats as CSV text (for a spreadsheet). */
    statsCsv(duration) {
        const s = this.stats(duration);
        const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
        const lines = ['Section,Bar or team,Type or player,Team,Count,Seconds,Involved,Goals for,Goals against'];
        s.phases.forEach(r => lines.push([q('Phase'), q(r.group.name), q(r.type.name), q(r.team ? r.team.name : ''), r.count, r.seconds.toFixed(1), '', '', ''].join(',')));
        s.moments.forEach(r => lines.push([q('Event'), q(this.group(r.type.groupId).name), q(r.type.name), q(r.team ? r.team.name : ''), r.count, '', '', '', ''].join(',')));
        s.players.forEach(r => lines.push([q('Player'), q(r.team.name), q(`#${r.player.number} ${r.player.name}`.trim()), q(r.team.name), '', r.seconds.toFixed(1), r.involved, r.goalsFor, r.goalsAgainst].join(',')));
        return `${lines.join('\n')}\n`;
    }

    // ── Joining ────────────────────────────────────────────────────────────

    /**
     * One analysis from the parts of a match: [{ analysis, offset }] in
     * order. The setup of the first; events and changes shifted by `offset` (s).
     */
    static merge(parts) {
        const data = { ...parts[0].analysis.toJSON(), events: [], lineups: [] };
        parts.forEach(({ analysis, offset }) => {
            analysis.events.forEach(e => data.events.push({ ...e, time: e.time + offset }));
            analysis.lineups.forEach(l => data.lineups.push({ ...l, time: l.time + offset }));
        });
        return new Analysis(data);
    }

    // ── Saving ─────────────────────────────────────────────────────────────

    toJSON() {
        return {
            groups: this.groups,
            types: this.types,
            teams: this.teams,
            events: this.events,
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

    /** Is there a saved analysis for this video? */
    static has(clipId) {
        return Boolean(Analysis.readAll()[clipId]);
    }

    /** The analysis of a video, or a new one with the last setup. */
    static load(clipId) {
        return new Analysis(Analysis.readAll()[clipId] || {});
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
