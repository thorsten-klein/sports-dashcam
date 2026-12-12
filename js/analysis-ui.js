/**
 * AnalysisUI - the Studio: events on a timeline, under the Editor's video.
 *
 * Made for a coach: mark while the video plays, by keyboard or touch.
 * - One bar per group (e.g. Phases, Events) under the seek bar.
 * - A button and a key for each event type, for the picked team.
 *   Types with "ask who" open the player picker at once (scorer, fouler).
 * - Who is on the court, per team: substitution (S) and lineup (C) in a
 *   small picker. The time is taken when the key is pressed.
 * - Undo / redo, notes, involved players, move, delete.
 * - Filter & Export: scenes by events and players (AND / OR / XOR / NOT),
 *   saved filters, one file or one per player, play them in a row.
 * - Stats, save to / load from a file, join the parts of a match.
 *
 * The data: Analysis (js/analysis.js), one per video (clip ID).
 */
class AnalysisUI {
    static EXPORT_KEY = 'sportsDashcam_analysisExport';
    static MAX_RESULTS = 200; // rows in the result list
    static MAX_UNDO = 200;
    static PART_GAP_MS = 5000; // parts of a match: at most this far apart
    static HOLD_MS = 500; // a button held this long: the other team
    static MAX_ZOOM = 32; // the bars: at most 32 times as wide
    static LOOK_MS = 1500; // scrolled by hand while playing: the view stays this long
    static EDGE_PX = 24;
    static PANEL_KEY = 'sportsDashcam_analysisPanelWidth';
    static PANEL_MIN = 240; // px: the panel at least this wide
    static VIDEO_MIN = 400; // px: the video side keeps at least this // dragging the playhead this near the edge: the bars scroll
    /** Keys with a fixed meaning in the Studio: not for event types. */
    // A key that stays as it is: "=" is "+" too (no Shift needed)
    static FIXED = ['='];
    // The Studio's own keys: [id, default key, what it does]. Changed in the keys dialog.
    static COMMANDS = [
        ['play', ' ', 'Play / pause'],
        ['frameBack', ',', 'One frame back'],
        ['frameForward', '.', 'One frame forward'],
        ['faster', '+', 'Speed 0.1× faster (up to 3×)'],
        ['slower', '-', 'Speed 0.1× slower (down to 0.5×)'],
        ['help', '?', 'All keys (this list)'],
        ['change', 's', 'Change: players out and in'],
        ['lineup', 'c', 'Lineup from now (with Shift: from the start)'],
        ['involved', 'p', 'Players involved in the selected event'],
        ['note', 'n', 'Note on the selected event'],
        ['move', 'm', 'Adjust time: move the selected event to the marker'],
        ['jump', 'j', 'Jump to: events, phases, freeze moments'],
        ['zoom', 'z', 'Zoom the bars in (with Shift: out). Also Ctrl + mouse wheel.'],
        ['filter', 'e', 'Filter & Export'],
        ['playlist', 'l', 'Play the scenes of the filter'],
        ['stats', 'i', 'Stats'],
        ['setup', 'g', 'Setup: teams, players, types, keys']
    ];
    static KEYS_KEY = 'sportsDashcam_analysisKeys';
    // Buttons that show a Studio key in their title, e.g. "Stats (I)"
    static KEY_TITLES = { analysisFilterBtn: 'filter', analysisPlayBtn: 'playlist', analysisStatsBtn: 'stats', analysisSetupBtn: 'setup', analysisZoomIn: 'zoom' };

    constructor(editor) {
        this.editor = editor;
        this.app = editor.app;
        this.analysis = null;
        this.clipId = null;
        this.selected = null; // { eventId } or { teamId, time } (a lineup change)
        this.undoStack = []; // earlier states of the analysis
        this.redoStack = [];
        // One history for events and drawings: which kind each step was
        this.order = [];
        this.redoOrder = [];
        this.playlist = null;
        this.parts = [];
        this.lanesKey = '';
        this.stateKey = '';
        this.setup = null; // the copy the setup dialog edits
        this.jumpTab = 'all'; // Jump to: 'all', 'event', 'phase' or 'freeze'
        this.jumpTypes = new Set(); // Jump to: the types picked (none: all), the same in each tab
        this.jumpWho = null; // Jump to: { players, where: 'involved' or 'court', match: 'one' or 'all' }, null: no player filter
        this.zoom = 1; // the bars: 1 = the whole video
        this.followAt = null; // where the playhead was last: follow it when it moves
        this.lookUntil = 0; // performance.now() until which the view does not follow
    }

    init() {
        const $ = (id) => document.getElementById(id);
        this.lanes = $('analysisLanesContent');
        this.lanesScroll = $('analysisLanesScroll');
        // Zoom: buttons, Z / Shift+Z, Ctrl + wheel (also a pinch on a trackpad)
        $('analysisZoomIn').addEventListener('click', () => this.setZoom(this.zoom * 2));
        $('analysisZoomOut').addEventListener('click', () => this.setZoom(this.zoom / 2));
        this.lanesScroll.addEventListener('wheel', (e) => {
            if (!e.ctrlKey) {
                // Zoomed in: the wheel scrolls the bars sideways (not the page)
                if (this.zoom === 1) return;
                e.preventDefault();
                this.lanesScroll.scrollLeft += e.deltaX || e.deltaY;
                this.lookUntil = performance.now() + AnalysisUI.LOOK_MS; // playing: stay here a moment
                return;
            }
            e.preventDefault();
            const box = this.lanesScroll.getBoundingClientRect();
            this.setZoom(e.deltaY < 0 ? this.zoom * 2 : this.zoom / 2, e.clientX - box.left);
        }, { passive: false });
        // The bar names stay at the left while the bars scroll
        this.lanesScroll.addEventListener('scroll', () => this.keepLabels());
        this.watchPlayhead();
        this.watchPanelWidth();
        AnalysisUI.showKeys();
        this.buttons = $('analysisButtons');
        this.court = $('analysisCourt');
        this.selectedRow = $('analysisSelected');
        this.badge = $('analysisPlaylistBadge');
        this.speedValue = $('analysisSpeedValue');
        this.joinBtn = $('analysisJoinBtn');
        this.jumpBox = $('analysisJump');
        this.jumpTabs = $('analysisJumpTabs');
        this.jumpFilters = $('analysisJumpFilters');
        this.jumpTabs.querySelectorAll('[data-tab]').forEach(tab => {
            tab.addEventListener('click', () => {
                this.jumpTab = tab.dataset.tab;
                this.renderJump();
            });
        });
        // A drawing changed: a step in the one history of the Studio
        this.editor.drawing.onStep = () => this.step('drawing');
        this.picker = new AnalysisPicker();

        document.querySelectorAll('.analysis-time-tools [data-jump]').forEach(button => {
            button.addEventListener('click', () => this.jump(Number(button.dataset.jump)));
        });
        $('analysisSlower').addEventListener('click', () => this.changeSpeed(-0.1));
        $('analysisFaster').addEventListener('click', () => this.changeSpeed(0.1));
        $('analysisHelpBtn').addEventListener('click', () => this.openHelp());
        $('analysisFilterBtn').addEventListener('click', () => this.openFilter());
        $('analysisPlayBtn').addEventListener('click', () => this.togglePlaylist());
        $('analysisStatsBtn').addEventListener('click', () => this.openStats());
        $('analysisSetupBtn').addEventListener('click', () => this.openSetup());
        $('analysisSaveBtn').addEventListener('click', () => this.saveFile());
        this.joinBtn.addEventListener('click', () => this.joinParts());
        this.loadInput = $('analysisLoadInput');
        $('analysisLoadBtn').addEventListener('click', () => this.loadInput.click());
        this.loadInput.addEventListener('change', async () => {
            const [file] = this.loadInput.files; // "change": a file was picked
            this.loadInput.value = '';
            await this.loadFile(file);
        });

        // Setup dialog
        this.setupDialog = $('analysisSetupDialog');
        this.setupContent = $('analysisSetupContent');
        $('analysisSetupClose').addEventListener('click', () => this.closeDialog(this.setupDialog));
        $('analysisSetupCancel').addEventListener('click', () => this.closeDialog(this.setupDialog));
        $('analysisSetupSave').addEventListener('click', () => this.saveSetup());
        $('analysisSetupFutsal').addEventListener('click', () => {
            this.setup = Analysis.futsal();
            this.renderSetup();
        });

        // Filter dialog
        this.filterDialog = $('analysisFilterDialog');
        this.filterTree = $('analysisFilterTree');
        this.savedFilters = $('analysisSavedFilters');
        $('analysisFilterClose').addEventListener('click', () => this.closeDialog(this.filterDialog));
        $('analysisFilterCancel').addEventListener('click', () => this.closeDialog(this.filterDialog));
        $('analysisFilterPlay').addEventListener('click', () => {
            this.closeDialog(this.filterDialog);
            this.startPlaylist();
        });
        $('analysisExportBtn').addEventListener('click', () => this.exportScenes());
        $('analysisSaveFilter').addEventListener('click', () => this.saveFilter());
        $('analysisDeleteFilter').addEventListener('click', () => this.deleteFilter());
        $('analysisClearFilter').addEventListener('click', () => {
            this.analysis.filter = Analysis.emptyFilter();
            this.filterChanged(true);
        });
        this.savedFilters.addEventListener('change', () => this.useFilter(this.savedFilters.value));
        let saved = {};
        try {
            saved = JSON.parse(localStorage.getItem(AnalysisUI.EXPORT_KEY)) || {};
        } catch (error) {
            // Defaults
        }
        this.exportOptions = { mode: 'fast', for: 'all', basis: 'involved', ...saved };
        document.querySelectorAll('#analysisExportMode .choice-btn').forEach(button => {
            button.addEventListener('click', () => this.setExport({ mode: button.dataset.mode }));
        });
        document.querySelectorAll('#analysisExportFor .choice-btn').forEach(button => {
            button.addEventListener('click', () => this.setExport({ for: button.dataset.for }));
        });
        $('analysisExportTeam').addEventListener('change', (e) => this.setExport({ team: e.target.value }));
        $('analysisExportBasis').addEventListener('change', (e) => this.setExport({ basis: e.target.value }));

        // Stats and help
        this.statsDialog = $('analysisStatsDialog');
        $('analysisStatsClose').addEventListener('click', () => this.closeDialog(this.statsDialog));
        $('analysisStatsCsv').addEventListener('click', () => this.saveCsv());
        this.helpDialog = $('analysisHelpDialog');
        $('analysisHelpClose').addEventListener('click', () => this.closeDialog(this.helpDialog));

        // A click beside a dialog or Escape closes it
        const dialogs = [this.setupDialog, this.filterDialog, this.statsDialog, this.helpDialog];
        dialogs.forEach(dialog => {
            dialog.addEventListener('click', (e) => { if (e.target === dialog) this.closeDialog(dialog); });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') dialogs.forEach(dialog => this.closeDialog(dialog));
        });
    }

    closeDialog(dialog) {
        dialog.classList.remove('active');
    }

    /** Show the analysis of a video (null: none). */
    load(clipId) {
        this.stopPlaylist();
        this.clipId = clipId;
        this.analysis = clipId ? Analysis.load(clipId) : null;
        this.jumpTypes.clear();
        this.jumpWho = null;
        this.selected = null;
        this.undoStack = [];
        this.redoStack = [];
        this.order = [];
        this.redoOrder = [];
        this.parts = [];
        this.joinBtn.classList.add('hidden');
        if (clipId) this.findParts(clipId);
        this.refresh();
    }

    /** Save and show the changes. */
    changed() {
        this.analysis.save(this.clipId);
        this.refresh();
    }

    /** A new step in the history: 'events' or 'drawing'. Nothing to redo then. */
    step(kind) {
        this.order.push(kind);
        this.redoOrder = [];
        this.update();
    }

    /** Change the analysis: `fn` changes it; undo can go back. Returns what fn returns. */
    change(fn) {
        this.undoStack.push(JSON.stringify(this.analysis.toJSON()));
        if (this.undoStack.length > AnalysisUI.MAX_UNDO) this.undoStack.shift();
        this.redoStack = [];
        const result = fn(this.analysis);
        this.step('events');
        this.changed();
        return result;
    }

    /** Undo the last step, an event or a drawing (the Studio has one Undo). */
    undo() {
        this.travel(this.order, this.redoOrder, true);
    }

    redo() {
        this.travel(this.redoOrder, this.order, false);
    }

    travel(from, to, back) {
        const drawing = this.editor.drawing;
        // A step that cannot go (e.g. undone in the Editor tab meanwhile): skip it
        const can = (kind) => (kind === 'drawing'
            ? (back ? drawing.undoStack : drawing.redoStack)
            : (back ? this.undoStack : this.redoStack)).length > 0;
        let kind = from.pop();
        while (kind && !can(kind)) kind = from.pop();
        if (!kind) {
            this.app.showToast(back ? 'Nothing to undo' : 'Nothing to redo');
            return;
        }
        to.push(kind);
        if (kind === 'drawing') {
            if (back) drawing.undo();
            else drawing.redo();
            this.refresh();
        } else {
            const [older, newer] = back ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack];
            newer.push(JSON.stringify(this.analysis.toJSON()));
            this.analysis = new Analysis(JSON.parse(older.pop()));
            this.changed();
        }
        this.app.showToast(back ? 'Undone' : 'Redone');
    }

    /** Draw everything again. */
    refresh() {
        this.lanesKey = '';
        this.stateKey = '';
        this.update();
    }

    get time() { return this.editor.player.time; }

    /**
     * The time for a new mark. While playing, the key comes a little after
     * the moment (reaction time): that much earlier. Paused: this frame.
     */
    get markTime() {
        const player = this.editor.player;
        return player.playing ? Math.max(0, player.time - this.app.settings.analysisReaction) : player.time;
    }

    get studio() { return this.editor.main.classList.contains('studio'); }

    /** Seconds before / after from the settings, for types without their own. */
    defaults() {
        const s = this.app.settings;
        return {
            moment: { pre: s.analysisMomentPre, post: s.analysisMomentPost },
            phase: { pre: s.analysisPhasePre, post: s.analysisPhasePost }
        };
    }

    /**
     * The team for new events: the first team (your own, first in Setup).
     * Shift + key or holding a button: the other team.
     */
    currentTeam() {
        return this.analysis.teams.length ? this.analysis.teams[0].id : null;
    }

    /** Called on each change of the player (often while playing): only what changed. */
    update() {
        if (!this.analysis || !this.editor.player || !this.studio) return;
        this.watchPlaylist();
        this.renderLanes();
        this.renderState();
        this.showMove();
    }

    // ── Playing ────────────────────────────────────────────────────────────

    /** Jump `seconds` (playing goes on). */
    jump(seconds) {
        const player = this.editor.player;
        this.editor.seek(Math.min(player.duration, Math.max(0, player.time + seconds)), true);
    }

    /** Speed in 0.1 steps, 0.5x to 3x. */
    changeSpeed(step) {
        const speed = Math.round((Number(this.editor.speed.value) + step) * 10) / 10;
        this.editor.setSpeed(Math.min(3, Math.max(0.5, speed)));
    }

    // ── Timeline bars ──────────────────────────────────────────────────────

    /** Where video time `time` is on the bars: 0..100 (%), like the seek bar. */
    percent(time) {
        return (this.editor.shownAt(time) / this.editor.totalTime()) * 100;
    }

    /**
     * Where the playhead is, in %: the time of the seek bar. It runs on
     * smoothly, also while a freeze moment stands still.
     */
    headPercent() {
        return (Number(this.editor.seekBar.value) / this.editor.totalTime()) * 100;
    }

    renderLanes() {
        const a = this.analysis;
        const key = JSON.stringify([this.editor.totalTime(), a.toJSON(), this.selected]);
        if (key !== this.lanesKey) {
            this.lanesKey = key;
            this.lanes.innerHTML = '';
            const scenes = a.scenes(this.editor.player.duration);
            a.groups.forEach(group => this.lanes.appendChild(this.renderLane(group, scenes)));
            if (a.lineups.length) this.lanes.appendChild(this.renderChangesLane());
            this.playhead = document.createElement('div');
            this.playhead.className = 'analysis-playhead';
            this.lanes.appendChild(this.playhead);
        }
        // On a whole pixel: the bars scroll by whole pixels, so nothing shakes
        const width = this.lanes.offsetWidth;
        if (width !== this.lanesWidth) { // CSS: the names of the phases stay in view
            this.lanesWidth = width;
            this.lanes.style.setProperty('--lanes-width', `${width}px`);
        }
        const x = Math.round((this.headPercent() / 100) * width);
        this.playhead.style.left = `${(x / width) * 100}%`;
        this.follow(x);
    }

    /**
     * Zoom the bars: 1 (the whole video) to MAX_ZOOM, in steps of 2. The
     * point at `viewX` (px from the left of the view; default: the
     * playhead, or the middle) stays where it is.
     */
    setZoom(zoom, viewX = null) {
        const next = Math.min(AnalysisUI.MAX_ZOOM, Math.max(1, zoom));
        const view = this.lanesScroll;
        const width = this.lanes.offsetWidth;
        if (viewX === null) {
            const head = (this.headPercent() / 100) * width - view.scrollLeft;
            viewX = head >= 0 && head <= view.clientWidth ? head : view.clientWidth / 2;
        }
        const part = (view.scrollLeft + viewX) / width; // the place under viewX, 0..1
        this.zoom = next;
        this.lanes.style.width = `${next * 100}%`;
        document.getElementById('analysisZoomValue').textContent = `${next}×`;
        this.lanesWidth = this.lanes.offsetWidth;
        this.lanes.style.setProperty('--lanes-width', `${this.lanesWidth}px`);
        view.scrollLeft = part * this.lanesWidth - viewX;
        this.keepLabels();
    }

    /**
     * Drag the playhead on the bars, like the seek bar: the picture follows,
     * and it plays on after if it played. At the edge of a zoomed view the
     * bars scroll. A click on an empty place moves it there.
     */
    watchPlayhead() {
        const view = this.lanesScroll;
        const editor = this.editor;
        const shownAt = (e) => {
            const r = this.lanes.getBoundingClientRect();
            return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * editor.totalTime();
        };
        const move = (e) => {
            const box = view.getBoundingClientRect();
            if (e.clientX < box.left + AnalysisUI.EDGE_PX) view.scrollLeft -= AnalysisUI.EDGE_PX;
            else if (e.clientX > box.right - AnalysisUI.EDGE_PX) view.scrollLeft += AnalysisUI.EDGE_PX;
            editor.seekBar.value = shownAt(e);
            EditorUI.fill(editor.seekBar);
            editor.preview(Number(editor.seekBar.value));
        };
        view.addEventListener('pointerdown', (e) => {
            if (!e.target.closest('.analysis-playhead') || editor.drag) return;
            e.preventDefault();
            view.setPointerCapture(e.pointerId);
            editor.drag = { bar: editor.seekBar, wasPlaying: editor.runner.active };
            this.dragging = true; // the view does not follow the playhead now
            editor.runner.stop();
            move(e);
        });
        view.addEventListener('pointermove', (e) => {
            if (this.dragging) move(e);
        });
        const end = (e) => {
            if (!this.dragging) return;
            this.dragging = false;
            editor.endDrag(e.type === 'pointerup' ? shownAt(e) : Number(editor.seekBar.value));
        };
        view.addEventListener('pointerup', end);
        view.addEventListener('pointercancel', end);
        // A click on an empty place: the playhead goes there (a mark selects its event)
        view.addEventListener('click', (e) => {
            if (e.target.closest('button, .analysis-playhead')) return;
            editor.seekShown(shownAt(e));
        });
    }

    /** Drag the line at the left of the panel: its width. Kept for next time. */
    watchPanelWidth() {
        const handle = document.getElementById('analysisPanelResizer');
        const main = this.editor.main;
        const set = (width) => {
            if (width === null) main.style.removeProperty('--panel-width');
            else main.style.setProperty('--panel-width', `${width}px`);
        };
        const saved = Number(localStorage.getItem(AnalysisUI.PANEL_KEY));
        set(saved > 0 ? saved : null);
        let dragging = false;
        handle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            handle.classList.add('dragging');
            dragging = true;
        });
        handle.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const box = main.getBoundingClientRect();
            const max = Math.max(AnalysisUI.PANEL_MIN, box.width - AnalysisUI.VIDEO_MIN);
            const width = Math.round(Math.min(max, Math.max(AnalysisUI.PANEL_MIN, box.right - e.clientX)));
            set(width);
            localStorage.setItem(AnalysisUI.PANEL_KEY, width);
        });
        const end = () => {
            dragging = false;
            handle.classList.remove('dragging');
        };
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
        handle.addEventListener('dblclick', () => {
            localStorage.removeItem(AnalysisUI.PANEL_KEY);
            set(null);
        });
    }

    /** The bar names stay at the left of the view. */
    keepLabels() {
        this.lanes.style.setProperty('--scroll', `${this.lanesScroll.scrollLeft}px`);
    }

    /** Zoomed in: the playhead (at pixel x) stays in the middle, and the bars move. */
    follow(x) {
        const moved = x !== this.followAt;
        this.followAt = x;
        const view = this.lanesScroll;
        if (!moved || this.zoom === 1 || this.dragging) return;
        if (this.editor.player.playing && performance.now() < this.lookUntil) return;
        // The browser stops the scrolling at both ends: there the playhead moves
        view.scrollLeft = x - Math.round(view.clientWidth / 2);
        this.keepLabels(); // now, not one frame later in the scroll event
    }

    /** A mark on a bar: a button that selects its event (and goes there). */
    mark(className, time, title, selected, onClick) {
        const mark = document.createElement('button');
        mark.type = 'button';
        mark.className = className;
        mark.style.left = `${this.percent(time)}%`;
        mark.title = title;
        mark.classList.toggle('selected', selected);
        mark.addEventListener('click', onClick);
        return mark;
    }

    renderLane(group, scenes) {
        const a = this.analysis;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane';
        lane.dataset.group = group.id;
        lane.innerHTML = '<span class="analysis-lane-label"></span><div class="analysis-lane-track"></div>';
        lane.querySelector('.analysis-lane-label').textContent = group.name;
        const track = lane.querySelector('.analysis-lane-track');
        scenes.filter(s => s.group.id === group.id).forEach(scene => {
            const event = scene.event;
            const phase = group.kind === 'phase';
            const when = phase ? `${EditorUI.clock(scene.start)} to ${EditorUI.clock(scene.end)}` : EditorUI.clock(scene.start);
            const mark = this.mark(phase ? 'analysis-phase' : 'analysis-moment', scene.start,
                `${this.label(scene).title}: ${when}${event.note ? `\n${event.note}` : ''}`,
                this.selectedId() === event.id, () => this.select({ eventId: event.id }, true));
            mark.dataset.event = event.id;
            mark.style.setProperty('--type-color', scene.type.color);
            mark.style.setProperty('--team-color', scene.team ? scene.team.color : 'transparent');
            mark.classList.toggle('has-note', event.note !== '');
            if (phase) {
                mark.style.width = `${this.percent(scene.end) - this.percent(scene.start)}%`;
                mark.style.setProperty('--start', this.percent(scene.start) / 100); // CSS: keeps the name in view
                mark.textContent = scene.type.name;
            }
            track.appendChild(mark);
        });
        // The end of a phase: a small stop line
        a.events.filter(e => e.typeId === Analysis.END && e.groupId === group.id).forEach(event => {
            const mark = this.mark('analysis-end', event.time, `End of ${group.name} at ${EditorUI.clock(event.time)}`,
                this.selectedId() === event.id, () => this.select({ eventId: event.id }, true));
            mark.dataset.event = event.id;
            track.appendChild(mark);
        });
        return lane;
    }

    /** A bar with a tick for each change of who is on the court. */
    renderChangesLane() {
        const a = this.analysis;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane analysis-changes';
        lane.innerHTML = '<span class="analysis-lane-label">On court</span><div class="analysis-lane-track"></div>';
        const track = lane.querySelector('.analysis-lane-track');
        a.lineups.forEach(lineup => {
            const team = a.team(lineup.teamId);
            const isSelected = this.selected !== null && this.selected.teamId === lineup.teamId && this.selected.time === lineup.time;
            const mark = this.mark('analysis-change', lineup.time,
                `${team.name} at ${EditorUI.clock(lineup.time)}: ${this.players(team.id, lineup.players)}`,
                isSelected, () => this.select({ teamId: lineup.teamId, time: lineup.time }, true));
            mark.style.setProperty('--team-color', team.color);
            track.appendChild(mark);
        });
        return lane;
    }

    /** "#1 Paul, #7 Tom, #10" or "nobody". */
    players(teamId, numbers) {
        return numbers.length ? numbers.map(n => this.analysis.playerLabel(`${teamId}:${n}`)).join(', ') : 'nobody';
    }

    /** The text of a scene: "Goal · Team A · #10 Max", and its note. */
    label(scene) {
        const a = this.analysis;
        const parts = [scene.type.name];
        if (scene.team) parts.push(scene.team.name);
        const own = scene.team ? `${scene.team.id}:` : null;
        if (scene.involved.length) parts.push(scene.involved.map(k => a.playerLabel(k, a.teams.length > 1 && !k.startsWith(own))).join(', '));
        return { title: parts.join(' · '), note: scene.event.note };
    }

    // ── Buttons, team, who is on the court ─────────────────────────────────

    renderState() {
        const a = this.analysis;
        const time = this.time;
        const phases = a.groups.map(g => a.phaseAt(g.id, time)?.id);
        const court = a.teams.map(t => a.onCourt(t.id, time));
        const key = JSON.stringify([a.toJSON(), this.currentTeam(), phases, court, this.selected, this.editor.speed.value, this.order.length, this.redoOrder.length]);
        if (key === this.stateKey) return;
        this.stateKey = key;
        this.speedValue.textContent = `${Number(this.editor.speed.value).toFixed(1)}×`;
        this.renderButtons(time);
        this.renderCourt(time);
        this.renderSelected();
    }

    /** "<kbd>1</kbd>" for a key, or nothing. */
    static kbd(key) {
        return key ? `<kbd>${key.toUpperCase()}</kbd>` : '';
    }

    renderButtons(time) {
        const a = this.analysis;
        this.buttons.innerHTML = '';
        a.groups.forEach(group => {
            const row = document.createElement('section');
            row.className = 'analysis-section analysis-group';
            const name = document.createElement('h3');
            name.className = 'analysis-section-title';
            name.textContent = group.name;
            row.appendChild(name);
            // Only a phase bar has a phase going on now
            const current = group.kind === 'phase' ? a.phaseAt(group.id, time) : null;
            a.typesOf(group.id).forEach(type => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'analysis-type-btn';
                button.dataset.type = type.id;
                button.style.setProperty('--type-color', type.color);
                button.innerHTML = AnalysisUI.kbd(type.key);
                button.append(type.name);
                button.title = `${type.name}: now${type.key ? ` (key ${type.key.toUpperCase()})` : ''}. Hold: for the other team.`;
                button.classList.toggle('active', current !== null && current.typeId === type.id);
                this.holdable(button, () => this.addEvent(type.id), (time) => this.addEvent(type.id, time, this.otherTeam()));
                row.appendChild(button);
            });
            if (group.kind === 'phase') {
                const end = document.createElement('button');
                end.type = 'button';
                end.className = 'analysis-type-btn analysis-end-btn';
                end.dataset.endGroup = group.id;
                end.title = `End the phase now${group.endKey ? ` (key ${group.endKey.toUpperCase()})` : ''}`;
                end.innerHTML = `${AnalysisUI.kbd(group.endKey)}<span class="material-icons">stop</span>End`;
                end.disabled = current === null;
                end.addEventListener('click', () => this.endPhase(group.id));
                row.appendChild(end);
            }
            this.buttons.appendChild(row);
        });
    }

    /**
     * A tap: `tap()`. Held down: `hold(time)` (the time when the finger went
     * down), and no tap after it. For touch screens: no Shift key there.
     */
    holdable(button, tap, hold) {
        let timer = null;
        let held = false;
        const stop = () => clearTimeout(timer);
        button.addEventListener('pointerdown', () => {
            const time = this.markTime;
            held = false;
            timer = setTimeout(() => {
                held = true;
                hold(time);
            }, AnalysisUI.HOLD_MS);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(name => button.addEventListener(name, stop));
        button.addEventListener('contextmenu', (e) => e.preventDefault()); // a long touch: no menu
        button.addEventListener('click', () => {
            if (!held) tap();
            held = false;
        });
    }

    renderCourt(time) {
        const a = this.analysis;
        this.court.innerHTML = '';
        a.teams.forEach(team => {
            const on = a.onCourt(team.id, time);
            if (on.length === 0) return; // nobody on the court: no row
            const row = document.createElement('div');
            row.className = 'analysis-team-court';
            row.dataset.team = team.id;
            row.style.setProperty('--team-color', team.color);
            const name = document.createElement('span');
            name.className = 'analysis-label';
            name.textContent = `${team.name} (${on.length})`;
            row.appendChild(name);
            team.players.filter(p => on.includes(p.number)).forEach(p => {
                const chip = document.createElement('span');
                chip.className = 'analysis-player on';
                chip.classList.toggle('keeper', p.keeper);
                chip.textContent = p.number;
                chip.title = p.name || `#${p.number}`;
                row.appendChild(chip);
            });
            this.court.appendChild(row);
        });
        // One Change and one Lineup for all teams: the picker can switch the team
        const actions = document.createElement('div');
        actions.className = 'analysis-court-actions';
        actions.appendChild(this.smallButton('swap_horiz', 'Change', 'analysis-sub-btn', () => this.substitution(), AnalysisUI.keyOf('change')));
        actions.appendChild(this.smallButton('groups', 'Lineup', 'analysis-lineup-btn', () => this.lineup(), AnalysisUI.keyOf('lineup')));
        this.court.appendChild(actions);
    }

    // ── Changes ────────────────────────────────────────────────────────────

    /** The team that is not the picked one (the first other team), or null. */
    otherTeam() {
        const other = this.analysis.teams.find(t => t.id !== this.currentTeam());
        return other ? other.id : null;
    }

    /** Set an event of this type now (for the picked team). Asks who, if the type says so. */
    async addEvent(typeId, time = this.markTime, teamId = this.currentTeam()) {
        const a = this.analysis;
        const type = a.type(typeId);
        const group = a.group(type.groupId);
        const current = a.phaseAt(group.id, time);
        // The same phase for the same team goes on: nothing to add
        if (group.kind === 'phase' && current && current.typeId === typeId && current.teamId === teamId) {
            this.app.showToast(`Already ${type.name}`);
            return;
        }
        const event = this.change(an => an.addEvent(typeId, teamId, time));
        this.selected = { eventId: event.id };
        this.refresh();
        if (type.ask) await this.pickInvolved();
    }

    endPhase(groupId, time = this.markTime) {
        if (!this.analysis.phaseAt(groupId, time)) return;
        const event = this.change(a => a.endPhase(groupId, time));
        this.selected = { eventId: event.id };
        this.refresh();
    }

    /** A substitution for a team (default: the picked one), at the time the key was pressed. */
    async substitution(teamId = this.currentTeam(), time = this.markTime) {
        const result = await this.picker.open({ mode: 'sub', title: `Change at ${EditorUI.clock(time)}`, analysis: this.analysis, teamId, time });
        if (!result || (result.out.length === 0 && result.into.length === 0)) return;
        this.change(a => a.substitute(result.teamId, time, result.out, result.into));
        this.selected = { teamId: result.teamId, time };
        this.refresh();
    }

    /** Who is on the court from now (or from the start: `fromStart`). */
    async lineup(teamId = this.currentTeam(), fromStart = false) {
        const time = fromStart ? 0 : this.markTime;
        const title = fromStart ? 'Lineup at the start' : `Lineup from ${EditorUI.clock(time)}`;
        const result = await this.picker.open({ mode: 'lineup', title, analysis: this.analysis, teamId, time });
        if (!result) return;
        this.change(a => a.setOnCourt(result.teamId, time, result.players));
    }

    /** Who was on the court just before a change. */
    playersBefore(lineup) {
        return this.analysis.onCourt(lineup.teamId, lineup.time - Analysis.SAME_TIME / 2);
    }

    /** Edit the selected change: who goes out and who comes in. The first lineup: who is on the court. */
    async editLineup() {
        const { teamId, time, players } = this.selectedLineup();
        const before = this.playersBefore({ teamId, time });
        const options = { analysis: this.analysis, teamId, onlyTeam: true };
        let next;
        if (before.length) {
            const result = await this.picker.open({
                ...options,
                mode: 'sub',
                title: `Change at ${EditorUI.clock(time)}`,
                time: time - Analysis.SAME_TIME / 2,
                out: before.filter(p => !players.includes(p)),
                into: players.filter(p => !before.includes(p))
            });
            next = result && [...before.filter(p => !result.out.includes(p)), ...result.into];
        } else {
            const result = await this.picker.open({ ...options, mode: 'lineup', title: `Lineup from ${EditorUI.clock(time)}`, time });
            next = result && result.players;
        }
        if (next) this.change(a => a.setOnCourt(teamId, time, next));
    }

    /** The players involved in the selected event (scorer, fouler, ...). */
    async pickInvolved() {
        const event = this.selectedEvent();
        if (!event || event.typeId === Analysis.END) return;
        const type = this.analysis.type(event.typeId);
        const result = await this.picker.open({
            mode: 'involved',
            title: `Who? ${type.name} at ${EditorUI.clock(event.time)}`,
            analysis: this.analysis,
            teamId: event.teamId || this.currentTeam(),
            time: event.time,
            players: event.players
        });
        if (!result) return;
        this.change(a => a.updateEvent(event.id, { players: result.players }));
    }

    async editNote() {
        const event = this.selectedEvent();
        if (!event || event.typeId === Analysis.END) return;
        const note = await Modal.prompt('A note for the players, e.g. what to do better.', { title: 'Note', value: event.note });
        if (note === null) return;
        this.change(a => a.updateEvent(event.id, { note }));
    }

    moveSelected() {
        const event = this.selectedEvent();
        if (event) this.change(a => a.updateEvent(event.id, { time: this.markTime }));
    }

    deleteSelected() {
        const event = this.selectedEvent();
        const lineup = this.selectedLineup();
        if (event) this.change(a => a.removeEvent(event.id));
        else if (lineup) this.change(a => a.removeLineup(lineup));
        else return;
        this.selected = null;
        this.refresh();
    }

    // ── Keys ───────────────────────────────────────────────────────────────

    /**
     * All keys of the Studio. True if the key was used.
     * The time is taken now: a picker that opens later does not move it.
     */
    handleKey(e) {
        const key = e.key;
        const lower = key.toLowerCase();
        if (e.ctrlKey || e.metaKey) {
            const actions = { z: e.shiftKey ? () => this.redo() : () => this.undo(), y: () => this.redo(), s: () => this.saveFile(), o: () => this.loadInput.click() };
            if (!actions[lower]) return false;
            actions[lower]();
            return true;
        }
        if (e.altKey) return false;
        const step = e.shiftKey ? 5 : 1;
        const commands = {
            ArrowLeft: () => this.jump(-step),
            ArrowRight: () => this.jump(step),
            ArrowUp: () => this.selectNear(-1),
            ArrowDown: () => this.selectNear(1),
            '=': () => this.changeSpeed(0.1),
            Delete: () => this.deleteSelected(),
            Backspace: () => this.deleteSelected(),
            Escape: () => this.escape()
        };
        // The Studio keys (can be changed in the keys dialog)
        const run = {
            play: () => this.editor.togglePlay(),
            frameBack: () => this.editor.step(-1),
            frameForward: () => this.editor.step(1),
            faster: () => this.changeSpeed(0.1),
            slower: () => this.changeSpeed(-0.1),
            help: () => this.openHelp(),
            change: () => this.substitution(),
            lineup: () => this.lineup(this.currentTeam(), e.shiftKey),
            involved: () => this.pickInvolved(),
            note: () => this.editNote(),
            move: () => this.moveSelected(),
            jump: () => this.editor.openJump(),
            zoom: () => this.setZoom(e.shiftKey ? this.zoom / 2 : this.zoom * 2),
            filter: () => this.openFilter(),
            playlist: () => this.togglePlaylist(),
            stats: () => this.openStats(),
            setup: () => this.openSetup()
        };
        Object.entries(AnalysisUI.commandKeys()).forEach(([id, k]) => {
            if (k) commands[k] = run[id];
        });
        const command = commands[key] || commands[lower];
        if (command) {
            command();
            return true;
        }
        // Shift + the key of an event: the same event for the other team
        // (e.g. a goal against). Shift turns "7" into "/" or "&": for digits
        // the key on the keyboard (e.code). Letters: just lower case.
        const digit = /^(Digit|Numpad)[0-9]$/.test(e.code) ? e.code.slice(-1) : lower;
        const base = e.shiftKey ? this.analysis.keyAction(digit) : null;
        if (base && base.type) {
            this.addEvent(base.type.id, this.markTime, this.otherTeam());
            return true;
        }
        const action = this.analysis.keyAction(key);
        if (!action) return false;
        if (action.type) this.addEvent(action.type.id);
        else this.endPhase(action.endGroup.id);
        return true;
    }

    escape() {
        if (this.playlist) this.stopPlaylist();
        else this.select(null);
    }

    // ── The selected event or change ───────────────────────────────────────

    selectedId() {
        return this.selected && this.selected.eventId ? this.selected.eventId : null;
    }

    selectedEvent() {
        const id = this.selectedId();
        return id ? this.analysis.event(id) : null;
    }

    selectedLineup() {
        const sel = this.selected;
        if (!sel || sel.eventId) return null;
        return this.analysis.lineups.find(l => l.teamId === sel.teamId && l.time === sel.time) || null;
    }

    /** Select an event or a change; `go`: jump there. */
    select(selected, go = false) {
        this.selected = selected;
        if (go) this.editor.seek(selected.eventId ? this.analysis.event(selected.eventId).time : selected.time, true);
        this.refresh();
    }

    /** ↑ / ↓: the event before or after the current time. */
    selectNear(direction) {
        const event = direction < 0 ? this.analysis.previousEvent(this.time) : this.analysis.nextEvent(this.time);
        if (event) this.select({ eventId: event.id }, true);
    }

    /** A line of a change: "Out" or "In", and its players. CSS: out red, in green. */
    changedPlayers(kind, title, teamId, numbers) {
        const line = document.createElement('div');
        line.className = 'analysis-changed';
        line.dataset.kind = kind;
        const name = document.createElement('span');
        name.className = 'analysis-changed-name';
        name.textContent = title;
        line.appendChild(name);
        numbers.forEach(n => {
            const player = document.createElement('span');
            player.className = 'analysis-changed-player';
            player.textContent = this.analysis.playerLabel(`${teamId}:${n}`);
            line.appendChild(player);
        });
        if (numbers.length === 0) line.append('nobody');
        return line;
    }

    renderSelected() {
        const row = this.selectedRow;
        row.innerHTML = '';
        const event = this.selectedEvent();
        const lineup = this.selectedLineup();
        row.classList.toggle('hidden', !event && !lineup);
        const a = this.analysis;
        if (lineup) {
            const text = document.createElement('span');
            text.textContent = `${a.team(lineup.teamId).name} on court from ${EditorUI.clock(lineup.time)}: ${this.players(lineup.teamId, lineup.players)}`;
            row.appendChild(text);
            // Who went out and who came in (not for the first lineup)
            const before = this.playersBefore(lineup);
            if (before.length) {
                row.appendChild(this.changedPlayers('out', 'Out', lineup.teamId, before.filter(p => !lineup.players.includes(p))));
                row.appendChild(this.changedPlayers('in', 'In', lineup.teamId, lineup.players.filter(p => !before.includes(p))));
            }
            row.appendChild(this.smallButton('edit', 'Edit…', 'analysis-edit', () => this.editLineup()));
            row.appendChild(this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del'));
            return;
        }
        if (!event) return;
        const group = a.groupOf(event);
        const time = document.createElement('span');
        time.className = 'analysis-selected-time';
        time.textContent = EditorUI.clock(event.time);
        row.appendChild(time);
        if (event.typeId === Analysis.END) {
            const text = document.createElement('span');
            text.textContent = `End of ${group.name}`;
            row.appendChild(text);
        } else {
            const type = document.createElement('select');
            type.className = 'analysis-select-type';
            type.title = 'Event type';
            a.typesOf(group.id).forEach(t => type.add(new Option(t.name, t.id, false, t.id === event.typeId)));
            // The phase just before (same team) cannot come again: it would be one phase
            const before = group.kind === 'phase' ? a.phaseAt(group.id, event.time - Analysis.SAME_TIME / 2) : null;
            [...type.options].forEach(option => {
                option.disabled = before !== null && before.typeId === option.value && before.teamId === event.teamId;
            });
            type.addEventListener('change', () => this.change(an => an.updateEvent(event.id, { typeId: type.value })));
            row.appendChild(type);
            const team = document.createElement('select');
            team.className = 'analysis-select-team';
            team.title = 'Team';
            [...a.teams, { id: '', name: 'No team' }].forEach(t => team.add(new Option(t.name, t.id, false, (event.teamId || '') === t.id)));
            team.addEventListener('change', () => this.change(an => an.updateEvent(event.id, { teamId: team.value })));
            row.appendChild(team);
            const who = event.players.length ? event.players.map(k => a.playerLabel(k)).join(', ') : 'Players';
            row.appendChild(this.smallButton('person', who, 'analysis-involved-btn', () => this.pickInvolved(), AnalysisUI.keyOf('involved')));
            // Looks like a text field with the whole note
            const note = this.smallButton('sticky_note_2', event.note || 'Add a note…', 'analysis-note-btn', () => this.editNote(), AnalysisUI.keyOf('note'));
            note.classList.toggle('empty', !event.note);
            row.appendChild(note);
        }
        this.moveBtn = this.smallButton('more_time', 'Adjust time', 'analysis-move', () => this.moveSelected(), AnalysisUI.keyOf('move'));
        row.appendChild(this.moveBtn);
        row.appendChild(this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del'));
    }

    /** "Adjust time" of the selected event: only while the marker is at another frame. */
    showMove() {
        const event = this.selectedEvent();
        if (!event) return;
        const time = this.markTime;
        const here = Math.abs(time - event.time) <= this.editor.player.frame / 2 + 0.001;
        this.moveBtn.classList.toggle('hidden', here);
        const key = AnalysisUI.keyOf('move');
        this.moveBtn.title = `Adjust time: move it to the marker, ${EditorUI.clock(time)}${key ? ` (${key})` : ''}`;
    }

    smallButton(icon, text, className, onClick, key) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `btn btn-secondary btn-small ${className}`;
        button.title = key ? `${text} (${key})` : text;
        button.innerHTML = `<span class="material-icons">${icon}</span>`;
        const label = document.createElement('span');
        label.className = 'analysis-btn-text';
        label.textContent = text;
        button.appendChild(label);
        if (key) button.insertAdjacentHTML('beforeend', `<kbd>${key}</kbd>`);
        button.addEventListener('click', onClick);
        return button;
    }

    // ── Jump to ────────────────────────────────────────────────────────────

    /**
     * The "Jump to" dialog in the Studio: tabs for all, the events, the
     * phases and the freeze moments. The Editor has only the freeze moments.
     */
    renderJump() {
        const box = this.jumpBox;
        const tab = this.studio ? this.jumpTab : 'freeze';
        this.jumpTabs.classList.toggle('hidden', !this.studio);
        this.jumpTabs.querySelectorAll('[data-tab]').forEach(button => {
            button.classList.toggle('active', button.dataset.tab === tab);
            button.setAttribute('aria-selected', String(button.dataset.tab === tab));
        });
        document.getElementById('editorJumpFreezes').classList.toggle('hidden', tab === 'event' || tab === 'phase');
        box.classList.toggle('hidden', !this.studio);
        box.innerHTML = '';
        this.jumpFilters.classList.toggle('hidden', !this.studio);
        this.jumpFilters.innerHTML = '';
        document.getElementById('editorJumpScroll').scrollTop = 0;
        if (!this.studio) return;
        this.jumpFilters.append(this.jumpTypeLine('phase', 'Phases:'), this.jumpTypeLine('event', 'Events:'), this.jumpPlayerLine());
        if (tab !== 'freeze') box.appendChild(this.jumpList(tab));
        if (tab === 'all') {
            const title = document.createElement('h3');
            title.className = 'analysis-setup-title';
            title.textContent = 'Freeze moments';
            box.appendChild(title);
        }
    }

    /** A line of filters: its name, then its chips. */
    jumpLine(kind, title, chips) {
        const line = document.createElement('div');
        line.className = 'analysis-jump-line';
        line.dataset.kind = kind;
        const name = document.createElement('span');
        name.className = 'analysis-jump-line-name';
        name.textContent = title;
        const box = document.createElement('div');
        box.className = 'analysis-jump-chips';
        box.append(...chips);
        line.append(name, box);
        return line;
    }

    jumpChip(text, color, on, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'analysis-jump-chip';
        button.textContent = text;
        button.style.setProperty('--type-color', color);
        button.classList.toggle('active', on);
        button.addEventListener('click', onClick);
        return button;
    }

    /** The types of a kind ('phase' or 'event') to pick. The first chip: no filter on them. */
    jumpTypeLine(kind, title) {
        const picked = this.jumpTypes;
        const types = this.analysis.types.filter(t => this.kindOf(t.id) === kind);
        const all = this.jumpChip('All', 'var(--primary-color)', !types.some(t => picked.has(t.id)), () => {
            types.forEach(t => picked.delete(t.id));
            this.jumpChanged();
        });
        all.dataset.type = '';
        const chips = types.map(type => {
            const on = picked.has(type.id);
            const chip = this.jumpChip(type.name, type.color, on, () => {
                if (on) picked.delete(type.id);
                else picked.add(type.id);
                this.jumpChanged();
            });
            chip.dataset.type = type.id;
            return chip;
        });
        return this.jumpLine(kind, title, [all, ...chips]);
    }

    /** The filter of "Jump to" changed: show all lists again. */
    jumpChanged() {
        this.editor.renderFreezes();
        this.renderJump();
    }

    /** The player filter: "All" drops it, the button opens the picker. */
    jumpPlayerLine() {
        const a = this.analysis;
        const who = this.jumpWho;
        const all = this.jumpChip('All', 'var(--primary-color)', !who, () => {
            this.jumpWho = null;
            this.jumpChanged();
        });
        all.classList.add('analysis-jump-players-clear');
        let text = 'Pick players…';
        if (who) {
            const names = who.players.map(k => a.playerLabel(k, a.teams.length > 1));
            text = `${who.where === 'court' ? 'On the court' : 'Involved'}: ${names.join(who.match === 'all' ? ' and ' : ' or ')}`;
        }
        const pick = this.jumpChip(text, 'var(--primary-color)', Boolean(who), () => this.pickJumpPlayers());
        pick.classList.add('analysis-jump-players');
        pick.title = 'Filter by players: involved, or on the court';
        return this.jumpLine('player', 'Players:', [all, pick]);
    }

    /** Pick the players to filter "Jump to" by. Nobody picked: no player filter. */
    async pickJumpPlayers() {
        const { players, where, match } = this.jumpWho || { players: [], where: 'involved', match: 'one' };
        const result = await this.picker.open({
            mode: 'filter', title: 'Filter by players', analysis: this.analysis, teamId: this.currentTeam(), players, where, match
        });
        if (!result) return;
        this.jumpWho = result.players.length ? result : null;
        this.jumpChanged();
    }

    /** Drop players from the filter that the setup does not have any more. */
    checkJumpPlayers() {
        if (!this.jumpWho) return;
        const players = this.jumpWho.players.filter(k => this.analysis.player(...k.split(':')));
        this.jumpWho = players.length ? { ...this.jumpWho, players } : null;
    }

    /** Is one of the picked players (or all of them) in `list`? */
    jumpMatch(list) {
        const { players, match } = this.jumpWho;
        return match === 'all' ? players.every(p => list.includes(p)) : players.some(p => list.includes(p));
    }

    /** Does a scene fit the player filter? */
    jumpFits(scene) {
        const who = this.jumpWho;
        if (!who) return true;
        return this.jumpMatch(who.where === 'court' ? scene.players : scene.involved);
    }

    /**
     * The scenes picked for a kind ('event' or 'phase'). Null: no filter.
     * 'event': they also fit the player filter. Players involved, but no
     * event type: all scenes with them.
     */
    jumpPicked(kind) {
        const a = this.analysis;
        const ids = a.types.filter(t => this.kindOf(t.id) === kind && this.jumpTypes.has(t.id)).map(t => t.id);
        const involved = kind === 'event' && this.jumpWho?.where === 'involved';
        if (ids.length === 0 && !involved) return null;
        return a.scenes(this.editor.player.duration, this.defaults())
            .filter(s => ids.length === 0 || ids.includes(s.type.id))
            .filter(s => kind === 'phase' || this.jumpFits(s));
    }

    /**
     * Do the filters show this scene? Its own kind: one of the picked types.
     * The other kind: an event in a picked phase, a phase with a picked event.
     */
    jumpShows(scene, events, phases) {
        if (this.jumpWho?.where === 'court' && !this.jumpFits(scene)) return false;
        const same = (s) => s.event.id === scene.event.id;
        const within = (event, phase) => event.start >= phase.start && event.start < phase.end;
        if (this.kindOf(scene.type.id) === 'phase') {
            return (!phases || phases.some(same)) && (!events || events.some(e => within(e, scene)));
        }
        return (!events || events.some(same)) && (!phases || phases.some(p => within(scene, p)));
    }

    /** Do the filters show a freeze moment at `time`? In a picked phase, in the scene of a picked event, with the players on the court. */
    jumpShowsFreeze(time) {
        const who = this.jumpWho;
        if (!this.studio || (this.jumpTypes.size === 0 && !who)) return true;
        if (who?.where === 'court') {
            const on = this.analysis.teams.flatMap(t => this.analysis.onCourt(t.id, time).map(p => `${t.id}:${p}`));
            if (!this.jumpMatch(on)) return false;
        }
        const events = this.jumpPicked('event');
        const phases = this.jumpPicked('phase');
        return (!events || events.some(s => time >= s.from && time <= s.to))
            && (!phases || phases.some(s => time >= s.start && time <= s.end));
    }

    /** The phase of each phase bar at `time`, as small labels: "Defense · Team A". */
    phasesAt(time) {
        const a = this.analysis;
        return a.groups.filter(g => g.kind === 'phase').map(g => a.phaseAt(g.id, time)).filter(Boolean).map(phase => {
            const type = a.type(phase.typeId);
            const label = document.createElement('span');
            label.className = 'analysis-jump-phase';
            label.style.setProperty('--phase-color', type.color);
            label.textContent = [type.name, a.team(phase.teamId)?.name].filter(Boolean).join(' · ');
            return label;
        });
    }

    /** The events and phases of a tab, in time order. A tap on a row goes there. */
    jumpList(tab) {
        const list = document.createElement('div');
        list.className = 'analysis-results-list analysis-jump-list';
        const events = this.jumpPicked('event');
        const phases = this.jumpPicked('phase');
        const scenes = this.analysis.scenes(this.editor.player.duration)
            .filter(s => tab === 'all' || this.kindOf(s.type.id) === tab)
            .filter(s => this.jumpShows(s, events, phases));
        scenes.forEach(scene => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'analysis-result';
            row.style.setProperty('--type-color', scene.type.color);
            const text = this.label(scene);
            row.textContent = `${EditorUI.clock(scene.start)}  ${text.title}${text.note ? ` — ${text.note}` : ''}`;
            row.title = 'Go there';
            if (tab === 'event') this.phasesAt(scene.start).forEach(phase => row.appendChild(phase));
            row.addEventListener('click', () => {
                this.editor.closeJump();
                this.select({ eventId: scene.event.id }, true);
            });
            list.appendChild(row);
        });
        if (scenes.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'form-hint';
            if (this.jumpTypes.size || this.jumpWho) empty.textContent = 'None of these yet.';
            else empty.textContent = { all: 'No events or phases yet.', event: 'No events yet.', phase: 'No phases yet.' }[tab];
            list.appendChild(empty);
        }
        return list;
    }

    // ── Help ───────────────────────────────────────────────────────────────

    openHelp() {
        this.editingKeys = false;
        this.renderHelp();
        this.helpDialog.classList.add('active');
    }

    /**
     * All keys. "Edit keys": the keys of the events and the Studio keys
     * become fields: click one and press a key (Delete: no key). It
     * counts at once.
     */
    renderHelp() {
        const a = this.analysis;
        const keys = AnalysisUI.commandKeys();
        const editing = this.editingKeys;
        // A key that can be changed: a field while editing
        const field = (value, set) => (editing ? { value, set } : AnalysisUI.keyName(value) || '—');
        const rows = [
            ...AnalysisUI.COMMANDS.slice(0, 6).map(([id, , text]) => [field(keys[id], v => this.setKeys(null, k => { k[id] = v; })), text]),
            ['← →', 'Jump 1 s (with Shift: 5 s)'],
            ['↑ ↓', 'The event before / after: select it and go there'],
            // Events: all while editing (to give one a key), else those with a key
            ...a.types.filter(t => editing || t.key).map(t => [field(t.key, v => this.setKeys(s => { s.types.find(x => x.id === t.id).key = v; })),
                `${t.name} (${a.group(t.groupId).name})${t.ask ? ', then who' : ''}`]),
            ...a.groups.filter(g => g.kind === 'phase' && (editing || g.endKey)).map(g => [field(g.endKey, v => this.setKeys(s => { s.groups.find(x => x.id === g.id).endKey = v; })),
                `End the ${g.name} phase`]),
            ['Event key', 'The event now, for the first team (your own, first in Setup)'],
            ['Shift + event key', 'The same event for the other team (e.g. a goal against). Touch: hold the button.'],
            ...AnalysisUI.COMMANDS.slice(6).map(([id, , text]) => [field(keys[id], v => this.setKeys(null, k => { k[id] = v; })), text]),
            ['Delete', 'Delete the selected event or change'],
            ['Esc', 'Stop playing scenes / unselect'],
            ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
            ['Ctrl+S / Ctrl+O', 'Save to a file / load a file'],
            ['In a player picker', 'Type a number + Enter. Enter alone: done. T: other team.']
        ];
        const table = document.createElement('table');
        table.className = 'analysis-table analysis-keys';
        rows.forEach(([k, text]) => {
            const tr = table.insertRow();
            const cell = tr.insertCell();
            if (typeof k === 'string') {
                cell.innerHTML = '<kbd></kbd>';
                cell.firstChild.textContent = k;
            } else {
                const input = document.createElement('input');
                input.type = 'text';
                input.className = 'analysis-key';
                input.title = 'Click and press a key. Delete: no key.';
                this.bindKey(input, k.value, k.set);
                cell.appendChild(input);
            }
            tr.insertCell().textContent = text;
        });
        const box = document.getElementById('analysisHelpContent');
        box.innerHTML = '';
        const bar = document.createElement('div');
        bar.className = 'analysis-keys-bar';
        const hint = document.createElement('small');
        hint.className = 'form-hint';
        hint.textContent = editing ? 'Click a field and press the new key. Delete: no key. The keys of the events are for this video, the others for all.' : '';
        bar.appendChild(hint);
        bar.appendChild(this.smallButton(editing ? 'check' : 'edit', editing ? 'Done' : 'Edit keys', 'analysis-edit-keys', () => {
            this.editingKeys = !editing;
            this.renderHelp();
        }));
        box.appendChild(bar);
        box.appendChild(table);
    }

    /**
     * Change keys from the keys dialog: `changeSetup(setup)` for the keys of
     * the events (this video, can be undone), `changeKeys(keys)` for the
     * Studio keys (all videos). A key used twice: a message, nothing changes.
     */
    setKeys(changeSetup, changeKeys = null) {
        const setup = JSON.parse(JSON.stringify(this.analysis.setup()));
        const keys = AnalysisUI.commandKeys();
        if (changeSetup) changeSetup(setup);
        else changeKeys(keys);
        const problem = AnalysisUI.keyProblem(setup, keys);
        if (problem) {
            this.app.showToast(problem);
        } else if (changeSetup) {
            this.change(a => {
                setup.types.forEach(t => { a.type(t.id).key = t.key; });
                setup.groups.forEach(g => { a.group(g.id).endKey = g.endKey; });
            });
        } else {
            localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify(keys));
            AnalysisUI.showKeys();
            this.refresh();
        }
        this.renderHelp();
    }

    // ── Setup dialog ───────────────────────────────────────────────────────

    openSetup() {
        this.setup = JSON.parse(JSON.stringify(this.analysis.setup()));
        this.renderSetup();
        this.setupDialog.classList.add('active');
    }

    renderSetup() {
        const s = this.setup;
        const box = this.setupContent;
        box.innerHTML = `
            <h3 class="analysis-setup-title">Teams and players</h3>
            <small class="form-hint">Players: "1-14" for numbers, or "7 Tom, 10 Max". "GK" after the number: goalkeeper ("1 GK Paul").</small>
            <div class="analysis-setup-teams"></div>
            <button type="button" class="btn btn-secondary btn-small analysis-add-team"><span class="material-icons">add</span>Team</button>
            <h3 class="analysis-setup-title">Bars, event types and keys</h3>
            <small class="form-hint">A phase bar has one phase at a time: it lasts until the next one. An event bar has single moments. Key: press a key in the field. Before / after: seconds for the export; empty: the default from Settings → Editor. Ask who: after the key, pick the players (scorer, fouler). Opposite: the same phase seen by the other team (Offense ↔ Defense), for the filter.</small>
            <div class="analysis-setup-groups"></div>
            <button type="button" class="btn btn-secondary btn-small analysis-add-group"><span class="material-icons">add</span>Bar</button>`;

        const teams = box.querySelector('.analysis-setup-teams');
        s.teams.forEach((team, i) => {
            const row = document.createElement('div');
            row.className = 'analysis-setup-row analysis-setup-team';
            row.innerHTML = `
                <input type="color" title="Color">
                <input type="text" class="analysis-name" placeholder="Name" title="Name">
                <textarea class="analysis-players" rows="1" placeholder="1-14, or 7 Tom, 10 Max" title="Players"></textarea>
                <button type="button" class="icon-button analysis-remove" title="Remove this team"><span class="material-icons">delete</span></button>`;
            this.bindInput(row.querySelector('[type=color]'), team.color, v => { team.color = v; });
            this.bindInput(row.querySelector('.analysis-name'), team.name, v => { team.name = v; });
            this.bindInput(row.querySelector('.analysis-players'), Analysis.formatPlayers(team.players), v => { team.players = Analysis.parsePlayers(v); });
            row.querySelector('.analysis-remove').addEventListener('click', () => {
                s.teams.splice(i, 1);
                this.renderSetup();
            });
            teams.appendChild(row);
        });
        box.querySelector('.analysis-add-team').addEventListener('click', () => {
            s.teams.push({ id: Analysis.newId('team'), name: `Team ${s.teams.length + 1}`, color: '#94a3b8', players: Analysis.numbered(1, 14) });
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
                    <label class="analysis-endkey-label">End key <input type="text" class="analysis-key analysis-endkey" title="Key to end the phase"></label>
                    <button type="button" class="icon-button analysis-remove" title="Remove this bar and its types"><span class="material-icons">delete</span></button>
                </div>
                <div class="analysis-setup-types"></div>
                <button type="button" class="btn btn-secondary btn-small analysis-add-type"><span class="material-icons">add</span>Event type</button>`;
            this.bindInput(card.querySelector('.analysis-name'), group.name, v => { group.name = v; });
            card.querySelector('.analysis-kind').value = group.kind;
            card.querySelector('.analysis-kind').addEventListener('change', (e) => {
                group.kind = e.target.value;
                this.renderSetup();
            });
            card.querySelector('.analysis-endkey-label').classList.toggle('hidden', group.kind !== 'phase');
            this.bindKey(card.querySelector('.analysis-endkey'), group.endKey, v => { group.endKey = v; });
            card.querySelector('.analysis-setup-row .analysis-remove').addEventListener('click', () => {
                s.groups.splice(gi, 1);
                s.types = s.types.filter(t => t.groupId !== group.id);
                this.renderSetup();
            });
            const types = card.querySelector('.analysis-setup-types');
            const own = s.types.filter(t => t.groupId === group.id);
            own.forEach(type => {
                const row = document.createElement('div');
                row.className = 'analysis-setup-row analysis-setup-type';
                row.innerHTML = `
                    <input type="color" title="Color">
                    <input type="text" class="analysis-name" placeholder="Name" title="Name">
                    <label>Key <input type="text" class="analysis-key analysis-typekey" title="Press a key"></label>
                    <label>Before <input type="number" class="analysis-pre" min="0" max="300" step="1" placeholder="Default"></label>
                    <label>After <input type="number" class="analysis-post" min="0" max="300" step="1" placeholder="Default"></label>
                    <label><input type="checkbox" class="analysis-ask"> Ask who</label>
                    <label class="analysis-goal-label"><input type="checkbox" class="analysis-goal"> Goal</label>
                    <label class="analysis-opposite-label">Opposite <select class="analysis-opposite"></select></label>
                    <button type="button" class="icon-button analysis-remove" title="Remove this event type"><span class="material-icons">delete</span></button>`;
                this.bindInput(row.querySelector('[type=color]'), type.color, v => { type.color = v; });
                this.bindInput(row.querySelector('.analysis-name'), type.name, v => { type.name = v; });
                this.bindKey(row.querySelector('.analysis-typekey'), type.key, v => { type.key = v; });
                this.bindInput(row.querySelector('.analysis-pre'), type.pre ?? '', v => { type.pre = Analysis.seconds(v); });
                this.bindInput(row.querySelector('.analysis-post'), type.post ?? '', v => { type.post = Analysis.seconds(v); });
                this.bindCheck(row.querySelector('.analysis-ask'), type.ask, v => { type.ask = v; });
                this.bindCheck(row.querySelector('.analysis-goal'), type.goal, v => { type.goal = v; });
                row.querySelector('.analysis-goal-label').classList.toggle('hidden', group.kind === 'phase');
                const opposite = row.querySelector('.analysis-opposite');
                opposite.add(new Option('—', ''));
                own.filter(t => t !== type).forEach(t => opposite.add(new Option(t.name, t.id)));
                this.bindInput(opposite, type.opposite || '', v => { type.opposite = v || null; });
                row.querySelector('.analysis-opposite-label').classList.toggle('hidden', group.kind !== 'phase');
                row.querySelector('.analysis-remove').addEventListener('click', () => {
                    s.types.splice(s.types.indexOf(type), 1);
                    this.renderSetup();
                });
                types.appendChild(row);
            });
            card.querySelector('.analysis-add-type').addEventListener('click', () => {
                s.types.push({ id: Analysis.newId('type'), groupId: group.id, name: 'New event', color: '#94a3b8', key: null, pre: null, post: null, goal: false, ask: false, opposite: null });
                this.renderSetup();
            });
            groups.appendChild(card);
        });
        box.querySelector('.analysis-add-group').addEventListener('click', () => {
            s.groups.push({ id: Analysis.newId('group'), name: 'New bar', kind: 'moment', endKey: null });
            this.renderSetup();
        });
    }

    /** Fill an input and copy each change into the setup. */
    bindInput(input, value, set) {
        input.value = value;
        input.addEventListener('input', () => set(input.value));
    }

    bindCheck(input, value, set) {
        input.checked = value;
        input.addEventListener('change', () => set(input.checked));
    }

    /** A key field: the next key pressed in it is the key; Delete / Backspace: none. */
    bindKey(input, value, set) {
        input.value = AnalysisUI.keyName(value);
        input.readOnly = true;
        input.placeholder = '—';
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Tab' || e.key === 'Escape') return;
            e.preventDefault();
            const clear = e.key === 'Delete' || e.key === 'Backspace';
            const key = e.key === ' ' ? ' ' : Analysis.key(e.key);
            if (!clear && !key) return;
            input.value = clear ? '' : AnalysisUI.keyName(key);
            set(clear ? null : key);
        });
    }

    /** The Studio keys now: { id: key or null }. Changed ones from Setup, else the default. */
    static commandKeys() {
        const saved = JSON.parse(localStorage.getItem(AnalysisUI.KEYS_KEY) || '{}');
        return Object.fromEntries(AnalysisUI.COMMANDS.map(([id, key]) => [id, id in saved ? saved[id] : key]));
    }

    /** A key as shown: "E", "Space"; '' for none. */
    static keyName(key) {
        if (!key) return '';
        return key === ' ' ? 'Space' : key.toUpperCase();
    }

    /** Key of a Studio command, as shown ("E"), or '' when it has none. */
    static keyOf(id) {
        return AnalysisUI.keyName(AnalysisUI.commandKeys()[id]);
    }

    /** Button titles with the Studio keys now, e.g. "Stats (I)". */
    static showKeys() {
        Object.entries(AnalysisUI.KEY_TITLES).forEach(([buttonId, id]) => {
            const button = document.getElementById(buttonId);
            const key = AnalysisUI.keyOf(id);
            button.title = button.title.replace(/ \([^)]*\)$/, '') + (key ? ` (${key})` : '');
        });
    }

    /**
     * Keys of the setup and the Studio keys: none of the fixed ones, none
     * twice. The problem as text, or null.
     */
    static keyProblem(setup, commands = AnalysisUI.commandKeys()) {
        const studio = AnalysisUI.COMMANDS.filter(([id]) => commands[id]).map(([id, , text]) => [commands[id], `Studio: ${text}`]);
        const keys = [
            ...studio,
            ...setup.types.filter(t => t.key).map(t => [t.key, t.name]),
            ...setup.groups.filter(g => g.kind === 'phase' && g.endKey).map(g => [g.endKey, `End of ${g.name}`])
        ];
        const seen = new Map();
        for (const [key, name] of keys) {
            if (AnalysisUI.FIXED.includes(key)) return `The key ${AnalysisUI.keyName(key)} (${name}) is used by the Studio. Please pick another one.`;
            if (seen.has(key)) return `The key ${AnalysisUI.keyName(key)} is used twice: ${seen.get(key)} and ${name}.`;
            seen.set(key, name);
        }
        return null;
    }

    async saveSetup() {
        const problem = AnalysisUI.keyProblem(this.setup);
        if (problem) {
            await Modal.alert(problem, { title: 'Keys' });
            return;
        }
        const a = this.analysis;
        const next = new Analysis({ ...this.setup, events: a.events, lineups: a.lineups, filter: a.filter });
        const lost = (a.events.length - next.events.length) + (a.lineups.length - next.lineups.length);
        if (lost > 0 && !(await Modal.confirm(`${lost} event${lost === 1 ? '' : 's'} or court change${lost === 1 ? '' : 's'} use a removed team, bar or type. Remove them?`, { ok: 'Remove', danger: true }))) return;
        this.change(() => { this.analysis = next; });
        this.closeDialog(this.setupDialog);
        this.app.showToast('Setup saved');
    }

    // ── Filter & Export ────────────────────────────────────────────────────

    openFilter() {
        this.renderFilter();
        this.renderSavedFilters();
        this.setExport({});
        this.filterDialog.classList.add('active');
    }

    /** Change the export options (kept for the next time) and show them. */
    setExport(change) {
        const a = this.analysis;
        const o = Object.assign(this.exportOptions, change);
        if (!a.team(o.team)) o.team = a.teams.length ? a.teams[0].id : '';
        localStorage.setItem(AnalysisUI.EXPORT_KEY, JSON.stringify(o));
        document.querySelectorAll('#analysisExportMode .choice-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === o.mode));
        document.querySelectorAll('#analysisExportFor .choice-btn').forEach(b => b.classList.toggle('active', b.dataset.for === o.for));
        document.getElementById('analysisPerPlayer').classList.toggle('hidden', o.for !== 'players');
        const team = document.getElementById('analysisExportTeam');
        team.innerHTML = '';
        a.teams.forEach(t => team.add(new Option(t.name, t.id, false, t.id === o.team)));
        document.getElementById('analysisExportBasis').value = o.basis;
        document.getElementById('analysisExportHint').textContent = {
            fast: 'Cut without encoding again: quick, full quality. For WebM and the app\'s own MP4 recordings. Other videos are recorded (takes as long as the scenes).',
            recorded: 'Played and recorded with your drawings and a text box (event, team, players, note). Takes as long as the scenes.',
            package: 'A ZIP: a folder with one clip per scene and a web page that plays them with your notes. Easy to watch on a phone.'
        }[o.mode];
        this.renderResults();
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
            node.items.push(this.conditionFor('event'));
            this.filterChanged(true);
        }));
        add.appendChild(this.smallButton('playlist_add', 'Group', 'analysis-add-fgroup', () => {
            node.items.push({ op: 'any', not: false, items: [this.conditionFor('event')] });
            this.filterChanged(true);
        }));
        box.appendChild(add);
        return box;
    }

    /** 'phase' for a type of a phase bar, else 'event'. */
    kindOf(typeId) {
        const a = this.analysis;
        return a.group(a.type(typeId)?.groupId)?.kind === 'phase' ? 'phase' : 'event';
    }

    /**
     * A new condition of a field, with the first value that fits. The
     * fields 'event' and 'phase' are both a condition on the type.
     */
    conditionFor(field) {
        const a = this.analysis;
        const team = a.teams[0];
        const player = team && team.players[0] ? team.players[0].number : '';
        const first = (kind) => a.types.find(t => this.kindOf(t.id) === kind)?.id;
        const values = {
            event: first('event'),
            phase: first('phase'),
            team: team?.id,
            player,
            involved: player,
            note: ''
        };
        const node = { field: field === 'event' || field === 'phase' ? 'type' : field, value: values[field] || '', not: false };
        if (field === 'player' || field === 'involved') node.team = team?.id || '';
        return node;
    }

    renderCondition(node, parent) {
        const a = this.analysis;
        const row = document.createElement('div');
        row.className = 'analysis-fcond';
        row.classList.toggle('not', Boolean(node.not));
        row.appendChild(this.notButton(node));
        const field = document.createElement('select');
        field.className = 'analysis-field';
        // A type: shown as "Event is" or "Phase is"
        const shown = node.field === 'type' ? this.kindOf(node.value) : node.field;
        const fields = [['event', 'Event is'], ['phase', 'Phase is'], ['team', 'Team of the event is'],
            ['involved', 'Player involved'], ['player', 'Player on the court'], ['note', 'Has a note']];
        if (node.field === 'group') fields.push(['group', 'Event is in bar']); // from an older saved filter
        fields.forEach(([value, text]) => field.add(new Option(text, value, false, shown === value)));
        field.addEventListener('change', () => {
            const not = node.not;
            Object.keys(node).forEach(k => delete node[k]);
            Object.assign(node, this.conditionFor(field.value), { not });
            this.filterChanged(true);
        });
        row.appendChild(field);

        if (node.field !== 'note') {
            const value = document.createElement('select');
            value.className = 'analysis-value';
            if (node.field === 'type') {
                a.groups.filter(group => (group.kind === 'phase' ? 'phase' : 'event') === shown).forEach(group => {
                    const optgroup = document.createElement('optgroup');
                    optgroup.label = group.name;
                    a.typesOf(group.id).forEach(t => optgroup.appendChild(new Option(t.name, t.id, false, t.id === node.value)));
                    value.appendChild(optgroup);
                });
            } else if (node.field === 'group') {
                a.groups.forEach(g => value.add(new Option(g.name, g.id, false, g.id === node.value)));
            } else if (node.field === 'team') {
                [...a.teams, { id: '', name: 'No team' }].forEach(t => value.add(new Option(t.name, t.id, false, t.id === node.value)));
            } else {
                const team = document.createElement('select');
                team.className = 'analysis-value-team';
                a.teams.forEach(t => team.add(new Option(t.name, t.id, false, t.id === node.team)));
                team.addEventListener('change', () => {
                    node.team = team.value;
                    const first = a.team(team.value).players[0];
                    node.value = first ? first.number : '';
                    this.filterChanged(true);
                });
                row.appendChild(team);
                const players = a.team(node.team) ? a.team(node.team).players : [];
                players.forEach(p => value.add(new Option(a.playerLabel(`${node.team}:${p.number}`), p.number, false, p.number === node.value)));
            }
            value.addEventListener('change', () => {
                node.value = value.value;
                this.filterChanged();
            });
            row.appendChild(value);
        }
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

    // Saved filters: for all videos (same setup)

    renderSavedFilters() {
        this.savedFilters.innerHTML = '<option value="">Saved filters…</option>';
        Analysis.savedFilters().forEach(f => this.savedFilters.add(new Option(f.name, f.name)));
    }

    async saveFilter() {
        const text = await Modal.prompt('A name for this filter, e.g. "Goals against".', { title: 'Save filter' });
        const name = (text || '').trim();
        if (!name) return;
        const list = Analysis.savedFilters().filter(f => f.name !== name);
        list.push({ name, filter: JSON.parse(JSON.stringify(this.analysis.filter)) });
        Analysis.storeFilters(list);
        this.renderSavedFilters();
        this.savedFilters.value = name;
        this.app.showToast(`Filter "${name}" saved`);
    }

    useFilter(name) {
        const saved = Analysis.savedFilters().find(f => f.name === name);
        if (!saved) return;
        this.analysis.filter = JSON.parse(JSON.stringify(saved.filter));
        this.filterChanged(true);
    }

    deleteFilter() {
        const name = this.savedFilters.value;
        if (!name) return;
        Analysis.storeFilters(Analysis.savedFilters().filter(f => f.name !== name));
        this.renderSavedFilters();
        this.app.showToast(`Filter "${name}" deleted`);
    }

    /** The scenes that match the filter. Phases only if the filter asks for them. */
    matching() {
        const filter = this.analysis.filter;
        const phases = this.analysis.wantsPhases(filter);
        return this.analysis.scenes(this.editor.player.duration, this.defaults())
            .filter(scene => (phases || scene.group.kind !== 'phase') && Analysis.matches(filter, scene));
    }

    /** What to export: one job for all scenes, or one per player. */
    jobs() {
        const scenes = this.matching();
        const name = AnalysisExport.safe(this.editor.item.filename);
        const o = this.exportOptions;
        if (o.for !== 'players') return [{ name: `${name}-scenes`, title: this.editor.item.filename, ranges: Analysis.ranges(scenes) }];
        const team = this.analysis.team(o.team);
        if (!team) return [];
        return team.players.map(p => {
            const key = `${team.id}:${p.number}`;
            const own = scenes.filter(s => (o.basis === 'court' ? s.players : s.involved).includes(key));
            const label = `${p.number.padStart(2, '0')}${p.name ? `-${p.name}` : ''}`;
            return own.length ? { name: AnalysisExport.safe(label), title: `${this.editor.item.filename}: #${p.number} ${p.name}`.trim(), ranges: Analysis.ranges(own) } : null;
        }).filter(Boolean);
    }

    renderResults() {
        const scenes = this.matching();
        const jobs = this.jobs();
        const ranges = jobs.reduce((n, j) => n + j.ranges.length, 0);
        const total = jobs.reduce((sum, j) => sum + j.ranges.reduce((s, r) => s + r.to - r.from, 0), 0);
        const files = this.exportOptions.for === 'players' ? ` · ${jobs.length} player${jobs.length === 1 ? '' : 's'}` : '';
        document.getElementById('analysisResultsSummary').textContent =
            `${scenes.length} event${scenes.length === 1 ? '' : 's'} match · ${ranges} scene${ranges === 1 ? '' : 's'}${files} · ${EditorUI.clock(total)} in all`;
        const list = document.getElementById('analysisResultsList');
        list.innerHTML = '';
        scenes.slice(0, AnalysisUI.MAX_RESULTS).forEach(scene => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'analysis-result';
            row.style.setProperty('--type-color', scene.type.color);
            const text = this.label(scene);
            const span = scene.group.kind === 'phase' ? ` (${Math.round(scene.end - scene.start)} s)` : '';
            row.textContent = `${EditorUI.clock(scene.start)}  ${text.title}${span}${text.note ? ` — ${text.note}` : ''}`;
            row.title = 'Go there';
            row.addEventListener('click', () => {
                this.closeDialog(this.filterDialog);
                this.select({ eventId: scene.event.id }, true);
            });
            list.appendChild(row);
        });
        document.getElementById('analysisExportBtn').disabled = ranges === 0;
        document.getElementById('analysisFilterPlay').disabled = scenes.length === 0;
    }

    /** On a recorded frame: the drawings and a text box with the scenes of this moment. */
    overlay(ctx, rect, time, range) {
        this.editor.drawing.drawAll(ctx, rect, time);
        const lines = [];
        range.scenes.filter(s => time >= s.from - 0.01 && time <= s.to + 0.01).forEach(s => {
            const text = this.label(s);
            lines.push(text.title);
            if (text.note) lines.push(`“${text.note}”`);
        });
        if (lines.length === 0) return;
        const size = Math.max(14, Math.round(rect.h / 26));
        ctx.save();
        ctx.font = `600 ${size}px system-ui, sans-serif`;
        const width = Math.max(...lines.map(l => ctx.measureText(l).width)) + size;
        const height = lines.length * size * 1.3 + size * 0.6;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        ctx.fillRect(size * 0.6, rect.h - height - size * 0.6, width, height);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'top';
        lines.forEach((line, i) => ctx.fillText(line, size * 1.1, rect.h - height - size * 0.3 + i * size * 1.3));
        ctx.restore();
    }

    async exportScenes() {
        const jobs = this.jobs();
        this.closeDialog(this.filterDialog);
        this.stopPlaylist();
        this.editor.pause();
        const overlay = document.getElementById('editorExportOverlay');
        const progress = document.getElementById('editorExportProgress');
        progress.textContent = '0%';
        overlay.classList.remove('hidden');
        let cancelled = false;
        this.editor.exporter = { cancel: () => { cancelled = true; } };
        try {
            const clip = await this.app.cacheManager.getClip(this.clipId);
            const result = await AnalysisExport.run(clip, jobs, this.exportOptions.mode, {
                onProgress: (part) => { progress.textContent = `${Math.round(part * 100)}%`; },
                cancelled: () => cancelled,
                overlay: (ctx, rect, time, range) => this.overlay(ctx, rect, time, range),
                labels: (scene) => this.label(scene)
            });
            if (result) {
                const base = jobs.length === 1 ? jobs[0].name : `${AnalysisExport.safe(this.editor.item.filename)}-players`;
                const name = `${base}.${result.extension}`;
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

    // ── Play the scenes one after another ──────────────────────────────────

    togglePlaylist() {
        if (this.playlist) this.stopPlaylist();
        else this.startPlaylist();
    }

    startPlaylist() {
        const ranges = Analysis.ranges(this.matching());
        if (ranges.length === 0) {
            this.app.showToast('No scene matches the filter');
            return;
        }
        this.playlist = { ranges, index: 0 };
        this.playRange();
    }

    playRange() {
        const list = this.playlist;
        const range = list.ranges[list.index];
        const text = range.scenes.map(s => this.label(s)).map(t => `${t.title}${t.note ? ` — ${t.note}` : ''}`).join(' | ');
        this.badge.textContent = `${list.index + 1}/${list.ranges.length} · ${text}`;
        this.badge.classList.remove('hidden');
        list.inside = false; // until the player is in the scene, its time may still be the old one
        this.editor.seek(range.from);
        if (!this.editor.runner.active) this.editor.togglePlay();
    }

    /** At the end of a scene: the next one. */
    watchPlaylist() {
        const list = this.playlist;
        if (!list) return;
        const range = list.ranges[list.index];
        if (this.time >= range.from - 0.05 && this.time < range.to - 0.03) list.inside = true;
        if (!list.inside || this.time < range.to - 0.03) return;
        list.index++;
        if (list.index >= list.ranges.length) {
            this.stopPlaylist();
            this.app.showToast('All scenes played');
        } else {
            this.playRange();
        }
    }

    stopPlaylist() {
        if (!this.playlist) return;
        this.playlist = null;
        this.badge.classList.add('hidden');
        this.editor.pause();
    }

    // ── Stats ──────────────────────────────────────────────────────────────

    openStats() {
        const s = this.analysis.stats(this.editor.player.duration);
        const box = document.getElementById('analysisStatsContent');
        box.innerHTML = '';
        const table = (title, head, rows) => {
            const h = document.createElement('h3');
            h.className = 'analysis-setup-title';
            h.textContent = title;
            box.appendChild(h);
            if (rows.length === 0) {
                const p = document.createElement('p');
                p.className = 'form-hint';
                p.textContent = 'Nothing marked yet.';
                box.appendChild(p);
                return;
            }
            const t = document.createElement('table');
            t.className = 'analysis-table';
            const tr = t.createTHead().insertRow();
            head.forEach(text => { tr.insertCell().textContent = text; });
            rows.forEach(row => {
                const r = t.insertRow();
                row.forEach(text => { r.insertCell().textContent = text; });
            });
            box.appendChild(t);
        };
        const totalPhase = s.phases.reduce((sum, r) => sum + r.seconds, 0);
        table('Phases', ['Phase', 'Team', 'Times', 'Time', 'Share'], s.phases.map(r => [r.type.name, r.team ? r.team.name : '—', r.count, EditorUI.clock(r.seconds), `${Math.round((r.seconds / totalPhase) * 100)}%`]));
        table('Events', ['Event', 'Team', 'Count'], s.moments.map(r => [r.type.name, r.team ? r.team.name : '—', r.count]));
        table('Players', ['Player', 'Team', 'On court', 'Involved', 'Goals for', 'Goals against', '+/−'],
            s.players.map(r => [this.analysis.playerLabel(`${r.team.id}:${r.player.number}`), r.team.name, EditorUI.clock(r.seconds), r.involved, r.goalsFor, r.goalsAgainst, r.goalsFor - r.goalsAgainst]));
        this.statsDialog.classList.add('active');
    }

    saveCsv() {
        const name = `${AnalysisExport.safe(this.editor.item.filename)}-stats.csv`;
        AnalysisUI.download(new Blob([this.analysis.statsCsv(this.editor.player.duration)], { type: 'text/csv' }), name);
        this.app.showToast(`Saved ${name}`);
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
        const questions = [];
        if (loaded.video && loaded.video.filename && loaded.video.filename !== filename) questions.push(`This analysis is for "${loaded.video.filename}".`);
        if (!this.analysis.isEmpty()) questions.push('It replaces the events of this video.');
        if (questions.length && !(await Modal.confirm(`${questions.join(' ')} Load it into "${filename}"?`, { ok: 'Load', title: 'Load file' }))) return;
        this.change(() => { this.analysis = loaded.analysis; });
        this.selected = null;
        this.refresh();
        this.app.showToast(`Loaded ${file.name}`);
    }

    // ── The parts of a match ───────────────────────────────────────────────

    /**
     * Full videos of the same camera that follow each other without a gap
     * (a long recording is saved in parts). If this video is one of them,
     * the Join button shows.
     */
    findParts(clipId) {
        const all = this.app.fullVideoManager.getAllFullVideos()
            .filter(v => (v.type === 'full-video' || v.type === 'mjpeg-full-video') && v.sessionId);
        const current = all.find(v => v.sessionId === clipId);
        if (!current) return;
        const same = all.filter(v => v.cameraId === current.cameraId && v.type === current.type).sort((x, y) => x.timestamp - y.timestamp);
        const chains = [];
        same.forEach(v => {
            const chain = chains[chains.length - 1];
            const last = chain && chain[chain.length - 1];
            if (last && Math.abs(v.timestamp - (last.timestamp + last.duration * 1000)) <= AnalysisUI.PART_GAP_MS) chain.push(v);
            else chains.push([v]);
        });
        this.parts = chains.find(chain => chain.includes(current));
        this.joinBtn.classList.toggle('hidden', this.parts.length < 2);
    }

    /** Join the parts into one new full video, with their analyses, and open it. */
    async joinParts() {
        const parts = this.parts;
        const length = parts.reduce((sum, p) => sum + p.duration, 0);
        if (!(await Modal.confirm(`Join ${parts.length} parts (${EditorUI.clock(length)}) into one video? The parts stay.`, { ok: 'Join', title: 'Join match parts' }))) return;
        this.app.showToast('Joining the parts...');
        const first = parts[0];
        const clips = [];
        for (const p of parts) clips.push(await this.app.cacheManager.getClip(p.sessionId));
        const id = `${first.sessionId}_match`;
        const mjpeg = first.type === 'mjpeg-full-video';
        const data = mjpeg
            ? clips.flatMap(c => c.data)
            : await MediaWorkers.run('join', { blobs: clips.map(c => c.data), type: clips[0].data.type });
        const metadata = { ...clips[0].metadata, duration: length, endTime: first.timestamp + length * 1000 };
        if (mjpeg) metadata.frameCount = data.length;
        else metadata.mimeType = data.type;
        await this.app.cacheManager.storeClip(id, first.cameraId, data, metadata);
        const field = EditorDrawing.calibrationOf(first.sessionId);
        if (field) EditorDrawing.storeCalibration(id, field);
        if (parts.some(p => Analysis.has(p.sessionId))) {
            Analysis.merge(parts.map(p => ({ analysis: Analysis.load(p.sessionId), offset: (p.timestamp - first.timestamp) / 1000 }))).save(id);
        }
        const manager = this.app.fullVideoManager;
        const video = manager.addFullVideo(first.cameraId, first.cameraName, {
            sessionId: id,
            duration: length,
            type: first.type,
            frameCount: mjpeg ? data.length : 0,
            size: mjpeg ? data.reduce((n, f) => n + f.size, 0) : data.size,
            mimeType: mjpeg ? undefined : data.type,
            thumbnail: first.thumbnail
        }, first.timestamp);
        video.filename = `${video.filename}-match`;
        manager.saveToStorage();
        this.app.fullVideoUI.renderFullVideo(video);
        this.app.fullVideoUI.updateFullVideosEmptyState();
        await this.editor.open(this.app.fullVideoUI.playerItem(video), { tab: 'studio' });
        this.app.showToast(`Joined: ${video.filename}`);
    }
}
