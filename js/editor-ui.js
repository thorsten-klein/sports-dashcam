/**
 * EditorUI - the Editor tab. Look at a video closely: play, pause,
 * step frame by frame, change the speed, jump on the timeline.
 * Draw on it, and export the result.
 *
 * Works for normal videos (WebM, MP4: <video>) and MJPEG frame
 * sequences (<img>). Both use the same small player interface:
 * play(), pause(), seek(t), step(dir), setSpeed(s), time, duration, playing.
 */
class EditorUI {
    static ITEM_KEY = 'sportsDashcam_editorItem';
    static SMOOTH_AHEAD = 0.3;
    static LOOP_KEY = 'sportsDashcam_editorLoop';
    static OVERLAYS_KEY = 'sportsDashcam_editorOverlays'; // '0': play without overlays (drawings, voice)
    static SWIPE_PX = 8; // a touch that moves this far sideways slides; up or down is ignored // s the bar may run before the video's clock

    constructor(app) {
        this.app = app;
        this.player = null;
        this.runner = null;
        this.item = null;
        this.exporter = null;
    }

    init() {
        this.empty = document.getElementById('editorEmpty');
        this.emptyText = document.getElementById('editorEmptyText');
        this.main = document.getElementById('editorMain');
        this.title = document.getElementById('editorTitle');
        document.getElementById('editorClose').addEventListener('click', () => this.closeVideo());
        this.video = document.getElementById('editorVideo');
        this.image = document.getElementById('editorImage');
        this.seekBar = document.getElementById('editorSeek');
        this.markers = document.getElementById('editorMarkers');
        this.markerMomentEl = document.getElementById('editorMarkerMoment');
        this.quickMoment = null; // QuickDraw: the scene or drawing whose time shows above its circle
        this.drawingList = document.getElementById('editorDrawingList');
        this.freezeBadge = document.getElementById('editorFreezeBadge');
        this.timeLabel = document.getElementById('editorTime');
        this.playBtn = document.getElementById('editorPlay');
        this.speed = document.getElementById('editorSpeed');
        this.board = new EditorDrawing(this);
        this.voices = new VoiceOverlays(this);
        this.detection = new PlayerDetection(this);
        this.board.init();
        this.detection.init();
        this.board.onChange = () => {
            this.renderDrawings();
            this.updateUndoButtons();
        };
        this.fieldDialog = new EditorFieldDialog(this.app);
        this.fieldDialog.init();
        document.getElementById('editorSettingsBtn').addEventListener('click', () => this.openField());
        // MJPEG: the picture size is known once the frame image has loaded
        this.image.addEventListener('load', () => this.board.render());

        this.playBtn.addEventListener('click', () => this.togglePlay());
        document.getElementById('editorBack').addEventListener('click', () => this.step(-1));
        document.getElementById('editorForward').addEventListener('click', () => this.step(1));
        this.exportDialog = new ExportDialog(this);
        document.getElementById('editorExport').addEventListener('click', () => this.exportDialog.open());
        document.getElementById('editorExportFrame').addEventListener('click', () => this.exportFrame());
        document.getElementById('editorExportCancel').addEventListener('click', () => this.exporter.cancel());
        // Jump to a drawing
        this.jumpDialog = document.getElementById('editorJumpDialog');
        document.getElementById('editorJumpTo').addEventListener('click', () => this.openJump());
        document.getElementById('editorJumpClose').addEventListener('click', () => this.closeJump());
        this.jumpDialog.addEventListener('click', (e) => { if (e.target === this.jumpDialog) this.closeJump(); });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.jumpDialog.classList.contains('active')) this.closeJump();
        });
        this.speed.addEventListener('change', () => this.setSpeed(Number(this.speed.value)));
        this.watchSeekBar(this.seekBar);
        this.fullscreenBtn = document.getElementById('editorFullscreen');
        this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
        window.addEventListener('resize', () => { if (this.maximized) EditorUI.placeBelowTopBar(); });
        this.stage = document.getElementById('editorStage');
        this.preparing = document.getElementById('editorPreparing');
        this.stageFullscreenBtn = document.getElementById('editorStageFullscreen');
        // The fullscreen player of full videos, at this time
        this.stageFullscreenBtn.addEventListener('click', () => this.openPlayer());
        // Loop: at the end it starts over (kept for the next time)
        this.loopBtns = [document.getElementById('editorLoop')];
        this.loopBtns.forEach(btn => btn.addEventListener('click', () => this.setLoop(!this.loop)));
        this.loop = localStorage.getItem(EditorUI.LOOP_KEY) === '1';
        // Overlays (drawings, voice) on or off (kept for the next time)
        this.overlaysBtn = document.getElementById('editorOverlays');
        this.overlaysBtn.addEventListener('click', () => this.setOverlaysOn(!this.overlaysOn));
        this.showOverlaysOn(localStorage.getItem(EditorUI.OVERLAYS_KEY) !== '0');
        // QuickDraw: Player Detection and the drawing here
        this.drawingMoreBtn = document.getElementById('editorDrawingMore');
        this.drawingMoreBtn.addEventListener('click', () => this.openDrawingMenu());
        this.initQuickMore();
        this.drawingOffBtn = document.getElementById('editorDrawingOff');
        this.drawingOffBtn.addEventListener('click', () => {
            const drawing = this.board.drawingAt(this.player.time);
            this.setDrawingOff(drawing, !drawing.off);
        });
        document.addEventListener('fullscreenchange', () => this.updateFullscreenButton());
        // The size is known only now: shape the stage, turn the screen like the video
        const loaded = () => {
            this.fitStage();
            if (this.orientationLocked) this.lockScreen();
        };
        this.video.addEventListener('loadedmetadata', loaded);
        this.image.addEventListener('load', loaded);

        // Ctrl+Z / Ctrl+Y (also Cmd on Mac, and Ctrl+Shift+Z) while the Editor is open
        document.addEventListener('keydown', (e) => this.onKey(e));

        // Studio: events on a timeline (shown only in the Studio tab)
        this.analysis = new AnalysisUI(this);
        this.analysis.init();
        this.app.liveEvents = new LiveEvents(this.analysis);
        this.app.liveJump = new LiveJump(this.analysis);
        this.app.remoteEvents = new LiveEvents(this.analysis); // from the phone remotes: an open Events tab is not touched
        this.initGestures();

        // Reopen the video that was open before the reload
        const saved = this.loadItem();
        if (saved) this.open(saved, { show: false });
    }

    loadItem() {
        try {
            return JSON.parse(localStorage.getItem(EditorUI.ITEM_KEY));
        } catch (error) {
            return null;
        }
    }

    saveItem(item) {
        try {
            if (item) localStorage.setItem(EditorUI.ITEM_KEY, JSON.stringify(item));
            else localStorage.removeItem(EditorUI.ITEM_KEY);
        } catch (error) {
            // Only a convenience
        }
    }

    /**
     * Editor and Studio share the video, tools and controls: move them into
     * the tab that opens. The Studio adds its timeline bars and panel.
     */
    showIn(tab) {
        const studio = tab === 'studio';
        const host = studio ? document.getElementById('studioHost') : this.empty.parentElement;
        if (this.main.parentElement !== host) host.appendChild(this.main);
        this.main.classList.toggle('studio', studio);
        this.placeButtons(studio);
        this.fillSpeeds(studio);
        EditorDrawing.showToolKeys(studio);
        this.analysis.refresh();
        requestAnimationFrame(() => { // the tab is not visible yet
            this.analysis.updateRateOverflow();
            if (studio) this.analysis.float.placeAll(); // the size of the Studio is known now
            this.analysis.dropDrawTool(); // a tool from QuickDraw: only in the Draw tab
            this.board.render();
        });
        this.updateControls(); // the drawings are on this bar only in QuickDraw
        this.updateUndoButtons();
    }

    /**
     * Studio: the drawing tools are in the panel, "Export frame" is in the menu of "…". Editor: the tools are above the
     * video, with the player tools beside them. The other buttons are hidden, the menu of "…" presses them.
     */
    placeButtons(studio) {
        const [frame, video] = ['editorExportFrame', 'editorExport'].map(id => document.getElementById(id));
        const actions = document.querySelector('.editor-control-actions');
        const tools = document.querySelector('.editor-tools-drawing');
        const { toggle, progress, info } = this.detection; // progress and info: next to the switch of each place
        const [box, players, hint] = ['dynamicDrawings', 'followTools', 'followHint'].map(id => document.getElementById(id));
        // Freeze and Duration of the drawing here: QuickDraw in its row, the Studio in Draw
        const freeze = document.getElementById('quickFreeze').closest('label');
        const duration = document.getElementById('quickDuration');
        if (studio) {
            document.getElementById('analysisDrawTitle').after(tools);
            toggle.before(progress);
            toggle.parentElement.after(info);
            toggle.after(players); // the player tools right of the switch
            box.append(hint);
            actions.append(frame); // hidden: the menu of "…" presses it
            document.getElementById('studioDrawingFields').append(freeze, duration);
        } else {
            document.getElementById('editorTools').prepend(tools);
            document.getElementById('quickPlayers').append(players);
            document.getElementById('quickDetection').before(progress);
            document.getElementById('quickDetectionBox').append(info);
            document.getElementById('quickMore').prepend(freeze, duration);
            actions.append(frame, video);
        }
        // Each place has its own look
        frame.classList.toggle('btn', !studio);
        frame.classList.toggle('btn-small', !studio);
        frame.classList.toggle('icon-button', studio);
        // The arrow keys jump only in the Studio
        document.querySelectorAll('.editor-transport [data-jump]').forEach(button => {
            button.title = button.title.replace(/ \(.*/, '') + (studio ? ` (${I18n.t(button.dataset.key)})` : '');
        });
    }

    /**
     * The speeds to pick. Editor: slow motion to 2x. Studio: 0.5x to 3x in
     * 0.1 steps (watch a match faster). Keeps the speed if it is in the list.
     */
    fillSpeeds(studio) {
        const speeds = studio
            ? Array.from({ length: 26 }, (_, i) => Math.round((0.5 + i * 0.1) * 10) / 10)
            : [0.1, 0.25, 0.5, 1, 1.5, 2];
        const current = Number(this.speed.value);
        this.speed.innerHTML = '';
        speeds.forEach(v => this.speed.add(new Option(`${v}×`, String(v))));
        this.setSpeed(speeds.includes(current) ? current : 1);
    }

    /** Undo (`back`) or redo: the drawings; in the Studio also its events, newest first. */
    undoStep(back) {
        if (this.main.classList.contains('studio')) {
            if (back) this.analysis.undo();
            else this.analysis.redo();
        } else if (back) {
            this.board.undo();
        } else {
            this.board.redo();
        }
        this.updateUndoButtons();
    }

    /** Grey out Undo / Redo when their stacks are empty. */
    updateUndoButtons() {
        const studio = this.main.classList.contains('studio');
        const canUndo = studio
            ? (this.analysis?.order.length || 0) > 0 || this.board.undoStack.length > 0
            : this.board.undoStack.length > 0;
        const canRedo = studio
            ? (this.analysis?.redoOrder.length || 0) > 0 || this.board.redoStack.length > 0
            : this.board.redoStack.length > 0;
        const undo = document.getElementById('editorUndo');
        const redo = document.getElementById('editorRedo');
        if (undo) undo.disabled = !canUndo;
        if (redo) redo.disabled = !canRedo;
    }

    /** Play at this speed (one of the speeds in the list). */
    setSpeed(speed) {
        this.speed.value = String(speed);
        if (!this.player) return;
        this.player.setSpeed(speed);
        this.runner.speedChanged(); // a freeze held now goes faster or slower too
        this.analysis.update(); // the Studio shows the speed
    }

    /** Is the Editor (or Studio) on the screen? */
    isShown() {
        return !this.main.classList.contains('hidden') && !this.main.closest('.tab-content.hidden');
    }

    /** Open a scene or full video (the same object the video player gets) in the Editor or the Studio (`tab`). */
    async open(item, { show = true, tab = 'editor' } = {}) {
        this.close();
        let missing = null;
        const clip = await this.app.cacheManager.getPlayableClip(item.clipId, (share) => this.showPreparing(share, show && tab)).catch(error => {
            if (!(error instanceof LinkedVideoError)) throw error;
            missing = error; // a linked file that is not there
            return null;
        });
        this.preparing.classList.add('hidden');
        if (show) this.app.switchTab(tab);
        if (!clip) {
            this.saveItem(null);
            this.showEmpty(missing ? missing.message : 'The video was not found. It may have been deleted.');
            return;
        }

        // A full video: its scenes get markers on the timeline
        this.videoStart = /full-video$/.test(clip.metadata?.type || '') ? Number(clip.metadata.startTime ?? item.timestamp) : null;
        const end = Number(clip.metadata?.endTime ?? this.videoStart + (clip.metadata?.duration || 0) * 1000);
        this.videoEnd = this.videoStart !== null && end > this.videoStart ? end : null; // null: not known
        this.videoCamera = clip.cameraId;
        this.item = {
            clipId: item.clipId,
            filename: item.filename,
            cameraName: item.cameraName,
            timestamp: item.timestamp
        };
        this.saveItem(this.item);
        this.title.textContent = item.filename;
        this.title.title = item.filename; // it may be cut off
        this.empty.classList.add('hidden');
        this.main.classList.remove('hidden');
        this.setSpeed(1);

        // While dragging, the video's own events come often too: drawn once a frame
        this.player = EditorUI.createPlayer(clip, this.video, this.image, () => (this.drag ? this.requestControls() : this.updateControls()), this.app.cacheManager);
        this.runner = new FreezeRunner(this.player, () => this.timelineFreezes(), (freeze, holding) => {
            this.freezeBadge.classList.toggle('hidden', !holding);
            this.updateControls(); // the ticker moves the time on while it stands still
        });
        this.setLoop(this.loop);
        this.video.classList.toggle('hidden', this.player instanceof MjpegEditorPlayer);
        this.image.classList.toggle('hidden', !(this.player instanceof MjpegEditorPlayer));
        this.quickMoment = null;
        this.board.load(item.clipId);
        this.voices.load(item.clipId);
        this.analysis.load(item.clipId);
        this.updateControls();
    }

    /** An old MP4 gets its index before it opens: how far, in %, on the stage. `tab`: show that tab first. */
    showPreparing(share, tab) {
        if (this.preparing.classList.contains('hidden')) {
            if (tab) this.app.switchTab(tab);
            this.empty.classList.add('hidden');
            this.main.classList.remove('hidden');
            this.preparing.classList.remove('hidden');
        }
        this.preparing.lastElementChild.textContent = `Preparing the video ${Math.round(share * 100)}%`;
    }

    /** A player for this clip: MJPEG frames or a normal video. */
    /** `cache`: with it, a video gets stored pictures for dragging (ScrubFrames). */
    static createPlayer(clip, video, image, onUpdate, cache = null) {
        return Array.isArray(clip.data)
            ? new MjpegEditorPlayer(image, clip.data, clip.metadata.duration, onUpdate)
            : new VideoEditorPlayer(video, clip.data, onUpdate, cache && new ScrubFrames(cache, clip.id, clip.data));
    }

    close() {
        this.analysis.autoSave();
        cancelAnimationFrame(this.tickFrame);
        this.tickFrame = null;
        if (this.runner) this.runner.stop();
        if (this.player) this.player.destroy();
        this.voices.stop();
        this.player = null;
        this.runner = null;
        this.item = null;
        this.freezeBadge.classList.add('hidden');
        this.showQuickMoment(null);
    }

    /** Place the field of the open video on its still. */
    async openField() {
        const media = this.media();
        if (!media) return;
        this.pause();
        const calibration = await this.fieldDialog.edit({
            calibration: this.board.calibration,
            draw: (canvas) => EditorFieldDialog.drawStill(media, canvas),
            title: `Field: ${this.item.filename}`
        });
        if (calibration === undefined) return;
        this.board.setCalibration(calibration);
        this.app.showToast(calibration ? 'Field saved' : 'No field');
    }

    /** The element that shows the picture, or null. */
    media() {
        if (!this.player) return null;
        return this.player instanceof MjpegEditorPlayer ? this.image : this.video;
    }

    /** The X next to the name: no video is open then. All changes are saved already. */
    closeVideo() {
        this.close();
        this.saveItem(null);
        this.showEmpty('Pick a video here, or record one first.');
        this.app.renderRecent(this.app.activeTab);
    }

    showEmpty(text) {
        this.board.load(null);
        this.voices.load(null);
        this.analysis.load(null);
        this.emptyText.textContent = text;
        this.empty.classList.remove('hidden');
        this.main.classList.add('hidden');
    }

    /**
     * Keys while the Editor is open (not while typing in a field):
     * Ctrl+Z undo, Ctrl+Y / Ctrl+Shift+Z redo, tool keys (see EditorDrawing),
     * F: a new drawing here.
     */
    onKey(e) {
        if (!this.player || !this.isShown()) return;
        if (document.querySelector('.dialog-overlay.active')) return;
        // Typing in a field: the keys belong to the field (not for sliders like the timeline)
        const typing = 'textarea, select, input:not([type="range"]):not([type="checkbox"]):not([type="button"])';
        // (a field in a closed dialog may keep the focus: that is not typing)
        if (e.target.matches && e.target.matches(typing) && !e.target.closest('.dialog-overlay:not(.active)')) return;
        if (!e.repeat && this.app.hotkeyController.addSceneInEditor(e)) {
            e.preventDefault();
            return;
        }
        if (this.board.polygonKey(e)) {
            e.preventDefault();
            return;
        }
        // Studio: its own keys (play, jump, speed, events, players, undo, ...)
        if (this.main.classList.contains('studio')) {
            // The Draw tab is open: the keys of its tools go first
            const letter = e.key.toLowerCase() !== e.key.toUpperCase();
            const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !(e.shiftKey && letter);
            if ((plain && !this.drawingOff && this.board.toolKey(e.key)) || this.analysis.handleKey(e)) e.preventDefault();
            return;
        }
        const key = e.key.toLowerCase();

        if (e.ctrlKey || e.metaKey) {
            if (key === 'z' && !e.shiftKey) {
                e.preventDefault();
                this.board.undo();
            } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
                e.preventDefault();
                this.board.redo();
            }
            return;
        }
        if (e.altKey) return;
        if (this.board.handleKey(e)) e.preventDefault();
    }

    /**
     * Open a video in the Editor, over the whole window, from a list (`tab`, e.g.
     * 'scenes'). When the Editor gets small again, the app goes back there.
     * `view`: 'editor' (QuickDraw) or 'studio'. `ready`: wait for it before
     * the video loads (e.g. its clip is still cut).
     */
    async openFrom(item, tab, then = null, view = 'editor', ready = null) {
        // Opened from the big view itself: it still goes back to the first list
        const first = !this.maximized || !this.returnTab;
        const places = first ? EditorUI.scrollPlaces(tab) : null;
        this.app.switchTab(view);
        this.empty.classList.add('hidden');
        this.main.classList.remove('hidden');
        this.setMaximized(true);
        if (first) {
            this.returnTab = tab;
            this.returnThen = then; // after going back, e.g. into the camera view
            this.returnPlaces = places;
        }
        await ready;
        // Its tab is shown already: made small while it loads, it goes back to the list, and stays there
        await this.open(item, { tab: view, show: false });
        // Not found: the message shows in the page (and stays)
        if (this.main.classList.contains('hidden') && this.maximized) {
            this.returnTab = null;
            this.returnThen = null;
            this.setMaximized(false);
        }
    }

    /** How far a tab is scrolled: its list, and the page (on small screens). [{ el, top }] */
    static scrollPlaces(tab) {
        return [document.scrollingElement, ...document.querySelectorAll(`#${tab}TabContent .scenes-content-scrollable`)].map(el => ({ el, top: el.scrollTop }));
    }

    /** True: the Editor fills the whole window (not the browser's fullscreen). */
    get maximized() {
        return this.main.classList.contains('maximized');
    }

    /**
     * Fullscreen starts below the top bar: the top bar stays, the tabs bar is
     * covered. Its height changes, e.g. with the screen turned.
     */
    static placeBelowTopBar() {
        const bottom = document.querySelector('.app-header').getBoundingClientRect().bottom;
        document.documentElement.style.setProperty('--top-bar-bottom', `${Math.max(0, bottom)}px`);
    }

    /** The Editor over the window below the top bar (it does not start playing). Again (or Escape): back. */
    toggleFullscreen() {
        this.setMaximized(!this.maximized);
    }

    /** Something that Escape ends first: a drawing tool; in the Studio also the selection or the playlist. */
    get inUse() {
        const { analysis, board } = this;
        return board.tool !== 'select' || (analysis.studio && Boolean(analysis.selected || analysis.playlist));
    }

    setMaximized(on) {
        if (on === this.maximized) return;
        EditorUI.placeBelowTopBar();
        this.main.classList.toggle('maximized', on);
        document.body.classList.toggle('editor-maximized', on); // the page below does not scroll
        this.updateFullscreenButton();
        document.dispatchEvent(new Event('editormaximize'));
    }

    /**
     * The fullscreen player of full videos, at this time. Closed: back here,
     * where the player was. It has a "Jump to" button, from the Studio also "Events".
     */
    openPlayer() {
        if (!this.item || !this.player) return;
        const { time, playing } = this.player;
        this.player.pause();
        this.app.openVideoPlayer(this.item, {
            at: time,
            playing,
            onEvents: this.analysis.studio ? () => this.analysis.eventsOverPlayer() : null,
            onJump: () => this.analysis.jumpOverPlayer(),
            stayAtEnd: this.analysis.studio, // the Studio: it stays open at the end
            onClose: (at) => {
                if (this.player && Number.isFinite(at)) this.seek(at);
            }
        });
    }

    updateFullscreenButton() {
        const on = this.maximized;
        // Opened from a list (openFrom) and made small again: back to the list
        if (this.returnTab && !on) {
            const tab = this.returnTab;
            const then = this.returnThen;
            this.returnTab = null;
            this.returnThen = null;
            this.app.switchTab(tab);
            this.returnPlaces.forEach(({ el, top }) => { el.scrollTop = top; });
            if (then) then();
        }
        // Big: an X makes it small again
        this.fullscreenBtn.querySelector('.material-icons').textContent = on ? 'close' : 'open_in_full';
        this.fullscreenBtn.title = on ? 'Close the big view' : 'Big view: the video with its tools';
        this.turnScreen(on);
        this.board.render(); // new picture size
    }

    /** In fullscreen the screen turns like the video, so it is shown as big as it can be. */
    turnScreen(full) {
        if (full === Boolean(this.orientationLocked)) return;
        this.orientationLocked = full;
        if (!full) {
            Utils.unlockOrientation();
            return;
        }
        this.lockScreen();
    }

    /** The stage gets the shape of the video: no black bars around it. */
    fitStage() {
        const media = this.media();
        const width = media && (media.videoWidth || media.naturalWidth);
        const height = media && (media.videoHeight || media.naturalHeight);
        if (!width || !height) return;
        // The Studio's layout needs it too: its row is as high as the video
        [this.stage, this.main].forEach(el => el.style.setProperty('--ratio', `${width} / ${height}`));
    }

    /** Lock to the video's shape. Not loaded yet: landscape, and again once its size is known. */
    lockScreen() {
        const media = this.media();
        if (!media) {
            Utils.lockOrientation(0, 0);
            return;
        }
        Utils.lockOrientation(media.videoWidth || media.naturalWidth, media.videoHeight || media.naturalHeight);
    }

    /** A video was renamed: show the new name if it is the open one. */
    renamed(clipId, filename) {
        if (!this.item || this.item.clipId !== clipId) return;
        this.item.filename = filename;
        this.title.textContent = filename;
        this.title.title = filename; // it may be cut off
        this.saveItem(this.item);
    }

    /** Loop on or off: the buttons show it, the runner starts over at the end. */
    setLoop(on) {
        this.loop = on;
        localStorage.setItem(EditorUI.LOOP_KEY, on ? '1' : '0');
        if (this.runner) this.runner.loop = on;
        this.loopBtns.forEach(btn => {
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-pressed', String(on));
            btn.title = on ? 'Loop on: click to stop the loop' : 'Play in a loop';
        });
    }

    /**
     * Overlays (drawings, voice) on or off. Off: the video plays through without
     * drawings or voice overlays, and their freeze time does not count.
     * They are all kept, and the export still has them.
     */
    setOverlaysOn(on) {
        localStorage.setItem(EditorUI.OVERLAYS_KEY, on ? '1' : '0');
        const held = this.runner && this.runner.holding !== null;
        this.showOverlaysOn(on);
        this.pendingInto = null;
        if (held) this.runner.play({ holdHere: false }); // off in a freeze: it plays on
        this.renderDrawings(); // the times change
        if (this.player) this.updateControls();
    }

    /** Overlays off: no shapes show, playing or not (also not at the frame of a drawing). */
    get overlaysHidden() {
        return !this.overlaysOn;
    }

    /** Switch only this drawing off or on. Off: no stop there, also not in the export. */
    setDrawingOff(drawing, off) {
        const held = this.runner.holdTime === drawing.time;
        this.pendingInto = null;
        this.board.setDrawingOff(drawing, off);
        if (held) this.runner.play({ holdHere: false }); // it plays on
        this.updateControls();
    }

    /** Stop at this drawing or play on. Its shapes show in both cases. */
    setFreeze(drawing, on) {
        const held = this.runner.holdTime === drawing.time;
        this.pendingInto = null;
        this.board.setFreeze(drawing, on);
        if (held) this.play({ holdHere: false }); // it plays on
        this.updateControls();
    }

    /** Before a drawing is moved: shapes on players will be removed. Returns false if the user does not want that. */
    async mayMove(drawing, { title = 'Move drawing', action = 'Moving it', ok = 'Move and remove' } = {}) {
        const tied = this.board.tiedShapes(drawing);
        if (tied === 0) return true;
        return Modal.confirm(
            `This drawing has ${tied} dynamic drawing${tied === 1 ? '' : 's'}. ${action} removes ${tied === 1 ? 'it' : 'them'}.`,
            { title, ok, danger: true }
        );
    }

    /** Go to a drawing (playing goes on there, with the freeze first). Studio: select it. QuickDraw: show its time above the circle. */
    openDrawing(drawing) {
        this.seek(drawing.time, true, true);
        if (this.analysis.studio) this.analysis.select({ drawing: drawing.time });
        else this.showQuickMoment({ drawing });
    }

    showQuickMoment(moment) {
        this.quickMoment = moment;
        this.renderQuickMoment();
        if (this.player) this.renderQuickMore(this.board.drawingAt(this.player.time));
    }

    resolveQuickMoment() {
        const m = this.quickMoment;
        if (!m || !this.player) return null;
        if (m.sceneId) {
            const place = this.videoScenes().find(({ scene }) => scene.id === m.sceneId);
            if (!place) return null;
            const label = place.scene.label;
            const shown = this.shownAt(place.time);
            return { place, text: `Scene ${label}: ${EditorUI.clock(shown)}`, time: shown, color: SportsDashcamApp.SCENE_COLORS[label] };
        }
        if (!this.board.drawings.includes(m.drawing)) return null;
        const shown = this.shownStart(m.drawing);
        return { drawing: m.drawing, text: `Drawing: ${EditorUI.clock(shown)}`, time: shown, color: '#FFEB3B' };
    }

    renderQuickMoment() {
        const el = this.markerMomentEl;
        const duration = this.player ? this.totalTime() : 0;
        const moment = duration && !this.analysis?.studio ? this.resolveQuickMoment() : null;
        el.classList.toggle('hidden', !moment);
        if (!moment) return;
        el.style.setProperty('--scene-color', moment.color);
        const label = el.firstElementChild;
        label.textContent = moment.text;
        const share = Math.min(1, Math.max(0, moment.time / duration));
        label.style.left = `${(share * 100).toFixed(3)}%`;
        label.classList.toggle('flip', share > 0.6);
    }

    showOverlaysOn(on) {
        this.overlaysOn = on;
        this.overlaysBtn.classList.toggle('active', on);
        this.overlaysBtn.setAttribute('aria-pressed', String(on));
        this.overlaysBtn.title = on ? 'Disable Overlays (Drawings, Voice)' : 'Enable Overlays (Drawings, Voice)';
    }

    togglePlay() {
        if (this.runner.active) {
            // Paused in a freeze: the time stays where it is, Play holds only the rest
            const runner = this.runner;
            const inside = runner.holding !== null ? { time: runner.holdTime, into: runner.held() } : null;
            runner.stop();
            this.pendingInto = inside;
            this.updateControls();
            return;
        }
        // Paused inside a freeze (by the slider): only the rest of it
        const inside = this.pendingInto;
        this.pendingInto = null;
        // Play again while it waits for the players: play now
        this.play(this.runner.waiting || (inside ? { holdHere: true, heldBefore: inside.into } : {}));
    }

    /**
     * Play. But when the players of a drawing are still being followed:
     * first wait for that, else the drawing would not move with them.
     */
    play(options) {
        const { runner, detection } = this;
        if (runner.waiting || !this.overlaysOn || !detection.following || !detection.next()) {
            runner.play(options);
            return;
        }
        runner.stop();
        runner.waiting = options;
        this.app.showToast('Following the players, then it plays. Press Play again to start now.');
        detection.follow().then(() => {
            if (runner.waiting === options) runner.play(options); // not stopped, moved or closed since
        });
    }

    /**
     * Studio: taps and swipes on the video, as in the player: tap plays or pauses,
     * more taps at a side jump 1, 5 or 15 s, a swipe moves. Not in the Draw sidebar:
     * there a press draws.
     */
    initGestures() {
        this.gestureFlash = document.createElement('div');
        this.gestureFlash.className = 'fsc-flash hidden';
        this.stage.append(this.gestureFlash);
        const editor = this;
        // Play and pause of the Studio: they keep the freezes of drawings and voices
        const player = {
            get time() { return editor.player.time; },
            get duration() { return editor.player.duration; },
            get playing() { return editor.runner.active; },
            play() { if (!editor.runner.active) editor.togglePlay(); },
            pause() { editor.pause(); },
            seek(t) { editor.seek(t, true); },
            preview(t) { editor.player.preview(t); }
        };
        this.gestures = new VideoGestures(this.board.canvas, {
            player: () => player,
            skip: (e) => !this.gesturesOn(e),
            flash: (text) => {
                this.gestureFlash.textContent = text;
                this.gestureFlash.classList.remove('hidden');
                clearTimeout(this.gestureFlashTimer);
                this.gestureFlashTimer = setTimeout(() => this.gestureFlash.classList.add('hidden'), 800);
            }
        });
    }

    /**
     * A tap or swipe on the video plays or moves it: the Studio with a video, the Draw tab
     * is not on the screen, and the press `e` did not close the sidebar.
     */
    gesturesOn(e = null) {
        if (!this.main.classList.contains('studio') || !this.player) return false;
        return !this.drawTabShown() && e !== this.analysis.closingPress;
    }

    /** The Studio without the Draw tab on the screen: the shapes can not be picked or drawn. */
    get drawingOff() {
        return this.main.classList.contains('studio') && !this.drawTabShown();
    }

    /**
     * The Draw tab is on the screen: in the sidebar or in its own window.
     * It has no box of its own (display: contents): the box it is in counts.
     */
    drawTabShown() {
        const draw = document.getElementById('analysisPanelDraw');
        const box = draw.closest('.analysis-float, .analysis-panel');
        return !draw.classList.contains('hidden') && box.offsetWidth > 0;
    }

    /** Stop playing (e.g. when the user leaves the Editor tab or starts to draw). */
    pause() {
        if (this.runner) this.runner.stop();
    }

    step(direction) {
        this.runner.stop();
        this.runner.moved();
        this.pendingInto = null;
        this.player.step(direction);
    }

    /**
     * Jump to `time`. `playOn`: if it was playing, it plays on from there
     * (progress bar). `holdHere`: a freeze right there is shown first (its marker).
     */
    seek(time, playOn = false, holdHere = false) {
        const playing = this.runner.active;
        this.runner.stop();
        this.runner.moved();
        this.pendingInto = null;
        this.player.seek(time);
        if (playOn && playing) this.runner.play({ holdHere });
        // The marker and the time move at once, not when the picture is there (slow on a tablet)
        this.updateControls();
    }

    // ── Time with the freezes ────────────────────────────────────────────────
    // At a drawing the video stands still for its time, and the clock runs on.
    // So the shown time and the total include the freeze times.

    /** The drawings where the video stops, in time order, with their durations (s). */
    timelineFreezes() {
        return this.overlaysOn ? EditorUI.mergeFreezes([...this.board.effectiveFreezes(), ...this.voices.freezes()]) : [];
    }

    /** Freezes by time. Two at the same moment (a drawing and a voice): one, as long as the longer. */
    static mergeFreezes(freezes) {
        const merged = [];
        [...freezes].sort((a, b) => a.time - b.time).forEach(f => {
            const last = merged[merged.length - 1];
            if (last && Math.abs(last.time - f.time) < 0.001) last.duration = Math.max(last.duration, f.duration);
            else merged.push({ time: f.time, duration: f.duration });
        });
        return merged;
    }

    /** Video length plus all freeze times. */
    totalTime() {
        return (this.player ? this.player.duration : 0) + this.timelineFreezes().reduce((sum, f) => sum + f.duration, 0);
    }

    /** The shown time at video time `time`: with the freezes before it, and the one held now. */
    shownTime(time = this.player.time) {
        const runner = this.runner;
        const same = (a, b) => a !== null && Math.abs(a - b) < 0.001;
        let shown = time;
        this.timelineFreezes().forEach(f => {
            if (f.time < time - 0.001 || (runner && same(runner.doneTime, f.time))) shown += f.duration;
            else if (runner && same(runner.holdTime, f.time)) shown += Math.min(runner.held(), f.duration);
            else if (this.pendingInto && same(this.pendingInto.time, f.time) && same(time, f.time)) shown += this.pendingInto.into;
        });
        return shown;
    }

    /** Where a drawing starts on the shown timeline. */
    shownStart(drawing) {
        return drawing.time + this.timelineFreezes().filter(f => f.time < drawing.time - 0.001).reduce((sum, f) => sum + f.duration, 0);
    }

    /** The place of a drawing on the shown timeline, in %: { left, width }. Off: no width. */
    drawingSpan(drawing) {
        const total = this.totalTime();
        const start = this.shownStart(drawing);
        const seconds = this.board.drawingDuration(drawing);
        let end = start;
        if (this.overlaysOn && !drawing.off) {
            // Freeze off: it shows while the video plays on, also through the freezes of others
            end = drawing.freeze === false ? this.shownStart({ time: drawing.time + seconds }) : start + seconds;
        }
        return { left: `${(start / total) * 100}%`, width: `${((Math.min(end, total) - start) / total) * 100}%` };
    }

    /** The video time at shown time `shown`. In a freeze: its moment, and `inFreeze`. */
    videoTimeAt(shown) {
        let before = 0;
        for (const f of this.timelineFreezes()) {
            const start = f.time + before;
            if (shown <= start) break;
            if (shown < start + f.duration) return { time: f.time, inFreeze: true, into: shown - start };
            before += f.duration;
        }
        const time = Math.max(0, shown - before);
        const done = before > 0 && this.timelineFreezes().find(f => Math.abs(f.time - time) < 0.001);
        if (done) return { time: done.time, inFreeze: true, into: done.duration };
        return { time, inFreeze: false, into: 0 };
    }

    /**
     * While playing, the shown time moves on with the real time, up to
     * SMOOTH_AHEAD before the video's own clock: the video starts a moment
     * late after a freeze, and MJPEG moves in frame steps. So the bar runs
     * evenly. A jump (e.g. a seek) shows at once.
     */
    smoothTime(shown, active, duration) {
        const now = performance.now();
        const last = this.lastShown;
        this.lastShown = null;
        if (active && last) {
            const guess = last.time + (now - last.at) / 1000 * (this.player.speed || 1);
            if (guess > shown) shown = Math.min(guess, shown + EditorUI.SMOOTH_AHEAD, duration);
        }
        if (active) this.lastShown = { time: shown, at: now };
        return shown;
    }

    /**
     * A progress bar. The pointer is handled here, not by the input, so that
     * a move up or down on it is ignored, and only a move to the side (also
     * after one up or down) or a tap moves the time. A mouse slides at once.
     * Sliding: playing stops, the picture shows the moment under the
     * pointer. Let go: it plays on if it played. Inside a freeze the bar
     * stays where it is, and only the rest of the freeze is held.
     */
    watchSeekBar(bar) {
        const area = bar.parentElement; // the bar with its clear touch area and markers
        bar.addEventListener('input', () => {
            EditorUI.fill(bar);
            if (!this.drag) this.seekShown(Number(bar.value)); // keys, or set by code
        });
        // Shown time under the pointer
        const valueAt = (e) => {
            const r = bar.getBoundingClientRect();
            const share = r.width ? (e.clientX - r.left) / r.width : 0;
            return Math.min(1, Math.max(0, share)) * Number(bar.max);
        };
        const move = (e) => {
            bar.value = valueAt(e);
            EditorUI.fill(bar);
            this.preview(Number(bar.value));
        };
        const slide = (e) => {
            this.press.sliding = true;
            try { area.setPointerCapture(e.pointerId); } catch (error) { /* gone already */ }
            this.drag = { bar, wasPlaying: this.runner.active };
            this.runner.stop();
            move(e);
        };
        // A long press marks no text near it, and opens no menu
        area.addEventListener('selectstart', (e) => e.preventDefault());
        area.addEventListener('contextmenu', (e) => e.preventDefault());
        area.addEventListener('pointerdown', (e) => {
            if (!this.player || this.drag || e.button > 0 || e.target.closest('.editor-marker, .editor-scene-marker')) return;
            this.press = { area, x: e.clientX, y: e.clientY, sliding: false };
            if (e.pointerType === 'mouse') slide(e);
        });
        area.addEventListener('pointermove', (e) => {
            const press = this.press;
            if (!press || press.area !== area) return;
            if (press.sliding) {
                move(e);
                return;
            }
            // Sideways counts from where the move up or down ended,
            // so a finger that drifts a bit while going up does not slide
            const step = { x: e.clientX - (press.lastX ?? press.x), y: e.clientY - (press.lastY ?? press.y) };
            press.lastX = e.clientX;
            press.lastY = e.clientY;
            if (Math.abs(step.y) > Math.abs(step.x)) {
                if (Math.abs(e.clientY - press.y) > EditorUI.SWIPE_PX) press.moved = true; // no tap
                press.x = e.clientX; // up or down: start sideways again from here
                return;
            }
            if (Math.abs(e.clientX - press.x) > EditorUI.SWIPE_PX) slide(e);
        });
        area.addEventListener('pointerup', (e) => {
            const press = this.press;
            if (!press || press.area !== area) return;
            this.press = null;
            if (press.sliding) this.endDrag(valueAt(e));
            else if (!press.moved) this.seekShown(valueAt(e)); // a tap
        });
        area.addEventListener('pointercancel', () => {
            // The browser took it
            const press = this.press;
            this.press = null;
            if (press && press.sliding && this.drag) this.endDrag(Number(bar.value));
        });
    }

    /** Show the moment at shown time `shown` (no playing). */
    preview(shown) {
        const { time, inFreeze, into } = this.videoTimeAt(shown);
        this.runner.moved();
        if (this.drag && this.player.preview) this.player.preview(time);
        else this.player.seek(time);
        this.pendingInto = inFreeze ? { time, into } : null;
        if (this.drag) this.requestControls(); // many moves a frame: drawn once
        else this.updateControls();
    }

    /** Draw the controls once, at the next frame (many calls in one frame, e.g. while dragging). */
    requestControls() {
        if (this.controlsFrame) return;
        this.controlsFrame = requestAnimationFrame(() => {
            this.controlsFrame = null;
            if (this.player) this.updateControls();
        });
    }

    endDrag(shown) {
        const { wasPlaying } = this.drag;
        this.drag = null;
        this.preview(shown);
        if (wasPlaying) this.togglePlay(); // plays on, with the rest of a freeze it is in
    }

    /** Color the played part of a progress bar (CSS --fill). */
    static fill(bar) {
        const max = Number(bar.max);
        bar.style.setProperty('--fill', `${max ? Number(bar.value) / max * 100 : 0}%`);
    }

    /** The progress bar moved without a drag (e.g. arrow keys): go there, play on if it played. */
    seekShown(shown) {
        const playing = this.runner.active;
        this.runner.stop();
        this.preview(shown);
        if (playing) this.togglePlay();
    }

    /** `tick`: called on a screen frame while playing. Only the time moved on. */
    updateControls(tick = false) {
        if (!this.player) return; // e.g. a late event from a closed video
        const active = this.runner ? this.runner.active : false;
        const duration = this.totalTime();
        const time = this.smoothTime(this.shownTime(), active, duration);
        this.seekBar.max = duration || 0;
        if (!this.drag || this.drag.bar !== this.seekBar) this.seekBar.value = time;
        EditorUI.fill(this.seekBar);
        const frame = this.player.frameText ? ` · ${this.player.frameText}` : '';
        const { time: videoTime, inFreeze, into } = this.videoTimeAt(time);
        const inActiveFreeze = inFreeze && ((active && this.runner?.holding !== null) || Boolean(this.pendingInto));
        const atFreezeStart = this.timelineFreezes().some(f => Math.abs(f.time - videoTime) < 0.001);
        const showFreezeTime = inActiveFreeze || atFreezeStart;
        const freezeElapsed = inActiveFreeze ? into : 0;
        const videoDuration = this.player.duration || 0;
        const mainText = `${EditorUI.clock(videoTime)} / ${EditorUI.clock(videoDuration)}${frame}`;
        if (showFreezeTime) {
            this.timeLabel.innerHTML = `${mainText}<span class="editor-freeze-elapsed">+${EditorUI.clock(freezeElapsed)}</span>`;
        } else {
            this.timeLabel.textContent = mainText;
        }
        Utils.setText(this.playBtn.querySelector('.material-icons'), active ? 'pause' : 'play_arrow');
        this.playBtn.title = active ? 'Pause' : 'Play';
        // Playing or frozen: the time and the bar move on each screen frame.
        // The video itself tells its time only about 4 times a second.
        if (active && !this.tickFrame) {
            const tick = () => {
                this.tickFrame = null;
                if (this.runner && this.runner.active) this.updateControls(true);
            };
            this.tickFrame = requestAnimationFrame(tick);
        }
        this.renderDrawingOff();
        this.renderMarkers();
        this.renderQuickMoment();
        this.board.render();
        this.voices.sync(this.shownTime(), active && this.overlaysOn);
        this.analysis.update(tick);
    }

    /** QuickDraw: "Hide drawing" is for the drawing where the video stands. */
    renderDrawingOff() {
        const drawing = this.board.drawingAt(this.player.time);
        this.drawingOffBtn.disabled = !drawing;
        const text = drawing?.off ? 'Show drawing' : 'Hide drawing';
        if (this.drawingOffBtn.textContent !== text) this.drawingOffBtn.textContent = text; // on every frame: no change, no new layout
        this.drawingOffBtn.classList.toggle('enable', Boolean(drawing?.off)); // "Hide drawing" is red
        this.drawingOffBtn.title = drawing ? 'This drawing off or on' : 'No drawing here: go to one first';
        this.renderQuickMore(drawing);
    }

    /** QuickDraw: what the menu of "…" has, as buttons in the row. */
    initQuickMore() {
        this.quickMore = document.getElementById('quickMore');
        this.foldLevel = 0; // what of the row is in the menu of "…" (fitDrawingMore)
        this.quickFreeze = document.getElementById('quickFreeze');
        this.quickDuration = document.getElementById('quickDuration');
        const here = () => this.board.drawingAt(this.player.time);
        this.quickFreeze.addEventListener('change', () => this.setFreeze(here(), this.quickFreeze.checked));
        document.getElementById('quickDetection').addEventListener('change', () => this.detection.toggle.click());
        this.quickDuration.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
            const drawing = here();
            this.board.setDrawingDuration(drawing, this.board.drawingDuration(drawing) + Number(button.dataset.step));
            this.updateControls();
        }));
        this.quickAdjust = document.getElementById('quickAdjust');
        this.quickAdjust.addEventListener('click', () => {
            const target = this.resolveQuickMoment();
            if (target.drawing) this.adjustDrawing(target.drawing);
            else this.adjustScene(target.place);
        });
        // Another width, or the player tools come and go
        const observer = new ResizeObserver(() => this.fitDrawingMore());
        ['editorTools', 'quickPlayers'].forEach(id => observer.observe(document.getElementById(id)));
        this.drawingMoreBtn.addEventListener('menuclose', () => this.fitDrawingMore());
    }

    /** The buttons when they fit: the tools get no more rows by them. Else "…" with its menu. */
    fitDrawingMore() {
        if (this.main.classList.contains('studio') || this.main.offsetParent === null) return;
        if (ContextMenu.anchor === this.drawingMoreBtn) return; // its menu is open: after that
        const tools = document.querySelector('.editor-tools-drawing');
        const players = document.getElementById('quickPlayers');
        // They may still be in the menu: back to their place
        const { progress, info } = this.detection;
        const follow = document.getElementById('followTools');
        follow.classList.remove('context-menu-tools');
        players.append(follow);
        document.getElementById('quickDetection').before(progress);
        document.getElementById('quickDetectionBox').append(info);
        // What goes into the menu of "…", step by step: 1 freeze and duration;
        // 2 also the player tools; 3 also Player Detection. Adjust stays.
        const fold = (level) => {
            this.quickMore.classList.toggle('hidden', level >= 1);
            players.classList.toggle('quick-players-folded', level >= 2);
            players.classList.toggle('hidden', level >= 3);
            this.drawingMoreBtn.classList.toggle('hidden', level === 0);
            return tools.offsetHeight;
        };
        // One line: a label above a switch makes it a little higher, a second line much more
        const oneLine = fold(3) + 12;
        this.foldLevel = [0, 1, 2].find(level => fold(level) <= oneLine) ?? 3;
        fold(this.foldLevel);
        if (this.player) this.renderQuickMore(this.board.drawingAt(this.player.time));
    }

    /** No drawing here: freeze and duration are off, but keep their place. */
    renderQuickMore(drawing) {
        this.quickFreeze.disabled = !drawing || Boolean(drawing.off);
        this.drawingMoreBtn.disabled = !drawing && this.foldLevel < 2; // without the player tools its menu is only for a drawing
        this.quickFreeze.checked = Boolean(drawing) && drawing.freeze !== false;
        this.quickDuration.classList.toggle('disabled', !drawing);
        this.quickDuration.querySelectorAll('button').forEach(button => { button.disabled = !drawing; });
        const text = drawing ? `${this.board.drawingDuration(drawing).toFixed(1)} s` : '–';
        const value = this.quickDuration.querySelector('output');
        if (value.textContent !== text) value.textContent = text;
        const target = this.resolveQuickMoment();
        this.quickAdjust.disabled = !target;
        this.quickAdjust.title = target?.drawing ? 'Adjust this drawing' : target ? `Adjust Scene ${target.place.scene.label}` : 'Select a scene or drawing to adjust';
    }

    /**
     * QuickDraw, no room for the buttons (see fitDrawingMore): the menu of the
     * "…" button: freeze and duration of the drawing here; on a small
     * screen also the player tools and Player Detection.
     */
    openDrawingMenu() {
        const drawing = this.board.drawingAt(this.player.time);
        const level = this.foldLevel;
        const items = [];
        if (level >= 3) {
            const { detection } = this;
            const players = document.createElement('label');
            players.className = 'context-menu-item context-menu-switch';
            players.innerHTML = 'Player Detection <input type="checkbox" role="switch" class="toggle-switch">';
            const toggle = players.querySelector('input');
            toggle.checked = detection.on;
            toggle.addEventListener('change', () => detection.toggle.click());
            toggle.before(detection.progress);
            items.push(players, detection.info);
        }
        if (level >= 2) {
            const tools = document.getElementById('followTools');
            tools.classList.add('context-menu-tools');
            items.push(tools);
        }
        if (drawing) {
            items.push(this.freezeRow(drawing), this.durationRow(drawing)); // Adjust is always in the row
        }
        // Not empty: without a drawing and the player tools the button is off
        const { left, bottom } = this.drawingMoreBtn.getBoundingClientRect();
        ContextMenu.open(items, left, bottom + 4, this.drawingMoreBtn);
    }

    /** Freeze switch for the drawing here: stop the video, or play on while showing the shapes. */
    freezeRow(drawing) {
        const row = document.createElement('label');
        row.className = 'context-menu-item context-menu-switch';
        row.title = 'On: the video stops here. Off: it plays on, and the shapes show for the duration.';
        row.innerHTML = 'Freeze <input type="checkbox" role="switch" class="toggle-switch" id="editorDrawingFreeze">';
        const input = row.querySelector('input');
        input.checked = drawing.freeze !== false;
        input.disabled = Boolean(drawing.off);
        input.addEventListener('change', () => this.setFreeze(drawing, input.checked));
        return row;
    }

    /** − duration + */
    durationRow(drawing) {
        const { board } = this;
        const row = document.createElement('div');
        row.className = 'context-menu-speed context-menu-duration';
        row.innerHTML = `
            <button type="button" class="analysis-tool" data-step="-0.2" title="0.2 s shorter">−</button>
            <span><small>Duration</small><output></output></span>
            <button type="button" class="analysis-tool" data-step="0.2" title="0.2 s longer">+</button>`;
        const show = () => { row.querySelector('output').textContent = `${board.drawingDuration(drawing).toFixed(1)} s`; };
        show();
        row.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
            board.setDrawingDuration(drawing, board.drawingDuration(drawing) + Number(button.dataset.step));
            show();
        }));
        return row;
    }

    // ── Drawings ─────────────────────────────────────────────────────────────

    /** The moment (ms) a scene was set: live scenes have it; others: start + time before. */
    static sceneMoment(scene) {
        return scene.tagTimestamp ?? (Date.parse(scene.timestamp) + (scene.preTagDuration || 0) * 1000);
    }

    /**
     * The scenes in this full video: { scene, time } with `time` (s) in the video.
     * Empty for other videos.
     */
    videoScenes() {
        if (this.videoStart === null || !this.player) return [];
        const end = this.videoStart + this.player.duration * 1000;
        return this.app.sceneManager.getAllScenes()
            .filter(scene => scene.cameraId === this.videoCamera)
            .map(scene => ({ scene, time: (EditorUI.sceneMoment(scene) - this.videoStart) / 1000 }))
            .filter(({ time }) => time >= 0 && this.videoStart + time * 1000 <= end);
    }

    /** The "Adjust" dialog for a drawing: move it in time. */
    adjustDrawing(drawing) {
        this.pause();
        this.analysis.adjust.open({ drawing: drawing.time });
    }

    /** The "Adjust" dialog for a scene: move it or delete it. */
    adjustScene(place) {
        this.pause();
        this.analysis.adjust.open({ scene: place });
    }

    /** Save a scene from the Adjust dialog: { seconds, pre, post, begin, end, details } (see SceneManager.adjustScene). */
    async saveScene(scene, change) {
        const saved = this.app.sceneManager.adjustScene(scene.id, change);
        if (this.item?.id === scene.id) Object.assign(this.item, saved);
        this.updateControls();
        if (change.begin !== undefined && this.videoStart !== null) {
            const source = await this.app.cacheManager.getClip(this.item.clipId);
            await this.app.recutSceneClip(saved, source, change.begin, change.end);
        }
    }

    /** Save the scene here with a letter, like in the player of a full video. */
    async sceneScene(label) {
        const { item, player } = this;
        if (this.videoStart === null) {
            this.app.showToast('Only a full video can get scenes');
            return;
        }
        const { time } = player;
        const clip = await this.app.cacheManager.getPlayableClip(item.clipId);
        await this.app.addFullVideoScene(item, clip, label, { time });
        if (this.player === player) this.updateControls(); // its mark on the bars
    }

    /** Delete a scene with its clip. Its own clip is open here: nothing left to show. */
    async deleteScene(scene) {
        await this.app.sceneUI.removeScene(scene.id);
        if (!scene.clipId || scene.clipId !== this.item?.clipId) {
            this.updateControls();
            return;
        }
        this.close();
        this.showEmpty('The scene was deleted.');
        this.setMaximized(false);
    }

    /**
     * Scenes with details (long press while recording) of the open video, and
     * where they are in it (s): in a full video all of its camera and time,
     * in a scene's own clip that save scenes.
     */
    sceneMoments() {
        const scenes = this.app.sceneManager.getAllScenes().filter(t => t.details);
        if (this.videoStart === null) {
            const own = scenes.find(t => t.clipId === this.item?.clipId);
            return own ? [{ scene: own, time: own.preTagDuration ?? 0 }] : [];
        }
        return scenes.filter(t => t.cameraId === this.videoCamera)
            .map(scene => ({ scene, time: (EditorUI.sceneMoment(scene) - this.videoStart) / 1000 }))
            .filter(({ time }) => time >= 0 && (this.videoEnd === null || this.videoStart + time * 1000 <= this.videoEnd));
    }

    /** Where video time `time` (s) is on the shown timeline (with the freezes before it). */
    shownAt(time) {
        return time + this.timelineFreezes().filter(f => f.time < time - 0.001).reduce((sum, f) => sum + f.duration, 0);
    }

    /**
     * Marks on the timeline for each drawing (also on the one of the
     * video fullscreen). A full video also gets one for each of its scenes:
     * a tap jumps to the start of the scene.
     */
    renderMarkers() {
        const duration = this.player ? this.totalTime() : 0;
        const scenes = duration ? this.videoScenes() : [];
        const studio = Boolean(this.analysis?.studio);
        // Only when something changed: a marker made new between touch and
        // click would lose the tap (this runs on each frame while playing)
        const key = JSON.stringify([studio, this.overlaysOn, duration, this.board.drawings.map(f => [f.time, this.board.drawingDuration(f), f.off, f.freeze]), this.player && this.analysis.selectedDrawing()?.time,
            scenes.map(({ scene, time }) => [scene.id, scene.label, time, scene.preTagDuration])]);
        const freezeCount = !duration || studio ? 0 : this.board.drawings.filter(d => this.overlaysOn && !d.off && d.freeze !== false).length;
        const count = duration && !studio ? this.board.drawings.length + freezeCount + scenes.length : 0;
        if (key === this.markersKey && this.markers.childElementCount === count) return;
        this.markersKey = key;
        const markers = this.markers;
        markers.innerHTML = '';
        // The Studio has its own bars for drawings and scenes
        if (!duration || studio) return;
        this.board.drawings.forEach(drawing => {
            const span = this.drawingSpan(drawing);
            const off = !this.overlaysOn || Boolean(drawing.off);
            if (!off && drawing.freeze !== false) {
                const band = document.createElement('div');
                band.className = 'editor-freeze-band';
                Object.assign(band.style, span);
                markers.appendChild(band);
            }
            const mark = document.createElement('button');
            mark.className = 'editor-marker';
            // A circle where it starts, and a bar to where it ends
            Object.assign(mark.style, span);
            mark.classList.toggle('off', off);
            mark.classList.toggle('selected', this.analysis.selectedDrawing() === drawing);
            mark.title = `Drawing at ${EditorUI.clock(drawing.time)} for ${this.board.drawingDuration(drawing)}s: long press to adjust${off ? ' (off)' : ''}`;
            mark.addEventListener('click', () => this.openDrawing(drawing));
            ContextMenu.attach(mark, () => this.adjustDrawing(drawing));
            markers.appendChild(mark);
        });
        scenes.forEach(({ scene, time }) => {
            const label = scene.label || 'A';
            const start = Math.max(0, time - (scene.preTagDuration ?? this.app.settings.preTagDuration));
            const mark = document.createElement('button');
            mark.className = 'editor-scene-marker';
            mark.dataset.sceneId = scene.id;
            mark.style.left = `${(this.shownAt(time) / duration) * 100}%`;
            mark.textContent = label;
            mark.title = `Scene ${label} at ${EditorUI.clock(this.shownAt(time))}: jump to its start. Long press: adjust it`;
            SportsDashcamApp.paintScene(mark, label);
            mark.addEventListener('click', () => {
                this.seek(start);
                this.showQuickMoment({ sceneId: scene.id });
            });
            ContextMenu.attach(mark, () => this.adjustScene({ scene, time }));
            markers.appendChild(mark);
        });
    }

    /** Jump to: a dialog with all drawings. A tap on a time jumps there. `closed()`: called after it closed, and after the jump. */
    openJump(closed = null) {
        if (!this.player) return;
        this.jumpClosed = closed;
        this.analysis.checkJumpPlayers();
        this.renderDrawings();
        if (this.analysis.studio) this.analysis.foldJumpFilters();
        this.analysis.renderJump(); // the Studio's events
        this.jumpDialog.classList.add('active');
    }

    closeJump() {
        this.jumpDialog.classList.remove('active');
        const closed = this.jumpClosed;
        this.jumpClosed = null;
        if (closed) queueMicrotask(closed); // a row first closes, then jumps
    }

    /** The drawings to list. In the Studio, the filters of "Jump to" count here too. */
    shownDrawings() {
        const all = this.board.drawings;
        return this.player ? all.filter(f => this.analysis.jumpShowsDrawing(f.time)) : all;
    }

    /** The text when no drawing is listed. */
    drawingsHint() {
        if (this.board.drawings.length) return 'None for these filters.';
        // The F key is only for the Editor tab
        return `No drawings yet. Draw on the video${this.analysis.studio ? '' : ', or press F,'} to add one.`;
    }

    /** Does the video stand at this drawing? */
    atDrawing(drawing) {
        return Boolean(this.player) && Math.abs(drawing.time - this.player.time) < 0.01;
    }

    /** List of drawings in the "Jump to" dialog. */
    renderDrawings() {
        const shown = this.shownDrawings();
        const empty = document.getElementById('editorJumpEmpty');
        empty.classList.toggle('hidden', shown.length > 0);
        empty.textContent = this.drawingsHint();
        this.drawingList.replaceChildren(...shown.map(drawing => this.drawingRow(drawing)));
        // The total time and the markers change with the freezes
        if (this.player) this.updateControls();
        else this.renderMarkers();
    }

    /** A drawing: jump there, change the time, remove. */
    drawingRow(drawing) {
        const shapes = this.board.visible(drawing.time).length;
        const row = document.createElement('div');
        row.className = 'editor-drawing';
        row.classList.toggle('current', this.atDrawing(drawing));
        row.classList.toggle('off', Boolean(drawing.off));
        row.innerHTML = `
            <button class="editor-drawing-time" title="Go to this moment">${EditorUI.clock(drawing.time)}</button>
            <span class="editor-drawing-shapes">${shapes} shape${shapes !== 1 ? 's' : ''}${drawing.off ? ' · off' : ''}</span>
            <span class="editor-drawing-duration">
                Duration:
                <button class="editor-drawing-step" data-step="-0.2" title="0.2 s shorter">−</button>
                <span class="editor-drawing-value">${drawing.duration === null || drawing.duration === undefined ? 'Default' : `${drawing.duration.toFixed(1)}s`}</span>
                <button class="editor-drawing-step" data-step="0.2" title="0.2 s longer">+</button>
            </span>
            <button class="icon-button editor-drawing-remove" title="Remove this drawing and its shapes">
                <span class="material-icons">delete</span>
            </button>`;
        // Jump there; playing goes on there, with the freeze first (like a marker)
        row.querySelector('.editor-drawing-time').addEventListener('click', () => {
            this.closeJump();
            this.openDrawing(drawing);
        });
        row.querySelectorAll('.editor-drawing-step').forEach(button => {
            button.addEventListener('click', () => {
                // Start from the time it uses now (also "Default"), 0.2 s steps
                const value = this.board.drawingDuration(drawing) + Number(button.dataset.step);
                this.board.setDrawingDuration(drawing, value);
            });
        });
        row.querySelector('.editor-drawing-remove').addEventListener('click', () => this.board.removeDrawing(drawing));
        if (this.analysis?.studio) {
            const scenes = this.analysis.drawingPills(drawing.time);
            if (scenes.length) {
                const box = document.createElement('div');
                box.className = 'analysis-list-pills editor-drawing-pills';
                box.append(...scenes);
                row.append(box);
            }
        }
        return row;
    }

    // ── Export ──────────────────────────────────────────────────────────────

    /** Save the current frame with its drawings as a PNG, in full size. */
    async exportFrame() {
        this.pause();
        const media = this.media();
        const canvas = document.createElement('canvas');
        canvas.width = media.videoWidth || media.naturalWidth;
        canvas.height = media.videoHeight || media.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
        const time = this.player.time;
        this.board.drawAll(ctx, { x: 0, y: 0, w: canvas.width, h: canvas.height }, time);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${this.item.filename}-frame-${time.toFixed(2)}s.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        this.app.showToast(`Saved ${a.download}`);
        return a.download;
    }

    /** Before an export: wait until the players are followed, so the drawings move with them. Or until `cancel`. */
    async followPlayers(progress, cancel) {
        if (!this.detection.next()) return;
        progress.textContent = 'Following the players first';
        await Promise.race([this.detection.follow(), cancel]);
        progress.textContent = '0%';
    }

    /** Record the video with its drawings. Returns the new video, or null (cancelled, failed). */
    async exportVideo(format) {
        this.pause();
        const overlay = document.getElementById('editorExportOverlay');
        const progress = document.getElementById('editorExportProgress');
        progress.textContent = '0%';
        overlay.classList.remove('hidden');
        this.exporter = new EditorExport(this, (part) => {
            progress.textContent = `${Math.round(part * 100)}%`;
        }, format);
        const cancel = new Promise(resolve => { this.exporter.finish = resolve; });
        try {
            await this.followPlayers(progress, cancel);
            return await this.exporter.run();
        } catch (error) {
            console.error('Export failed:', error);
            this.app.showToast(`Export failed: ${error.message}`);
            return null;
        } finally {
            overlay.classList.add('hidden');
            this.exporter = null;
        }
    }

    /** 75.5 -> "1:15.50" */
    static clock(seconds) {
        const s = Math.max(0, seconds || 0);
        const minutes = Math.floor(s / 60);
        return `${minutes}:${(s - minutes * 60).toFixed(2).padStart(5, '0')}`;
    }
}

/**
 * FreezeRunner - plays a player and stops at each drawing for its
 * duration, then goes on. Used by the Editor and by the export.
 */
class FreezeRunner {
    constructor(player, getFreezes, onFreeze = () => {}) {
        this.player = player;
        this.getFreezes = getFreezes;
        this.onFreeze = onFreeze;
        this.lastTime = player.time;
        this.holding = null;
        this.holdTime = null;   // video time of the freeze held now
        this.holdStart = 0;     // performance.now() when it began (or the speed changed)
        this.heldBefore = 0;    // seconds held before that (at the earlier speed)
        this.holdFreeze = null;
        this.doneTime = null;   // video time of the freeze held last, to the end
        this.frame = null;
        this.waiting = null;    // options of a play that has not begun yet (see EditorUI.play)
    }

    /**
     * Seconds of the freeze held now that are done (0: none). In video
     * seconds: at speed 2 it goes twice as fast, like the video.
     */
    held() {
        if (this.holding === null) return 0;
        return this.heldBefore + (performance.now() - this.holdStart) / 1000 * (this.player.speed || 1);
    }

    /** The speed changed: a freeze held now goes on at the new speed. */
    speedChanged() {
        if (this.holding === null) return;
        this.heldBefore = this.held();
        this.holdStart = performance.now();
        this.scheduleHoldEnd();
    }

    scheduleHoldEnd() {
        clearTimeout(this.holding);
        const freeze = this.holdFreeze;
        const left = Math.max(0, freeze.duration - this.heldBefore) / (this.player.speed || 1);
        this.holding = setTimeout(() => {
            this.holding = null;
            this.holdTime = null;
            this.holdFreeze = null;
            this.doneTime = freeze.time;
            // Play first: in between it would count as "not playing" (the bar would stop)
            this.player.play();
            this.watch();
            this.onFreeze(freeze, false);
        }, left * 1000);
    }

    /** The shown time (with the freezes before, and the one held now) at the video's time. */
    shownTime(freezes) {
        const time = this.player.time;
        const same = (a, b) => a !== null && Math.abs(a - b) < 0.001;
        return freezes.reduce((shown, f) => {
            if (f.time < time - 0.001 || same(this.doneTime, f.time)) return shown + f.duration;
            if (same(this.holdTime, f.time)) return shown + Math.min(this.held(), f.duration);
            return shown;
        }, time);
    }

    /** The video moved by hand: the last held freeze is not "done" any more. */
    moved() {
        this.doneTime = null;
    }

    /** Playing, or standing still at a drawing. */
    get active() {
        return this.player.playing || this.holding !== null;
    }

    /**
     * Play from here. A drawing right here is held first (e.g. one on
     * the first frame). `holdHere: false`: not this one (it was just held).
     * At the end: from the start again, with its drawings.
     */
    play({ holdHere = true, heldBefore = 0 } = {}) {
        this.waiting = null;
        this.cancelHold();
        if (this.player.atEnd) {
            this.player.seek(0);
            holdHere = true;
        }
        if (holdHere) this.doneTime = null;
        // A freeze right here that is partly done already (the slider was in it)
        this.nextHeld = holdHere && heldBefore > 0 ? { time: this.player.time, held: heldBefore } : null;
        // "Right here": at most half a frame before. An earlier freeze would move the video back.
        this.lastTime = holdHere ? this.player.time - this.player.frame / 2 - 0.001 : this.player.time;
        this.player.play();
        this.watch();
    }

    stop() {
        this.waiting = null;
        this.cancelHold();
        cancelAnimationFrame(this.frame);
        this.player.pause();
    }

    watch() {
        cancelAnimationFrame(this.frame);
        const tick = () => {
            if (!this.player.playing) {
                // At the end with the loop on: from the start again (with its freezes)
                if (this.loop && this.player.atEnd) this.play();
                return; // paused or at the end
            }
            const time = this.player.time;
            const freeze = this.getFreezes().find(f => this.lastTime < f.time && f.time <= time + 0.001);
            this.lastTime = Math.max(this.lastTime, time);
            if (freeze) this.hold(freeze);
            else this.frame = requestAnimationFrame(tick);
        };
        this.frame = requestAnimationFrame(tick);
    }

    hold(freeze) {
        this.player.pause();
        this.player.seek(freeze.time);
        this.lastTime = freeze.time;
        this.holdTime = freeze.time;
        this.holdFreeze = freeze;
        this.holdStart = performance.now();
        const partly = this.nextHeld && Math.abs(this.nextHeld.time - freeze.time) < 0.001;
        this.heldBefore = partly ? Math.min(this.nextHeld.held, freeze.duration) : 0;
        this.nextHeld = null;
        this.doneTime = null;
        this.holding = 0; // set by scheduleHoldEnd; not null: holding
        this.scheduleHoldEnd();
        this.onFreeze(freeze, true);
    }

    cancelHold() {
        if (this.holding === null) return;
        clearTimeout(this.holding);
        this.holding = null;
        this.holdTime = null;
        this.holdFreeze = null;
        this.onFreeze(null, false);
    }
}

/** Player for normal videos. */
class VideoEditorPlayer {
    static FRAME = 1 / 30; // one step; the real frame rate is not known

    get frame() { return VideoEditorPlayer.FRAME; }

    static SETTLE_MS = 120; // dragging stopped this long: the exact picture

    static NEAR = 2; // s; a stored picture this near shows while dragging

    /** `frames`: stored pictures to show while dragging (ScrubFrames), or null. */
    constructor(video, blob, onUpdate, frames = null) {
        this.video = video;
        this.blob = blob;
        this.frames = frames;
        this.previewTime = null; // where a drag is, while a stored picture shows it
        this.exact = null; // the exact seek after a stored picture: it goes when done
        this.keys = null; // times (s) of the key frames: quick to show. Read at the first drag.
        this.url = URL.createObjectURL(blob);
        this.knownDuration = 0;
        this.onUpdate = onUpdate;
        this.resumePlay = false;
        this.handlers = ['timeupdate', 'play', 'pause', 'seeked', 'loadedmetadata'].map(name => {
            const fn = () => {
                if (name === 'pause' && this.resumePlay) return;
                onUpdate(name === 'timeupdate');
            };
            video.addEventListener(name, fn);
            return [name, fn];
        });
        // Some WebM files report no length: find it
        video.addEventListener('loadedmetadata', this.onMeta = async () => {
            if (!Number.isFinite(video.duration)) {
                this.knownDuration = await Utils.videoDuration(blob);
                onUpdate();
            }
        });
        // For a look in the console: why it did not play, and slow seeks
        video.addEventListener('error', this.onError = () => {
            const { error } = video;
            console.warn(`The video could not play (${(blob.size / 1e6).toFixed(0)} MB):`, error?.code, error?.message);
        });
        video.addEventListener('seeking', this.onSeeking = () => {
            this.seekStart = performance.now();
            this.frames?.pause();
        });
        video.addEventListener('seeked', this.onSeeked = () => {
            if (!video.seeking && this.pendingSeek == null) {
                if (this.exact !== null) this.hidePicture(); // the real frame is there
                this.finishSeek();
            }
            const ms = performance.now() - this.seekStart;
            if (ms > VideoEditorPlayer.SLOW_SEEK_MS) console.info(`Slow seek to ${video.currentTime.toFixed(1)} s: ${Math.round(ms)} ms`);
        });
        video.playbackRate = 1;
        video.src = this.url;
    }

    static SLOW_SEEK_MS = 1000;

    get time() { return this.pendingSeek ?? this.previewTime ?? (this.video.currentTime || 0); }
    get duration() { return Number.isFinite(this.video.duration) ? this.video.duration : this.knownDuration; }
    get playing() { return Boolean(this.resumePlay) || this.video.paused === false; }
    get atEnd() { return this.video.ended || (this.duration > 0 && this.time >= this.duration - 0.05); }

    play() {
        this.pendingSeek = null;
        this.resumePlay = false;
        this.hidePicture();
        this.video.play().catch(() => {}); // not allowed, or closed while it starts
    }
    pause() {
        const was = this.resumePlay;
        this.pendingSeek = null;
        this.resumePlay = false;
        this.video.pause();
        if (was) this.onUpdate();
    }
    seek(t) {
        clearTimeout(this.settle);
        this.pendingSeek = null;
        // The picture (shown, or still drawn) stays until the frame is there
        if (this.wantPicture || (this.overlay && !this.overlay.hidden)) this.exact = t;
        // Seeks while playing are slow on a tablet: pause until the frame is there
        if (this.playing) {
            this.resumePlay = true;
            this.video.pause();
        }
        this.frames?.pause();
        this.video.currentTime = t;
        if (!this.video.seeking) this.finishSeek();
    }

    finishSeek() {
        this.frames?.resume();
        if (this.resumePlay) this.play();
    }

    /**
     * Seek while the slider is dragged. An MP4 shows the key frame before
     * `t` while it moves: one frame to decode, not up to a second of them.
     * When the drag rests a moment: the exact picture.
     */
    preview(t) {
        clearTimeout(this.settle);
        // A stored picture: shown at once, no decoding. The exact frame when it rests.
        const picture = this.frames?.near(t);
        const near = Math.min(VideoEditorPlayer.NEAR, Math.max(0.25, this.duration / 24));
        if (picture && Math.abs(picture.time - t) <= near) {
            this.previewTime = t;
            this.exact = null; // still moving: an older exact seek does not hide it
            this.showPicture(picture);
            this.settle = setTimeout(() => {
                this.exact = t;
                this.queueSeek(t);
            }, VideoEditorPlayer.SETTLE_MS);
            return;
        }
        this.hidePicture();
        this.readKeys();
        const key = this.keys && this.keyBefore(t);
        if (key === null || key === undefined || t - key < VideoEditorPlayer.FRAME) {
            this.queueSeek(t);
            return;
        }
        this.queueSeek(key);
        this.settle = setTimeout(() => this.queueSeek(t), VideoEditorPlayer.SETTLE_MS);
    }

    /** Draw a stored picture over the video. One at a time; the newest wins. */
    async showPicture(picture) {
        this.wantPicture = picture;
        if (this.drawing || this.shownPicture === picture.time) return;
        this.drawing = true;
        try {
            while (this.wantPicture && this.shownPicture !== this.wantPicture.time) {
                const want = this.wantPicture;
                const image = await createImageBitmap(want.blob);
                if (!this.wantPicture) {
                    image.close();
                    break; // hidden meanwhile
                }
                const canvas = this.pictureCanvas();
                canvas.width = image.width;
                canvas.height = image.height;
                canvas.getContext('2d').drawImage(image, 0, 0);
                image.close();
                canvas.hidden = false;
                this.shownPicture = want.time;
            }
        } catch (error) {
            this.hidePicture(); // a broken picture: the video shows
        } finally {
            this.drawing = false;
        }
    }

    /** The canvas over the video, the same size and place. */
    pictureCanvas() {
        if (!this.overlay) {
            this.overlay = document.createElement('canvas');
            this.overlay.className = 'scrub-picture';
            this.video.after(this.overlay);
        }
        const { style } = this.overlay;
        const v = this.video;
        style.left = `${v.offsetLeft}px`;
        style.top = `${v.offsetTop}px`;
        style.width = `${v.offsetWidth}px`;
        style.height = `${v.offsetHeight}px`;
        style.objectFit = getComputedStyle(v).objectFit;
        return this.overlay;
    }

    hidePicture() {
        this.wantPicture = null;
        this.shownPicture = null;
        this.previewTime = null;
        this.exact = null;
        if (this.overlay) this.overlay.hidden = true;
    }

    /**
     * The key frames of an MP4, once, from its index (sidx). Not by reading
     * all fragments: in a long video that took thousands of reads, and the
     * video waited for them. No index: exact seeks only.
     */
    readKeys() {
        if (this.keysRead || !this.blob.type.includes('mp4')) return;
        this.keysRead = true;
        Mp4Frag.keys(this.blob)
            .then(keys => { this.keys = keys?.length ? keys : null; })
            .catch(() => {}); // not an MP4 as expected
    }

    /** The last key frame time at or before `t`, or null. */
    keyBefore(t) {
        let found = null;
        for (const key of this.keys) {
            if (key > t + 0.001) break;
            found = key;
        }
        return found;
    }

    /**
     * One seek at a time: a new seek during a running one stops the old
     * one, so no picture would show until the drag stops. On 'seeked': the newest place.
     */
    queueSeek(t) {
        if (!this.video.seeking) {
            this.pendingSeek = null;
            this.video.currentTime = t;
            return;
        }
        if (this.pendingSeek === null || this.pendingSeek === undefined) {
            this.video.addEventListener('seeked', () => {
                const next = this.pendingSeek;
                this.pendingSeek = null;
                if (next !== null && next !== undefined) this.queueSeek(next);
            }, { once: true });
        }
        this.pendingSeek = t;
    }
    setSpeed(speed) { this.video.playbackRate = speed; }
    get speed() { return this.video.playbackRate || 1; }

    step(direction) {
        this.pause();
        this.seek(Math.max(0, this.time + direction * VideoEditorPlayer.FRAME));
    }

    destroy() {
        clearTimeout(this.settle);
        this.frames?.stop();
        this.overlay?.remove();
        this.pause();
        this.handlers.forEach(([name, fn]) => this.video.removeEventListener(name, fn));
        this.video.removeEventListener('loadedmetadata', this.onMeta);
        this.video.removeEventListener('error', this.onError);
        this.video.removeEventListener('seeking', this.onSeeking);
        this.video.removeEventListener('seeked', this.onSeeked);
        this.video.removeAttribute('src');
        this.video.load();
        URL.revokeObjectURL(this.url);
    }
}

/** Player for MJPEG videos: shows one image per frame. */
class MjpegEditorPlayer {
    constructor(image, frames, duration, onUpdate) {
        this.image = image;
        this.frames = frames;
        this.fps = frames.length / (duration || frames.length / 15);
        this.speed = 1;
        this.index = 0;
        this.timer = null;
        this.url = null;
        this.onUpdate = onUpdate;
        this.show(0);
    }

    get time() { return this.index / this.fps; }
    get frame() { return 1 / this.fps; } // s
    get duration() { return this.frames.length / this.fps; }
    get playing() { return this.timer !== null; }
    get frameText() { return `Frame ${this.index + 1}/${this.frames.length}`; }
    get atEnd() { return this.index >= this.frames.length - 1; }

    show(index) {
        this.index = Math.max(0, Math.min(index, this.frames.length - 1));
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = URL.createObjectURL(this.frames[this.index]);
        this.image.src = this.url;
        this.onUpdate();
    }

    play() {
        if (this.index >= this.frames.length - 1) this.index = 0; // at the end: start again
        clearInterval(this.timer);
        this.timer = setInterval(() => {
            if (this.index >= this.frames.length - 1) {
                this.pause();
                return;
            }
            this.show(this.index + 1);
        }, 1000 / (this.fps * this.speed));
        this.onUpdate();
    }

    pause() {
        clearInterval(this.timer);
        this.timer = null;
        this.onUpdate();
    }

    seek(t) { this.show(Math.round(t * this.fps)); }

    step(direction) {
        this.pause();
        this.show(this.index + direction);
    }

    setSpeed(speed) {
        this.speed = speed;
        if (this.playing) this.play(); // new timer with the new speed
    }

    destroy() {
        clearInterval(this.timer);
        this.timer = null;
        if (this.url) URL.revokeObjectURL(this.url);
        this.image.removeAttribute('src');
    }
}
