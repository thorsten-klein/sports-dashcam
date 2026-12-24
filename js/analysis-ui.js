/**
 * AnalysisUI - the Studio: events on a timeline, under the Editor's video.
 *
 * Made for a coach: mark while the video plays, by keyboard or touch.
 * - One bar per group (e.g. Phases, Events) under the seek bar.
 * - A button and a key for each event type, for the picked team.
 *   Types with "ask who" open the player picker at once (scorer, fouler).
 * - Who is on the court, per team: substitution and lineup in a
 *   small picker. The time is taken when the key is pressed.
 * - Undo / redo, notes, involved players, move, delete.
 * - Filter & Export: scenes by events and players (AND / OR / XOR / NOT),
 *   saved filters, one file or one per player, play them in a row.
 * - Save to / load from a file, join the parts of a match.
 *
 * The data: Analysis (js/analysis.js), one per video (clip ID).
 */
class AnalysisUI extends SetupRows {
    static EXPORT_KEY = 'sportsDashcam_analysisExport';
    static MAX_RESULTS = 200; // rows in the result list
    static MAX_UNDO = 200;
    static PART_GAP_MS = 5000; // parts of a match: at most this far apart
    static HOLD_MS = 500; // a button held this long: the other team
    static MAX_ZOOM = 32; // the bars: at most 32 times as wide
    static LOOK_MS = 1500; // scrolled by hand while playing: the view stays this long
    static EDGE_PX = 24;
    static PANEL_KEY = 'sportsDashcam_analysisPanelWidth';
    static LANES_KEY = 'sportsDashcam_analysisBarsHidden';
    static ZOOM_KEY = 'sportsDashcam_analysisBarsZoom';
    static PANEL_HIDDEN_KEY = 'sportsDashcam_analysisPanelHidden';
    static PANEL_UNPINNED_KEY = 'sportsDashcam_analysisPanelUnpinned';
    static LIST_FILTERS_FOLDED_KEY = 'sportsDashcam_analysisListFiltersFolded';
    static PANEL_TABS = ['info', 'draw', 'tag', 'list', 'collections', 'settings'];
    static PANEL_TAB_KEY = 'sportsDashcam_analysisPanelTab';
    static PANEL_MIN = 240; // px: the panel at least this wide
    static VIDEO_MIN = 400; // px: the video side keeps at least this // dragging the playhead this near the edge: the bars scroll
    // The Studio's own keys: [id, default key, what it does]. Changed in the keys dialog.
    static COMMANDS = [
        ['play', ' ', 'Play / pause'],
        ['frameBack', ',', 'One frame back'],
        ['frameForward', '.', 'One frame forward'],
        ['faster', 'shift++', 'Speed 0.1× faster (up to 3×)'],
        ['slower', 'shift+-', 'Speed 0.1× slower (down to 0.5×)'],
        ['help', '?', 'Show Hotkey Overview'],
        ['substitution', 'c', 'Substitution: players out and in'],
        ['involved', 'p', 'Players involved in the selected event'],
        ['note', 'n', 'Note on the selected event'],
        ['move', 'm', 'Move the selected event or drawing to the current time'],
        ['jump', 'j', 'Jump to: events, phases, drawings'],
        ['zoomIn', 'ctrl++', 'Zoom the bars in. Also Ctrl + mouse wheel.'],
        ['zoomOut', 'ctrl+-', 'Zoom the bars out. Also Ctrl + mouse wheel.']
    ];
    static KEYS_KEY = 'sportsDashcam_analysisKeys';
    // Buttons that show a Studio key in their title, e.g. "Bars: zoom in (Ctrl + +)"
    static DOUBLE_MS = 500; // a double click: at most this long, and this far apart
    static DOUBLE_PX = 10;
    // The kinds of items in the List, for its filter "Type:"
    static LIST_KINDS = [['phase', 'Phases'], ['event', 'Events'], ['substitution', 'Substitutions'], ['scene', 'Scenes'], ['drawing', 'Drawings'], ['voice', 'Voice']];

    static KEY_TITLES = { analysisZoomIn: 'zoomIn', analysisZoomOut: 'zoomOut' };

    constructor(editor) {
        super();
        this.editor = editor;
        this.app = editor.app;
        this.analysis = null;
        this.clipId = null;
        this.selected = null; // { eventId }, { teamId, time } (a lineup change) or { drawing } (its time)
        this.undoStack = []; // earlier states of the analysis
        this.redoStack = [];
        // One history for events and drawings: which kind each step was
        this.order = [];
        this.redoOrder = [];
        this.playlist = null;
        this.item = null; // clicked in the List or a collection: { id, inside }. Playing pauses at its end
        this.parts = [];
        this.lanesKey = '';
        this.stateKey = '';
        this.jumpTab = 'all'; // Jump to: 'all', the id of a bar, or 'drawing'. See shownTab()
        this.listKinds = new Set(); // the List's "Type:" filter (see LIST_KINDS); empty: all
        this.jumpTypes = new Set(); // Jump to: the types picked (none: all). See jumpTypesIn()
        this.jumpTeams = new Set(); // Jump to: the teams picked (none: all)
        this.jumpWho = null; // Jump to: { players, where: 'involved' or 'court', match: 'one' or 'all' }, null: no player filter
        this.jumpFolded = true; // the filters of the dialog: see foldJumpFilters()
        this.zoom = 1; // the bars: 1 = the whole video
        this.followAt = null; // where the playhead was last: follow it when it moves
        this.lookUntil = 0; // performance.now() until which the view does not follow
    }

    init() {
        AnalysisUI.newKeys();
        const commandKeyValues = Object.values(AnalysisUI.commandKeys());
        Analysis.addHighlight(commandKeyValues);
        Analysis.replaceStandard(commandKeyValues);
        Analysis.addPaused(commandKeyValues);
        Analysis.newKeys(commandKeyValues);
        const $ = (id) => document.getElementById(id);
        this.lanes = $('analysisLanesContent');
        this.lanesScroll = $('analysisLanesScroll');
        // Its width, kept: reading it after the page changed makes the browser lay it out (slow while dragging)
        this.lanesSize = null;
        new ResizeObserver(() => { this.lanesSize = null; }).observe(this.lanes);
        // The zoom of last time (the bars may not be on the screen yet: no scrolling now)
        const savedZoom = Number(localStorage.getItem(AnalysisUI.ZOOM_KEY));
        if (savedZoom > 1 && savedZoom <= AnalysisUI.MAX_ZOOM) this.showZoom(savedZoom);
        this.showLanes(localStorage.getItem(AnalysisUI.LANES_KEY) !== '1');
        $('analysisLanesToggle').addEventListener('click', () => {
            const show = $('analysisLanes').classList.contains('closed');
            localStorage.setItem(AnalysisUI.LANES_KEY, show ? '0' : '1');
            this.showLanes(show);
        });
        this.showPanel(localStorage.getItem(AnalysisUI.PANEL_HIDDEN_KEY) !== '1');
        const setPanel = (show) => {
            localStorage.setItem(AnalysisUI.PANEL_HIDDEN_KEY, show ? '0' : '1');
            this.showPanel(show);
        };
        this.setPanel = setPanel;
        this.pinPanel(localStorage.getItem(AnalysisUI.PANEL_UNPINNED_KEY) !== '1');
        $('analysisPanelPin').addEventListener('click', () => {
            const pin = this.editor.main.classList.contains('panel-unpinned');
            localStorage.setItem(AnalysisUI.PANEL_UNPINNED_KEY, pin ? '0' : '1');
            this.pinPanel(pin);
        });
        // Not pinned: a click outside hides it. The click still does its own work,
        // but not on the video: that press only closes it, it does not play (closingPress).
        // Not in the Draw tab: there you draw on the video and pick the next tool.
        // Undo, redo and dialogs do not count, and the buttons that show or hide it do that themselves.
        // The pin is only there while the sidebar is open and can lie over the video.
        document.addEventListener('pointerdown', (e) => {
            if (!this.editor.main.classList.contains('panel-unpinned') || !$('analysisPanelPin').offsetWidth) return;
            const draw = $('analysisPanelDraw');
            if (this.panel.contains(draw) && !draw.classList.contains('hidden')) return;
            const inside = '#analysisPanel, #analysisPanelResizer, #analysisOpeners, #editorUndo, #editorRedo, .analysis-float, .dialog-overlay, .toast, .context-menu';
            if (e.target.closest(inside)) return;
            this.closingPress = e;
            setPanel(false);
        }, true);
        // The tabs of the sidebar, and the buttons on the video that open it
        this.panelList = $('analysisPanelList');
        this.listRows = $('analysisListRows');
        this.listFilters = $('analysisListFilters');
        this.watchTabs($('analysisJumpTabs'));
        // Tabs can float in their own windows (PanelFloat); the sidebar shows one of the others
        this.panel = $('analysisPanel');
        this.float = new PanelFloat(this);
        this.layout = new PanelLayout(); // "Edit" at the top of each tab
        const savedTab = localStorage.getItem(AnalysisUI.PANEL_TAB_KEY);
        this.showPanelTab(this.float.docked(AnalysisUI.PANEL_TABS.includes(savedTab) ? savedTab : 'tag'));
        this.keepOpenersVisible();
        this.watchPanelCover();
        this.watchRateOverflow();
        const openTab = (tab, show) => {
            // In its own window: that window shows
            if (this.float.isFloating(tab)) {
                this.float.show(tab, true);
                return;
            }
            localStorage.setItem(AnalysisUI.PANEL_TAB_KEY, tab);
            this.showPanelTab(tab);
            if (!show) return;
            setPanel(true);
            $('analysisPanel').scrollIntoView({ block: 'nearest' }); // phone: it is below the video
        };
        this.openTab = openTab;
        document.querySelectorAll('[data-panel-tab]').forEach(button => button.addEventListener('click', () => {
            // In its own window: show or hide that window
            if (this.float.isFloating(button.dataset.panelTab)) {
                this.float.toggle(button.dataset.panelTab);
                return;
            }
            const onVideo = button.classList.contains('analysis-opener');
            // On the video, its tab is open already: hide the sidebar
            if (onVideo && button.classList.contains('active') && !this.editor.main.classList.contains('panel-closed')) {
                setPanel(false);
                return;
            }
            openTab(button.dataset.panelTab, onVideo);
        }));
        // A double click on an item of the bars, or on a drawing: the Info tab
        [$('analysisLanesScroll'), $('editorMarkers').parentElement].forEach(box => {
            this.watchDoubleClick(box, '[data-event], .analysis-substitution, .analysis-drawing, .analysis-voice, .analysis-label-mark, .editor-marker', () => openTab('info', true));
        });
        // The same for the List
        this.watchDoubleClick(this.listRows, '.analysis-result, .analysis-drawing-item', () => openTab('info', true));
        // Zoom: buttons, Ctrl with + or -, Ctrl + wheel (also a pinch on a trackpad)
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
        this.joinBtn = $('analysisJoinBtn');
        this.jumpBox = $('analysisJump');
        this.jumpTabs = $('analysisJumpTabs');
        this.jumpFilters = $('analysisJumpFilters');
        // A drawing changed: a step in the one history of the Studio
        this.editor.board.onStep = () => this.step('drawing');
        this.picker = new AnalysisPicker();

        document.querySelectorAll('.analysis-time-tools [data-jump]').forEach(button => {
            button.addEventListener('click', () => this.jump(Number(button.dataset.jump)));
        });
        $('analysisRateMore').addEventListener('click', (e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const overlaysOn = this.editor.overlaysOn;
            const loopOn = document.getElementById('editorLoop').getAttribute('aria-pressed') === 'true';
            const speedRow = document.createElement('div');
            speedRow.className = 'context-menu-speed';
            const label = document.createElement('span');
            label.className = 'analysis-speed-text';
            const val = document.createElement('span');
            val.className = 'context-menu-speed-value';
            const syncSpeed = () => {
                const { value } = this.editor.speed;
                val.textContent = `${this.studio ? Number(value).toFixed(1) : value}×`; // QuickDraw has 0.25 too
            };
            syncSpeed();
            label.innerHTML = '<span class="analysis-control-label">Speed:</span> ';
            label.append(val);
            const stepBtn = (text, delta, title) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'analysis-tool';
                btn.textContent = text;
                btn.title = title;
                btn.addEventListener('click', () => {
                    this.changeSpeed(delta);
                    syncSpeed();
                });
                return btn;
            };
            speedRow.append(stepBtn('−', -0.1, 'Slower'), label, stepBtn('+', 0.1, 'Faster'));
            // The buttons that are not on the screen. (.hidden: not for this tab)
            const entries = [
                ['editorJumpTo', 'format_list_bulleted', 'Jump to…'],
                ['editorExportFrame', 'photo_camera', 'Export frame'],
                ['editorExport', 'movie', 'Export video ...'],
                ['editorOverlays', 'pause_presentation', `Overlays: ${overlaysOn ? 'On' : 'Off'}`],
                ['editorLoop', 'repeat', `Loop: ${loopOn ? 'On' : 'Off'}`],
                ['editorSettingsBtn', document.querySelector('#editorSettingsBtn svg').outerHTML, 'Court setting']
            ].map(([id, icon, text]) => ({ button: $(id), icon, text, run: () => $(id).click() }))
                .filter(({ button }) => button.offsetParent === null && !button.classList.contains('hidden'));
            ContextMenu.open([
                ...entries,
                speedRow
            ], box.left, box.bottom + 4, e.currentTarget);
        });
        this.listFilterMode = 'basic'; // 'basic': chips in the List tab; 'extended': the Filter modal
        this.listFiltersFolded = localStorage.getItem(AnalysisUI.LIST_FILTERS_FOLDED_KEY) === '1';
        this.filterSnapshot = null; // saved before editing in the Filter modal so Close reverts
        const toggleFold = () => {
            this.listFiltersFolded = !this.listFiltersFolded;
            localStorage.setItem(AnalysisUI.LIST_FILTERS_FOLDED_KEY, this.listFiltersFolded ? '1' : '0');
            this.panelListKey = null;
            this.renderPanelList();
        };
        $('analysisFilterBasic').addEventListener('click', () => {
            if (this.listFilterMode === 'basic') toggleFold();
            else {
                this.listFiltersFolded = false;
                localStorage.setItem(AnalysisUI.LIST_FILTERS_FOLDED_KEY, '0');
                this.setListFilterMode('basic');
            }
        });
        $('analysisFilterFold').addEventListener('click', toggleFold);
        this.listMore = false; // "More": the other filters and lists show
        $('analysisListMoreBtn').addEventListener('click', () => {
            this.listMore = !this.listMore;
            this.showListTools();
        });
        $('analysisFilterBtn').addEventListener('click', () => this.openFilter());
        $('analysisListToCurrent').addEventListener('click', () => this.scrollListToCurrent());
        $('analysisCollectionToCurrent').addEventListener('click', () => this.scrollListToCurrent(this.collectionsList));
        // Full list, Full collection: its rows in a big window, and back (after `home`)
        const full = $('analysisFullListDialog');
        this.fullOf = null; // open: { rows, home }
        const openFull = (rows, home) => {
            this.fullOf = { rows, home };
            $('analysisFullListBody').append(rows);
            this.updateFullTitle();
            full.classList.add('active');
        };
        $('analysisListFull').addEventListener('click', () => openFull(this.listRows, $('analysisListMeta')));
        // All items: the List without its filters, while the window is open
        this.listAll = false;
        $('analysisListAll').addEventListener('click', () => {
            this.listAll = true;
            this.renderPanelList();
            openFull(this.listRows, $('analysisListMeta'));
        });
        $('analysisCollectionFull').addEventListener('click', () => openFull(this.collectionsList, $('analysisCollectionMeta')));
        const closeFull = () => {
            full.classList.remove('active');
            this.fullOf.home.after(this.fullOf.rows);
            this.fullOf = null;
            if (this.listAll) {
                this.listAll = false;
                this.renderPanelList(); // its filters again
            }
        };
        // Its room for 3: measured when its size changes (shown, another width, new items, the Full list),
        // after the layout. Right after drawing, a row is not its final height yet.
        const rowsObserver = new ResizeObserver(entries => entries.forEach(entry => this.fitRows(entry.target)));
        [this.listRows, $('analysisCollectionsList')].forEach(rows => rowsObserver.observe(rows));
        $('analysisFullListClose').addEventListener('click', closeFull);
        // A click on an item: it goes there (its own click), then the window closes. Not its menu.
        $('analysisFullListBody').addEventListener('click', (e) => {
            if (e.target.closest('.analysis-list-item') && !e.target.closest('.analysis-list-menu')) closeFull();
        });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && full.classList.contains('active')) closeFull(); });
        this.exportFrom = null; // Filter / Export dialog: null: Extended Filter; else export only these: { name, ids }
        const ids = (scenes) => scenes.map(s => s.event.id);
        $('analysisCollectionExport').addEventListener('click', () => this.openFilter({ name: this.currentCollection().name, ids: ids(this.collected()) }));
        $('analysisSaveBtn').addEventListener('click', () => this.saveFile());
        this.autoSaving = Promise.resolve();
        setInterval(() => this.autoSave(), AnalysisUI.AUTO_SAVE_MS);
        this.joinBtn.addEventListener('click', () => this.joinParts());
        this.loadInput = $('analysisLoadInput');
        $('analysisLoadBtn').addEventListener('click', () => this.loadInput.click());
        this.loadInput.addEventListener('change', async () => {
            const [file] = this.loadInput.files; // "change": a file was picked
            this.loadInput.value = '';
            await this.loadFile(file);
        });

        // Settings tab: the setup
        this.teamRows = $('analysisSetupTeams');
        this.groupRows = $('analysisSetupGroups');
        $('analysisAddTeam').addEventListener('click', () => this.addSetup(s => {
            s.teams.push({ id: Analysis.newId('team'), name: TeamLibrary.freeName(s.teams.map(t => t.name)), color: '#94a3b8', players: Analysis.numbered(1, 14) });
        }, () => this.teamRows, '.analysis-setup-team'));
        $('analysisAddGroup').addEventListener('click', () => this.addSetup(s => {
            s.groups.push({ id: Analysis.newId('group'), name: 'New bar', kind: 'moment', endKey: null });
        }, () => this.groupRows, '.analysis-setup-group'));
        this.presetSelect = $('analysisPreset');
        $('analysisPresetManage').addEventListener('click', () => {
            this.app.openSettingsDialog();
            this.app.switchSettingsTab('presets');
        });
        // '': Custom, as it was before. Used events that it does not have: asked first
        this.presetSelect.addEventListener('change', () => this.editSetup(s => {
            const id = this.presetSelect.value;
            const { groups, types } = id ? PresetLibrary.load().find(p => p.id === id) : PresetLibrary.loadCustom();
            if (id && !PresetLibrary.match(s)) PresetLibrary.saveCustom(s);
            Object.assign(s, { groups, types });
        }, this.presetWarning(this.presetSelect.selectedOptions[0].textContent)));

        // Filter dialog
        this.filterDialog = $('analysisFilterDialog');
        this.filterTree = $('analysisFilterTree');
        this.savedFilters = $('analysisSavedFilters');
        $('analysisFilterClose').addEventListener('click', () => this.closeDialog(this.filterDialog));
        $('analysisFilterCancel').addEventListener('click', () => this.closeDialog(this.filterDialog));
        $('analysisFilterApply').addEventListener('click', () => this.applyFilter());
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
        this.exportOptions = { mode: 'fast', ...saved };
        // Files: one for all, or one per scene (an old "one per player": one for all)
        this.exportOptions.for = saved.for === 'scenes' ? 'scenes' : 'all';
        document.querySelectorAll('#analysisExportMode .choice-btn').forEach(button => {
            button.addEventListener('click', () => this.setExport({ mode: button.dataset.mode }));
        });
        document.querySelectorAll('#analysisExportFor .choice-btn').forEach(button => {
            button.addEventListener('click', () => this.setExport({ for: button.dataset.for }));
        });

        // Help
        $('studioDrawKeysSame').addEventListener('change', (e) => {
            localStorage.setItem(EditorDrawing.KEYS_KEY, JSON.stringify({ ...EditorDrawing.savedKeys(), own: !e.target.checked }));
            this.toolKeysChanged();
        });
        this.createEvent = new CreateEvent(this);
        this.helpDialog = $('analysisHelpDialog');
        $('analysisHelpClose').addEventListener('click', () => this.closeDialog(this.helpDialog));

        this.adjust = new AnalysisAdjust(this);

        // Collections tab, and the dialog to add a scene
        this.collectionsList = $('analysisCollectionsList');
        this.collectionId = null; // the one of the dropdown
        this.collectionSelect = $('analysisCollectionSelect');
        this.collectionSelect.addEventListener('change', () => {
            this.collectionId = this.collectionSelect.value;
            this.renderCollections();
        });
        $('analysisCollectionPlay').addEventListener('click', () => this.toggleCollectionPlay());
        $('analysisCollectionPlayScene').addEventListener('click', () => this.playCollectionScene());
        // Dialog: all collections
        this.manageDialog = $('analysisManageDialog');
        this.manageRows = $('analysisManageRows');
        $('analysisCollectionManage').addEventListener('click', () => {
            this.renderManage();
            this.manageDialog.classList.add('active');
        });
        $('analysisManageNew').addEventListener('click', () => this.newCollection());
        $('analysisManageFromBasic').addEventListener('click', () => this.openCollectionEdit());
        // Dialog: a collection's name, and its Basic filter
        this.editDialog = $('analysisCollectionEditDialog');
        $('analysisCollectionEditSave').addEventListener('click', () => this.saveCollectionEdit());
        ['analysisCollectionEditCancel', 'analysisCollectionEditClose'].forEach(id => $(id).addEventListener('click', () => this.closeDialog(this.editDialog)));
        $('analysisCollectionEditName').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('analysisCollectionEditSave').disabled) this.saveCollectionEdit(); });
        $('analysisCollectionEditName').addEventListener('input', () => this.checkCollectionEdit());
        $('analysisManageFromMatrix').addEventListener('click', () => {
            this.closeDialog(this.manageDialog);
            this.openMatrix(true);
        });
        ['analysisManageClose', 'analysisManageDone'].forEach(id => $(id).addEventListener('click', () => this.closeDialog(this.manageDialog)));
        this.collectDialog = $('analysisCollectDialog');
        this.collectName = $('analysisCollectName');
        this.collectName.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.collectNew(); });
        $('analysisCollectCreate').addEventListener('click', () => this.collectNew());
        ['analysisCollectClose', 'analysisCollectCancel'].forEach(id => $(id).addEventListener('click', () => this.closeDialog(this.collectDialog)));

        // Dialog: the General Lineup of a team
        this.lineupDialog = $('analysisLineupDialog');
        this.lineupTeam = null; // the team in the dialog
        ['analysisLineupClose', 'analysisLineupDone'].forEach(id => $(id).addEventListener('click', () => this.closeDialog(this.lineupDialog)));
        this.lineupRows = $('analysisLineupRows');
        $('analysisLineupAdd').addEventListener('click', () => this.openPlayer());
        this.playerDialog = $('analysisPlayerDialog');
        this.numberInput = $('analysisPlayerNumber');
        this.nameInput = $('analysisPlayerName');
        this.nameList = $('analysisPlayerNames');
        this.playerInfo = $('analysisPlayerInfo');
        this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.createName(); });
        $('analysisPlayerCreate').addEventListener('click', () => this.createName());
        $('analysisPlayerNone').addEventListener('click', () => this.setPlayer(''));
        ['analysisPlayerClose', 'analysisPlayerCancel'].forEach(id => $(id).addEventListener('click', () => this.closeDialog(this.playerDialog)));
        this.lineupFill = $('analysisLineupFill');
        this.lineupFill.addEventListener('click', () => {
            this.setNames(this.lineupTeam, this.savedNames(this.analysis.team(this.lineupTeam)));
        });

        // Dialog: the Player Matrix
        this.matrixDialog = $('analysisMatrixDialog');
        this.matrixTeam = $('analysisMatrixTeam');
        this.matrixTable = $('analysisMatrixTable');
        $('analysisMatrixBtn').addEventListener('click', () => this.openMatrix());
        $('analysisMatrixClose').addEventListener('click', () => this.closeDialog(this.matrixDialog));
        $('analysisMatrixCancel').addEventListener('click', () => this.closeDialog(this.matrixDialog));
        $('analysisMatrixApply').addEventListener('click', () => this.applyMatrixPick());
        this.ruleCache = new Map(); // a collection's rule: its items, while nothing changed
        this.matrixTeam.addEventListener('change', () => this.renderMatrix());

        // Dialog: who of the squad plays in this game
        this.squadDialog = $('analysisSquadDialog');
        this.squadTeam = null; // the team in the dialog
        this.squadRows = $('analysisSquadRows');
        this.squadInfo = $('analysisSquadInfo');
        this.squadNumbers = {}; // squad player id: the number typed for a player who does not play yet
        ['analysisSquadClose', 'analysisSquadDone'].forEach(id => $(id).addEventListener('click', () => this.closeDialog(this.squadDialog)));
        $('analysisSquadAll').addEventListener('click', () => this.squadAll(true));
        $('analysisSquadNone').addEventListener('click', () => this.squadAll(false));

        // A click beside a dialog or Escape closes it
        const dialogs = [this.filterDialog, this.helpDialog, this.manageDialog, this.collectDialog, this.lineupDialog, this.playerDialog, this.squadDialog, this.matrixDialog, this.editDialog];
        dialogs.forEach(dialog => {
            dialog.addEventListener('click', (e) => { if (e.target === dialog) this.closeDialog(dialog); });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            // One over another: only the upper one
            const top = dialogs.findLast(dialog => dialog.classList.contains('active'));
            if (top) this.closeDialog(top);
        });
    }

    closeDialog(dialog) {
        if (dialog === this.filterDialog && this.filterSnapshot) {
            this.analysis.filter = this.filterSnapshot;
            this.filterSnapshot = null;
        }
        if (dialog === this.editDialog) this.endRuleDraft();
        dialog.classList.remove('active');
    }

    /** Show the analysis of a video (null: none). */
    load(clipId) {
        this.stopPlaylist();
        this.item = null;
        this.clipId = clipId;
        this.analysis = clipId ? Analysis.load(clipId) : null;
        if (clipId) this.importSceneDetails();
        this.fileState = JSON.stringify(this.analysis); // only changes from now on are auto-saved
        this.autoSaveTold = false;
        this.jumpTypes.clear();
        this.jumpTeams.clear();
        this.jumpWho = null;
        this.collectionId = null;
        this.selected = null;
        this.undoStack = [];
        this.redoStack = [];
        this.order = [];
        this.redoOrder = [];
        this.parts = [];
        this.joinBtn.classList.add('hidden');
        if (clipId) this.findParts(clipId);
        this.refresh();
        this.updateRateOverflow();
    }

    /**
     * Scenes made live with details (long press): their events,
     * once. Deleted ones do not come back.
     */
    importSceneDetails() {
        const a = this.analysis;
        const fresh = this.editor.sceneMoments().filter(({ scene }) => !a.imported.includes(scene.id));
        if (!fresh.length) return;
        fresh.forEach(({ scene, time }) => {
            a.addSceneDetails(scene.details, time);
            a.imported.push(scene.id);
        });
        a.save(this.clipId);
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
        const beforeWrongPhases = this.analysis.wrongPhases().map(e => e.id);
        this.undoStack.push(JSON.stringify(this.analysis.toJSON()));
        if (this.undoStack.length > AnalysisUI.MAX_UNDO) {
            this.undoStack.shift();
            const firstEvent = this.order.indexOf('events');
            if (firstEvent >= 0) this.order.splice(firstEvent, 1);
        }
        this.redoStack = [];
        const result = fn(this.analysis);
        this.step('events');
        this.changed();
        const wrong = this.analysis.wrongPhases().filter(e => !beforeWrongPhases.includes(e.id));
        if (wrong.length) this.app.showToast(`Same phase as the previous one at ${wrong.map(e => EditorUI.clock(e.time)).join(', ')} — can be dropped.`);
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
        const board = this.editor.board;
        // A step that cannot go (e.g. undone in the Editor tab meanwhile): skip it
        const can = (kind) => (kind === 'drawing'
            ? (back ? board.undoStack : board.redoStack)
            : (back ? this.undoStack : this.redoStack)).length > 0;
        let kind = from.pop();
        while (kind && !can(kind)) kind = from.pop();
        if (!kind) {
            this.app.showToast(back ? 'Nothing to undo' : 'Nothing to redo');
            return;
        }
        to.push(kind);
        if (kind === 'drawing') {
            if (back) board.undo();
            else board.redo();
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
        this.renderSetup();
        this.renderLineup();
        this.renderSquad();
    }

    /** The dialog "Assign numbers": the General Lineup of a team. */
    openLineup(teamId) {
        this.lineupTeam = teamId;
        this.renderLineup();
        this.lineupDialog.classList.add('active');
    }

    /** The General Lineup: a name for each number of the team. */
    renderLineup() {
        const team = this.analysis?.team(this.lineupTeam);
        if (!team) return;
        document.getElementById('analysisLineupTitle').textContent = `General lineup: ${team.name}`;
        this.lineupDialog.style.setProperty('--team-color', team.color);
        this.lineupFill.classList.toggle('hidden', this.savedNames(team).length === 0);
        this.lineupRows.replaceChildren(...team.players.map(p => this.lineupRow(p)));
    }

    /** A player: the number, the name (a click opens the dialog) and a button to remove. */
    lineupRow({ number, name }) {
        const row = document.createElement('div');
        row.className = 'analysis-lineup-row';
        row.dataset.player = number;
        row.innerHTML = `<span class="analysis-player on"></span>
            <button type="button" class="analysis-lineup-name" title="Pick the name"></button>
            <button type="button" class="analysis-list-menu" title="Remove this player"><span class="material-icons">close</span></button>`;
        const [chip, nameBtn, remove] = row.children;
        chip.textContent = number;
        nameBtn.textContent = name || '<unnamed>';
        nameBtn.classList.toggle('empty', !name);
        nameBtn.addEventListener('click', () => this.openPlayer(number));
        remove.addEventListener('click', () => this.removePlayer(this.lineupTeam, number));
        return row;
    }

    /** The dialog for the name of a player. No number: a new player. */
    openPlayer(number = null) {
        const team = this.analysis.team(this.lineupTeam);
        this.playerNumber = number;
        document.getElementById('analysisPlayerTitle').textContent = number === null ? 'Add player' : `Player #${number}`;
        document.getElementById('analysisPlayerNumberRow').classList.toggle('hidden', number !== null);
        // The next free number
        this.numberInput.value = AnalysisUI.nextNumber(team);
        this.nameInput.value = '';
        this.playerInfo.textContent = '';
        this.renderNames();
        this.playerDialog.classList.add('active');
        if (!this.nameList.children.length) this.nameInput.focus(); // nothing to pick: type one
    }

    /** The number after the highest one of a team. */
    static nextNumber(team) {
        return String(Math.max(0, ...team.players.map(p => Number(p.number)).filter(Number.isFinite)) + 1);
    }

    /** The names to pick. Several players can have the same one. */
    renderNames() {
        const current = this.analysis.player(this.lineupTeam, this.playerNumber)?.name;
        const here = this.analysis.teams.flatMap(t => t.players.map(p => p.name)).filter(Boolean);
        const names = [...new Set([...Analysis.names(), ...here])].sort((a, b) => a.localeCompare(b));
        this.nameList.replaceChildren(...names.map(name => {
            const item = document.createElement('div');
            item.className = 'analysis-name-item';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'choice-btn';
            button.textContent = name;
            button.classList.toggle('active', name === current);
            button.addEventListener('click', () => this.setPlayer(name));
            item.append(button);
            if (!here.includes(name)) {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'analysis-name-remove';
                remove.title = `Delete the name ${name}`;
                remove.innerHTML = '<span class="material-icons">close</span>';
                remove.addEventListener('click', () => {
                    Analysis.saveNames(Analysis.names().filter(n => n !== name));
                    this.renderNames();
                });
                item.append(remove);
            }
            return item;
        }));
    }

    /** The dialog's result: this name ('': none) for the player, or a new player with it. */
    setPlayer(name) {
        const team = this.analysis.team(this.lineupTeam);
        if (this.playerNumber !== null) {
            this.setNames(team.id, [{ number: this.playerNumber, name }]);
        } else {
            const number = this.numberInput.value.trim();
            const problem = !/^[^\s:]+$/.test(number) ? 'Enter a number.' : team.players.some(p => p.number === number) && `#${number} is already in the lineup.`;
            if (problem) {
                this.playerInfo.textContent = problem;
                this.numberInput.focus();
                return;
            }
            this.editPlayers(team.id, players => {
                players.push({ number, name });
                players.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
            });
        }
        this.closeDialog(this.playerDialog);
    }

    /** The dialog's field: a new name for the list. No player has it yet: a click on it picks it. */
    createName() {
        const name = this.nameInput.value.replace(/\s+/g, ' ').trim();
        this.playerInfo.textContent = name ? '' : 'Enter a name.';
        if (name) Analysis.saveNames([...Analysis.names(), name]);
        this.renderNames();
        this.nameInput.value = '';
        this.nameInput.focus(); // ready for the next one
    }

    /** Remove a player from the lineup. Already used in this video: ask first. */
    async removePlayer(teamId, number) {
        const a = this.analysis;
        const key = `${teamId}:${number}`;
        const used = a.events.some(e => e.players.includes(key))
            || a.lineups.some(l => l.teamId === teamId && l.players.includes(number))
            || a.collections.some(c => c.id === key && c.events.length > 0);
        if (used && !(await Modal.confirm(`${a.playerLabel(key)} is used in this video. Remove anyway?`, { ok: 'Remove', danger: true }))) return;
        this.editPlayers(teamId, players => players.splice(players.findIndex(p => p.number === number), 1));
    }

    /** The saved names of a team that this video does not have yet: [{ number, name }]. */
    savedNames(team) {
        const saved = Analysis.lineups()[team.name] || [];
        return saved.filter(s => s.name && team.players.some(p => p.number === s.number && !p.name));
    }

    /** Change the players of a team, here and for the next videos. One undo step. */
    editPlayers(teamId, edit) {
        const team = this.analysis.team(teamId);
        const before = team.players.map(p => ({ ...p }));
        this.change(() => edit(team.players));
        Analysis.saveLineup(team.name, before, team.players);
        this.renderLineup(); // the names were saved just now
    }

    // ── Players for this game: from the squad of the team in the settings ──

    openSquad(teamId) {
        this.squadTeam = teamId;
        this.squadNumbers = {};
        this.squadInfo.textContent = '';
        this.renderSquad();
        this.squadDialog.classList.add('active');
    }

    /**
     * The players of the squad and the ones of this game: [{ squad, game }].
     * squad: the player in the settings (or null), game: the player of this game (or null).
     */
    squadEntries(team) {
        const squad = TeamLibrary.team(team.library)?.squad || [];
        const ids = new Set(squad.map(p => p.id));
        return [
            ...squad.map(p => ({ squad: p, game: team.players.find(g => g.sid === p.id) || null })),
            ...team.players.filter(g => !ids.has(g.sid)).map(g => ({ squad: null, game: g }))
        ];
    }

    renderSquad() {
        const team = this.analysis?.team(this.squadTeam);
        if (!team) return;
        document.getElementById('analysisSquadTitle').textContent = `Players for this game: ${team.name}`;
        this.squadDialog.style.setProperty('--team-color', team.color);
        this.squadRows.dataset.team = team.id;
        this.squadRows.replaceChildren(...this.squadEntries(team).map(entry => this.squadRow(team, entry)));
    }

    /** A player: plays or not, the number for this game, the name. */
    squadRow(team, { squad, game }) {
        const row = document.createElement('label');
        row.className = 'analysis-squad-row';
        row.innerHTML = `<input type="checkbox" title="Plays in this game">
            <input type="text" class="analysis-squad-number" inputmode="numeric" maxlength="4" placeholder="#" title="Number in this game">
            <span class="analysis-squad-name"></span>`;
        const [plays, number, name] = row.children;
        plays.checked = Boolean(game);
        number.value = game ? game.number : (this.squadNumbers[squad.id] ?? squad.number);
        name.textContent = (game?.name || squad?.name) || '<unnamed>';
        name.classList.toggle('empty', !(game?.name || squad?.name));
        if (!squad) {
            const note = document.createElement('small');
            note.textContent = 'not in the squad';
            name.append(' ', note);
        }
        if (squad && game && squad.number && squad.number !== game.number) number.title = `Number in this game (default: ${squad.number})`;
        plays.addEventListener('change', async () => {
            if (plays.checked) this.addToGame(team.id, squad, number.value.trim());
            else await this.removePlayer(team.id, game.number);
            this.renderSquad();
        });
        number.addEventListener('change', () => {
            const value = number.value.trim();
            if (!game) {
                this.squadNumbers[squad.id] = value;
                return;
            }
            if (value !== game.number && this.numberProblem(team, value)) number.value = game.number;
            else if (value !== game.number) this.renumberPlayer(team.id, game.number, value);
            this.renderSquad();
        });
        return row;
    }

    /** Why this number cannot be used in this game, shown in the dialog; or '' if it can. */
    numberProblem(team, number) {
        const problem = !/^[^\s:]+$/.test(number) ? 'Enter a number.'
            : team.players.some(p => p.number === number) ? `#${number} is already in this game.` : '';
        this.squadInfo.textContent = problem;
        return problem;
    }

    /** A player of the squad plays in this game, with this number. */
    addToGame(teamId, squad, number) {
        const team = this.analysis.team(teamId);
        if (this.numberProblem(team, number)) return false;
        this.editPlayers(teamId, players => {
            players.push({ number, name: squad.name, sid: squad.id });
            players.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
        });
        return true;
    }

    /** All of the squad play, or none. "None" asks first for players used in this video. */
    async squadAll(on) {
        const team = this.analysis.team(this.squadTeam);
        if (!team) return;
        const entries = this.squadEntries(team);
        if (on) {
            const add = entries.filter(e => e.squad && !e.game);
            const taken = new Set(team.players.map(p => p.number));
            const ok = add.filter(e => {
                const number = this.squadNumbers[e.squad.id] ?? e.squad.number;
                if (!/^[^\s:]+$/.test(number) || taken.has(number)) return false;
                taken.add(number);
                return true;
            });
            if (ok.length) {
                this.editPlayers(team.id, players => {
                    ok.forEach(e => players.push({ number: this.squadNumbers[e.squad.id] ?? e.squad.number, name: e.squad.name, sid: e.squad.id }));
                    players.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
                });
            }
            this.squadInfo.textContent = ok.length < add.length ? `${add.length - ok.length} without a free number: give them one.` : '';
        } else {
            const a = this.analysis;
            const used = team.players.filter(p => a.events.some(e => e.players.includes(`${team.id}:${p.number}`)) || a.lineups.some(l => l.teamId === team.id && l.players.includes(p.number)));
            if (used.length && !(await Modal.confirm(`${used.length} of them ${used.length === 1 ? 'is' : 'are'} used in this video. Remove all anyway?`, { ok: 'Remove', danger: true }))) return;
            this.editPlayers(team.id, players => players.splice(0));
        }
        this.renderSquad();
    }

    // ── Player Matrix ──────────────────────────────────────────────────────

    /** `pick`: a field makes a collection (Collections → From Player Matrix), else it shows in the List. */
    openMatrix(pick = false) {
        this.matrixPick = pick;
        this.matrixPicked = new Map(); // pick: the picked fields, key → { name, filter }
        document.getElementById('analysisMatrixPick').classList.toggle('hidden', !pick);
        document.getElementById('analysisMatrixActions').classList.toggle('hidden', !pick);
        this.showMatrixPicked();
        const a = this.analysis;
        const current = a.team(this.matrixTeam.value) ? this.matrixTeam.value : (this.currentTeam() || a.teams[0]?.id);
        this.matrixTeam.replaceChildren(...a.teams.map(t => new Option(t.name, t.id, false, t.id === current)));
        this.matrixTeam.closest('.analysis-matrix-bar').querySelector('select').classList.toggle('hidden', a.teams.length < 2);
        this.renderMatrix();
        this.matrixDialog.classList.add('active');
    }

    /**
     * The columns: each phase with "All", then each event type. Not "Paused": no play then.
     * [{ phase, events: [{ name, ids, all }] }]
     */
    matrixColumns() {
        const a = this.analysis;
        const phases = a.groups.filter(g => g.kind === 'phase').flatMap(g => a.typesOf(g.id)).filter(t => t.id !== 'paused');
        const types = a.groups.filter(g => g.kind === 'moment').flatMap(g => a.typesOf(g.id));
        const events = [{ name: 'All', ids: types.map(t => t.id), all: true }, ...types.map(t => ({ name: t.name, ids: [t.id] }))];
        return phases.map(phase => ({ phase, events }));
    }

    /** The filter of one field: one of these events, in this phase (as the team sees it), this player on the court. */
    static matrixFilter(teamId, phaseId, eventIds, number) {
        const types = eventIds.map(id => ({ field: 'type', value: id, not: false }));
        return {
            op: 'all',
            not: false,
            items: [
                types.length === 1 ? types[0] : { op: 'any', not: false, items: types },
                { field: 'during', value: phaseId, team: teamId, not: false },
                { field: 'player', value: number, team: teamId, not: false }
            ]
        };
    }

    renderMatrix() {
        const a = this.analysis;
        const team = a.team(this.matrixTeam.value);
        this.matrixTable.replaceChildren();
        if (!team) return;
        const columns = this.matrixColumns();
        const scenes = a.scenes(this.editor.player.duration, this.defaults()).filter(s => s.group.kind !== 'phase');
        const tint = (color, share) => `color-mix(in srgb, ${color} ${share}%, transparent)`;
        // The head stays at the top: its tint lies on a solid ground, so nothing shines through
        const solid = (color, share) => `linear-gradient(${tint(color, share)}, ${tint(color, share)})`;
        // Head: the phases, below them the events
        const head = document.createElement('thead');
        const phaseRow = head.insertRow();
        const eventRow = head.insertRow();
        const corner = document.createElement('th');
        corner.className = 'analysis-matrix-corner';
        corner.rowSpan = 2;
        corner.textContent = 'Player';
        phaseRow.append(corner);
        columns.forEach(({ phase, events }) => {
            const th = document.createElement('th');
            th.className = 'analysis-matrix-phase';
            th.colSpan = events.length;
            th.textContent = phase.name;
            th.style.backgroundImage = solid(phase.color, 40);
            phaseRow.append(th);
            events.forEach((event, i) => {
                const cell = document.createElement('th');
                cell.className = 'analysis-matrix-event';
                cell.classList.toggle('first', i === 0);
                cell.classList.toggle('all', Boolean(event.all));
                cell.style.backgroundImage = solid(phase.color, 22);
                const text = document.createElement('span');
                text.textContent = event.name;
                cell.title = `${phase.name}: ${event.name}`;
                cell.append(text);
                eventRow.append(cell);
            });
        });
        // A line for each player
        const body = document.createElement('tbody');
        team.players.forEach(player => {
            const row = body.insertRow();
            const name = document.createElement('th');
            name.className = 'analysis-matrix-player';
            name.scope = 'row';
            name.innerHTML = '<span class="analysis-player on"></span><span class="analysis-matrix-name"></span>';
            name.firstChild.textContent = player.number;
            name.firstChild.style.setProperty('--team-color', team.color);
            name.lastChild.textContent = player.name;
            row.append(name);
            const onCourt = scenes.filter(s => s.players.includes(`${team.id}:${player.number}`));
            columns.forEach(({ phase, events }) => events.forEach((event, i) => {
                const filter = AnalysisUI.matrixFilter(team.id, phase.id, event.ids, player.number);
                const count = onCourt.filter(s => Analysis.matches(filter, s)).length;
                const cell = row.insertCell();
                cell.className = 'analysis-matrix-cell';
                cell.classList.toggle('first', i === 0);
                cell.classList.toggle('all', Boolean(event.all));
                cell.style.background = tint(phase.color, count ? 14 : 7);
                // Zero: only a dash, nothing to click. Else the number in a small round badge.
                const pickable = count || this.matrixPick; // a new collection: also an empty field
                const button = document.createElement(pickable ? 'button' : 'span');
                button.className = 'analysis-matrix-field';
                const value = document.createElement('span');
                value.className = 'analysis-matrix-value';
                value.textContent = count ? String(count) : '–';
                button.append(value);
                button.classList.toggle('zero', count === 0);
                button.title = `${a.playerLabel(`${team.id}:${player.number}`)} · ${phase.name} · ${event.name}: ${count}`;
                if (pickable) {
                    button.type = 'button';
                    const name = `${a.playerLabel(`${team.id}:${player.number}`)} · ${phase.name} · ${event.name}`;
                    const key = JSON.stringify(filter);
                    button.classList.toggle('picked', Boolean(this.matrixPicked?.has(key)));
                    button.addEventListener('click', () => {
                        if (!this.matrixPick) return this.useMatrixFilter(filter);
                        // Pick: on or off; Apply makes the collection
                        if (this.matrixPicked.has(key)) this.matrixPicked.delete(key);
                        else this.matrixPicked.set(key, { name, filter });
                        button.classList.toggle('picked', this.matrixPicked.has(key));
                        this.showMatrixPicked();
                    });
                }
                cell.append(button);
            }));
        });
        if (!team.players.length) {
            const row = body.insertRow();
            const cell = row.insertCell();
            cell.colSpan = 1 + columns.reduce((n, c) => n + c.events.length, 0);
            cell.className = 'form-hint';
            cell.textContent = 'This team has no players.';
        }
        this.matrixTable.append(head, body);
    }

    /** Pick: how many fields; Apply only with one. */
    showMatrixPicked() {
        const count = this.matrixPicked.size;
        document.getElementById('analysisMatrixPicked').textContent = count ? `${count} field${count === 1 ? '' : 's'} picked` : '';
        document.getElementById('analysisMatrixApply').disabled = count === 0;
    }

    /** Apply: a collection with the scenes of any of the picked fields. */
    applyMatrixPick() {
        const fields = [...this.matrixPicked.values()];
        const filter = fields.length === 1 ? fields[0].filter : { op: 'any', not: false, items: fields.map(f => f.filter) };
        this.collectionFromRule(fields.map(f => f.name).join(' + '), { kind: 'filter', filter });
    }

    /** A field of the matrix: its filter in the List (Extended Filter). */
    useMatrixFilter(filter) {
        this.analysis.filter = JSON.parse(JSON.stringify(filter));
        this.analysis.save(this.clipId);
        this.closeDialog(this.matrixDialog);
        this.jumpTab = 'all';
        this.setListFilterMode('extended');
        this.openTab('list', true);
    }

    /** Another number for a player in this game: its events and court changes go along. */
    renumberPlayer(teamId, from, to) {
        const before = this.analysis.team(teamId).players.map(p => ({ ...p }));
        if (!this.change(a => a.renumber(teamId, from, to))) return false;
        const team = this.analysis.team(teamId);
        Analysis.saveLineup(team.name, before, team.players);
        this.renderLineup();
        return true;
    }

    /** Set names of players: [{ number, name }]. */
    setNames(teamId, names) {
        this.editPlayers(teamId, players => names.forEach(({ number, name }) => {
            players.find(p => p.number === number).name = name;
        }));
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
     * The team for new events: the first team (your own, first in Settings).
     * Shift + key or holding a button: the other team.
     */
    currentTeam() {
        return this.analysis.teams.length ? this.analysis.teams[0].id : null;
    }

    /** Called on each change of the player (often while playing): only what changed. */
    /** `tick`: on a screen frame while playing. The events are the same as at the last update. */
    update(tick = false) {
        if (!this.analysis || !this.editor.player || !this.studio) return;
        if (!tick) this.countChanges();
        this.updating = true;
        this.watchPlaylist();
        this.watchItem();
        this.renderLanes();
        this.renderPanelList();
        this.renderCollections();
        this.renderCollectionPlay();
        this.renderState();
        this.showMove();
        this.updating = false;
    }

    /** A new number when the events changed since the last look. */
    countChanges() {
        const text = JSON.stringify(this.analysis.toJSON());
        if (text === this.eventsText) return;
        this.eventsText = text;
        this.eventsVersion = (this.eventsVersion || 0) + 1;
    }

    /**
     * The number of the events as they are now: a new number, a change.
     * Looking is slow with many events: an update looks once, and not on
     * each screen frame.
     */
    eventsKey() {
        if (!this.updating) this.countChanges();
        return this.eventsVersion;
    }

    // ── Playing ────────────────────────────────────────────────────────────

    /** Jump `seconds` (playing goes on). */
    jump(seconds) {
        const player = this.editor.player;
        this.editor.seek(Math.min(player.duration, Math.max(0, player.time + seconds)), true);
    }

    /** Speed in 0.1 steps, 0.5x to 3x. QuickDraw: the next one of its speeds. */
    changeSpeed(step) {
        if (!this.studio) {
            const { options, selectedIndex } = this.editor.speed;
            const next = Math.min(options.length - 1, Math.max(0, selectedIndex + Math.sign(step)));
            this.editor.setSpeed(Number(options[next].value));
            return;
        }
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
     * smoothly, also while a drawing stands still.
     */
    headPercent() {
        return (Number(this.editor.seekBar.value) / this.editor.totalTime()) * 100;
    }

    renderLanes() {
        const a = this.analysis;
        const { board } = this.editor;
        const drawings = board.drawings.map(f => [f.time, board.drawingDuration(f), Boolean(f.off), f.freeze, board.visible(f.time).length]);
        const saved = this.editor.videoScenes().map(({ scene, time }) => [scene.id, scene.label, scene.name, time]);
        const key = JSON.stringify([this.editor.totalTime(), this.editor.overlaysOn, drawings, saved, this.editor.voices.key(), this.eventsKey(), this.selected]);
        if (key !== this.lanesKey) {
            this.lanesKey = key;
            this.lanes.innerHTML = '';
            const scenes = a.scenes(this.editor.player.duration);
            if (saved.length) this.lanes.appendChild(this.renderScenesLane());
            a.groups.filter(g => g.kind === 'phase').forEach(group => this.lanes.appendChild(this.renderLane(group, scenes)));
            a.groups.filter(g => g.kind !== 'phase').forEach(group => this.lanes.appendChild(this.renderLane(group, scenes)));
            if (a.lineups.length) this.lanes.appendChild(this.renderSubstitutionsLane());
            if (board.drawings.length) this.lanes.appendChild(this.renderDrawingsLane());
            this.lanes.appendChild(this.renderVoicesLane());
            const total = this.editor.totalTime();
            if (total) {
                this.editor.timelineFreezes().forEach(freeze => {
                    const band = document.createElement('div');
                    band.className = 'analysis-freeze-band';
                    band.style.left = `${(this.editor.shownStart(freeze) / total) * 100}%`;
                    band.style.width = `${(freeze.duration / total) * 100}%`;
                    this.lanes.appendChild(band);
                });
            }
            this.playhead = document.createElement('div');
            this.playhead.className = 'analysis-playhead';
            this.lanes.appendChild(this.playhead);
        }
        // On a whole pixel: the bars scroll by whole pixels, so nothing shakes
        this.lanesSize = this.lanesSize ?? this.lanes.offsetWidth;
        const width = this.lanesSize;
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
        this.showZoom(next);
        localStorage.setItem(AnalysisUI.ZOOM_KEY, String(next)); // kept for next time
        this.lanesWidth = this.lanesSize = this.lanes.offsetWidth;
        this.lanes.style.setProperty('--lanes-width', `${this.lanesWidth}px`);
        view.scrollLeft = part * this.lanesWidth - viewX;
        this.keepLabels();
    }

    /** The zoom of the bars: their width and its number. */
    showZoom(zoom) {
        this.zoom = zoom;
        this.lanes.style.width = `${zoom * 100}%`;
        document.getElementById('analysisZoomValue').textContent = `${zoom}×`;
    }

    /**
     * Drag the playhead on the bars, like the seek bar: the picture follows,
     * and it plays on after if it played. At the edge of a zoomed view the
     * bars scroll. A press on an empty place (a click, also a long one) takes
     * it there, and it follows the press.
     * A finger that first moves up or down scrolls the page instead.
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
        const grab = (e) => {
            view.setPointerCapture(e.pointerId);
            editor.drag = { bar: editor.seekBar, wasPlaying: editor.runner.active };
            this.dragging = true; // the view does not follow the playhead now
            editor.runner.stop();
            move(e);
        };
        view.addEventListener('pointerdown', (e) => {
            if (editor.drag || (e.target.closest('button') && !e.target.closest('.analysis-playhead'))) return;
            if (e.target.closest('.analysis-playhead')) e.preventDefault();
            grab(e);
        });
        view.addEventListener('pointermove', (e) => {
            if (this.dragging) move(e);
        });
        // A finger: sideways it moves the playhead (not the bars); first up or down, the page scrolls
        // (the browser then cancels the press). No menu on a long press.
        let start = null; // where the finger went down
        let sideways = null; // its first move: sideways (true) or up / down (false)
        view.addEventListener('touchstart', (e) => {
            start = [e.touches[0].clientX, e.touches[0].clientY];
            sideways = null;
        }, { passive: true });
        view.addEventListener('touchmove', (e) => {
            if (!this.dragging) return;
            sideways ??= Math.abs(e.touches[0].clientX - start[0]) >= Math.abs(e.touches[0].clientY - start[1]);
            if (sideways) e.preventDefault();
        }, { passive: false });
        view.addEventListener('contextmenu', (e) => { if (this.dragging) e.preventDefault(); });
        const end = (e) => {
            if (!this.dragging) return;
            this.dragging = false;
            editor.endDrag(e.type === 'pointerup' ? shownAt(e) : Number(editor.seekBar.value));
        };
        view.addEventListener('pointerup', end);
        view.addEventListener('pointercancel', end);
    }

    /**
     * A double click on an item (selector `items`) in `box`. Not "dblclick": the
     * first click puts the playhead over a mark, or draws a list again, so the
     * second one does not hit the same element.
     */
    watchDoubleClick(box, items, open) {
        let first = null; // the click on an item
        let second = false;
        box.addEventListener('pointerdown', (e) => {
            second = this.studio && first !== null && e.timeStamp - first.at < AnalysisUI.DOUBLE_MS
                && Math.hypot(e.clientX - first.x, e.clientY - first.y) < AnalysisUI.DOUBLE_PX;
            first = null;
            if (second) e.stopPropagation(); // no drag of the playhead
        }, true);
        box.addEventListener('click', (e) => {
            if (second) {
                second = false;
                e.stopPropagation(); // the first click selected it
                open();
            } else if (e.target.closest(items)) {
                first = { at: e.timeStamp, x: e.clientX, y: e.clientY };
            }
        }, true);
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
        let boxLeft = 0;
        let panelRight = 0;
        let draggedWidth = null;
        handle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            handle.classList.add('dragging');
            boxLeft = main.getBoundingClientRect().left;
            panelRight = document.getElementById('analysisPanel').getBoundingClientRect().right;
            draggedWidth = null;
            dragging = true;
        });
        handle.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const max = Math.max(AnalysisUI.PANEL_MIN, panelRight - boxLeft - AnalysisUI.VIDEO_MIN);
            draggedWidth = Math.round(Math.min(max, Math.max(AnalysisUI.PANEL_MIN, panelRight - e.clientX)));
            set(draggedWidth);
        });
        const end = () => {
            dragging = false;
            handle.classList.remove('dragging');
            if (draggedWidth !== null) {
                localStorage.setItem(AnalysisUI.PANEL_KEY, draggedWidth);
                draggedWidth = null;
            }
        };
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
        handle.addEventListener('dblclick', () => {
            localStorage.removeItem(AnalysisUI.PANEL_KEY);
            set(null);
        });
    }

    /** Show or hide the bars. The button above them stays. */
    showLanes(show) {
        document.getElementById('analysisLanes').classList.toggle('closed', !show);
        document.getElementById('analysisLanesToggle').setAttribute('aria-expanded', String(show));
        document.getElementById('analysisLanesToggleText').textContent = show ? 'Hide bars' : 'Show bars';
    }

    /** Show or hide the sidebar. Its keys work in both cases. */
    showPanel(show) {
        this.editor.main.classList.toggle('panel-closed', !show);
        this.dropDrawTool();
    }

    /** The Studio: a drawing tool and a picked shape only while the Draw tab is on the screen. Else: Select, none. */
    dropDrawTool() {
        const board = this.editor.board;
        if (!this.editor.drawingOff || (board.tool === 'select' && !board.selected)) return;
        board.setTool('select', { toggle: false });
        board.selected = null;
        board.render();
    }

    /** Pinned: the sidebar is next to the video. Not pinned: it lies over the video. */
    pinPanel(pin) {
        this.editor.main.classList.toggle('panel-unpinned', !pin);
        const button = document.getElementById('analysisPanelPin');
        button.setAttribute('aria-pressed', String(pin));
        button.title = pin ? 'Unpin: show the sidebar over the video' : 'Pin: show the sidebar next to the video';
        this.updatePanelCover?.();
    }

    /**
     * Portrait: the sidebar lies over the bottom of the page.
     * The page gets as much room below, so it scrolls to what is hidden.
     */
    watchPanelCover() {
        const { main } = this.editor;
        const panel = document.getElementById('analysisPanel');
        const host = document.getElementById('studioHost');
        this.updatePanelCover = () => {
            const over = getComputedStyle(panel).position === 'fixed';
            // A short page: the sidebar may grow up to the end of its content (more than half the screen)
            const end = Math.max(0, ...[...main.children].filter(el => el.offsetParent && getComputedStyle(el).position !== 'fixed')
                .map(el => el.getBoundingClientRect().bottom + host.scrollTop));
            const room = Math.round(panel.getBoundingClientRect().bottom - end);
            panel.style.maxHeight = over && room > 0 ? `max(50%, ${room}px)` : '';
            main.style.setProperty('--panel-cover', `${over ? panel.offsetHeight : 0}px`);
        };
        const observer = new ResizeObserver(this.updatePanelCover);
        [panel, main].forEach(el => observer.observe(el));
        window.addEventListener('resize', this.updatePanelCover);
    }

    /** Show a tab of the sidebar: 'info' (the selected item), 'draw' (the tools), 'tag' (set events), 'list' (all events and phases), 'collections' or 'settings'. */
    showPanelTab(tab) {
        this.panelTab = tab; // null: all tabs float
        AnalysisUI.PANEL_TABS.forEach(name => {
            if (this.float?.isFloating(name)) return; // its window shows it
            PanelFloat.tabElement(name).classList.toggle('hidden', name !== tab);
        });
        this.markOpeners();
        this.update(); // the list is only drawn while it is shown
    }

    /** Active: the tab open in the sidebar. Floating: its window is shown. */
    markOpeners() {
        this.dropDrawTool(); // another tab, a window shown or hidden
        document.querySelectorAll('[data-panel-tab]').forEach(button => {
            const tab = button.dataset.panelTab;
            const floating = Boolean(this.float?.isFloating(tab));
            button.classList.toggle('active', !floating && tab === this.panelTab);
            button.classList.toggle('floating', floating && this.float.isShown(tab));
        });
    }

    /** A line of tabs that scrolls sideways: also with the mouse wheel. */
    watchTabs(box) {
        box.addEventListener('scroll', () => this.fadeTabs(box));
        box.addEventListener('wheel', (e) => {
            if (e.ctrlKey || box.scrollWidth <= box.clientWidth) return;
            e.preventDefault();
            box.scrollLeft += e.deltaX || e.deltaY;
        }, { passive: false });
        // Shown, or another width
        new ResizeObserver(() => this.showActiveTab(box)).observe(box);
    }

    /** Scroll the open tab into view, with a part of the one next to it. Only the line of tabs moves. */
    showActiveTab(box) {
        const tab = box.querySelector('.active');
        if (tab) {
            const line = box.getBoundingClientRect();
            const { left, right } = tab.getBoundingClientRect();
            const room = 36;
            if (left - room < line.left) box.scrollLeft += left - room - line.left;
            else if (right + room > line.right) box.scrollLeft += right + room - line.right;
        }
        this.fadeTabs(box);
    }

    /** Fade the ends where more tabs are. */
    fadeTabs(box) {
        box.classList.toggle('more-left', box.scrollLeft > 1);
        box.classList.toggle('more-right', box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    }

    /** The unpinned sidebar covers a part of the video: its buttons move to the left of it. */
    keepOpenersVisible() {
        const { stage } = this.editor;
        const panel = document.getElementById('analysisPanel');
        const observer = new ResizeObserver(() => {
            const video = stage.getBoundingClientRect();
            const side = panel.getBoundingClientRect();
            // Below the video, next to it or hidden: nothing is covered
            const over = side.width > 0 && side.top < video.bottom && side.bottom > video.top;
            stage.style.setProperty('--covered', `${over ? Math.max(0, Math.round(video.right - side.left)) : 0}px`);
        });
        [stage, stage.parentElement, panel].forEach(element => observer.observe(element));
    }

    /**
     * No room at the right of the player buttons: the buttons there go into the menu of "…".
     */
    watchRateOverflow() {
        const controls = document.querySelector('.editor-controls');
        const transport = controls.querySelector('.editor-transport');
        const jump = document.getElementById('editorJumpTo');
        this.updateRateOverflow = () => {
            controls.classList.remove('rate-compact');
            if (controls.offsetParent === null) return; // not on the screen
            const right = transport.getBoundingClientRect().right;
            // The first button at the right
            const first = jump.getBoundingClientRect();
            controls.classList.toggle('rate-compact', first.left - right < 6);
        };
        const observer = new ResizeObserver(this.updateRateOverflow);
        observer.observe(controls);
        observer.observe(transport);
    }

    /** Switch between Basic Filter (chips in the List tab) and Extended Filter (modal). */
    setListFilterMode(mode) {
        this.listFilterMode = mode;
        this.panelListKey = null;
        this.renderPanelList();
    }

    /** The scenes shown in the List tab for `tab` (Basic Filter or Extended Filter). */
    listScenes(tab = 'all') {
        if (this.listFilterMode === 'extended') {
            return this.matching().filter(s => tab === 'all' || s.group.id === tab);
        }
        return this.jumpScenes(tab);
    }

    /**
     * The List tab of the sidebar: tabs, filters and rows like "Jump to",
     * each row with a menu. Only when something changed. A click goes there.
     */
    renderPanelList() {
        if (this.panelList.classList.contains('hidden')) return;
        this.checkJumpPlayers();
        const { player, board, voices } = this.editor;
        const tab = 'all'; // the List has no tabs: all of it
        const extended = this.listFilterMode === 'extended';
        const drawings = this.editor.shownDrawings();
        const voiceItems = voices.items;
        // Scenes made live (a full video), like their marks on the timeline
        const scenes = this.editor.videoScenes().sort((a, b) => a.time - b.time);
        const key = JSON.stringify([
            scenes.map(({ scene, time }) => [scene.id, scene.label, scene.name, time, this.editor.shownAt(time)]),
            player.duration, this.eventsKey(), this.defaults(), tab, this.listAll, this.listFilterMode, this.listFiltersFolded, [...this.jumpTypes], [...this.jumpTeams], this.jumpWho, [...this.listKinds],
            board.drawings.length, drawings.map(f => [f, board.visible(f.time).length, this.editor.shownStart(f), this.editor.atDrawing(f)]),
            voiceItems.map(v => [v.id, v.time, v.duration, v.freeze, Boolean(v.off)])
        ]);
        if (key === this.panelListKey) {
            this.markListCurrent(); // another selection: no new rows (fast)
            return;
        }
        this.panelListKey = key;
        document.getElementById('analysisFilterBasic').classList.toggle('active', !extended);
        document.getElementById('analysisFilterBtn').classList.toggle('active', extended);
        const foldBtn = document.getElementById('analysisFilterFold');
        foldBtn.classList.toggle('hidden', extended);
        foldBtn.setAttribute('aria-expanded', String(!this.listFiltersFolded));
        foldBtn.title = this.listFiltersFolded ? 'Expand basic filters' : 'Fold basic filters';
        foldBtn.querySelector('.material-icons').textContent = this.listFiltersFolded ? 'expand_more' : 'expand_less';
        // Nothing marked yet: no filters, only how to begin
        this.listEmpty = ![this.analysis.events, this.analysis.lineups, scenes, drawings, voiceItems].some(items => items.length);
        this.showListTools();
        const showBasic = !extended && !this.listFiltersFolded && !this.listEmpty;
        this.listFilters.classList.toggle('hidden', !showBasic);
        const item = (scene) => this.listItem(scene, this.jumpRow(scene, tab));
        // One flat list in time order: events and phases, substitutions, saved scenes, drawings, voices
        const { editor } = this;
        const entries = [
            ...(this.listAll ? this.analysis.scenes(player.duration, this.defaults()) : extended ? this.listScenes(tab) : this.jumpScenes(tab)).map(scene => ({
                kind: this.kindOf(scene.event.typeId), time: scene.start, make: () => item(scene), current: () => scene.event.id === this.selectedId()
            })),
            ...(this.listAll ? this.analysis.lineups : extended ? [] : this.jumpSubstitutions(tab)).map(lineup => ({
                kind: 'substitution', time: lineup.time, make: () => this.substitutionItem(lineup), current: () => this.selectedLineup() === lineup
            })),
            ...scenes.map(place => ({
                kind: 'scene', time: editor.shownAt(place.time), make: () => this.savedSceneItem(place), current: () => this.selectedScene()?.scene.id === place.scene.id
            })),
            ...drawings.map(f => ({ kind: 'drawing', time: editor.shownStart(f), make: () => this.drawingItem(f), current: () => this.selectedDrawing() === f })),
            ...voiceItems.map((v, i) => ({ kind: 'voice', time: editor.shownStart(v), make: () => this.voiceItem(v, i), current: () => this.selectedVoice() === v }))
        ].sort((a, b) => a.time - b.time);
        // Basic filter: "Type:" first, with the kinds in the list. Players: only while one is picked
        // (Player Matrix, Jump to), to see and drop it.
        if (showBasic) {
            const kinds = AnalysisUI.LIST_KINDS.filter(([kind]) => this.listKinds.has(kind) || entries.some(e => e.kind === kind));
            this.listFilters.replaceChildren(this.listKindLine(kinds), ...this.jumpLines(tab, Boolean(this.jumpWho)));
        }
        const picked = this.listKinds;
        const shown = extended || this.listAll ? entries : entries.filter(e => !picked.size || picked.has(e.kind));
        const rows = shown.map(entry => entry.make());
        this.listMarks = shown.map((entry, i) => [rows[i].firstElementChild, entry.current]); // its row, and if it is selected
        this.markListCurrent();
        if (!rows.length) rows.push(extended ? this.hint('No scene matches the filter.') : (picked.size ? this.hint('None of these yet.') : this.jumpEmpty(tab)));
        const scroll = this.listRows.scrollTop;
        this.listRows.replaceChildren(...rows);
        this.listRows.scrollTop = scroll;
        // Without titles and hints
        const count = this.listRows.querySelectorAll('.analysis-list-item').length;
        document.getElementById('analysisListCount').textContent = `${count} item${count === 1 ? '' : 's'}`;
        this.updateFullTitle();
        document.getElementById('analysisListToCurrent').disabled = count === 0;
    }

    /** The List: "More" shows the other filters. They stay while one is used. An empty List has no tools. */
    showListTools() {
        const more = this.listMore || this.listFilterMode === 'extended';
        const button = document.getElementById('analysisListMoreBtn');
        button.classList.toggle('active', more);
        button.setAttribute('aria-expanded', String(more));
        document.getElementById('analysisListMore').classList.toggle('hidden', !more || this.listEmpty);
        document.getElementById('analysisListFilterMode').classList.toggle('hidden', this.listEmpty);
        document.getElementById('analysisListMeta').classList.toggle('hidden', this.listEmpty);
    }

    /** The List: mark the selected item (its row gets "current"). */
    markListCurrent() {
        this.listMarks.forEach(([row, current]) => row.classList.toggle('current', current()));
    }

    /** Scroll the List tab: at the top is the first item at the video position, else the nearest one before it. It is marked shortly. */
    scrollListToCurrent(rows = this.listRows) {
        const items = [...rows.querySelectorAll('[data-time]')];
        const time = (el) => Number(el.dataset.time);
        const near = Math.max(Analysis.SAME_TIME, this.editor.player.frame / 2 + 0.001);
        const latest = Math.max(...items.map(time).filter(t => t <= this.time + near));
        const target = items.find(el => Math.abs(time(el) - latest) <= near) || items[0]; // all are later: the first
        rows.scrollTop += target.getBoundingClientRect().top - rows.getBoundingClientRect().top;
        // A short mark on it; a new click starts it again
        target.classList.remove('analysis-list-flash');
        void target.offsetWidth;
        target.classList.add('analysis-list-flash');
        target.addEventListener('animationend', () => target.classList.remove('analysis-list-flash'), { once: true });
    }

    /**
     * The title of the big window and a small line below it.
     * The List: "Full filtered list - N items", its filters below; all of it: "All items - N items". A collection: "Full collection - <name>", "N items" below.
     */
    updateFullTitle() {
        if (!this.fullOf) return;
        const count = this.fullOf.rows.querySelectorAll('.analysis-list-item').length;
        const items = `${count} item${count === 1 ? '' : 's'}`;
        const list = this.fullOf.rows === this.listRows;
        document.getElementById('analysisFullListTitle').textContent = list
            ? `${this.listAll ? 'All items' : 'Full filtered list'} - ${items}` : `Full collection - ${this.currentCollection()?.name ?? ''}`;
        document.getElementById('analysisFullListCount').textContent = list ? (this.listAll ? '' : this.listFilterText()) : items;
    }

    /** The filters of the List that pick something (not "All"), e.g. "Type: Events · Teams: Team A". */
    listFilterText() {
        return this.listFilterMode === 'extended' ? 'Extended Filter' : this.basicFilterText();
    }

    /** The Basic filter, as text; empty: it picks all. */
    basicFilterText() {
        const a = this.analysis;
        const names = (list) => list.map(x => x.name).join(', ');
        const types = [...a.types, this.substitutionFilterType()].filter(t => this.jumpTypes.has(t.id));
        return [
            ['Type:', names(AnalysisUI.LIST_KINDS.filter(([kind]) => this.listKinds.has(kind)).map(([, name]) => ({ name })))],
            ['Teams:', names(a.teams.filter(t => this.jumpTeams.has(t.id)))],
            ['Phases:', names(types.filter(t => this.kindOf(t.id) === 'phase'))],
            ['Events:', names(types.filter(t => this.kindOf(t.id) !== 'phase'))],
            ['Players:', (this.jumpWho?.players || []).map(k => a.playerLabel(k, a.teams.length > 1)).join(', ')]
        ].filter(([, text]) => text).map(([name, text]) => `${name} ${text}`).join(' · ');
    }

    /**
     * Portrait: the List and a Collection are as high as 3 items (also with fewer), they scroll
     * for the others. Not in the Full list. 3 times a scene's row: its size does not change with
     * the selection or the time. No scene there: the last one seen, else about 69 px.
     */
    fitRows(rows) {
        if (!rows.offsetParent) return; // hidden: nothing to measure
        this.rowHeight = rows.querySelector('.analysis-scene-item')?.offsetHeight || this.rowHeight || 69;
        const small = matchMedia('(orientation: portrait)').matches && !rows.closest('#analysisFullListBody');
        const { rowGap, paddingTop, paddingBottom } = getComputedStyle(rows);
        const room = 3 * this.rowHeight + 2 * parseFloat(rowGap) + parseFloat(paddingTop) + parseFloat(paddingBottom);
        rows.style.height = small ? `${room}px` : '';
    }

    /** A row for a scene with its menu; a click: go there, playing pauses at its end. `more`: more entries for the menu. */
    listItem(scene, row, more = []) {
        const { id } = scene.event;
        row.addEventListener('click', () => {
            this.leavePlaylist();
            this.item = { id, inside: false };
        });
        const item = this.withMenu(row, [
            { icon: 'edit', text: 'Rename', run: () => this.rename(id) },
            { icon: 'tune', text: 'Adjust', run: () => this.adjust.open({ eventId: id }) },
            { icon: 'playlist_add', text: 'Add to Collection', run: () => this.openCollect(id) },
            ...more,
            { icon: 'delete', text: 'Delete', run: () => {
                if (this.selectedId() === id) this.selected = null;
                this.change(a => a.removeEvent(id));
            } }
        ]);
        item.dataset.time = String(scene.start);
        item.classList.add('analysis-scene-item');
        return item;
    }

    /** A row for a drawing. A click anywhere goes there. */
    drawingButton(drawing) {
        const { editor } = this;
        const row = editor.drawingRow(drawing);
        row.classList.add('analysis-drawing-item');
        row.classList.toggle('current', this.selectedDrawing() === drawing);
        // A click anywhere selects it. Its buttons do their own work.
        row.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            editor.closeJump();
            editor.openDrawing(drawing);
        });
        // Delete is in the menu, the duration is in Info
        row.querySelectorAll('.editor-drawing-remove, .editor-drawing-duration').forEach(part => part.remove());
        const title = document.createElement('span');
        title.className = 'analysis-list-title';
        title.textContent = 'Drawing';
        row.querySelector('.editor-drawing-time').after(title);
        return row;
    }

    /** A drawing with its menu, for the List. */
    drawingItem(drawing) {
        const { editor } = this;
        const row = this.drawingButton(drawing);
        const { off } = drawing;
        const item = this.withMenu(row, [
            { icon: 'tune', text: 'Adjust', run: () => this.adjust.open({ drawing: drawing.time }) },
            { icon: off ? 'play_circle' : 'pause_circle', text: off ? 'Enable' : 'Disable', run: () => editor.setDrawingOff(drawing, !off) },
            { icon: 'delete', text: 'Delete', run: () => {
                if (this.selectedDrawing() === drawing) this.selected = null;
                editor.board.removeDrawing(drawing);
            } }
        ]);
        item.dataset.time = String(drawing.time);
        return item;
    }

    /** A button row for a voice overlay. */
    voiceButton(voice, index, onClick) {
        const off = Boolean(voice.off);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'analysis-result analysis-voice-item';
        row.classList.toggle('current', this.selectedVoice() === voice);
        row.classList.toggle('off', off);
        row.dataset.id = voice.id;
        row.style.setProperty('--type-color', '#4DD0E1');
        row.title = 'Go to this voice overlay';
        const head = document.createElement('span');
        head.className = 'analysis-result-head';
        const timeEl = document.createElement('span');
        timeEl.className = 'analysis-list-time';
        timeEl.textContent = EditorUI.clock(voice.time);
        const titleEl = document.createElement('span');
        titleEl.className = 'analysis-list-title';
        titleEl.textContent = `Voice ${index + 1} · ${voice.duration.toFixed(1)}s${voice.freeze ? ' · freeze' : ''}${off ? ' · off' : ''}`;
        head.append(timeEl, titleEl);
        row.append(head);
        row.addEventListener('click', onClick);
        return row;
    }

    /** A row for a voice overlay, with its menu (play, freeze, disable, delete). */
    voiceItem(voice, index) {
        const { editor } = this;
        const { voices } = editor;
        const off = Boolean(voice.off);
        const row = this.voiceButton(voice, index, () => this.openVoice(voice));
        const item = this.withMenu(row, [
            { icon: 'play_arrow', text: 'Play from here', run: () => {
                editor.seek(voice.time);
                editor.play({ holdHere: true }); // a freeze right here is held first
            } },
            {
                icon: voice.freeze ? 'check_box' : 'check_box_outline_blank',
                text: 'Freeze: the video stands still',
                run: () => voices.setFreeze(voice, !voice.freeze)
            },
            { icon: off ? 'play_circle' : 'pause_circle', text: off ? 'Enable' : 'Disable', run: () => voices.setOff(voice, !off) },
            { icon: 'delete', text: 'Delete', run: () => {
                if (this.selectedVoice() === voice) this.selected = null;
                voices.remove(voice);
            } }
        ]);
        item.dataset.time = String(voice.time);
        return item;
    }

    /** A button row for a scene made live, in its color. */
    sceneButton({ scene, time }, title, onClick) {
        const { editor } = this;
        const label = scene.label;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'analysis-result analysis-saved-scene';
        row.classList.toggle('current', this.selectedScene()?.scene.id === scene.id);
        row.style.setProperty('--type-color', SportsDashcamApp.SCENE_COLORS[label]);
        row.title = title;
        const head = document.createElement('span');
        head.className = 'analysis-result-head';
        const timeEl = document.createElement('span');
        timeEl.className = 'analysis-list-time';
        timeEl.textContent = EditorUI.clock(editor.shownAt(time));
        const titleEl = document.createElement('span');
        titleEl.className = 'analysis-list-title';
        titleEl.textContent = AnalysisUI.sceneTitle(scene);
        head.append(timeEl, titleEl);
        row.append(head);
        row.addEventListener('click', onClick);
        return row;
    }

    /** A row for a scene made live, in its color. A click goes to its start, like its mark. `more`: more menu entries. */
    savedSceneItem(place, more = []) {
        const row = this.sceneButton(place, 'Go to its start', () => this.editor.seek(this.savedSceneStart(place)));
        const menu = this.sceneMenu(place);
        const item = this.withMenu(row, [...menu.slice(0, -1), ...more, menu.at(-1)]); // Delete stays last
        item.dataset.time = String(place.time);
        return item;
    }

    /** The kinds of a rule. Older rules call the saved scenes "label". */
    static ruleKinds({ kinds }) {
        return kinds.map(kind => (kind === 'label' ? 'scene' : kind));
    }

    /** A scene's title: its name, else "Scene A". */
    static sceneTitle(scene) {
        return scene.name || window.sportsDashcamApp.sceneTitle(scene.label || 'A');
    }

    /** Where a saved scene starts (s): its time before. */
    savedSceneStart({ scene, time }) {
        return Math.max(0, time - (scene.preTagDuration ?? this.editor.app.settings.preTagDuration));
    }

    /** The menu of a scene (its row and its mark): go there, rename, adjust, collect, delete. */
    sceneMenu(place) {
        const { editor } = this;
        const { scene, time } = place;
        return [
            { icon: 'skip_previous', text: 'Go to start', run: () => editor.seek(this.savedSceneStart(place)) },
            { icon: 'skip_next', text: 'Go to position', run: () => this.openScene(scene.id, time) },
            { icon: 'edit', text: 'Rename', run: () => this.renameScene(scene) },
            { icon: 'tune', text: 'Adjust', run: () => editor.adjustScene(place) },
            { icon: 'playlist_add', text: 'Add to Collection', run: () => this.openCollect(AnalysisUI.savedSceneId(scene.id)) },
            { icon: 'delete', text: 'Delete', run: () => this.deleteScene(scene) }
        ];
    }

    /** Give a scene a name for the Studio. Empty: "Scene A" again. */
    async renameScene(scene) {
        const standard = AnalysisUI.sceneTitle({ label: scene.label });
        const name = await Modal.prompt(`Empty: "${standard}" again.`, { title: 'Rename', value: AnalysisUI.sceneTitle(scene) });
        if (name === null) return;
        const next = name.trim();
        this.editor.app.sceneManager.updateScene(scene.id, { name: next === standard ? '' : next });
        this.refresh();
    }

    /** Delete a scene with its clip, after a question. It leaves its collections. */
    async deleteScene(scene) {
        if (!(await Modal.confirm(`Delete scene ${scene.label || 'A'} and its clip?`, { ok: 'Delete', danger: true }))) return;
        const id = AnalysisUI.savedSceneId(scene.id);
        if (this.selected?.sceneId === scene.id) this.selected = null;
        this.change(a => a.collections.forEach(c => a.uncollect(c.id, id)));
        await this.editor.deleteScene(scene);
        this.refresh();
    }

    /** The id of a scene in a collection. */
    static savedSceneId(sceneId) {
        return `tag:${sceneId}`; // see Analysis.isScene
    }

    /** A saved scene like the scene of an event (for collections, play and export): its time before and after. */
    sceneScene(place) {
        const { scene, time } = place;
        const { settings } = this.editor.app;
        const title = AnalysisUI.sceneTitle(scene);
        return {
            event: { id: AnalysisUI.savedSceneId(scene.id), name: title, note: '', players: [] },
            type: { name: title, color: SportsDashcamApp.SCENE_COLORS[scene.label || 'A'] },
            group: { name: 'Scenes', kind: 'moment' },
            team: null, start: time, end: time, players: [], involved: [], views: [],
            from: this.savedSceneStart(place),
            to: Math.min(this.editor.player.duration, time + (scene.postTagDuration ?? settings.postTagDuration)),
            place
        };
    }

    /** The scenes of the events and the saved scenes, by time. */
    allScenes() {
        const scenes = this.analysis.scenes(this.editor.player.duration, this.defaults());
        return [...scenes, ...this.editor.videoScenes().map(place => this.sceneScene(place))].sort((a, b) => a.start - b.start);
    }

    /** What of the scenes shows: to draw again when it changes. */
    scenesKey() {
        return this.editor.videoScenes().map(({ scene, time }) => [scene.id, scene.label, scene.name, time, scene.preTagDuration, scene.postTagDuration]);
    }

    /** A row with a menu: its button, a right click or a long press open it. */
    withMenu(row, entries) {
        const item = document.createElement('div');
        item.className = 'analysis-list-item';
        const menu = document.createElement('button');
        menu.type = 'button';
        menu.className = 'analysis-list-menu';
        menu.title = 'More';
        menu.setAttribute('aria-haspopup', 'menu');
        menu.innerHTML = '<span class="material-icons">more_vert</span>';
        const open = (x, y) => ContextMenu.open(entries, x, y);
        menu.addEventListener('click', () => {
            const box = menu.getBoundingClientRect();
            open(box.left, box.bottom);
        });
        ContextMenu.attach(item, open);
        item.append(row, menu);
        return item;
    }

    // ── Collections ────────────────────────────────────────────────────────

    /** The Collections tab: pick one in the dropdown, its scenes are below. */
    renderCollections() {
        const { duration } = this.editor.player;
        const key = JSON.stringify([duration, this.eventsKey(), this.scenesKey(), this.defaults(), this.selected, this.collectionId]);
        if (key === this.collectionsKey) return;
        this.collectionsKey = key;
        const current = this.currentCollection();
        this.collectionSelect.replaceChildren(...this.shownCollections()
            .map(c => new Option(`${c.name} · ${c.events.length}`, c.id, false, c.id === current.id)));
        const inside = this.collected();
        ['analysisCollectionPlay', 'analysisCollectionExport'].forEach(id => { document.getElementById(id).disabled = inside.length === 0; });
        const rows = inside.map(scene => {
            const remove = { icon: 'playlist_remove', text: 'Drop from collection', run: () => this.change(a => a.uncollect(current.id, scene.event.id)) };
            if (scene.place) return this.savedSceneItem(scene.place, [remove]);
            const row = this.sceneRow(scene);
            row.classList.toggle('current', scene.event.id === this.selectedId());
            row.addEventListener('dblclick', () => this.adjust.open({ eventId: scene.event.id }));
            return this.listItem(scene, row, [remove]);
        });
        if (rows.length === 0) rows.push(this.hint(`${current ? 'Empty. ' : ''}Add items in the List tab: ⋮ → Add to Collection.`));
        // Nothing to pick: the dropdown says so
        if (!current) this.collectionSelect.add(new Option('No collection with items exists yet.', ''));
        this.collectionSelect.disabled = !current;
        this.collectionsList.replaceChildren(...rows);
        const count = inside.length;
        document.getElementById('analysisCollectionCount').textContent = `${count} item${count === 1 ? '' : 's'}`;
        document.getElementById('analysisCollectionToCurrent').disabled = count === 0;
        document.getElementById('analysisCollectionPlayScene').disabled = !this.collectionScene(); // only with an item selected
        this.updateFullTitle();
        this.renderManage();
    }

    /** The dialog with all collections, also the empty ones. */
    renderManage() {
        this.manageRows.replaceChildren(...this.allCollections().map(c => this.manageRow(c)));
    }

    /** A collection in the dialog: open, rename or delete it. */
    manageRow(collection) {
        const { id, name, events, rule } = collection;
        const row = document.createElement('div');
        row.className = 'analysis-lineup-row analysis-manage-row';
        row.dataset.collection = id;
        row.innerHTML = `<button type="button" class="analysis-lineup-name" title="Open this collection"><span data-no-i18n></span></button>
            <span class="analysis-manage-count"></span>
            <button type="button" class="analysis-tool" title="Edit"><span class="material-icons">edit</span><span class="analysis-manage-text">Edit</span></button>
            <button type="button" class="analysis-tool" title="Delete (its scenes stay in the list)"><span class="material-icons">delete</span><span class="analysis-manage-text">Delete</span></button>`;
        const [open, size, rename, remove] = row.children;
        open.firstElementChild.textContent = name; // the user's name: not translated
        size.textContent = `(${events.length} item${events.length === 1 ? '' : 's'})`; // left of Edit
        if (rule) { // it fills itself
            const mark = document.createElement('span');
            mark.className = 'material-icons analysis-manage-auto';
            mark.textContent = 'autorenew';
            open.title = 'Fills itself from its filter. Open this collection';
            open.prepend(mark);
        }
        open.classList.toggle('empty', events.length === 0);
        open.addEventListener('click', () => {
            this.collectionId = id;
            this.renderCollections();
            this.closeDialog(this.manageDialog);
        });
        rename.addEventListener('click', () => this.openCollectionEdit(collection));
        remove.addEventListener('click', () => this.change(a => a.removeCollection(id)));
        return row;
    }

    /** All collections, with only the scenes this video still has. One with a rule: also what it picks now. */
    allCollections() {
        const scenes = new Set(this.editor.videoScenes().map(({ scene }) => AnalysisUI.savedSceneId(scene.id)));
        return this.analysis.allCollections().map(c => {
            const events = c.rule ? [...new Set([...c.events, ...this.ruleIds(c.rule)])].filter(e => !c.dropped.includes(e)) : c.events;
            return { ...c, events: events.filter(e => !Analysis.isScene(e) || scenes.has(e)) };
        });
    }

    /**
     * The collections in the dropdown: only the ones with items. The open one
     * stays, also when it is empty: a new one, or its last item was removed.
     */
    shownCollections() {
        return this.allCollections().filter(c => c.events.length > 0 || c.id === this.collectionId);
    }

    /** The collection of the dropdown. Gone, or none picked yet: the first one. */
    currentCollection() {
        const list = this.shownCollections();
        return list.find(c => c.id === this.collectionId) || list[0];
    }

    /** The scenes of the collection of the dropdown. */
    collected() {
        const events = this.currentCollection()?.events || [];
        return this.allScenes().filter(s => events.includes(s.event.id));
    }

    hint(text) {
        const p = document.createElement('p');
        p.className = 'form-hint';
        p.textContent = text;
        return p;
    }

    /** A name for a new collection: not empty, not one that exists. Null: cancelled. */
    async askCollectionName(title, value = '') {
        const check = (text) => (this.collectionNameTaken(text) ? 'A collection with this name exists already.' : '');
        const name = await Modal.prompt('', { title, value, maxLength: Analysis.NAME_MAX, check });
        return name === null ? null : name.trim();
    }

    /** Has another collection (not `exceptId`) this name? Upper and lower case count as the same. */
    collectionNameTaken(name, exceptId = null) {
        const key = name.trim().toLowerCase();
        return this.allCollections().some(c => c.id !== exceptId && c.name.trim().toLowerCase() === key);
    }

    /** The Basic filter of the List (or of the draft in the dialog) as a rule. */
    basicRule() {
        return { kind: 'basic', kinds: [...this.listKinds], types: [...this.jumpTypes], teams: [...this.jumpTeams], who: this.jumpWho };
    }

    /**
     * The dialog of a collection: its name; with a Basic filter also that one.
     * No collection: a new one, from the Basic filter of the List.
     */
    openCollectionEdit(collection = null) {
        const rule = collection ? collection.rule : this.basicRule();
        this.editing = collection; // null: new
        document.getElementById('analysisCollectionEditTitle').textContent = collection ? 'Edit collection' : 'New collection from Basic Filter';
        document.getElementById('analysisCollectionEditSave').textContent = collection ? 'Save' : 'Create';
        document.getElementById('analysisCollectionEditRule').classList.toggle('hidden', rule?.kind !== 'basic');
        document.getElementById('analysisCollectionEditMatrix').classList.toggle('hidden', rule?.kind !== 'filter');
        if (rule?.kind === 'basic') {
            // While it is open, the chips change a draft of the filter (the List gets its own back)
            this.ruleDraft = [this.listKinds, this.jumpTypes, this.jumpTeams, this.jumpWho];
            [this.listKinds, this.jumpTypes, this.jumpTeams, this.jumpWho] = [new Set(AnalysisUI.ruleKinds(rule)), new Set(rule.types), new Set(rule.teams), rule.who];
            this.renderRuleDraft();
        }
        const name = document.getElementById('analysisCollectionEditName');
        name.value = (collection ? collection.name : this.basicFilterText() || 'All items').slice(0, Analysis.NAME_MAX);
        this.checkCollectionEdit();
        this.editDialog.classList.add('active'); // over the dialog of all collections (no focus: no keyboard on a tablet)
    }

    /** The dialog: Save only with a name, and one no other collection has (then a warning). */
    checkCollectionEdit() {
        const name = document.getElementById('analysisCollectionEditName').value;
        const taken = this.collectionNameTaken(name, this.editing?.id);
        const warning = document.getElementById('analysisCollectionEditWarning');
        warning.textContent = taken ? 'A collection with this name exists already.' : '';
        warning.classList.toggle('hidden', !taken);
        document.getElementById('analysisCollectionEditSave').disabled = !name.trim() || taken;
    }

    /** The dialog: the chips of the draft filter, and how many items it has now. */
    renderRuleDraft() {
        const kinds = AnalysisUI.LIST_KINDS.filter(([kind]) => ['phase', 'event', 'scene'].includes(kind)); // these go into collections
        document.getElementById('analysisCollectionEditFilters').replaceChildren(this.listKindLine(kinds), ...this.jumpLines('all', true));
        const count = this.basicIds(this.basicRule()).length;
        document.getElementById('analysisCollectionEditCount').textContent = `${count} item${count === 1 ? '' : 's'} now`;
    }

    /** The List's own filter again. */
    endRuleDraft() {
        if (!this.ruleDraft) return;
        [this.listKinds, this.jumpTypes, this.jumpTeams, this.jumpWho] = this.ruleDraft;
        this.ruleDraft = null;
        this.renderJump();
    }

    /** Save the dialog: a new collection, or the new name (and filter). */
    saveCollectionEdit() {
        const rule = this.ruleDraft ? this.basicRule() : null;
        const name = document.getElementById('analysisCollectionEditName').value.trim();
        const collection = this.editing;
        this.closeDialog(this.editDialog);
        this.change(a => {
            if (!collection) this.collectionId = a.addCollection(name, rule);
            else {
                a.renameCollection(collection.id, name);
                if (rule) a.setCollectionRule(collection.id, rule);
            }
        });
        if (collection) this.renderManage(); // back to all collections
        else {
            this.closeDialog(this.manageDialog);
            this.openTab('collections', true);
        }
    }

    /** A new collection with a rule (after a name): it opens in the Collections tab. */
    async collectionFromRule(suggested, rule) {
        const name = await this.askCollectionName('New collection', suggested);
        if (!name) return;
        this.closeDialog(this.manageDialog);
        this.closeDialog(this.matrixDialog);
        this.change(a => { this.collectionId = a.addCollection(name, JSON.parse(JSON.stringify(rule))); });
        this.openTab('collections', true);
    }

    /**
     * The items of a rule: the ids of the events and saved scenes it picks. 'basic': like the List
     * with that Basic filter (events, phases, scenes); 'filter': the scenes of an Extended Filter.
     * Kept until something changes (this runs often: the Collections tab, Play scene).
     */
    ruleIds(rule) {
        const key = JSON.stringify([rule, this.eventsKey(), this.scenesKey(), this.editor.player.duration, this.defaults()]);
        if (!this.ruleCache.has(key)) {
            if (this.ruleCache.size > 50) this.ruleCache.clear();
            this.ruleCache.set(key, rule.kind === 'basic' ? this.basicIds(rule) : this.matching(rule.filter).map(s => s.event.id));
        }
        return this.ruleCache.get(key);
    }

    /** The ids the List would show with this Basic filter (no drawings, voices or substitutions: not in collections). */
    basicIds({ types, teams, who, ...rule }) {
        const kinds = AnalysisUI.ruleKinds(rule);
        const now = [this.listKinds, this.jumpTypes, this.jumpTeams, this.jumpWho];
        [this.listKinds, this.jumpTypes, this.jumpTeams, this.jumpWho] = [new Set(kinds), new Set(types), new Set(teams), who];
        const picked = (kind) => !kinds.length || kinds.includes(kind);
        const ids = [
            ...this.jumpScenes('all').filter(s => picked(this.kindOf(s.event.typeId))).map(s => s.event.id),
            ...(picked('scene') ? this.editor.videoScenes().map(({ scene }) => AnalysisUI.savedSceneId(scene.id)) : [])
        ];
        [this.listKinds, this.jumpTypes, this.jumpTeams, this.jumpWho] = now;
        return ids;
    }

    async newCollection() {
        const name = await this.askCollectionName('New collection');
        if (name) this.change(a => { this.collectionId = a.addCollection(name); });
    }

    /** The dialog "Add to Collection" for an event, a phase or a scene ("tag:" id). */
    openCollect(eventId) {
        this.collectId = eventId;
        const scene = this.allScenes().find(s => s.event.id === eventId);
        document.getElementById('analysisCollectScene').textContent = `${EditorUI.clock(scene.start)}  ${this.label(scene).title}`;
        this.collectName.value = '';
        document.getElementById('analysisCollectList').replaceChildren(...this.allCollections().map(c => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'choice-btn';
            button.dataset.collection = c.id;
            button.textContent = c.name;
            // Already in there
            button.disabled = c.events.includes(eventId);
            button.classList.toggle('active', button.disabled);
            button.addEventListener('click', () => this.collect(c.name, () => c.id));
            return button;
        }));
        this.collectDialog.classList.add('active');
    }

    /** Add the scene of the dialog. `getId`: gives (or first creates) the collection. One undo step. */
    collect(name, getId) {
        this.change(a => a.collect(getId(a), [this.collectId]));
        this.closeDialog(this.collectDialog);
        this.app.showToast(`Added to ${name}`);
    }

    /** The dialog's field: a new collection with this scene. The same name again: that one. */
    collectNew() {
        const name = this.collectName.value.trim();
        if (!name) {
            this.collectName.focus();
            return;
        }
        this.collect(name, a => a.collections.find(c => c.name === name)?.id || a.addCollection(name));
    }

    /** Give an event or a phase its own name. Empty: the name of its type again. */
    async rename(eventId) {
        const event = this.analysis.event(eventId);
        const type = this.analysis.type(event.typeId);
        const name = await Modal.prompt(`Empty: "${type.name}" again.`, { title: 'Rename', value: event.name || type.name });
        if (name === null) return;
        this.change(a => a.updateEvent(eventId, { name: name.trim() === type.name ? '' : name }));
    }

    /** A row for an event or a phase: time, title, team, bar badge, plus optional players and note. A tap goes there. */
    sceneRow(scene) {
        const a = this.analysis;
        const own = scene.team ? `${scene.team.id}:` : null;
        const players = scene.involved.map(k => a.playerLabel(k, a.teams.length > 1 && !k.startsWith(own))).join(', ');
        const row = this.jumpButton({
            barName: scene.group.name,
            color: scene.type.color,
            time: EditorUI.clock(scene.start),
            title: scene.event.name || scene.type.name,
            players,
            note: scene.event.note || '',
            selected: { eventId: scene.event.id }
        });
        const entries = [{ text: scene.type.name, color: scene.type.color, team: scene.team }];
        if (scene.group.kind !== 'phase') entries.push(...this.phaseEntriesAt(scene.start));
        this.appendPills(row, this.buildPills(entries));
        if (a.isDuplicatePhase(scene.event)) row.append(this.warningBox('Same phase as the previous one — can be dropped.'));
        return row;
    }

    /** A structured row: header (time, title, bar) + optional players and note. A tap selects `selected` and goes there. */
    jumpButton({ barName, color, time, title, players = '', note = '', selected }) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'analysis-result';
        row.style.setProperty('--type-color', color);

        const head = document.createElement('span');
        head.className = 'analysis-result-head';

        const timeEl = document.createElement('span');
        timeEl.className = 'analysis-list-time';
        timeEl.textContent = time;

        const titleEl = document.createElement('span');
        titleEl.className = 'analysis-list-title';
        titleEl.textContent = title;

        head.append(timeEl, titleEl);

        const bar = document.createElement('span');
        bar.className = 'analysis-list-bar';
        bar.textContent = barName;
        bar.title = barName; // a long one is cut
        head.append(bar);

        row.append(head);

        if (players) {
            const playersEl = document.createElement('span');
            playersEl.className = 'analysis-list-players';
            playersEl.textContent = players;
            row.append(playersEl);
        }

        if (note) {
            const noteEl = document.createElement('span');
            noteEl.className = 'analysis-list-note';
            noteEl.textContent = note;
            row.append(noteEl);
        }

        row.title = 'Go there';
        row.addEventListener('click', () => {
            this.editor.closeJump();
            this.select(selected, true);
        });
        return row;
    }

    /** Append a row of scenes (phases or player changes) to a jumpButton row. */
    appendPills(row, scenes) {
        if (!scenes.length) return;
        const box = document.createElement('span');
        box.className = 'analysis-list-pills';
        box.append(...scenes);
        row.append(box);
    }

    /** The bar names stay at the left of the view. */
    keepLabels() {
        this.lanes.style.setProperty('--scroll', `${this.lanesScroll.scrollLeft}px`);
        this.showLanesWindow();
    }

    /** Zoomed in: below the bars, the video times at the start and the end of the part in view. */
    showLanesWindow() {
        const box = document.getElementById('analysisLanesWindow');
        box.classList.toggle('unzoomed', this.zoom === 1); // its line stays
        if (this.zoom === 1) return;
        const view = this.lanesScroll.getBoundingClientRect();
        const all = this.lanes.getBoundingClientRect();
        const at = (x) => {
            const shown = Math.min(1, Math.max(0, (x - all.left) / all.width)) * this.editor.totalTime();
            return EditorUI.clock(this.editor.videoTimeAt(shown).time);
        };
        document.getElementById('analysisLanesFrom').textContent = at(view.left);
        document.getElementById('analysisLanesTo').textContent = at(view.right);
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

    /**
     * An item of the bars: a right click or a long press selects it and opens
     * a menu: Info, Adjust (`item`, see AnalysisAdjust.open) or Delete.
     */
    barMenu(mark, select, item) {
        ContextMenu.attach(mark, (x, y) => {
            select();
            ContextMenu.open([
                { icon: 'info', text: 'Info', run: () => this.openTab('info', true) },
                { icon: 'tune', text: 'Adjust', run: () => this.adjust.open(item) },
                { icon: 'delete', text: 'Delete', run: () => this.deleteSelected() }
            ], x, y);
        });
    }

    /** Clickable yellow "!" button at the left of a lane: opens Info for the faulty element (cycling if multiple). */
    laneWarnButton(items, toSelected) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'analysis-warn analysis-lane-warn';
        btn.textContent = '!';
        btn.title = 'Jump to problem and open Info';
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const list = items.map(toSelected);
            const idx = list.findIndex(s => JSON.stringify(s) === JSON.stringify(this.selected));
            this.select(list[(idx + 1) % list.length], true);
            this.openTab('info', true);
        });
        return btn;
    }

    renderLane(group, scenes) {
        const a = this.analysis;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane';
        lane.dataset.group = group.id;
        lane.innerHTML = '<span class="analysis-lane-label"></span><div class="analysis-lane-track"></div>';
        lane.querySelector('.analysis-lane-label').textContent = group.name;
        const wrong = group.kind === 'phase' ? a.wrongPhases(group.id) : [];
        if (wrong.length) lane.prepend(this.laneWarnButton(wrong, e => ({ eventId: e.id })));
        const track = lane.querySelector('.analysis-lane-track');
        scenes.filter(s => s.group.id === group.id).forEach(scene => {
            const event = scene.event;
            const phase = group.kind === 'phase';
            const duplicate = phase && a.isDuplicatePhase(event);
            const when = phase ? `${EditorUI.clock(scene.start)} to ${EditorUI.clock(scene.end)}` : EditorUI.clock(scene.start);
            const mark = this.mark(phase ? 'analysis-phase' : 'analysis-moment', scene.start,
                [`${this.label(scene).title}: ${when}`, event.note, duplicate ? 'Same phase as the previous one — can be dropped.' : ''].filter(Boolean).join('\n'),
                this.selectedId() === event.id, () => this.select({ eventId: event.id }, true));
            mark.dataset.event = event.id;
            this.barMenu(mark, () => this.select({ eventId: event.id }, true), { eventId: event.id });
            mark.style.setProperty('--type-color', scene.type.color);
            mark.style.setProperty('--team-color', scene.team ? scene.team.color : 'transparent');
            mark.classList.toggle('has-note', event.note !== '');
            mark.classList.toggle('wrong', duplicate);
            if (phase) {
                mark.style.width = `${this.percent(scene.end) - this.percent(scene.start)}%`;
                mark.style.setProperty('--start', this.percent(scene.start) / 100); // CSS: keeps the name in view
                mark.textContent = scene.event.name || scene.type.name;
            }
            track.appendChild(mark);
        });
        // The end of a phase: a small stop line
        a.events.filter(e => e.typeId === Analysis.END && e.groupId === group.id).forEach(event => {
            const mark = this.mark('analysis-end', event.time, `End of ${group.name} at ${EditorUI.clock(event.time)}`,
                this.selectedId() === event.id, () => this.select({ eventId: event.id }, true));
            mark.dataset.event = event.id;
            this.barMenu(mark, () => this.select({ eventId: event.id }, true), { eventId: event.id });
            track.appendChild(mark);
        });
        return lane;
    }

    /** A bar with a tick for each substitution (who is on the court). */
    renderSubstitutionsLane() {
        const a = this.analysis;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane analysis-substitutions';
        lane.innerHTML = '<span class="analysis-lane-label">On court</span><div class="analysis-lane-track"></div>';
        // One does not fit: a yellow "!" button at the front of the bar
        const wrong = a.wrongSubstitutions();
        if (wrong.length) lane.prepend(this.laneWarnButton(wrong, l => ({ teamId: l.teamId, time: l.time })));
        const track = lane.querySelector('.analysis-lane-track');
        a.lineups.forEach(lineup => {
            const team = a.team(lineup.teamId);
            const isSelected = this.selected !== null && this.selected.teamId === lineup.teamId && this.selected.time === lineup.time;
            const mark = this.mark('analysis-substitution', lineup.time,
                [`${team.name} at ${EditorUI.clock(lineup.time)}: ${this.players(team.id, lineup.players)}`, this.wrongText(lineup)].filter(Boolean).join('\n'),
                isSelected, () => this.select({ teamId: lineup.teamId, time: lineup.time }, true));
            mark.style.setProperty('--team-color', team.color);
            mark.classList.toggle('wrong', Boolean(lineup.wrong));
            const place = { teamId: lineup.teamId, time: lineup.time };
            this.barMenu(mark, () => this.select(place, true), place);
            track.appendChild(mark);
        });
        return lane;
    }

    /** A bar with all drawings: a circle where one starts, and a bar for its duration. They can overlap. */
    renderDrawingsLane() {
        const { board } = this.editor;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane analysis-drawings';
        lane.innerHTML = '<span class="analysis-lane-label">Drawings</span><div class="analysis-lane-track"></div>';
        const track = lane.querySelector('.analysis-lane-track');
        if (!this.editor.totalTime()) return lane;
        board.drawings.forEach(drawing => {
            const off = !this.editor.overlaysOn || Boolean(drawing.off);
            const dur = board.drawingDuration(drawing);
            const shapes = board.visible(drawing.time).length;
            const mark = document.createElement('button');
            mark.type = 'button';
            mark.className = 'analysis-drawing';
            Object.assign(mark.style, this.editor.drawingSpan(drawing));
            mark.classList.toggle('off', off);
            mark.classList.toggle('selected', this.selectedDrawing() === drawing);
            mark.title = `Drawing at ${EditorUI.clock(drawing.time)} for ${dur}s (${shapes} shape${shapes === 1 ? '' : 's'})${off ? ' (off)' : ''}`;
            mark.addEventListener('click', (e) => {
                e.stopPropagation();
                this.editor.openDrawing(drawing);
            });
            this.barMenu(mark, () => this.editor.openDrawing(drawing), { drawing: drawing.time });
            track.appendChild(mark);
        });
        return lane;
    }

    /**
     * The bar of the scenes made live (a full video): each letter in its color
     * at its moment. A tap jumps to the event itself.
     */
    renderScenesLane() {
        const { editor } = this;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane analysis-scenes';
        lane.innerHTML = '<span class="analysis-lane-label">Scenes</span><div class="analysis-lane-track"></div>';
        const track = lane.querySelector('.analysis-lane-track');
        const total = editor.totalTime();
        if (!total) return lane;
        editor.videoScenes().sort((a, b) => a.time - b.time).forEach(({ scene, time }) => {
            const label = scene.label || 'A';
            const mark = document.createElement('button');
            mark.type = 'button';
            mark.className = 'analysis-label-mark';
            mark.classList.toggle('selected', this.selectedScene()?.scene.id === scene.id);
            mark.dataset.sceneId = scene.id;
            mark.textContent = label;
            mark.style.left = `${(editor.shownAt(time) / total) * 100}%`;
            mark.title = `${AnalysisUI.sceneTitle(scene)} at ${EditorUI.clock(editor.shownAt(time))}. Long press: menu`;
            SportsDashcamApp.paintScene(mark, label);
            mark.addEventListener('click', (e) => {
                e.stopPropagation();
                this.openScene(scene.id, time);
            });
            ContextMenu.attach(mark, (x, y) => ContextMenu.open(this.sceneMenu({ scene, time }), x, y));
            track.appendChild(mark);
        });
        return lane;
    }

    /**
     * The bar of the voice overlays. The microphone button at its start
     * records one at the current moment (again: stop). A tap on a voice:
     * play it, freeze on or off, delete.
     */
    renderVoicesLane() {
        const { voices } = this.editor;
        const lane = document.createElement('div');
        lane.className = 'analysis-lane analysis-voices';
        lane.innerHTML = '<span class="analysis-lane-label">Voice</span><div class="analysis-lane-track"></div>';
        const record = document.createElement('button');
        record.type = 'button';
        record.className = 'analysis-voice-record';
        record.classList.toggle('recording', Boolean(voices.recording));
        record.title = voices.recording ? 'Stop recording' : 'Record a voice overlay here (paused: the video stands still for it)';
        record.innerHTML = `<span class="material-icons">${voices.recording ? 'stop' : 'mic'}</span><span class="analysis-voice-time"></span>`;
        record.addEventListener('click', (e) => {
            e.stopPropagation();
            voices.toggleRecording();
        });
        lane.prepend(record);
        this.showRecorded(record);
        const track = lane.querySelector('.analysis-lane-track');
        const total = this.editor.totalTime();
        if (!total) return lane;
        voices.items.forEach((voice, i) => {
            const off = !this.editor.overlaysOn || Boolean(voice.off);
            const mark = document.createElement('button');
            mark.type = 'button';
            mark.className = 'analysis-voice';
            mark.classList.toggle('freeze', voice.freeze);
            mark.classList.toggle('off', off);
            mark.classList.toggle('selected', this.selectedVoice() === voice);
            mark.dataset.id = voice.id;
            mark.style.left = `${(this.editor.shownStart(voice) / total) * 100}%`;
            mark.style.width = `${(voice.duration / total) * 100}%`;
            mark.title = `Voice ${i + 1} at ${EditorUI.clock(voice.time)}, ${voice.duration.toFixed(1)}s${voice.freeze ? ' (the video stands still)' : ''}${off ? ' (off)' : ''}`;
            mark.addEventListener('click', (e) => {
                e.stopPropagation();
                this.openVoice(voice);
            });
            this.barMenu(mark, () => this.openVoice(voice), { voiceId: voice.id });
            track.appendChild(mark);
        });
        return lane;
    }

    /** While recording: the seconds so far on the button. */
    showRecorded(button) {
        clearInterval(this.recordTimer);
        const { voices } = this.editor;
        if (!voices.recording) return;
        const time = button.querySelector('.analysis-voice-time');
        const show = () => {
            if (!voices.recording || !button.isConnected) return clearInterval(this.recordTimer);
            time.textContent = `${voices.recorded().toFixed(0)}s`;
        };
        show();
        this.recordTimer = setInterval(show, 250);
    }

    /** "#1 Paul, #7 Tom, #10" or "nobody". */
    players(teamId, numbers) {
        return numbers.length ? numbers.map(n => this.analysis.playerLabel(`${teamId}:${n}`)).join(', ') : 'nobody';
    }

    /** The text of a scene: "Goal · Team A · #10 Max", and its note. */
    label(scene) {
        const a = this.analysis;
        const parts = [scene.event.name || scene.type.name];
        if (scene.team) parts.push(scene.team.name);
        const own = scene.team ? `${scene.team.id}:` : null;
        if (scene.involved.length) parts.push(scene.involved.map(k => a.playerLabel(k, a.teams.length > 1 && !k.startsWith(own))).join(', '));
        return { title: parts.join(' · '), note: scene.event.note };
    }

    // ── Buttons, team, who is on the court ─────────────────────────────────

    /** What Info shows of the selected drawing, or null. */
    drawingInfo() {
        const drawing = this.selectedDrawing();
        if (!drawing) return null;
        const { board } = this.editor;
        return { start: drawing.time, duration: board.drawingDuration(drawing), standard: (drawing.duration ?? null) === null, off: Boolean(drawing.off), freeze: drawing.freeze !== false, shapes: board.visible(drawing.time).length };
    }

    /** What Info shows of the selected voice overlay, or null. */
    voiceInfo() {
        const voice = this.selectedVoice();
        if (!voice) return null;
        return { time: voice.time, duration: voice.duration, freeze: voice.freeze, off: Boolean(voice.off) };
    }

    /** What Info shows of the selected live scene, or null. */
    sceneInfo() {
        const place = this.selectedScene();
        if (!place) return null;
        const { scene, time } = place;
        return { id: scene.id, label: scene.label, time, pre: scene.preTagDuration, post: scene.postTagDuration };
    }

    renderState() {
        const a = this.analysis;
        const time = this.time;
        const phases = a.groups.map(g => a.phaseAt(g.id, time)?.id);
        const court = a.teams.map(t => a.onCourt(t.id, time));
        const key = JSON.stringify([this.eventsKey(), this.currentTeam(), phases, court, this.selected, this.drawingInfo(), this.voiceInfo(), this.sceneInfo(), this.editor.speed.value, this.order.length, this.redoOrder.length]);
        if (key === this.stateKey) return;
        this.stateKey = key;
        this.renderButtons(time);
        this.renderCourt(time);
        this.renderSelected();
        this.editor.renderMarkers(); // the selected drawing
        this.editor.updateUndoButtons();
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
            row.className = 'analysis-section analysis-inline';
            const name = document.createElement('h3');
            name.className = 'analysis-section-title';
            name.textContent = group.name;
            // The buttons in their own box: all in one line, the title is left of them (CSS)
            const buttons = document.createElement('div');
            buttons.className = 'analysis-group';
            row.append(name, buttons);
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
                this.holdable(button, () => this.addEvent(type.id), (heldAt) => this.addEvent(type.id, heldAt, this.otherTeam()), group.kind === 'phase');
                buttons.appendChild(button);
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
                buttons.appendChild(end);
            }
            this.buttons.appendChild(row);
        });
    }

    /**
     * A tap: `tap()`. Held down: `hold(time)` (the time when the finger went
     * down), and no tap after it. For touch screens: no Shift key there.
     */
    holdable(button, tap, hold, exactTime = false) {
        let timer = null;
        let held = false;
        const stop = () => clearTimeout(timer);
        button.addEventListener('pointerdown', () => {
            const time = exactTime ? this.time : this.markTime;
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
                chip.textContent = p.number;
                chip.title = p.name || `#${p.number}`;
                row.appendChild(chip);
            });
            this.court.appendChild(row);
        });
        // One Substitution button for all teams: the picker can switch the team
        const actions = document.createElement('div');
        actions.className = 'analysis-court-actions';
        actions.appendChild(this.smallButton('swap_horiz', 'Substitution', 'analysis-sub-btn', () => this.substitution(), AnalysisUI.keyOf('substitution')));
        this.court.appendChild(actions);
    }

    // ── Substitutions ──────────────────────────────────────────────────────

    /** The team that is not the picked one (the first other team), or null. */
    otherTeam() {
        const other = this.analysis.teams.find(t => t.id !== this.currentTeam());
        return other ? other.id : null;
    }

    /** Set an event of this type now (for the picked team). Phases start at the current cursor; moments use `markTime`. Asks who, if the type says so. */
    async addEvent(typeId, time = null, teamId = this.currentTeam()) {
        const a = this.analysis;
        const type = a.type(typeId);
        const group = a.group(type.groupId);
        if (time === null) time = group.kind === 'phase' ? this.time : this.markTime;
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
        this.playerSheet?.done();
    }

    endPhase(groupId, time = this.time) {
        if (!this.analysis.phaseAt(groupId, time)) return;
        const event = this.change(a => a.endPhase(groupId, time));
        this.selected = { eventId: event.id };
        this.refresh();
        this.playerSheet?.done();
    }

    /**
     * The fullscreen player, opened from the Studio: "Events" shows the Events tab
     * over the video. The video waits. After a scene it plays on. Closed
     * without a scene: it plays on only if it played before.
     */
    eventsOverPlayer() {
        const controls = this.app.playerControls;
        if (!controls || this.playerSheet) return;
        const { player } = controls;
        const playing = player.playing;
        player.pause();
        this.editor.seek(player.time); // the scene goes where the video is
        this.playerSheet = this.openEventSheet(this.app.playerLayer, playing, (play) => {
            this.playerSheet = null;
            if (play && this.app.playerControls === controls) controls.player.play();
        });
        this.app.playerEnd.signal.addEventListener('abort', () => this.playerSheet?.end(false));
    }

    /**
     * The fullscreen player, opened from the Studio or QuickDraw: "Jump to" opens the dialog
     * over the video. The video waits. Closed: it plays on if it played before.
     */
    jumpOverPlayer() {
        const { app, editor } = this;
        const controls = app.playerControls;
        if (!controls || this.playerSheet) return;
        const { player } = controls;
        const playing = player.playing;
        player.pause();
        editor.seek(player.time);
        const from = editor.player.time;
        editor.openJump(() => {
            if (app.playerControls !== controls) return; // the player closed
            if (Math.abs(editor.player.time - from) > 0.001) player.seek(editor.player.time);
            if (playing) player.play();
        });
        app.playerEnd.signal.addEventListener('abort', () => editor.closeJump());
    }

    /**
     * Put the Events tab over a video, at the right of `layer`. Returns
     * { done, end }: done() closes it after a scene, end(play) without one.
     * `closed(play)`: it is gone; `play`: the video shall play. Its X: as before (`playing`).
     */
    openEventSheet(layer, playing, closed) {
        const tab = PanelFloat.tabElement('tag');
        const home = { parent: tab.parentNode, next: tab.nextSibling, hidden: tab.classList.contains('hidden') };
        const sheet = document.createElement('div');
        sheet.className = 'analysis-panel player-event-sheet';
        sheet.innerHTML = `<div class="player-event-sheet-head"><span>Events</span>
            <button type="button" class="icon-button" title="Close: the video goes on as before"><span class="material-icons">close</span></button></div>`;
        tab.classList.remove('hidden');
        sheet.append(tab);
        layer.append(sheet);
        let open = true;
        // A click on the video beside it closes it, and does nothing else (no play)
        const beside = (e) => !e.target.closest('.player-event-sheet, .dialog-overlay, .context-menu');
        // Closed when the finger or mouse goes up: on touch, no click may follow
        const swallow = (e) => {
            if (!beside(e)) return;
            if (!e.type.startsWith('touch')) e.preventDefault(); // else touch makes no click
            e.stopPropagation();
            if (e.type === 'pointerup' || e.type === 'click') end(false, 500);
        };
        const kinds = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick'];
        kinds.forEach(kind => layer.addEventListener(kind, swallow, true));
        const end = (play, wait = 0) => {
            if (!open) return;
            open = false;
            // A tap on the video: still swallow the rest of it (its click), then let the video have them again
            setTimeout(() => kinds.forEach(kind => layer.removeEventListener(kind, swallow, true)), wait);
            home.parent.insertBefore(tab, home.next);
            tab.classList.toggle('hidden', home.hidden);
            sheet.remove();
            closed(play);
        };
        sheet.querySelector('button').addEventListener('click', () => end(playing));
        return { done: () => end(true), end };
    }

    /** A substitution for a team (default: the picked one), at the time the key was pressed. */
    async substitution(teamId = this.currentTeam(), time = this.markTime) {
        const result = await this.picker.open({ mode: 'sub', title: `Substitution at ${EditorUI.clock(time)}`, analysis: this.analysis, teamId, time });
        if (!result || (result.out.length === 0 && result.into.length === 0)) return;
        this.changeCourt(result.teamId, time, a => a.substitute(result.teamId, time, result.out, result.into));
        this.selected = { teamId: result.teamId, time };
        this.refresh();
        this.playerSheet?.done();
    }

    /**
     * Edit who is on the court: `edit(analysis)` changes it at `time`. Later
     * substitutions keep who goes out and comes in. One that does not fit any more
     * is marked, and a message tells it. One undo step.
     */
    changeCourt(teamId, time, edit) {
        const before = this.analysis.wrongSubstitutions().map(l => l.time);
        this.change(a => a.editCourt(teamId, time, () => edit(a)));
        const wrong = this.analysis.wrongSubstitutions().filter(l => !before.includes(l.time));
        if (wrong.length) this.app.showToast(`Does not fit any more: the substitution at ${wrong.map(l => EditorUI.clock(l.time)).join(', ')}`);
    }

    /** What does not fit in a substitution: "#3 goes out, but is not on the court." Empty: all fits. */
    wrongText(lineup) {
        const { wrong } = this.analysis.substitutionOf(lineup);
        const name = (n) => this.players(lineup.teamId, [n]);
        return [
            ...wrong.out.map(n => `${name(n)} goes out, but is not on the court.`),
            ...wrong.into.map(n => `${name(n)} comes in, but is already on the court.`)
        ].join(' ');
    }

    /** Delete a substitution. */
    deleteLineup({ teamId, time }) {
        this.changeCourt(teamId, time, a => a.removeLineup(a.lineupAt(teamId, time)));
    }

    /** Edit the selected substitution: who goes out and who comes in. */
    async editLineup() {
        const { teamId, time, players, full, wrong } = this.selectedLineup();
        const before = this.analysis.playersBefore({ teamId, time });
        const out = before.filter(p => !players.includes(p));
        const into = players.filter(p => !before.includes(p));
        // Only out or only in: "None" was picked. Not if it does not fit: that is to correct
        const none = !before.length ? 'out' : (wrong || out.length === into.length ? null : { [out.length]: 'out', [into.length]: 'into' }[0]);
        const result = await this.picker.open({
            analysis: this.analysis,
            teamId,
            onlyTeam: true,
            mode: 'sub',
            title: `Substitution at ${EditorUI.clock(time)}`,
            time: time - Analysis.SAME_TIME / 2,
            out,
            into,
            none
        });
        const next = result && [...before.filter(p => !result.out.includes(p)), ...result.into];
        if (next) this.changeCourt(teamId, time, a => a.setOnCourt(teamId, time, next, full));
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

    async moveSelected() {
        const event = this.selectedEvent();
        const drawing = this.selectedDrawing();
        const voice = this.selectedVoice();
        const time = this.markTime;
        if (event) this.change(a => a.updateEvent(event.id, { time }));
        if (drawing && this.editor.board.isFree(drawing, time) && await this.editor.mayMove(drawing)) {
            this.editor.board.moveDrawing(drawing, time);
            this.select({ drawing: time });
        }
        if (voice) await this.editor.voices.setTime(voice, time);
    }

    /** Delete key: a shape picked on the video goes first (like its Delete button), not the selected item. */
    deleteKey() {
        const { board } = this.editor;
        if (board.selected) board.removeSelected();
        else this.deleteSelected();
    }

    deleteSelected() {
        const event = this.selectedEvent();
        const lineup = this.selectedLineup();
        const drawing = this.selectedDrawing();
        const voice = this.selectedVoice();
        const scene = this.selectedScene();
        if (event) this.change(a => a.removeEvent(event.id));
        else if (lineup) this.deleteLineup(lineup);
        else if (drawing) this.editor.board.removeDrawing(drawing);
        else if (voice) this.editor.voices.remove(voice);
        else if (scene) { this.deleteSelectedScene(scene.scene); return; }
        else return;
        this.selected = null;
        this.refresh();
    }

    async deleteSelectedScene(scene) {
        if (!(await Modal.confirm(`Delete scene ${scene.label} and its clip?`, { ok: 'Delete', danger: true }))) return;
        this.selected = null;
        await this.editor.deleteScene(scene);
    }

    // ── Keys ───────────────────────────────────────────────────────────────

    /**
     * All keys of the Studio. True if the key was used.
     * The time is taken now: a picker that opens later does not move it.
     */
    handleKey(e) {
        const key = e.key;
        const lower = key.toLowerCase();
        // ← →: 1 s (also with Ctrl), with Shift one frame, with Alt 5 s
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
            const way = key === 'ArrowLeft' ? -1 : 1;
            if (e.shiftKey) this.editor.step(way);
            else this.jump(way * (e.altKey ? 5 : 1));
            return true;
        }
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl) {
            const actions = { z: e.shiftKey ? () => this.redo() : () => this.undo(), y: () => this.redo(), s: () => this.saveFile(e.shiftKey), o: () => this.loadInput.click(), e: () => this.createEvent.open('moment'), d: () => this.createEvent.open('phase') };
            if (actions[lower]) {
                actions[lower]();
                return true;
            }
        }
        if (e.altKey) return false;
        const commands = {
            ArrowUp: () => this.selectNear(-1, e.shiftKey),
            ArrowDown: () => this.selectNear(1, e.shiftKey),
            Delete: () => this.deleteKey(),
            Backspace: () => this.deleteKey(),
            Escape: () => this.escape(),
            Tab: () => this.nextTab(e.shiftKey ? -1 : 1)
        };
        // The Studio keys (can be changed in the keys dialog)
        const run = {
            play: () => this.editor.togglePlay(),
            frameBack: () => this.editor.step(-1),
            frameForward: () => this.editor.step(1),
            faster: () => this.changeSpeed(0.1),
            slower: () => this.changeSpeed(-0.1),
            help: () => this.openHelp(),
            substitution: () => this.substitution(),
            involved: () => this.pickInvolved(),
            note: () => this.editNote(),
            move: () => this.moveSelected(),
            jump: () => this.editor.openJump(),
            zoomIn: () => this.setZoom(this.zoom * 2),
            zoomOut: () => this.setZoom(this.zoom / 2)
        };
        Object.entries(AnalysisUI.commandKeys()).forEach(([id, k]) => {
            if (k) commands[k] = run[id];
        });
        const command = commands[KeyNames.plusMinus(e)] || (!ctrl && (commands[key] || commands[lower]));
        if (command) {
            command();
            return true;
        }
        if (ctrl) return false;
        return this.eventKey(e);
    }

    /** The key of an event or phase: sets it. True if the key was used. */
    eventKey(e) {
        const { key } = e;
        const lower = key.toLowerCase();
        // Shift + the key of an event: the same event for the other team
        // (e.g. a goal against). Shift turns "7" into "/" or "&": for digits
        // the key on the keyboard (e.code). Letters: just lower case.
        const digit = /^(Digit|Numpad)[0-9]$/.test(e.code) ? e.code.slice(-1) : lower;
        const base = e.shiftKey ? this.analysis.keyAction(digit) : null;
        if (base && base.type) {
            this.addEvent(base.type.id, null, this.otherTeam());
            return true;
        }
        const action = this.analysis.keyAction(key);
        if (!action) return false;
        if (action.type) this.addEvent(action.type.id);
        else this.endPhase(action.endGroup.id);
        return true;
    }

    /** Tab: opens the sidebar; open already: its next tab (`way` -1: the one before). Not those in their own window. */
    nextTab(way) {
        const tabs = AnalysisUI.PANEL_TABS.filter(tab => !this.float.isFloating(tab));
        if (!tabs.length) return;
        const closed = this.editor.main.classList.contains('panel-closed');
        const at = tabs.indexOf(this.panelTab) + (closed ? 0 : way);
        this.openTab(tabs[(at + tabs.length) % tabs.length], true);
        // A clicked opener keeps the focus: after a key the browser would draw a ring around it
        document.querySelector('.analysis-opener:focus')?.blur();
    }

    escape() {
        const { board } = this.editor;
        if (this.playlist) this.stopPlaylist();
        else if (board.tool !== 'select') board.setTool(null);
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

    selectedDrawing() {
        const time = this.selected?.drawing;
        return time === undefined ? null : this.editor.board.drawings.find(f => f.time === time) || null;
    }

    selectedVoice() {
        const id = this.selected?.voiceId;
        return id ? this.editor.voices.items.find(v => v.id === id) || null : null;
    }

    selectedScene() {
        const id = this.selected?.sceneId;
        return id ? this.editor.videoScenes().find(({ scene }) => scene.id === id) || null : null;
    }

    openVoice(voice) {
        this.editor.seek(voice.time, true, true);
        this.select({ voiceId: voice.id });
    }

    openScene(sceneId, time) {
        this.editor.seek(time);
        this.select({ sceneId });
    }

    /** Select an event, a change or a drawing; `go`: jump there (not for a drawing: see EditorUI.openDrawing). */
    select(selected, go = false) {
        this.selected = selected;
        if (go) this.editor.seek(selected.eventId ? this.analysis.event(selected.eventId).time : selected.time, true);
        this.refresh();
    }

    /** All in the bars in time order, or only the phases (with their ends): [{ time, selected, open() }]. */
    barItems(phases) {
        const { analysis: a, editor } = this;
        const events = a.events.filter(e => (a.groupOf(e).kind === 'phase') === phases)
            .map(e => ({ time: e.time, selected: this.selectedId() === e.id, open: () => this.select({ eventId: e.id }, true) }));
        if (phases) return events;
        return [
            ...editor.videoScenes().map(({ scene, time }) => ({ time, selected: this.selected?.sceneId === scene.id, open: () => this.openScene(scene.id, time) })),
            ...events,
            ...a.lineups.map(l => ({ time: l.time, selected: this.selectedLineup() === l, open: () => this.select({ teamId: l.teamId, time: l.time }, true) })),
            ...editor.board.drawings.map(d => ({ time: d.time, selected: this.selectedDrawing() === d, open: () => editor.openDrawing(d) })),
            ...editor.voices.items.map(v => ({ time: v.time, selected: this.selectedVoice() === v, open: () => this.openVoice(v) }))
        ].sort((x, y) => x.time - y.time);
    }

    /** ↑ / ↓: select what is before or after in the bars, and go there. `phases` (Shift): only the phases. */
    selectNear(direction, phases) {
        const items = this.barItems(phases);
        const near = Math.max(Analysis.SAME_TIME, this.editor.player.frame / 2 + 0.001);
        // Still at the selected one: the next in the list, also at the same moment. Else by the time
        const at = items.findIndex(i => i.selected && Math.abs(i.time - this.time) <= near);
        let item;
        if (at >= 0) item = items[at + direction];
        else if (direction < 0) item = items.filter(i => i.time < this.time - near).pop();
        else item = items.find(i => i.time > this.time + near);
        item?.open();
    }

    /** A line of a substitution: "Out" or "In" (or "Before:" / "After:": all on the court), and its players. Each one: the number in the team color, the name, and a line around it. CSS: out red, in green. */
    substitutedPlayers(kind, title, teamId, numbers) {
        const line = document.createElement('div');
        line.className = 'analysis-substituted';
        line.dataset.kind = kind;
        const name = document.createElement('span');
        name.className = 'analysis-substituted-name';
        name.textContent = title;
        line.style.setProperty('--team-color', this.analysis.team(teamId).color);
        line.appendChild(name);
        numbers.forEach(n => {
            const player = document.createElement('span');
            player.className = 'analysis-substituted-player';
            const chip = document.createElement('span');
            chip.className = 'analysis-player on';
            chip.textContent = n;
            const text = this.analysis.player(teamId, n)?.name || '';
            player.append(chip, text);
            player.classList.toggle('named', text !== '');
            line.appendChild(player);
        });
        if (numbers.length === 0) line.append('nobody');
        return line;
    }

    /** Info: the selected drawing. Stop there or not, change its duration, switch it off, delete it. */
    renderDrawing(drawing) {
        const { board } = this.editor;
        const { start, duration, standard, off, freeze, shapes } = this.drawingInfo();
        const row = this.selectedRow;
        row.innerHTML = `<span class="analysis-selected-time">${EditorUI.clock(start)}</span>
            <span>Drawing · ${shapes} shape${shapes !== 1 ? 's' : ''}</span>
            <div class="analysis-drawing-fields">
                <label class="analysis-freeze-stop" title="On: the video stops here. Off: it plays on, and the shapes show for their time, or else for the duration.">
                    <span>Freeze</span>
                    <input type="checkbox" role="switch" class="toggle-switch" id="analysisFreezeStop"${freeze ? ' checked' : ''}${off ? ' disabled' : ''}>
                </label>
                <label for="analysisDrawingSeconds">Duration</label>
                <button type="button" class="editor-drawing-step" data-step="-0.2" title="0.2 s shorter">−</button>
                <span class="analysis-drawing-unit">
                    <input type="number" id="analysisDrawingSeconds" min="0.2" max="60" step="0.2" value="${standard ? '' : duration}" placeholder="Default" title="How long the drawing shows. Empty: the default time of the settings.">
                    <span class="analysis-unit-suffix">s</span>
                </span>
                <button type="button" class="editor-drawing-step" data-step="0.2" title="0.2 s longer">+</button>
            </div>`;
        const set = (value) => board.setDrawingDuration(drawing, value);
        const stop = row.querySelector('#analysisFreezeStop');
        stop.addEventListener('change', () => this.editor.setFreeze(drawing, stop.checked));
        const input = row.querySelector('#analysisDrawingSeconds');
        // Empty: the default time
        input.addEventListener('change', () => set(Number(input.value) || board.settings().freeze));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
        row.querySelectorAll('.editor-drawing-step').forEach(button => {
            button.addEventListener('click', () => set(duration + Number(button.dataset.step)));
        });
        const toggle = this.smallButton(off ? 'play_circle' : 'pause_circle', off ? 'Enable' : 'Disable', 'analysis-drawing-off', () => this.editor.setDrawingOff(drawing, !off));
        toggle.title = off ? 'Show this drawing again' : 'Skip this drawing, also in the export. It is kept.';
        this.addTimeButtons(row);
        // The last row: Delete is always in the bottom right corner
        const last = document.createElement('div');
        last.className = 'analysis-selected-last';
        last.append(toggle, this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del'));
        row.appendChild(last);
    }

    /** Info: the selected voice overlay. Toggle freeze, disable/enable, adjust its timing, or delete it. */
    renderVoice(voice) {
        const { voices } = this.editor;
        const index = voices.items.indexOf(voice);
        const off = Boolean(voice.off);
        const row = this.selectedRow;
        row.innerHTML = `<span class="analysis-selected-time">${EditorUI.clock(voice.time)}</span>
            <span>Voice ${index + 1} · ${voice.duration.toFixed(1)}s</span>
            <div class="analysis-drawing-fields">
                <label class="analysis-freeze-stop" title="On: the video stands still while the voice plays. Off: the video plays on under it.">
                    <span>Freeze</span>
                    <input type="checkbox" role="switch" class="toggle-switch" id="analysisVoiceFreeze"${voice.freeze ? ' checked' : ''}${off ? ' disabled' : ''}>
                </label>
            </div>`;
        const stop = row.querySelector('#analysisVoiceFreeze');
        stop.addEventListener('change', () => voices.setFreeze(voice, stop.checked));
        const toggle = this.smallButton(off ? 'play_circle' : 'pause_circle', off ? 'Enable' : 'Disable', 'analysis-drawing-off', () => voices.setOff(voice, !off));
        toggle.title = off ? 'Play this voice overlay again' : 'Skip this voice overlay, also in the export. It is kept.';
        this.addTimeButtons(row);
        const last = document.createElement('div');
        last.className = 'analysis-selected-last';
        last.append(toggle, this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del'));
        row.appendChild(last);
    }

    /** Info: the selected live scene. Open Adjust, or delete it. */
    renderScene(place) {
        const { scene, time } = place;
        const row = this.selectedRow;
        row.innerHTML = `<span class="analysis-selected-time">${EditorUI.clock(this.editor.shownAt(time))}</span>
            <span></span>`;
        row.lastElementChild.textContent = AnalysisUI.sceneTitle({ label: scene.label });
        row.append(
            this.smallButton('compress', 'Adjust…', 'analysis-adjust-btn', () => this.editor.adjustScene(place)),
            this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del')
        );
    }

    renderSelected() {
        const row = this.selectedRow;
        row.innerHTML = '';
        const event = this.selectedEvent();
        const lineup = this.selectedLineup();
        const drawing = this.selectedDrawing();
        const voice = this.selectedVoice();
        const scene = this.selectedScene();
        const a = this.analysis;
        const kind = drawing ? 'Drawing' : voice ? 'Voice' : scene ? 'Scene' : lineup ? 'Substitution' : event ? a.groupOf(event).name : '';
        const titleEl = document.getElementById('analysisSelectedTitle');
        if (titleEl) titleEl.textContent = kind ? `Selected (${kind})` : 'Selected';
        const any = Boolean(event || lineup || drawing || voice || scene);
        row.classList.toggle('hidden', !any);
        document.getElementById('analysisInfoEmpty').classList.toggle('hidden', any);
        if (drawing) this.renderDrawing(drawing);
        if (voice) this.renderVoice(voice);
        if (scene) this.renderScene(scene);
        if (lineup) {
            // Who went out and who came in. The first lineup: who is on the court
            const { first, out, into } = this.analysis.substitutionOf(lineup);
            const { teamId } = lineup;
            if (lineup.wrong) row.appendChild(this.warning(lineup));
            // All on the court, in the order of the team: easy to compare
            const all = (kind, title, numbers) => row.appendChild(this.substitutedPlayers(kind, title, teamId,
                a.team(teamId).players.map(p => p.number).filter(n => numbers.includes(n))));
            if (!first) {
                all('before', 'Before:', this.analysis.playersBefore(lineup));
                row.appendChild(this.substitutedPlayers('out', 'Out', teamId, out));
            }
            row.appendChild(this.substitutedPlayers('in', first ? 'On' : 'In', teamId, into));
            if (!first) all('after', 'After:', lineup.players);
            row.appendChild(this.smallButton('edit', 'Edit…', 'analysis-edit', () => this.editLineup()));
            row.appendChild(this.adjustButton());
            row.appendChild(this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del'));
            return;
        }
        if (!event) return;
        const group = a.groupOf(event);
        if (a.isDuplicatePhase(event)) row.appendChild(this.warningBox('Same phase as the previous one — can be dropped.'));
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
            const who = ['Involved Player(s)', event.players.map(k => a.playerLabel(k)).join(', ')].filter(Boolean).join(': ');
            row.appendChild(this.smallButton('person', who, 'analysis-involved-btn', () => this.pickInvolved(), AnalysisUI.keyOf('involved')));
            // Looks like a text field with the whole note
            const note = this.smallButton('sticky_note_2', event.note || 'Add a note…', 'analysis-note-btn', () => this.editNote(), AnalysisUI.keyOf('note'));
            note.classList.toggle('empty', !event.note);
            row.appendChild(note);
        }
        this.addTimeButtons(row);
        row.appendChild(this.smallButton('delete', 'Delete', 'analysis-delete', () => this.deleteSelected(), 'Del'));
    }

    /** Info of an event or a drawing: the heading "Time", "Move here" and "Adjust…". */
    addTimeButtons(row) {
        const heading = document.createElement('h4');
        heading.className = 'analysis-selected-heading';
        heading.textContent = 'Time';
        this.moveBtn = this.smallButton('schedule', 'Move here', 'analysis-move', () => this.moveSelected(), AnalysisUI.keyOf('move'));
        this.moveBtn.title = `Move to the current time (${AnalysisUI.keyOf('move')})`;
        row.append(heading, this.moveBtn, this.adjustButton());
    }

    /** "Adjust…": the time of the selected item, in a dialog with the picture. */
    adjustButton() {
        return this.smallButton('compress', 'Adjust…', 'analysis-adjust-btn', () => this.adjust.open(this.selected));
    }

    /**
     * "Move here (0:07.00)", the time of the marker, of the selected event or drawing:
     * grey while the marker is at its frame, or at another drawing.
     */
    showMove() {
        const drawing = this.selectedDrawing();
        const item = this.selectedEvent() || drawing || this.selectedVoice();
        if (!item) return;
        const time = this.markTime;
        const there = Math.abs(time - item.time) <= this.editor.player.frame / 2 + 0.001;
        this.moveBtn.disabled = there || (drawing !== null && !this.editor.board.isFree(drawing, time));
        this.moveBtn.querySelector('.analysis-btn-text').textContent = `Move here (${EditorUI.clock(time)})`;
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
     * The "Jump to" dialog in the Studio: tabs for all, each bar, and the
     * drawings. The Editor has only the drawings.
     */
    renderJump() {
        const box = this.jumpBox;
        const voiceBox = document.getElementById('editorJumpVoices');
        const tab = this.shownTab();
        this.jumpTabs.classList.toggle('hidden', !this.studio);
        document.getElementById('editorJumpDrawings').classList.toggle('hidden', tab !== 'drawing');
        box.classList.toggle('hidden', !this.studio);
        box.innerHTML = '';
        voiceBox.innerHTML = '';
        voiceBox.classList.add('hidden');
        this.jumpFilters.classList.toggle('hidden', !this.studio || tab === 'scenes');
        document.getElementById('editorJumpScroll').scrollTop = 0;
        if (!this.studio) return;
        this.renderJumpTabs(this.jumpTabs, tab);
        if (tab !== 'scenes') this.renderJumpFilters(tab);
        if (tab === 'all') box.appendChild(this.jumpAll());
        else if (tab === 'scenes') {
            box.appendChild(this.jumpListOf(this.editor.videoScenes().sort((a, b) => a.time - b.time).map(place => this.jumpScene(place))));
        } else if (tab !== 'drawing') box.appendChild(this.jumpList(tab));
        else {
            box.appendChild(this.drawingsTitle('Drawings'));
            voiceBox.classList.remove('hidden');
            voiceBox.appendChild(this.drawingsTitle('Voice'));
            const voices = this.editor.voices.items.map((v, i) => this.jumpVoice(v, i));
            voiceBox.appendChild(this.jumpListOf(voices.length ? voices
                : [this.hint('No voice overlays yet. Click the microphone on the Voice bar to record one.')]));
        }
        this.renderPanelList();
    }

    /** Is a filter of the dialog in use? */
    get jumpFiltered() {
        return this.jumpTypesIn('all').length > 0 || this.isSubstitutionPicked('all') || this.jumpTeams.size > 0 || Boolean(this.jumpWho);
    }

    /** The dialog opens: its filters are folded if none is in use. */
    foldJumpFilters() {
        this.jumpFolded = !this.jumpFiltered;
    }

    /** The filters of the dialog: a button that folds them, then their lines. */
    renderJumpFilters(tab) {
        const folded = this.jumpFolded;
        const button = this.jumpChip('Filter', 'var(--primary-color)', this.jumpFiltered, () => {
            this.jumpFolded = !folded;
            this.renderJumpFilters(tab);
            this.jumpFilters.firstElementChild.focus(); // it is a new button
        });
        button.classList.add('analysis-jump-fold');
        button.setAttribute('aria-expanded', String(!folded));
        button.title = folded ? 'Show the filters' : 'Hide the filters';
        const icon = document.createElement('span');
        icon.className = 'material-icons';
        icon.textContent = folded ? 'expand_more' : 'expand_less';
        button.prepend(icon);
        this.jumpFilters.replaceChildren(button, ...(folded ? [] : this.jumpLines(tab)));
    }

    /** The tab "All": one flat list in time order, like the List of the sidebar. */
    jumpAll() {
        const { editor } = this;
        const rows = [
            ...this.jumpScenes('all').map(s => ({ time: s.start, make: () => this.jumpRow(s) })),
            ...this.jumpSubstitutions('all').map(l => ({ time: l.time, make: () => this.substitutionRow(l) })),
            ...editor.videoScenes().map(place => ({ time: editor.shownAt(place.time), make: () => this.jumpScene(place) })),
            ...editor.shownDrawings().map(d => ({ time: editor.shownStart(d), make: () => this.drawingButton(d) })),
            ...editor.voices.items.map((v, i) => ({ time: editor.shownStart(v), make: () => this.jumpVoice(v, i) }))
        ].sort((a, b) => a.time - b.time).map(r => r.make());
        return this.jumpListOf(rows.length ? rows : [this.jumpEmpty('all')]);
    }

    jumpListOf(rows) {
        const list = document.createElement('div');
        list.className = 'analysis-results-list analysis-jump-list';
        list.append(...rows);
        return list;
    }

    /** A saved scene in the dialog. */
    jumpScene(place) {
        return this.sceneButton(place, 'Go to this scene', () => {
            this.editor.closeJump();
            this.openScene(place.scene.id, place.time);
        });
    }

    /** A voice overlay in the dialog. */
    jumpVoice(voice, index) {
        return this.voiceButton(voice, index, () => {
            this.editor.closeJump();
            this.openVoice(voice);
        });
    }

    /** Has the video drawings and voices? Not a live camera (LiveJump). */
    get hasDrawings() { return true; }

    /** The open tab. The Editor has only the drawings. Its bar is gone: all. */
    shownTab() {
        if (!this.studio) return 'drawing';
        const { jumpTab: tab, analysis: a } = this;
        const hasScenes = this.editor.videoScenes().length > 0;
        return tab === 'drawing' || (tab === 'scenes' && hasScenes) || a.group(tab) ? tab : 'all';
    }

    /** The tabs, for the dialog and the sidebar: all, scenes (if any), one for each bar (moments first), overlays (drawings & voice). */
    renderJumpTabs(box, tab) {
        const bars = (phase) => this.analysis.groups.filter(g => (g.kind === 'phase') === phase).map(g => [g.id, g.name]);
        const scenes = this.editor.videoScenes().length ? [['scenes', 'Scenes']] : [];
        const tabs = [['all', 'All'], ...scenes, ...bars(false), ...bars(true), ...(this.hasDrawings ? [['drawing', 'Overlays']] : [])];
        const key = JSON.stringify(tabs);
        // Only new when the bars change: a tab keeps the focus
        if (box.dataset.tabs !== key) {
            box.dataset.tabs = key;
            box.replaceChildren(...tabs.map(([id, name]) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'analysis-jump-tab';
                button.setAttribute('role', 'tab');
                button.dataset.tab = id;
                button.textContent = name;
                button.addEventListener('click', () => {
                    this.jumpTab = id;
                    this.listRows.scrollTop = 0;
                    this.renderJump();
                });
                return button;
            }));
        }
        const changed = box.querySelector('.active')?.dataset.tab !== tab;
        [...box.children].forEach(button => {
            button.classList.toggle('active', button.dataset.tab === tab);
            button.setAttribute('aria-selected', String(button.dataset.tab === tab));
        });
        if (changed) this.showActiveTab(box); // else it stays where the user scrolled it
    }

    /**
     * The bars whose filters are in a tab, phases first. A phase bar: only
     * itself. A moment bar: all phase bars and itself. Else: all bars.
     */
    jumpBars(tab) {
        const { groups } = this.analysis;
        const own = this.analysis.group(tab);
        const phases = groups.filter(g => g.kind === 'phase');
        if (!own) return [...phases, ...groups.filter(g => g.kind !== 'phase')];
        return own.kind === 'phase' ? [own] : [...phases, own];
    }

    /** The picked types that count in a tab: only those with a filter there. */
    jumpTypesIn(tab) {
        const bars = this.jumpBars(tab).map(g => g.id);
        return this.analysis.types.filter(t => bars.includes(t.groupId) && this.jumpTypes.has(t.id));
    }

    /** Virtual event filter type for Substitution (in the All tab's Events filter line). */
    substitutionFilterType() {
        const color = this.analysis.teams[0]?.color || '#0ea5e9';
        return { id: 'substitution', name: 'Substitution', color };
    }

    /** Whether the Substitution filter chip is active in `tab`. */
    isSubstitutionPicked(tab) {
        return tab === 'all' && this.jumpTypes.has('substitution');
    }

    /** The lines of filters of a tab: one for each bar, the teams, and the players (`players`). All: one for all phase bars, one for all event bars (with Substitution). */
    jumpLines(tab, players = true) {
        const { types, teams } = this.analysis;
        const lines = tab === 'all'
            ? [
                { id: 'phase', name: 'Phases', types: types.filter(t => this.kindOf(t.id) === 'phase') },
                { id: 'event', name: 'Events', types: [...types.filter(t => this.kindOf(t.id) === 'event'), this.substitutionFilterType()] }
            ]
            : this.jumpBars(tab).map(({ id, name }) => ({ id, name, types: types.filter(t => t.groupId === id) }));
        return [
            ...(teams.length ? [this.jumpTeamLine()] : []),
            ...lines.map(line => this.jumpTypeLine(line)),
            ...(players ? [this.jumpPlayerLine()] : [])
        ];
    }

    drawingsTitle(text = 'Drawings') {
        const title = document.createElement('h3');
        title.className = 'analysis-setup-title';
        title.textContent = text;
        return title;
    }

    /** A line of filters: its name, then its chips. */
    jumpLine(kind, title, chips) {
        const line = document.createElement('div');
        line.className = 'analysis-jump-line';
        line.dataset.kind = kind;
        const name = document.createElement('span');
        name.className = 'analysis-jump-line-name';
        name.textContent = title;
        name.title = title; // a long one is cut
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

    /** A line of types to pick. The first chip: no filter on them. */
    jumpTypeLine({ id, name, types }) {
        const picked = this.jumpTypes;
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
        return this.jumpLine(id, `${name}:`, [all, ...chips]);
    }

    /** A line of teams to pick. "All" drops the team filter. */
    jumpTeamLine() {
        const { teams } = this.analysis;
        const picked = this.jumpTeams;
        const all = this.jumpChip('All', 'var(--primary-color)', !teams.some(t => picked.has(t.id)), () => {
            picked.clear();
            this.jumpChanged();
        });
        all.dataset.team = '';
        const chips = teams.map(team => {
            const on = picked.has(team.id);
            const chip = this.jumpChip(team.name, team.color, on, () => {
                if (on) picked.delete(team.id);
                else picked.add(team.id);
                this.jumpChanged();
            });
            chip.dataset.team = team.id;
            return chip;
        });
        return this.jumpLine('team', 'Teams:', [all, ...chips]);
    }

    /** The filter of "Jump to" changed: show all lists again. */
    jumpChanged() {
        if (this.ruleDraft) this.renderRuleDraft(); // the dialog of a collection: its filter
        this.editor.renderDrawings();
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
            text = `${who.where === 'court' ? 'On the court' : 'Directly involved'}: ${names.join(who.match === 'all' ? ' and ' : ' or ')}`;
        }
        const pick = this.jumpChip(text, 'var(--primary-color)', Boolean(who), () => this.pickJumpPlayers());
        pick.classList.add('analysis-jump-players');
        pick.title = 'Filter by players: on the court, or directly involved';
        return this.jumpLine('player', 'Players:', [all, pick]);
    }

    /** Pick the players to filter "Jump to" by. Nobody picked: no player filter. */
    async pickJumpPlayers() {
        const { players, where, match } = this.jumpWho || { players: [], where: 'court', match: 'one' };
        const result = await this.picker.open({
            mode: 'filter', title: 'Filter by players', analysis: this.analysis, teamId: this.currentTeam(), players, where, match
        });
        if (!result) return;
        this.jumpWho = result.players.length ? result : null;
        this.jumpChanged();
    }

    /** Drop players and teams from the filter that the setup does not have any more. */
    checkJumpPlayers() {
        for (const id of [...this.jumpTeams]) if (!this.analysis.team(id)) this.jumpTeams.delete(id);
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
     * The scenes picked for a kind ('event' or 'phase') in a tab. Null: no filter.
     * 'event': they also fit the player filter. Players involved, but no
     * event type: all scenes with them.
     */
    jumpPicked(kind, tab) {
        const a = this.analysis;
        const ids = this.jumpTypesIn(tab).map(t => t.id).filter(id => this.kindOf(id) === kind);
        const sub = kind === 'event' && this.isSubstitutionPicked(tab);
        const involved = kind === 'event' && this.jumpWho?.where === 'involved';
        if (ids.length === 0 && !sub && !involved) return null;
        if (ids.length === 0 && sub) return [];
        return a.scenes(this.editor.player.duration, this.defaults())
            .filter(s => ids.length === 0 || ids.includes(s.type.id))
            .filter(s => kind === 'phase' || this.jumpFits(s));
    }

    /** Does a scene fit the team filter? */
    jumpFitsTeam(scene) {
        return this.jumpTeams.size === 0 || Boolean(scene.team && this.jumpTeams.has(scene.team.id));
    }

    /**
     * Do the filters show this scene? Its own kind: one of the picked types.
     * The other kind: an event in a picked phase, a phase with a picked event or substitution.
     */
    jumpShows(scene, events, phases, substitutions = null) {
        if (!this.jumpFitsTeam(scene)) return false;
        if (this.jumpWho?.where === 'court' && !this.jumpFits(scene)) return false;
        const same = (s) => s.event.id === scene.event.id;
        const within = (event, phase) => event.start >= phase.start && event.start < phase.end;
        if (this.kindOf(scene.type.id) === 'phase') {
            const hasEvent = !events || events.some(e => within(e, scene)) || (substitutions && substitutions.some(l => l.time >= scene.start && l.time < scene.end));
            return (!phases || phases.some(same)) && hasEvent;
        }
        return (!events || events.some(same)) && (!phases || phases.some(p => within(scene, p)));
    }

    /** Do the filters show a drawing at `time`? In a picked phase, in the scene of a picked event, with the picked teams and players on the court. */
    jumpShowsDrawing(time) {
        const who = this.jumpWho;
        if (!this.studio || (this.jumpTypes.size === 0 && this.jumpTeams.size === 0 && !who)) return true;
        if (who?.where === 'court') {
            const on = this.analysis.teams.flatMap(t => this.analysis.onCourt(t.id, time).map(p => `${t.id}:${p}`));
            if (!this.jumpMatch(on)) return false;
        }
        if (this.jumpTeams.size) {
            const hasPhaseTeam = this.phaseEntriesAt(time).some(e => e.team && this.jumpTeams.has(e.team.id));
            const hasEventTeam = this.analysis.scenes(this.editor.player.duration, this.defaults())
                .some(s => s.group.kind !== 'phase' && time >= s.from && time <= s.to && s.team && this.jumpTeams.has(s.team.id));
            if (!hasPhaseTeam && !hasEventTeam) return false;
        }
        const events = this.jumpPicked('event', 'drawing');
        const phases = this.jumpPicked('phase', 'drawing');
        return (!events || events.some(s => time >= s.from && time <= s.to))
            && (!phases || phases.some(s => time >= s.start && time <= s.end));
    }

    /** Small coloured pill for list rows and drawings. */
    pill(text, color) {
        const label = document.createElement('span');
        label.className = 'analysis-jump-phase';
        label.style.setProperty('--phase-color', color);
        label.textContent = text;
        return label;
    }

    /** Unique pills for `{ text, color, team }` entries, showing each team at most once as its own pill. */
    buildPills(entries) {
        const seen = new Set();
        const scenes = [];
        const add = (text, color) => {
            if (!text || seen.has(text)) return;
            seen.add(text);
            scenes.push(this.pill(text, color));
        };
        for (const e of entries) add(e.text, e.color);
        for (const e of entries) if (e.team) add(e.team.name, e.team.color);
        return scenes;
    }

    /** Active phase entries at `time`. */
    phaseEntriesAt(time) {
        const a = this.analysis;
        if (!a) return [];
        return a.groups.filter(g => g.kind === 'phase')
            .map(g => a.phaseAt(g.id, time)).filter(Boolean)
            .map(phase => {
                const type = a.type(phase.typeId);
                return { text: phase.name || type.name, color: type.color, team: a.team(phase.teamId) };
            });
    }

    /** Scenes (phases and nearby events) that apply to a drawing at `time`, each scene and team shown at most once. */
    drawingPills(time) {
        const a = this.analysis;
        if (!a || !this.editor.player) return [];
        const events = a.scenes(this.editor.player.duration, this.defaults())
            .filter(s => s.group.kind !== 'phase' && time >= s.from && time <= s.to)
            .map(s => ({ text: s.event.name || s.type.name, color: s.type.color, team: s.team }));
        return this.buildPills([...this.phaseEntriesAt(time), ...events]);
    }

    /** The events and phases of a tab that the filters show. */
    jumpScenes(tab) {
        const events = this.jumpPicked('event', tab);
        const phases = this.jumpPicked('phase', tab);
        const substitutions = this.isSubstitutionPicked(tab) ? this.jumpSubstitutions(tab) : null;
        return this.analysis.scenes(this.editor.player.duration, this.defaults())
            .filter(s => tab === 'all' || s.group.id === tab)
            .filter(s => this.jumpShows(s, events, phases, substitutions));
    }

    /** The row of a scene in a tab. */
    jumpRow(scene) {
        return this.sceneRow(scene);
    }

    /**
     * The substitutions of a tab that the filters show: in a picked
     * phase, with the picked players (involved: they go out or come in). An
     * event type is picked (without Substitution): none.
     */
    jumpSubstitutions(tab) {
        if (tab !== 'all') return [];
        const eventTypes = this.jumpTypesIn(tab).filter(t => this.kindOf(t.id) === 'event');
        const sub = this.isSubstitutionPicked(tab);
        if (eventTypes.length > 0 && !sub) return [];
        const phases = this.jumpPicked('phase', tab);
        return this.analysis.lineups.filter(l => {
            if (this.jumpTeams.size && !this.jumpTeams.has(l.teamId)) return false;
            if (phases && !phases.some(p => l.time >= p.start && l.time < p.end)) return false;
            if (!this.jumpWho) return true;
            const { out, into } = this.analysis.substitutionOf(l);
            const players = this.jumpWho.where === 'court' ? l.players : [...out, ...into];
            return this.jumpMatch(players.map(p => `${l.teamId}:${p}`));
        });
    }

    /** A row for a substitution: time, Substitution, team, and who goes out (red) / comes in (green). */
    substitutionRow(lineup) {
        const { teamId, time } = lineup;
        const { first, out, into } = this.analysis.substitutionOf(lineup);
        const team = this.analysis.team(teamId);
        const row = this.jumpButton({
            barName: 'On court',
            color: team.color,
            time: EditorUI.clock(time),
            title: 'Substitution',
            selected: { teamId, time }
        });
        const scenes = [['out', 'Out', out], ['in', first ? 'On' : 'In', into]]
            .filter(([, , numbers]) => numbers.length)
            .map(([kind, title, numbers]) => {
                const label = document.createElement('span');
                label.className = 'analysis-jump-phase';
                label.dataset.sub = kind;
                label.textContent = `${title}: ${this.players(teamId, numbers)}`;
                return label;
            });
        if (team?.name) scenes.push(this.pill(team.name, team.color));
        this.appendPills(row, scenes);
        if (lineup.wrong) row.append(this.warning(lineup));
        return row;
    }

    /** Yellow "!" warning box with `text`. */
    warningBox(text) {
        const box = document.createElement('span');
        box.className = 'analysis-warning';
        box.innerHTML = '<span class="analysis-warn">!</span>';
        box.append(text);
        return box;
    }

    /** "! #3 goes out, but is not on the court." */
    warning(lineup) {
        return this.warningBox(this.wrongText(lineup));
    }

    /** A substitution in the sidebar's list, with its menu. */
    substitutionItem(lineup) {
        const row = this.substitutionRow(lineup);
        const { teamId, time } = lineup;
        const edit = () => {
            this.select({ teamId, time }, true);
            this.editLineup();
        };
        row.classList.toggle('current', this.selectedLineup() === lineup);
        row.addEventListener('click', () => {
            this.leavePlaylist();
            this.item = null;
        });
        const item = this.withMenu(row, [
            { icon: 'edit', text: 'Edit', run: edit },
            { icon: 'tune', text: 'Adjust', run: () => this.adjust.open({ teamId, time }) },
            { icon: 'delete', text: 'Delete', run: () => this.deleteLineup(lineup) }
        ]);
        item.dataset.time = String(time);
        return item;
    }

    /** The rows of a tab in time order. `sceneItem(scene)` and `substitutionItem(lineup)` make them. */
    jumpRows(tab, sceneItem, substitutionItem) {
        const rows = [
            ...this.jumpScenes(tab).map(s => ({ time: s.start, make: () => sceneItem(s) })),
            ...this.jumpSubstitutions(tab).map(l => ({ time: l.time, make: () => substitutionItem(l) }))
        ].sort((a, b) => a.time - b.time).map(r => r.make());
        return rows.length ? rows : [this.jumpEmpty(tab)];
    }

    /** The List's filter "Type:": All, and a chip for each kind of item ([id, name]). */
    listKindLine(kinds) {
        const picked = this.listKinds;
        const all = this.jumpChip('All', 'var(--primary-color)', !picked.size, () => {
            picked.clear();
            this.jumpChanged();
        });
        all.dataset.kindChip = '';
        const chips = kinds.map(([kind, name]) => {
            const chip = this.jumpChip(name, 'var(--primary-color)', picked.has(kind), () => {
                if (!picked.delete(kind)) picked.add(kind);
                this.jumpChanged();
            });
            chip.dataset.kindChip = kind;
            return chip;
        });
        return this.jumpLine('kind', 'Type:', [all, ...chips]);
    }

    /** The text of a tab without rows. */
    jumpEmpty(tab) {
        if (this.jumpTypesIn(tab).length || this.isSubstitutionPicked(tab) || this.jumpTeams.size || this.jumpWho) return this.hint('None of these yet.');
        if (tab === 'all') return this.hint('No events or phases yet. Go to the Events tab and press a button, like Goal, while the video plays.');
        return this.hint(this.analysis.group(tab).kind === 'phase' ? 'No phases yet.' : 'No events yet.');
    }

    /** The list of a tab for the dialog. A tap on a row goes there. */
    jumpList(tab) {
        return this.jumpListOf(this.jumpRows(tab, scene => this.jumpRow(scene, tab), lineup => this.substitutionRow(lineup)));
    }

    // ── Help ───────────────────────────────────────────────────────────────

    openHelp() {
        this.renderHelp();
        this.helpDialog.classList.add('active');
    }

    /** All keys of the Studio. "Edit keys" opens them in the settings. */
    renderHelp() {
        const a = this.analysis;
        const keys = AnalysisUI.commandKeys();
        const name = key => AnalysisUI.keyName(key) || '—';
        const command = (...ids) => ids.map(id => [name(keys[id]), AnalysisUI.COMMANDS.find(c => c[0] === id)[2]]);
        const bars = (kind) => a.groups.filter(g => g.kind === kind).map(g => [g.name,
            ...a.types.filter(t => t.groupId === g.id && t.key).map(t => [name(t.key), `${t.name}${t.ask ? ', then who' : ''}`]),
            ...(g.kind === 'phase' && g.endKey ? [[name(g.endKey), `End the ${g.name} phase`]] : [])]).filter(bar => bar.length > 1);
        // [title, ...[key, what it does]]
        const groups = [
            ['Playing',
                ...command('play', 'frameBack', 'frameForward'),
                ['Shift + ← →', 'One frame back / forward'],
                ['Ctrl + ← →', 'Jump 1 s (also without Ctrl)'],
                ['Alt + ← →', 'Jump 5 s'],
                ...command('faster', 'slower', 'jump')],
            ...bars('phase'),
            ['Selected event',
                ['↑ ↓', 'Before / after in the bars: events, scenes, drawings, voice …'],
                ['Shift + ↑ ↓', 'The phase before / after'],
                ...command('involved', 'note', 'move'),
                ['Delete', 'Delete the selected event, substitution or drawing']],
            ['Events and scenes',
                ['Ctrl+E', 'Create event or substitution: pick it from a list'],
                ['Ctrl+D', 'Create phase: pick it from a list'],
                ['Shift + A … J', 'Save a scene with this letter (Settings → Hotkeys)'],
                ...command('substitution')],
            ...bars('moment'),
            ['General',
                ...command('zoomIn', 'zoomOut'),
                ['Tab', 'Open the sidebar, then its next tab (with Shift: the one before)'],
                ...command('help'),
                ['Esc', 'Stop playing scenes / unselect'],
                ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
                ['Ctrl+S', 'Save to the file. With Shift: to another file'],
                ['Ctrl+O', 'Load a file']]
        ];
        const list = document.createElement('div');
        list.className = 'analysis-keys';
        groups.forEach(([title, ...rows]) => {
            const section = document.createElement('section');
            section.innerHTML = '<h3></h3><table class="analysis-table"></table>';
            section.firstChild.textContent = title;
            rows.forEach(([key, text]) => {
                const tr = section.lastChild.insertRow();
                const cell = tr.insertCell();
                cell.innerHTML = '<kbd></kbd>';
                cell.firstChild.textContent = key;
                tr.insertCell().textContent = text;
            });
            list.appendChild(section);
        });
        const box = document.getElementById('analysisHelpContent');
        box.innerHTML = '';
        const bar = document.createElement('div');
        bar.className = 'analysis-keys-bar';
        bar.appendChild(this.smallButton('edit', 'Edit keys', 'analysis-edit-keys', () => {
            this.closeDialog(this.helpDialog);
            this.app.openSettingsDialog();
            this.app.settingsController.switchTab('hotkey');
            this.app.settingsController.showHotkeys('studio');
        }));
        box.appendChild(bar);
        box.appendChild(list);
    }

    /**
     * Change keys: `changeSetup(setup)` for the keys of the events (the open
     * video, can be undone; none open: the next ones), `changeKeys(keys)` for
     * the Studio keys (all videos).
     */
    setKeys(changeSetup, changeKeys = null) {
        if (!changeSetup) {
            const keys = AnalysisUI.commandKeys();
            changeKeys(keys);
            localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify(keys));
            AnalysisUI.showKeys();
            this.refresh();
        } else {
            const setup = this.keySetup();
            changeSetup(setup);
            if (this.analysis) {
                this.change(a => {
                    setup.types.forEach(t => { a.type(t.id).key = t.key; });
                    setup.groups.forEach(g => { a.group(g.id).endKey = g.endKey; });
                });
            } else if (!PresetLibrary.updateActive(setup)) {
                localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
            }
        }
        this.renderKeySettings();
    }

    /** A copy of the bars and event types: of the open video, or for the next one. */
    keySetup() {
        return JSON.parse(JSON.stringify(this.analysis ? this.analysis.setup() : Analysis.nextSetup()));
    }

    /** Settings → Hotkeys: the keys of QuickDraw and the Studio. A click on one opens the dialog to change it. */
    renderKeySettings() {
        const { types, groups } = this.keySetup();
        const keys = AnalysisUI.commandKeys();
        const barName = (id) => groups.find(g => g.id === id).name;
        // `put(setup or keys, key)` sets the key: in a copy to look for problems, then for real
        const ofSetup = (key, text, put) => ({ key, text, set: v => this.setKeys(s => put(s, v)), problem: v => {
            const setup = this.keySetup();
            put(setup, v);
            return AnalysisUI.keyProblem(setup);
        } });
        const events = [
            ...types.map(t => ofSetup(t.key, `${t.name} (${barName(t.groupId)})`, (s, v) => { s.types.find(x => x.id === t.id).key = v; })),
            ...groups.filter(g => g.kind === 'phase').map(g => ofSetup(g.endKey, `End the ${g.name} phase`, (s, v) => { s.groups.find(x => x.id === g.id).endKey = v; }))
        ];
        const commands = AnalysisUI.COMMANDS.map(([id, , text]) => ({ key: keys[id], text, command: true,
            set: v => this.setKeys(null, k => { k[id] = v; }),
            problem: v => AnalysisUI.keyProblem(this.keySetup(), { ...AnalysisUI.commandKeys(), [id]: v }) }));
        const tools = (studio) => {
            const now = EditorDrawing.toolKeys(studio);
            return EditorDrawing.TOOLS.map(([tool, , text]) => ({ key: now[tool], text,
                set: v => {
                    EditorDrawing.setToolKey(studio, tool, v);
                    this.toolKeysChanged();
                },
                problem: v => EditorDrawing.toolKeyProblem(studio, tool, v) }));
        };
        const fill = (id, rows) => document.getElementById(id).replaceChildren(...rows.map(row => this.keyRow(row)));
        // The tools in groups, each with its title
        const fillTools = (id, studio) => {
            const rows = tools(studio).map(row => this.keyRow(row));
            document.getElementById(id).replaceChildren(...EditorDrawing.TOOL_GROUPS.flatMap(([title, ...ids]) => {
                const head = document.createElement('h4');
                head.className = 'key-group';
                head.textContent = title;
                return [head, ...ids.map(tool => rows[EditorDrawing.TOOLS.findIndex(([t]) => t === tool)])];
            }));
        };
        fill('eventKeys', events);
        fill('studioKeys', commands);
        fillTools('quickdrawKeys', false);
        fillTools('studioDrawKeys', true);
        const own = Boolean(EditorDrawing.savedKeys().own);
        document.getElementById('studioDrawKeysSame').checked = !own;
        document.getElementById('studioDrawKeys').classList.toggle('hidden', !own);
    }

    /** A key and what it does. */
    keyRow({ key, text, set, problem, command }) {
        const row = document.createElement('div');
        row.className = 'key-row';
        row.innerHTML = '<button type="button" class="key-btn" title="Change the key"></button><span></span>';
        const button = row.firstElementChild;
        button.textContent = AnalysisUI.keyName(key) || '—';
        row.lastElementChild.textContent = text;
        button.addEventListener('click', async () => {
            const picked = await this.app.keyRecorder.open({
                name: text,
                current: AnalysisUI.keyName(key),
                read: e => {
                    const sign = command && !e.altKey && KeyNames.plusMinus(e);
                    if (sign) return sign;
                    if (e.ctrlKey || e.metaKey || e.altKey) return null;
                    KeyNames.keep(e);
                    return e.key === ' ' ? ' ' : Analysis.key(e.key);
                },
                show: AnalysisUI.keyName,
                problem
            });
            if (picked) set(picked.key);
        });
        return row;
    }

    /** Settings: a key of a drawing tool, or "Same as QuickDraw", changed. */
    toolKeysChanged() {
        EditorDrawing.showToolKeys(this.studio);
        this.renderKeySettings();
    }

    // ── Setup (Settings tab) ───────────────────────────────────────────────

    /** The teams, bars and event types. Each change counts at once. */
    renderSetup() {
        if (!this.analysis) return;
        const s = this.analysis.setup();
        // The same rows: only their values, so a field keeps the focus
        const key = JSON.stringify([s.teams.map(t => t.id), s.groups.map(g => [g.id, g.kind]), s.types.map(t => [t.id, t.groupId]), [...this.openTypes]]);
        if (key !== this.setupKey) {
            this.setupKey = key;
            this.setupFields = [];
            // New rows: stay at the same place (the sidebar scrolls; on a phone the page)
            const scrollers = ['analysisPanel', 'studioHost'].map(id => document.getElementById(id));
            const tops = scrollers.map(el => el.scrollTop);
            this.teamRows.replaceChildren(...s.teams.map(t => this.teamRow(t.id)));
            this.groupRows.replaceChildren(...s.groups.map(g => this.groupRow(g, s.types.filter(t => t.groupId === g.id))));
            scrollers.forEach((el, i) => { el.scrollTop = tops[i]; });
        }
        this.setupFields.forEach(({ input, prop, get }) => { input[prop] = get(s); });
        this.renderPresets(s);
    }

    /**
     * Change a copy of the setup, check it and use it (one undo step). A key
     * used twice, or events use what is removed and the answer is No: nothing changes.
     * `warning(events)`: another question for the events that go: { text, title, ok }.
     */
    async editSetup(edit, warning = null) {
        const a = this.analysis;
        const setup = JSON.parse(JSON.stringify(a.setup()));
        edit(setup);
        const problem = AnalysisUI.keyProblem(setup);
        if (problem) {
            this.renderSetup(); // the old values again
            await Modal.alert(problem, { title: 'Keys' });
            return;
        }
        const next = new Analysis({ ...a.toJSON(), ...setup });
        // Events that go, or have no team any more
        const changed = a.events.filter(e => next.event(e.id)?.teamId !== e.teamId);
        const lost = changed.length + (a.lineups.length - next.lineups.length);
        const { text, ...options } = warning ? warning(changed)
            : { text: `${lost} event${lost === 1 ? '' : 's'} or court change${lost === 1 ? '' : 's'} ${lost === 1 ? 'uses' : 'use'} it. Remove it anyway?`, ok: 'Remove' };
        if (lost > 0 && !(await Modal.confirm(text, { ...options, danger: true }))) {
            this.renderSetup();
            return;
        }
        // A new team or name: its players also for the next videos
        next.teams.forEach(team => {
            const old = a.team(team.id);
            if (old?.name !== team.name) Analysis.saveLineup(team.name, old ? old.players : [], team.players);
        });
        this.change(() => { this.analysis = next; });
    }

    /** The presets to pick (made in Settings, Presets), and the one with the bars and types of now, else Custom. */
    renderPresets(setup) {
        const presets = PresetLibrary.load();
        const key = JSON.stringify(presets.map(p => [p.id, p.name]));
        const custom = this.presetSelect.options[0]; // to pick when there is one
        if (key !== this.presetsKey) {
            this.presetsKey = key;
            this.presetSelect.replaceChildren(custom, ...presets.map(p => new Option(p.name, p.id)));
        }
        this.presetSelect.value = PresetLibrary.match(setup);
        custom.hidden = custom.disabled = this.presetSelect.value !== '' && !PresetLibrary.loadCustom();
    }

    /** The question before a preset (`name`) that does not have all used events: which ones go, and how many. */
    presetWarning(name) {
        return (events) => {
            const counts = new Map();
            events.forEach(e => {
                const type = e.typeId === Analysis.END ? 'End' : this.analysis.type(e.typeId).name;
                counts.set(type, (counts.get(type) || 0) + 1);
            });
            const list = [...counts].map(([type, count]) => `${count}× ${type}`).join(', ');
            return { text: `"${name}" does not have these events of this video: ${list}. They will be deleted.`, title: 'Events get lost', ok: 'Delete and switch' };
        };
    }

    /** A team: color, name, how many players, the button for the lineup. */
    teamRow(id) {
        const team = (s) => s.teams.find(t => t.id === id);
        const row = document.createElement('div');
        row.className = 'analysis-setup-card analysis-setup-team';
        row.innerHTML = `
            <div class="analysis-setup-row">
                <input type="color" title="Color">
                <input type="text" class="analysis-name" placeholder="Name" title="Name">
                <button type="button" class="analysis-list-menu analysis-remove" title="Remove this team"><span class="material-icons">delete</span></button>
            </div>
            <div class="analysis-setup-row">
                <select class="analysis-team-lib" title="Take this team, with its squad, from the settings"></select>
                <button type="button" class="analysis-tool analysis-squad" title="Who of the squad plays in this game, and the numbers"><span class="material-icons">groups</span>Players for this game</button>
            </div>
            <div class="analysis-setup-row">
                <span class="analysis-size">
                    <button type="button" class="analysis-tool analysis-size-less" title="One player less">−</button>
                    <output></output>
                    <button type="button" class="analysis-tool analysis-size-more" title="One player more">+</button>
                </span>
                <button type="button" class="analysis-tool analysis-assign" title="The players of this team: numbers and names"><span class="material-icons">badge</span>Assign numbers</button>
            </div>`;
        const $ = (selector) => row.querySelector(selector);
        this.bind($('[type=color]'), s => team(s).color, (s, v) => { team(s).color = v; });
        this.bind($('.analysis-name'), s => team(s).name, (s, v) => { team(s).name = v.trim(); });
        this.bind($('output'), s => {
            const { length } = team(s).players;
            return `${length} player${length === 1 ? '' : 's'}`;
        });
        this.bind($('.analysis-size-less'), s => team(s).players.length === 0, null, 'disabled');
        $('.analysis-size-less').addEventListener('click', () => this.removePlayer(id, this.analysis.team(id).players.at(-1).number));
        $('.analysis-size-more').addEventListener('click', () => this.editPlayers(id, players => {
            players.push({ number: AnalysisUI.nextNumber({ players }), name: '' });
        }));
        $('.analysis-assign').addEventListener('click', () => this.openLineup(id));
        // From the settings: the teams there (they can change there at any time)
        const lib = $('.analysis-team-lib');
        this.bind(lib, s => {
            const library = TeamLibrary.load();
            const value = team(s).library || '';
            lib.replaceChildren(new Option('Own team (not from the settings)', ''), ...library.map(t => new Option(`Team: ${t.name}`, t.id)));
            if (value && !library.some(t => t.id === value)) lib.add(new Option('(deleted in the settings)', value));
            $('.analysis-squad').classList.toggle('hidden', !value);
            return value;
        });
        lib.addEventListener('change', () => this.takeTeam(id, lib.value));
        $('.analysis-squad').addEventListener('click', () => this.openSquad(id));
        $('.analysis-remove').addEventListener('click', () => this.editSetup(s => { s.teams = s.teams.filter(t => t.id !== id); }));
        return row;
    }

    /**
     * This video's team becomes a team of the settings: its name, color and
     * squad with the default numbers. Then pick who plays. '': an own team again.
     */
    async takeTeam(id, libraryId) {
        const library = TeamLibrary.team(libraryId);
        await this.editSetup(s => Analysis.takeTeam(s.teams.find(t => t.id === id), library));
        if (library && this.analysis.team(id)?.library === library.id) this.openSquad(id);
    }

    /** The Studio keys now: { id: key or null }. Changed ones, else the default. */
    static commandKeys() {
        const saved = JSON.parse(localStorage.getItem(AnalysisUI.KEYS_KEY) || '{}');
        return Object.fromEntries(AnalysisUI.COMMANDS.map(([id, key]) => [id, id in saved ? saved[id] : key]));
    }

    /** A key as shown: "E", "Space"; '' for none. */
    static keyName(key) {
        if (!key) return '';
        return key === ' ' ? 'Space' : KeyNames.show(key);
    }

    /**
     * Once: the old default keys of the Studio become the new ones. A new key
     * that an event or another command has already: the next one. Own keys stay.
     */
    static newKeys() {
        const done = 'sportsDashcam_studioKeysMoved';
        if (localStorage.getItem(done)) return;
        localStorage.setItem(done, '1');
        const saved = JSON.parse(localStorage.getItem(AnalysisUI.KEYS_KEY) || '{}');
        const setups = [...Object.values(Analysis.readAll()), Analysis.loadSetup()];
        const events = setups.flatMap(({ types = [], groups = [] }) => [...types.map(t => t.key), ...groups.map(g => g.endKey)]);
        if (saved.zoom && saved.zoom !== 'z') saved.zoomIn = saved.zoom; // it was one key, with Shift: out
        // [old keys, new keys: the first free one]
        const moves = { faster: ['+', ['shift++']], slower: ['-', ['shift+-']], substitution: ['swr', ['c', 'r', 'u', 'k']] };
        Object.entries(moves).forEach(([id, [old, next]]) => {
            if (id in saved && !(saved[id] && old.includes(saved[id]))) return;
            const { [id]: now, ...others } = { ...AnalysisUI.commandKeys(), ...saved };
            const used = [...events, ...Object.values(others)];
            saved[id] = next.find(key => !used.includes(key)) || null;
        });
        localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify(saved));
    }

    /** Key of a Studio command, as shown ("E"), or '' when it has none. */
    static keyOf(id) {
        return AnalysisUI.keyName(AnalysisUI.commandKeys()[id]);
    }

    /** Button titles with the Studio keys now, e.g. "Bars: zoom in (Ctrl + +)". */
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
        for (const [stored, name] of keys) {
            const key = KeyNames.same(stored);
            if (seen.has(key)) return `The key ${AnalysisUI.keyName(key)} is used twice: ${seen.get(key)} and ${name}.`;
            seen.set(key, name);
        }
        return null;
    }

    // ── Filter & Export ────────────────────────────────────────────────────

    /** `from`: null for Extended Filter modal; else Export modal for these scenes: { name, ids }. */
    openFilter(from = null) {
        this.exportFrom = from;
        const exporting = from !== null;
        this.filterSnapshot = exporting ? null : JSON.parse(JSON.stringify(this.analysis.filter));
        document.getElementById('analysisFilterTitle').textContent = exporting ? `Export: ${from.name}` : 'Extended Filter';
        ['analysisFilterTree', 'analysisFilterHint', 'analysisFilterSaved', 'analysisFilterApply']
            .forEach(id => document.getElementById(id).classList.toggle('hidden', exporting));
        ['analysisExportOptions', 'analysisExportBtn']
            .forEach(id => document.getElementById(id).classList.toggle('hidden', !exporting));
        this.renderFilter();
        this.renderSavedFilters();
        this.setExport({});
        this.filterDialog.classList.add('active');
    }

    /** Apply the Extended Filter from the modal to the List tab. */
    applyFilter() {
        this.filterSnapshot = null;
        this.analysis.save(this.clipId);
        this.closeDialog(this.filterDialog);
        this.setListFilterMode('extended');
    }

    /** Change the export options (kept for the next time) and show them. */
    setExport(change) {
        const o = Object.assign(this.exportOptions, change);
        localStorage.setItem(AnalysisUI.EXPORT_KEY, JSON.stringify(o));
        document.querySelectorAll('#analysisExportMode .choice-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === o.mode));
        document.querySelectorAll('#analysisExportFor .choice-btn').forEach(b => b.classList.toggle('active', b.dataset.for === o.for));
        document.getElementById('analysisExportHint').textContent = {
            fast: 'Cut without encoding again: quick, full quality. For WebM and the app\'s own MP4 recordings. Other videos are recorded (takes as long as the scenes).',
            recorded: 'Played and recorded with your drawings and a text box (event, team, players, note). Takes as long as the scenes.',
            package: 'A ZIP: a folder with one clip per scene and a web page that plays them with your notes. Easy to watch on a phone.'
        }[o.mode];
        this.renderResults();
    }

    /** The filter changed: save (unless editing in the modal), show the matching scenes. */
    filterChanged(structure = false) {
        if (!this.filterSnapshot) this.analysis.save(this.clipId);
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
        [['all', 'All of these'], ['any', 'Any of these'], ['one', 'Exactly one of these']]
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
            during: first('phase'),
            note: ''
        };
        const node = { field: field === 'event' || field === 'phase' ? 'type' : field, value: values[field] || '', not: false };
        if (field === 'player' || field === 'involved' || field === 'during') node.team = team?.id || '';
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
            ['during', 'During the phase'], ['involved', 'Player involved'], ['player', 'Player on the court'], ['note', 'Has a note']];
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
            } else if (node.field === 'during') {
                // The phase as this team sees it (the other team's Offense is its Defense)
                const team = document.createElement('select');
                team.className = 'analysis-value-team';
                [{ id: '', name: 'As marked' }, ...a.teams.map(t => ({ id: t.id, name: `For ${t.name}` }))].forEach(t => team.add(new Option(t.name, t.id, false, t.id === (node.team || ''))));
                team.addEventListener('change', () => {
                    node.team = team.value;
                    this.filterChanged();
                });
                row.appendChild(team);
                a.groups.filter(group => group.kind === 'phase').forEach(group => {
                    const optgroup = document.createElement('optgroup');
                    optgroup.label = group.name;
                    a.typesOf(group.id).forEach(t => optgroup.appendChild(new Option(t.name, t.id, false, t.id === node.value)));
                    value.appendChild(optgroup);
                });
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
        button.textContent = 'Not';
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
    matching(filter = this.analysis.filter) {
        const phases = this.analysis.wantsPhases(filter);
        return this.analysis.scenes(this.editor.player.duration, this.defaults())
            .filter(scene => (phases || scene.group.kind !== 'phase') && Analysis.matches(filter, scene));
    }

    /** The scenes of the dialog: of the List or a collection, or the ones that match the filter. */
    toExport() {
        if (!this.exportFrom) return this.matching();
        const { ids } = this.exportFrom;
        return this.allScenes().filter(s => ids.includes(s.event.id));
    }

    /** What to export: one job for all scenes, or one per scene (in time order, numbered). */
    jobs() {
        const ranges = Analysis.ranges(this.toExport());
        const title = this.editor.item.filename;
        const name = AnalysisExport.safe(title);
        if (this.exportOptions.for !== 'scenes') return [{ name: `${name}-${this.exportFrom ? AnalysisExport.safe(this.exportFrom.name) : 'scenes'}`, title, ranges }];
        return ranges.map((range, i) => {
            const text = range.scenes.map(s => this.label(s).title).join(' + ');
            return { name: `${name}-${String(i + 1).padStart(2, '0')}-${AnalysisExport.safe(text)}`, title: `${title}: ${text}`, ranges: [range] };
        });
    }

    renderResults() {
        const scenes = this.toExport();
        const jobs = this.jobs();
        const ranges = jobs.reduce((n, j) => n + j.ranges.length, 0);
        const total = jobs.reduce((sum, j) => sum + j.ranges.reduce((s, r) => s + r.to - r.from, 0), 0);
        const files = this.exportOptions.for === 'scenes' ? ` · ${jobs.length} file${jobs.length === 1 ? '' : 's'}` : '';
        document.getElementById('analysisResultsSummary').textContent =
            `${scenes.length} event${scenes.length === 1 ? '' : 's'}${this.exportFrom ? '' : ' match'} · ${ranges} scene${ranges === 1 ? '' : 's'}${files} · ${EditorUI.clock(total)} in all`;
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
                if (scene.place) this.openScene(scene.place.scene.id, scene.place.time);
                else this.select({ eventId: scene.event.id }, true);
            });
            list.appendChild(row);
        });
        document.getElementById('analysisExportBtn').disabled = ranges === 0;
    }

    /** On a recorded frame: the drawings and a text box with the scenes of this moment. */
    overlay(ctx, rect, time, range) {
        this.editor.board.drawAll(ctx, rect, time, true);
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
        const cancel = new Promise(resolve => {
            this.editor.exporter = { cancel: () => { cancelled = true; resolve(); } };
        });
        try {
            await this.editor.followPlayers(progress, cancel);
            const clip = await this.app.cacheManager.getClip(this.clipId);
            const result = await AnalysisExport.run(clip, jobs, this.exportOptions.mode, {
                onProgress: (part) => { progress.textContent = `${Math.round(part * 100)}%`; },
                cancelled: () => cancelled,
                overlay: (ctx, rect, time, range) => this.overlay(ctx, rect, time, range),
                labels: (scene) => this.label(scene)
            });
            if (result) {
                const base = jobs.length === 1 ? jobs[0].name : `${AnalysisExport.safe(this.editor.item.filename)}-scenes`;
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

    /** The collection plays: pause it (its place is kept). Paused: on from there. Else: from its start. */
    toggleCollectionPlay() {
        const id = this.currentCollection()?.id;
        const mine = this.playlist?.collectionId === id;
        if (mine && this.editor.runner.active) this.editor.pause();
        else if (mine) this.editor.togglePlay();
        else {
            this.startPlaylist(this.collected());
            if (this.playlist) this.playlist.collectionId = id;
        }
        this.renderCollectionPlay();
    }

    /** The selected item of the collection, if one is: its scene. */
    collectionScene() {
        const id = this.selectedId();
        return this.collected().find(s => s.event.id === id) || null;
    }

    /** Play scene: the selected item of the collection from its start; playing pauses at its end. */
    playCollectionScene() {
        const scene = this.collectionScene();
        this.leavePlaylist();
        this.item = { id: scene.event.id, inside: false };
        this.editor.seek(scene.from);
        if (!this.editor.runner.active) this.editor.togglePlay();
    }

    /** "Play Collection", or "Pause Collection" while it plays. */
    renderCollectionPlay() {
        const playing = Boolean(this.playlist) && this.playlist.collectionId === this.currentCollection()?.id && this.editor.runner.active;
        if (playing === this.collectionPlaying) return;
        this.collectionPlaying = playing;
        const button = document.getElementById('analysisCollectionPlay');
        Utils.setText(button.querySelector('.material-icons'), playing ? 'pause' : 'playlist_play');
        button.lastChild.textContent = playing ? 'Pause Collection' : 'Play Collection';
        button.title = playing ? 'Pause the scenes of this collection' : 'Play the scenes of this collection';
    }

    /** Play these scenes one after another. */
    startPlaylist(scenes) {
        const ranges = Analysis.ranges(scenes);
        if (ranges.length === 0) {
            this.app.showToast('No scene matches the filter');
            return;
        }
        this.item = null;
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
        this.leavePlaylist();
        this.editor.pause();
    }

    /** No playlist any more; if it plays, it plays on. */
    leavePlaylist() {
        this.playlist = null;
        this.badge.classList.add('hidden');
    }

    /** Playing came to the end of the clicked item: pause, once. Moved out of it by hand: forget it. */
    watchItem() {
        if (!this.item) return;
        const { player, runner } = this.editor;
        const scene = this.allScenes().find(s => s.event.id === this.item.id); // also a scene
        if (!scene) { // removed
            this.item = null;
            return;
        }
        // The last frame can be a bit before the end of the video
        const ended = this.time >= scene.to - 0.03 || (player.atEnd && scene.to >= player.duration - 0.05);
        if (!ended && this.time >= scene.from - 0.05) this.item.inside = true;
        else if (this.item.inside) {
            this.item = null;
            // Not after a jump far behind the end
            if (ended && runner.active && this.time < scene.to + 1) this.editor.pause();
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

    /**
     * Save the analysis to a file. The first time the user picks the file. Then
     * the same file is written again, also after a reload. `other`: pick another one.
     * A browser that cannot write files (Firefox, Safari, no HTTPS): a download.
     */
    async saveFile(other = false) {
        if (this.savingFile) return; // the file dialog is still open
        const name = `${this.editor.item.filename}.analysis.json`;
        const blob = this.fileBlob();
        if (!window.showSaveFilePicker) {
            AnalysisUI.download(blob, name);
            this.app.showToast(`Saved ${name}`);
            return;
        }
        this.savingFile = true;
        const { clipId } = this;
        const state = JSON.stringify(this.analysis);
        try {
            await this.autoSaving; // not two writes at once
            const saved = await this.writeFile(CacheManager.analysisFileKey(clipId), blob, name, other);
            if (saved) this.fileSaved(clipId, state);
            this.app.showToast(saved ? `Saved ${saved}` : 'Not saved: the browser may not write the file.');
        } catch (error) {
            if (error.name !== 'AbortError') this.app.showToast(`Not saved: ${error.message}`); // else: cancelled
        } finally {
            this.savingFile = false;
        }
    }

    /** Write into the file kept under `key`, else into a picked one. Its name, or null: not allowed. */
    async writeFile(key, blob, name, other) {
        const cache = this.app.cacheManager;
        const kept = other ? null : await cache.getHandle(key);
        if (kept) {
            // After a reload the browser may ask once
            if ((await kept.requestPermission({ mode: 'readwrite' })) !== 'granted') return null;
            try {
                return await AnalysisUI.writeTo(kept, blob);
            } catch (error) {
                if (error.name !== 'NotFoundError') throw error; // else: moved or deleted, pick again
            }
        }
        const picked = await window.showSaveFilePicker({
            id: 'sportsDashcamFile', suggestedName: name, types: [{ accept: { 'application/json': ['.json'] } }]
        });
        await cache.putHandle(key, picked);
        return AnalysisUI.writeTo(picked, blob);
    }

    static async writeTo(handle, blob) {
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return handle.name;
    }

    /** The content of the analysis file now. */
    fileBlob() {
        const { item, player } = this.editor;
        const data = this.analysis.toFile({ filename: item.filename, duration: player.duration });
        return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    }

    /** The file of `clipId` has this `state` now. */
    fileSaved(clipId, state) {
        if (clipId !== this.clipId) return; // another video is open now
        this.fileState = state;
        this.autoSaveTold = false;
    }

    static AUTO_SAVE_MS = 15000;

    /**
     * Every 15 s, and when the video closes: write the changes into the file
     * picked with Ctrl+S. No file or no change: nothing. It never asks. When it
     * cannot write, a message tells it once.
     */
    autoSave() {
        // An open filter dialog: its filter is not saved yet
        if (!this.editor.item || !this.clipId || this.savingFile || this.filterSnapshot) return;
        const state = JSON.stringify(this.analysis);
        if (state === this.fileState) return;
        const { clipId } = this;
        const blob = this.fileBlob();
        this.autoSaving = this.autoSaving.then(async () => {
            const handle = await this.app.cacheManager.getHandle(CacheManager.analysisFileKey(clipId));
            if (!handle) return;
            if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('no access');
            await AnalysisUI.writeTo(handle, blob);
            this.fileSaved(clipId, state);
        }).catch(error => {
            console.warn('Auto-save:', error);
            if (!this.autoSaveTold) this.app.showToast('Auto-save to the file does not work now. Press Ctrl+S.');
            this.autoSaveTold = true;
        });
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
