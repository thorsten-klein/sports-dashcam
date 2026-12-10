/**
 * AnalysisUI - the Studio: events on a timeline, under the Editor's video.
 *
 * - One bar per group (e.g. Phases, Events) under the seek bar.
 * - Buttons to set an event now (keys 1-9), for the picked team.
 * - Who is on the court, per team: a tap on a number changes it from now on.
 * - Setup: teams, players, groups and event types (Futsal by default).
 * - Filter & Export: pick scenes by events and players, combined with
 *   AND / OR / XOR / NOT, and export them.
 * - Save to a file and load from one (e.g. to send it to a colleague).
 *
 * The data: Analysis (js/analysis.js), one per video (clip ID).
 */
class AnalysisUI {
    static TEAM_KEY = 'sportsDashcam_analysisTeam';
    static MODE_KEY = 'sportsDashcam_analysisExportMode';
    static MAX_RESULTS = 200; // rows in the result list

    constructor(editor) {
        this.editor = editor;
        this.app = editor.app;
        this.analysis = null;
        this.clipId = null;
        this.selected = null; // { event } or { lineup }
        this.lanesKey = '';
        this.stateKey = '';
        this.setup = null; // the copy the setup dialog edits
    }

    init() {
        this.lanes = document.getElementById('analysisLanes');
        this.teamPick = document.getElementById('analysisTeamPick');
        this.buttons = document.getElementById('analysisButtons');
        this.court = document.getElementById('analysisCourt');
        this.selectedRow = document.getElementById('analysisSelected');
        this.teamId = localStorage.getItem(AnalysisUI.TEAM_KEY);

        document.getElementById('analysisSetupBtn').addEventListener('click', () => this.openSetup());
        document.getElementById('analysisFilterBtn').addEventListener('click', () => this.openFilter());
        document.getElementById('analysisSaveBtn').addEventListener('click', () => this.saveFile());
        const loadInput = document.getElementById('analysisLoadInput');
        document.getElementById('analysisLoadBtn').addEventListener('click', () => loadInput.click());
        loadInput.addEventListener('change', async () => {
            const [file] = loadInput.files;
            loadInput.value = '';
            if (file) await this.loadFile(file);
        });

        // Setup dialog
        this.setupDialog = document.getElementById('analysisSetupDialog');
        this.setupContent = document.getElementById('analysisSetupContent');
        document.getElementById('analysisSetupClose').addEventListener('click', () => this.closeSetup());
        document.getElementById('analysisSetupCancel').addEventListener('click', () => this.closeSetup());
        document.getElementById('analysisSetupSave').addEventListener('click', () => this.saveSetup());
        document.getElementById('analysisSetupFutsal').addEventListener('click', () => {
            this.setup = Analysis.futsal();
            this.renderSetup();
        });

        // Filter dialog
        this.filterDialog = document.getElementById('analysisFilterDialog');
        this.filterTree = document.getElementById('analysisFilterTree');
        document.getElementById('analysisFilterClose').addEventListener('click', () => this.closeFilter());
        document.getElementById('analysisFilterCancel').addEventListener('click', () => this.closeFilter());
        document.getElementById('analysisExportBtn').addEventListener('click', () => this.exportScenes());
        this.mode = localStorage.getItem(AnalysisUI.MODE_KEY) || 'fast';
        document.querySelectorAll('#analysisExportMode .choice-btn').forEach(button => {
            button.addEventListener('click', () => this.setMode(button.dataset.mode));
        });

        // A click beside a dialog or Escape closes it
        [this.setupDialog, this.filterDialog].forEach(dialog => {
            dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.classList.remove('active'); });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            this.setupDialog.classList.remove('active');
            this.filterDialog.classList.remove('active');
        });
    }

    /** Show the analysis of a video (null: none). */
    load(clipId) {
        this.clipId = clipId;
        this.analysis = clipId ? Analysis.load(clipId) : null;
        this.selected = null;
        this.refresh();
    }

    /** Save and show the changes. */
    changed() {
        this.analysis.save(this.clipId);
        this.refresh();
    }

    /** Draw everything again. */
    refresh() {
        this.update(true);
    }

    get time() { return this.editor.player.time; }

    /** Seconds before / after from the settings, for types without their own. */
    defaults() {
        const s = this.app.settings;
        return {
            moment: { pre: s.analysisMomentPre, post: s.analysisMomentPost },
            phase: { pre: s.analysisPhasePre, post: s.analysisPhasePost }
        };
    }

    /** The team for new events: the picked one, if it still exists. */
    currentTeam() {
        return this.analysis.team(this.teamId) ? this.teamId : null;
    }

    /** Called on each change of the player (often while playing): only what changed. */
    update(force = false) {
        if (!this.analysis || !this.editor.player || !this.editor.main.classList.contains('studio')) return;
        if (force) this.refreshKeys();
        this.renderLanes();
        this.renderState();
    }

    refreshKeys() {
        this.lanesKey = '';
        this.stateKey = '';
    }

    // ── Timeline bars ──────────────────────────────────────────────────────

    /** Where video time `time` is on the bars: 0..100 (%), like the seek bar. */
    percent(time) {
        const total = this.editor.totalTime();
        return total ? (this.editor.shownAt(time) / total) * 100 : 0;
    }

    renderLanes() {
        const a = this.analysis;
        const duration = this.editor.player.duration;
        const key = JSON.stringify([this.editor.totalTime(), a.toJSON(), this.selectedId()]);
        if (key !== this.lanesKey) {
            this.lanesKey = key;
            this.lanes.innerHTML = '';
            a.groups.forEach(group => this.lanes.appendChild(this.renderLane(group, duration)));
            if (a.lineups.length) this.lanes.appendChild(this.renderChangesLane());
            this.playhead = document.createElement('div');
            this.playhead.className = 'analysis-playhead';
            this.lanes.appendChild(this.playhead);
        }
        this.playhead.style.left = `${this.percent(this.time)}%`;
    }

    renderLane(group, duration) {
        const lane = document.createElement('div');
        lane.className = 'analysis-lane';
        lane.dataset.group = group.id;
        lane.innerHTML = `<span class="analysis-lane-label"></span><div class="analysis-lane-track"></div>`;
        lane.querySelector('.analysis-lane-label').textContent = group.name;
        const track = lane.querySelector('.analysis-lane-track');
        const scenes = this.analysis.scenes(duration).filter(s => s.group.id === group.id);
        scenes.forEach(scene => {
            const mark = document.createElement('button');
            mark.type = 'button';
            mark.dataset.event = scene.event.id;
            mark.style.setProperty('--type-color', scene.type.color);
            mark.style.setProperty('--team-color', scene.team ? scene.team.color : 'transparent');
            mark.style.left = `${this.percent(scene.start)}%`;
            const who = scene.team ? ` · ${scene.team.name}` : '';
            if (group.kind === 'phase') {
                mark.className = 'analysis-phase';
                mark.style.width = `${this.percent(scene.end) - this.percent(scene.start)}%`;
                mark.textContent = scene.type.name;
                mark.title = `${scene.type.name}${who}: ${EditorUI.clock(scene.start)} to ${EditorUI.clock(scene.end)}`;
            } else {
                mark.className = 'analysis-moment';
                mark.title = `${scene.type.name}${who} at ${EditorUI.clock(scene.start)}`;
            }
            mark.classList.toggle('selected', this.selectedId() === scene.event.id);
            mark.addEventListener('click', () => this.select({ event: scene.event }));
            track.appendChild(mark);
        });
        // The end of a phase: a small stop line
        this.analysis.events.filter(e => e.typeId === Analysis.END && e.groupId === group.id).forEach(event => {
            const mark = document.createElement('button');
            mark.type = 'button';
            mark.className = 'analysis-end';
            mark.dataset.event = event.id;
            mark.style.left = `${this.percent(event.time)}%`;
            mark.title = `End of ${group.name} at ${EditorUI.clock(event.time)}`;
            mark.classList.toggle('selected', this.selectedId() === event.id);
            mark.addEventListener('click', () => this.select({ event }));
            track.appendChild(mark);
        });
        return lane;
    }

    /** A bar with a tick for each change of who is on the court. */
    renderChangesLane() {
        const lane = document.createElement('div');
        lane.className = 'analysis-lane analysis-changes';
        lane.innerHTML = `<span class="analysis-lane-label">On court</span><div class="analysis-lane-track"></div>`;
        const track = lane.querySelector('.analysis-lane-track');
        this.analysis.lineups.forEach(lineup => {
            const team = this.analysis.team(lineup.teamId);
            const mark = document.createElement('button');
            mark.type = 'button';
            mark.className = 'analysis-change';
            mark.style.left = `${this.percent(lineup.time)}%`;
            mark.style.setProperty('--team-color', team.color);
            mark.title = `${team.name} at ${EditorUI.clock(lineup.time)}: ${AnalysisUI.formatPlayers(lineup.players) || 'nobody'}`;
            mark.classList.toggle('selected', this.selected !== null && this.selected.lineup === lineup);
            mark.addEventListener('click', () => this.select({ lineup }));
            track.appendChild(mark);
        });
        return lane;
    }

    // ── Buttons, team, who is on the court ─────────────────────────────────

    renderState() {
        const a = this.analysis;
        const time = this.time;
        const phases = a.groups.map(g => a.phaseAt(g.id, time)?.id);
        const court = a.teams.map(t => a.onCourt(t.id, time));
        const key = JSON.stringify([a.setup(), this.currentTeam(), phases, court, this.selectedId(), this.selected && this.selected.lineup ? this.selected.lineup.time : null]);
        if (key === this.stateKey) return;
        this.stateKey = key;
        this.renderTeamPick();
        this.renderButtons(time);
        this.renderCourt(time);
        this.renderSelected();
    }

    renderTeamPick() {
        const a = this.analysis;
        this.teamPick.innerHTML = '';
        this.teamPick.classList.toggle('hidden', a.teams.length === 0);
        const label = document.createElement('span');
        label.className = 'analysis-label';
        label.textContent = 'Team:';
        this.teamPick.appendChild(label);
        [...a.teams, { id: null, name: 'None', color: 'transparent' }].forEach(team => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'choice-btn analysis-team-btn';
            button.dataset.team = team.id || '';
            button.style.setProperty('--team-color', team.color);
            button.textContent = team.name;
            button.classList.toggle('active', this.currentTeam() === team.id);
            button.addEventListener('click', () => {
                this.teamId = team.id;
                localStorage.setItem(AnalysisUI.TEAM_KEY, team.id || '');
                this.refresh();
            });
            this.teamPick.appendChild(button);
        });
    }

    renderButtons(time) {
        const a = this.analysis;
        this.buttons.innerHTML = '';
        let number = 0;
        a.groups.forEach(group => {
            const row = document.createElement('div');
            row.className = 'analysis-group';
            const name = document.createElement('span');
            name.className = 'analysis-label';
            name.textContent = `${group.name}:`;
            row.appendChild(name);
            // Only a phase bar has a phase going on now
            const current = group.kind === 'phase' ? a.phaseAt(group.id, time) : null;
            a.typesOf(group.id).forEach(type => {
                number++;
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'analysis-type-btn';
                button.dataset.type = type.id;
                button.style.setProperty('--type-color', type.color);
                button.innerHTML = number <= 9 ? `<kbd>${number}</kbd>` : '';
                button.append(type.name);
                button.title = `${type.name}: set now${number <= 9 ? ` (key ${number})` : ''}`;
                button.classList.toggle('active', current !== null && current.typeId === type.id);
                button.addEventListener('click', () => this.addEvent(type.id));
                row.appendChild(button);
            });
            if (group.kind === 'phase') {
                const end = document.createElement('button');
                end.type = 'button';
                end.className = 'analysis-type-btn analysis-end-btn';
                end.dataset.endGroup = group.id;
                end.title = `End the ${group.name.toLowerCase()} phase now`;
                end.innerHTML = '<span class="material-icons">stop</span>End';
                end.disabled = current === null;
                end.addEventListener('click', () => this.endPhase(group.id));
                row.appendChild(end);
            }
            this.buttons.appendChild(row);
        });
    }

    renderCourt(time) {
        const a = this.analysis;
        this.court.innerHTML = '';
        a.teams.forEach(team => {
            const on = a.onCourt(team.id, time);
            const row = document.createElement('div');
            row.className = 'analysis-team-court';
            row.dataset.team = team.id;
            row.style.setProperty('--team-color', team.color);
            const name = document.createElement('span');
            name.className = 'analysis-label';
            name.textContent = `${team.name} on court (${on.length}):`;
            row.appendChild(name);
            team.players.forEach(player => {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'analysis-player';
                chip.dataset.player = player;
                chip.textContent = player;
                chip.classList.toggle('on', on.includes(player));
                chip.title = on.includes(player) ? `#${player}: off the court from now` : `#${player}: on the court from now`;
                chip.addEventListener('click', () => this.togglePlayer(team.id, player));
                row.appendChild(chip);
            });
            this.court.appendChild(row);
        });
    }

    // ── Changes ────────────────────────────────────────────────────────────

    addEvent(typeId) {
        const a = this.analysis;
        const type = a.type(typeId);
        const group = a.group(type.groupId);
        const current = a.phaseAt(group.id, this.time);
        // The same phase for the same team goes on: nothing to add
        if (group.kind === 'phase' && current && current.typeId === typeId && current.teamId === this.currentTeam()) {
            this.app.showToast(`Already ${type.name}`);
            return;
        }
        const event = a.addEvent(typeId, this.currentTeam(), this.time);
        this.selected = { event };
        this.changed();
    }

    endPhase(groupId) {
        const event = this.analysis.endPhase(groupId, this.time);
        this.selected = { event };
        this.changed();
    }

    togglePlayer(teamId, player) {
        const on = this.analysis.onCourt(teamId, this.time);
        const next = on.includes(player) ? on.filter(p => p !== player) : [...on, player];
        this.analysis.setOnCourt(teamId, this.time, next);
        this.selected = null;
        this.changed();
    }

    /** 1-9: the event types in order. True if the key was used. */
    handleKey(e) {
        if (!/^[1-9]$/.test(e.key) || !this.analysis) return false;
        const type = this.analysis.groups.flatMap(g => this.analysis.typesOf(g.id))[Number(e.key) - 1];
        if (!type) return false;
        this.addEvent(type.id);
        return true;
    }

    // ── The selected event or change ───────────────────────────────────────

    selectedId() {
        return this.selected && this.selected.event ? this.selected.event.id : null;
    }

    /** Select an event or a change, and go there. */
    select(selected) {
        this.selected = selected;
        const time = selected.event ? selected.event.time : selected.lineup.time;
        this.editor.seek(time);
        this.refresh();
    }

    renderSelected() {
        const row = this.selectedRow;
        row.innerHTML = '';
        const sel = this.selected;
        // Gone, e.g. after an undo or a new setup
        if (sel && sel.event && !this.analysis.events.includes(sel.event)) this.selected = null;
        if (sel && sel.lineup && !this.analysis.lineups.includes(sel.lineup)) this.selected = null;
        row.classList.toggle('hidden', !this.selected);
        if (!this.selected) return;
        const a = this.analysis;

        if (this.selected.lineup) {
            const lineup = this.selected.lineup;
            const team = a.team(lineup.teamId);
            const text = document.createElement('span');
            text.textContent = `${team.name} on court from ${EditorUI.clock(lineup.time)}: ${AnalysisUI.formatPlayers(lineup.players) || 'nobody'}`;
            row.appendChild(text);
            row.appendChild(this.smallButton('delete', 'Delete', 'analysis-delete', () => {
                a.removeLineup(lineup.teamId, lineup.time);
                this.selected = null;
                this.changed();
            }));
            return;
        }

        const event = this.selected.event;
        const group = a.groupOf(event);
        const label = document.createElement('span');
        label.className = 'analysis-selected-time';
        label.textContent = EditorUI.clock(event.time);
        row.appendChild(label);
        if (event.typeId === Analysis.END) {
            const text = document.createElement('span');
            text.textContent = `End of ${group.name}`;
            row.appendChild(text);
        } else {
            const type = document.createElement('select');
            type.className = 'analysis-select-type';
            type.title = 'Event type';
            a.typesOf(group.id).forEach(t => type.add(new Option(t.name, t.id, false, t.id === event.typeId)));
            type.addEventListener('change', () => {
                a.updateEvent(event.id, { typeId: type.value });
                this.changed();
            });
            row.appendChild(type);
            const team = document.createElement('select');
            team.className = 'analysis-select-team';
            team.title = 'Team';
            [...a.teams, { id: '', name: 'No team' }].forEach(t => team.add(new Option(t.name, t.id, false, (event.teamId || '') === t.id)));
            team.addEventListener('change', () => {
                a.updateEvent(event.id, { teamId: team.value });
                this.changed();
            });
            row.appendChild(team);
        }
        row.appendChild(this.smallButton('my_location', 'Move here', 'analysis-move', () => {
            a.updateEvent(event.id, { time: this.time });
            this.changed();
        }));
        row.appendChild(this.smallButton('delete', 'Delete', 'analysis-delete', () => {
            a.removeEvent(event.id);
            this.selected = null;
            this.changed();
        }));
    }

    smallButton(icon, text, className, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `btn btn-secondary btn-small ${className}`;
        button.innerHTML = `<span class="material-icons">${icon}</span>`;
        button.append(text);
        button.addEventListener('click', onClick);
        return button;
    }

    /** ['1','2','3','5'] -> "1-3, 5" */
    static formatPlayers(players) {
        const parts = [];
        let i = 0;
        while (i < players.length) {
            let j = i;
            while (j + 1 < players.length && /^\d+$/.test(players[j]) && Number(players[j + 1]) === Number(players[j]) + 1) j++;
            parts.push(j - i >= 2 ? `${players[i]}-${players[j]}` : players.slice(i, j + 1).join(', '));
            i = j + 1;
        }
        return parts.join(', ');
    }

    // ── Setup dialog ───────────────────────────────────────────────────────

    openSetup() {
        this.editor.pause();
        this.setup = JSON.parse(JSON.stringify(this.analysis.setup()));
        this.renderSetup();
        this.setupDialog.classList.add('active');
    }

    closeSetup() {
        this.setupDialog.classList.remove('active');
        this.setup = null;
    }

    renderSetup() {
        const s = this.setup;
        const box = this.setupContent;
        box.innerHTML = `
            <h3 class="analysis-setup-title">Teams</h3>
            <div class="analysis-setup-teams"></div>
            <button type="button" class="btn btn-secondary btn-small analysis-add-team"><span class="material-icons">add</span>Team</button>
            <h3 class="analysis-setup-title">Bars and event types</h3>
            <small class="form-hint">A phase bar has one phase at a time: it lasts until the next one. An event bar has single moments. Before / after: seconds for the export; empty: the default from Settings → Editor.</small>
            <div class="analysis-setup-groups"></div>
            <button type="button" class="btn btn-secondary btn-small analysis-add-group"><span class="material-icons">add</span>Bar</button>`;

        const teams = box.querySelector('.analysis-setup-teams');
        s.teams.forEach((team, i) => {
            const row = document.createElement('div');
            row.className = 'analysis-setup-row analysis-setup-team';
            row.innerHTML = `
                <input type="color" title="Color">
                <input type="text" class="analysis-name" placeholder="Name" title="Name">
                <input type="text" class="analysis-players" placeholder="Numbers, e.g. 1-14, 20" title="Player numbers">
                <button type="button" class="icon-button analysis-remove" title="Remove this team"><span class="material-icons">delete</span></button>`;
            this.bindInput(row.querySelector('[type=color]'), team.color, v => { team.color = v; });
            this.bindInput(row.querySelector('.analysis-name'), team.name, v => { team.name = v; });
            this.bindInput(row.querySelector('.analysis-players'), AnalysisUI.formatPlayers(team.players), v => { team.players = Analysis.parsePlayers(v); });
            row.querySelector('.analysis-remove').addEventListener('click', () => {
                s.teams.splice(i, 1);
                this.renderSetup();
            });
            teams.appendChild(row);
        });
        box.querySelector('.analysis-add-team').addEventListener('click', () => {
            s.teams.push({ id: Analysis.newId('team'), name: `Team ${s.teams.length + 1}`, color: '#94a3b8', players: Analysis.range(1, 14) });
            this.renderSetup();
        });

        const groups = box.querySelector('.analysis-setup-groups');
        s.groups.forEach((group, gi) => {
            const card = document.createElement('div');
            card.className = 'analysis-setup-group';
            card.innerHTML = `
                <div class="analysis-setup-row">
                    <input type="text" class="analysis-name" placeholder="Bar name" title="Bar name">
                    <select class="analysis-kind" title="Kind">
                        <option value="phase">Phases: one at a time</option>
                        <option value="moment">Events: single moments</option>
                    </select>
                    <button type="button" class="icon-button analysis-remove" title="Remove this bar and its types"><span class="material-icons">delete</span></button>
                </div>
                <div class="analysis-setup-types"></div>
                <button type="button" class="btn btn-secondary btn-small analysis-add-type"><span class="material-icons">add</span>Event type</button>`;
            this.bindInput(card.querySelector('.analysis-name'), group.name, v => { group.name = v; });
            this.bindInput(card.querySelector('.analysis-kind'), group.kind, v => { group.kind = v; });
            card.querySelector('.analysis-setup-row .analysis-remove').addEventListener('click', () => {
                s.groups.splice(gi, 1);
                s.types = s.types.filter(t => t.groupId !== group.id);
                this.renderSetup();
            });
            const types = card.querySelector('.analysis-setup-types');
            s.types.filter(t => t.groupId === group.id).forEach(type => {
                const row = document.createElement('div');
                row.className = 'analysis-setup-row analysis-setup-type';
                row.innerHTML = `
                    <input type="color" title="Color">
                    <input type="text" class="analysis-name" placeholder="Name" title="Name">
                    <label>Before <input type="number" class="analysis-pre" min="0" max="300" step="1" placeholder="Default"></label>
                    <label>After <input type="number" class="analysis-post" min="0" max="300" step="1" placeholder="Default"></label>
                    <button type="button" class="icon-button analysis-remove" title="Remove this event type"><span class="material-icons">delete</span></button>`;
                this.bindInput(row.querySelector('[type=color]'), type.color, v => { type.color = v; });
                this.bindInput(row.querySelector('.analysis-name'), type.name, v => { type.name = v; });
                this.bindInput(row.querySelector('.analysis-pre'), type.pre ?? '', v => { type.pre = Analysis.seconds(v); });
                this.bindInput(row.querySelector('.analysis-post'), type.post ?? '', v => { type.post = Analysis.seconds(v); });
                row.querySelector('.analysis-remove').addEventListener('click', () => {
                    s.types.splice(s.types.indexOf(type), 1);
                    this.renderSetup();
                });
                types.appendChild(row);
            });
            card.querySelector('.analysis-add-type').addEventListener('click', () => {
                s.types.push({ id: Analysis.newId('type'), groupId: group.id, name: 'New event', color: '#94a3b8', pre: null, post: null });
                this.renderSetup();
            });
            groups.appendChild(card);
        });
        box.querySelector('.analysis-add-group').addEventListener('click', () => {
            s.groups.push({ id: Analysis.newId('group'), name: 'New bar', kind: 'moment' });
            this.renderSetup();
        });
    }

    /** Fill an input and copy each change into the setup. */
    bindInput(input, value, set) {
        input.value = value;
        input.addEventListener('input', () => set(input.value));
        input.addEventListener('change', () => set(input.value));
    }

    async saveSetup() {
        const a = this.analysis;
        const next = new Analysis({ ...this.setup, events: a.events, lineups: a.lineups, filter: a.filter });
        const lost = (a.events.length - next.events.length) + (a.lineups.length - next.lineups.length);
        if (lost > 0 && !(await Modal.confirm(`${lost} event${lost === 1 ? '' : 's'} or court change${lost === 1 ? '' : 's'} use a removed team, bar or type. Remove them?`, { ok: 'Remove', danger: true }))) return;
        this.analysis = next;
        this.selected = null;
        this.closeSetup();
        this.changed();
        this.app.showToast('Setup saved');
    }

    // ── Filter & Export ────────────────────────────────────────────────────

    openFilter() {
        this.editor.pause();
        this.renderFilter();
        this.setMode(this.mode);
        this.filterDialog.classList.add('active');
    }

    closeFilter() {
        this.filterDialog.classList.remove('active');
    }

    setMode(mode) {
        this.mode = mode;
        localStorage.setItem(AnalysisUI.MODE_KEY, mode);
        document.querySelectorAll('#analysisExportMode .choice-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        document.getElementById('analysisExportHint').textContent = {
            fast: 'Cut without encoding again: quick, full quality. For WebM and the app\'s own MP4 recordings. Other videos are recorded instead (takes as long as the scenes).',
            recorded: 'Each scene is played and recorded: takes as long as all scenes together. Works for every video.',
            zip: 'A ZIP file with one video per scene. Quick where the video can be cut.'
        }[mode];
    }

    /** The filter changed: save it, show the matching scenes. */
    filterChanged(structure = false) {
        this.analysis.save(this.clipId);
        if (structure) this.renderFilter();
        else this.renderResults();
    }

    renderFilter() {
        this.filterTree.innerHTML = '';
        this.filterTree.appendChild(this.renderNode(this.analysis.filter, null));
        this.renderResults();
    }

    renderNode(node, parent) {
        return node.items ? this.renderGroupNode(node, parent) : this.renderCondition(node, parent);
    }

    renderGroupNode(node, parent) {
        const box = document.createElement('div');
        box.className = 'analysis-fgroup';
        box.classList.toggle('not', Boolean(node.not));
        const head = document.createElement('div');
        head.className = 'analysis-fhead';
        head.appendChild(this.notButton(node));
        const op = document.createElement('select');
        op.className = 'analysis-op';
        op.title = 'How the rows combine';
        [['all', 'ALL of these (AND)'], ['any', 'ANY of these (OR)'], ['one', 'EXACTLY ONE of these (XOR)']]
            .forEach(([value, text]) => op.add(new Option(text, value, false, node.op === value)));
        op.addEventListener('change', () => {
            node.op = op.value;
            this.filterChanged();
        });
        head.appendChild(op);
        if (parent) head.appendChild(this.removeButton(node, parent, 'Remove this group'));
        box.appendChild(head);

        const items = document.createElement('div');
        items.className = 'analysis-fitems';
        node.items.forEach(item => items.appendChild(this.renderNode(item, node)));
        box.appendChild(items);

        const add = document.createElement('div');
        add.className = 'analysis-fadd';
        add.appendChild(this.smallButton('add', 'Condition', 'analysis-add-condition', () => {
            node.items.push(this.newCondition());
            this.filterChanged(true);
        }));
        add.appendChild(this.smallButton('playlist_add', 'Group', 'analysis-add-fgroup', () => {
            node.items.push({ op: 'any', not: false, items: [this.newCondition()] });
            this.filterChanged(true);
        }));
        box.appendChild(add);
        return box;
    }

    newCondition() {
        const type = this.analysis.types[0];
        return type ? { field: 'type', value: type.id, not: false } : { field: 'team', value: '', not: false };
    }

    renderCondition(node, parent) {
        const a = this.analysis;
        const row = document.createElement('div');
        row.className = 'analysis-fcond';
        row.classList.toggle('not', Boolean(node.not));
        row.appendChild(this.notButton(node));
        const field = document.createElement('select');
        field.className = 'analysis-field';
        [['type', 'Event type is'], ['group', 'Event is in bar'], ['team', 'Team of the event is'], ['player', 'Player on court']]
            .forEach(([value, text]) => field.add(new Option(text, value, false, node.field === value)));
        field.addEventListener('change', () => {
            node.field = field.value;
            node.value = { type: a.types[0]?.id, group: a.groups[0]?.id, team: a.teams[0]?.id, player: a.teams[0]?.players[0] }[field.value] || '';
            node.team = field.value === 'player' ? a.teams[0]?.id : undefined;
            this.filterChanged(true);
        });
        row.appendChild(field);

        const value = document.createElement('select');
        value.className = 'analysis-value';
        if (node.field === 'type') {
            a.groups.forEach(group => {
                const optgroup = document.createElement('optgroup');
                optgroup.label = group.name;
                a.typesOf(group.id).forEach(t => optgroup.appendChild(new Option(t.name, t.id, false, t.id === node.value)));
                value.appendChild(optgroup);
            });
        } else if (node.field === 'group') {
            a.groups.forEach(g => value.add(new Option(g.name, g.id, false, g.id === node.value)));
        } else if (node.field === 'team') {
            [...a.teams, { id: '', name: 'No team' }].forEach(t => value.add(new Option(t.name, t.id, false, t.id === (node.value || ''))));
        } else {
            const team = document.createElement('select');
            team.className = 'analysis-value-team';
            a.teams.forEach(t => team.add(new Option(t.name, t.id, false, t.id === node.team)));
            team.addEventListener('change', () => {
                node.team = team.value;
                node.value = a.team(team.value).players[0] || '';
                this.filterChanged(true);
            });
            row.appendChild(team);
            (a.team(node.team)?.players || []).forEach(p => value.add(new Option(`#${p}`, p, false, p === node.value)));
        }
        value.addEventListener('change', () => {
            node.value = value.value;
            this.filterChanged();
        });
        row.appendChild(value);
        row.appendChild(this.removeButton(node, parent, 'Remove this condition'));
        return row;
    }

    notButton(node) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'analysis-not';
        button.textContent = 'NOT';
        button.title = 'Turn this around: true becomes false';
        button.classList.toggle('active', Boolean(node.not));
        button.addEventListener('click', () => {
            node.not = !node.not;
            this.filterChanged(true);
        });
        return button;
    }

    removeButton(node, parent, title) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'icon-button analysis-fremove';
        button.title = title;
        button.innerHTML = '<span class="material-icons">close</span>';
        button.addEventListener('click', () => {
            parent.items.splice(parent.items.indexOf(node), 1);
            this.filterChanged(true);
        });
        return button;
    }

    /** The scenes that match the filter, and their time ranges. */
    matching() {
        const scenes = this.analysis.scenes(this.editor.player.duration, this.defaults())
            .filter(scene => Analysis.matches(this.analysis.filter, scene));
        return { scenes, ranges: Analysis.ranges(scenes) };
    }

    renderResults() {
        const { scenes, ranges } = this.matching();
        const total = ranges.reduce((sum, r) => sum + r.to - r.from, 0);
        document.getElementById('analysisResultsSummary').textContent =
            `${scenes.length} event${scenes.length === 1 ? '' : 's'} match · ${ranges.length} scene${ranges.length === 1 ? '' : 's'} to export · ${EditorUI.clock(total)} in all`;
        const list = document.getElementById('analysisResultsList');
        list.innerHTML = '';
        scenes.slice(0, AnalysisUI.MAX_RESULTS).forEach(scene => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'analysis-result';
            row.style.setProperty('--type-color', scene.type.color);
            const span = scene.group.kind === 'phase' ? ` (${Math.round(scene.end - scene.start)} s)` : '';
            row.textContent = `${EditorUI.clock(scene.start)}  ${scene.type.name}${scene.team ? ` · ${scene.team.name}` : ''}${span}`;
            row.title = 'Go there';
            row.addEventListener('click', () => {
                this.closeFilter();
                this.select({ event: scene.event });
            });
            list.appendChild(row);
        });
        document.getElementById('analysisExportBtn').disabled = ranges.length === 0;
    }

    async exportScenes() {
        const { ranges } = this.matching();
        this.closeFilter();
        const overlay = document.getElementById('editorExportOverlay');
        const progress = document.getElementById('editorExportProgress');
        progress.textContent = '0%';
        overlay.classList.remove('hidden');
        let cancelled = false;
        this.editor.exporter = { cancel: () => { cancelled = true; } };
        try {
            const clip = await this.app.cacheManager.getClip(this.clipId);
            const result = await AnalysisExport.run(clip, ranges, this.mode, {
                onProgress: (part) => { progress.textContent = `${Math.round(part * 100)}%`; },
                cancelled: () => cancelled
            });
            if (result) {
                const name = `${this.editor.item.filename}-scenes.${result.extension}`;
                AnalysisUI.download(result.blob, name);
                this.app.showToast(`Exported ${name}`);
            }
        } catch (error) {
            console.error('Scene export failed:', error);
            this.app.showToast(`Export failed: ${error.message}`);
        } finally {
            overlay.classList.add('hidden');
            this.editor.exporter = null;
        }
    }

    // ── File ───────────────────────────────────────────────────────────────

    static download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }

    saveFile() {
        const item = this.editor.item;
        const data = this.analysis.toFile({ filename: item.filename, duration: this.editor.player.duration });
        const name = `${item.filename}.analysis.json`;
        AnalysisUI.download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
        this.app.showToast(`Saved ${name}`);
    }

    async loadFile(file) {
        let loaded;
        try {
            loaded = Analysis.fromFile(await file.text());
        } catch (error) {
            await Modal.alert(error.message, { title: 'Load file' });
            return;
        }
        const filename = this.editor.item.filename;
        const other = loaded.video && loaded.video.filename && loaded.video.filename !== filename;
        const questions = [];
        if (other) questions.push(`This analysis is for "${loaded.video.filename}".`);
        if (!this.analysis.isEmpty()) questions.push('It replaces the events of this video.');
        if (questions.length && !(await Modal.confirm(`${questions.join(' ')} Load it into "${filename}"?`, { ok: 'Load', title: 'Load file' }))) return;
        this.analysis = loaded.analysis;
        this.selected = null;
        this.changed();
        this.app.showToast(`Loaded ${file.name}`);
    }
}
