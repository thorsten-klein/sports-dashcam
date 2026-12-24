/**
 * LiveJump - the "Jump to" dialog of the Studio over a camera in fullscreen.
 * It lists the events, phases, substitutions and scenes of the running
 * recording, with all its parts. A tap goes there. It only reads: nothing is changed.
 */
class LiveJump extends AnalysisUI {
    /** `studio`: the Studio's AnalysisUI. Its dialog and player picker are used here. */
    constructor(studio) {
        const { editor } = studio;
        const zero = { duration: 0, time: 0, frame: TimeshiftPlayer.FRAME / 1000 };
        // What the dialog needs of an editor. Its times: seconds since the recording started
        super({
            app: editor.app,
            player: zero,
            voices: { items: [] },
            shownDrawings: () => [],
            renderDrawings: () => {},
            shownAt: (time) => time,
            videoScenes: () => this.places,
            closeJump: () => editor.closeJump()
        });
        this.dialog = editor.jumpDialog;
        this.jumpBox = studio.jumpBox;
        this.jumpTabs = studio.jumpTabs;
        this.jumpFilters = studio.jumpFilters;
        this.listRows = studio.listRows;
        this.picker = studio.picker;
        this.places = [];
        this.timeshift = null; // open: the player of the camera
    }

    get studio() { return true; }

    get hasDrawings() { return false; }

    /** Open it for the camera of `timeshift` (TimeshiftPlayer). Without a recording the list is empty. */
    open(timeshift) {
        this.timeshift = timeshift;
        const { cameraId, oldest } = timeshift;
        const now = Date.now();
        this.start = TimeshiftPlayer.recordingStart(this.app, cameraId) ?? now;
        this.first = oldest === null ? 0 : (oldest - this.start) / 1000; // no rewinding before it
        this.editor.player.duration = (now - this.start) / 1000;
        const videos = oldest === null ? [] : this.app.fullVideoManager.getAllFullVideos()
            .filter(v => v.cameraId === cameraId && v.timestamp >= this.start)
            .sort((a, b) => a.timestamp - b.timestamp);
        this.analysis = videos.length
            ? Analysis.merge(videos.map(v => ({ analysis: Analysis.load(v.id), offset: (v.timestamp - this.start) / 1000 })))
            : new Analysis();
        this.places = oldest === null ? [] : this.app.sceneManager.getAllScenes()
            .filter(s => s.cameraId === cameraId && s.tagTimestamp >= oldest && s.tagTimestamp <= now)
            .map(scene => ({ scene, time: (scene.tagTimestamp - this.start) / 1000 }));
        this.checkJumpPlayers();
        this.foldJumpFilters();
        delete this.jumpTabs.dataset.tabs; // the tabs of the Studio: new ones for here
        this.renderJump();
        this.app.editorUI.jumpClosed = () => {
            this.timeshift = null;
            delete this.jumpTabs.dataset.tabs;
        };
        this.dialog.classList.add('active');
    }

    /** The camera's fullscreen closes. */
    close() {
        if (this.timeshift) this.editor.closeJump();
    }

    /** The sidebar is the Studio's. */
    renderPanelList() {}

    jumpScenes(tab) {
        return super.jumpScenes(tab).filter(s => s.end >= this.first);
    }

    jumpSubstitutions(tab) {
        return super.jumpSubstitutions(tab).filter(l => l.time >= this.first);
    }

    jumpEmpty(tab) {
        if (this.timeshift?.oldest === null) return this.hint('Nothing is recorded yet. Start the recording, then add events with the red button.');
        const empty = !this.analysis.events.length && !this.analysis.lineups.length;
        return tab === 'all' && empty ? this.hint('No events or phases yet. Add one with the red button.') : super.jumpEmpty(tab);
    }

    /** A tap on an event, phase or substitution: like on its mark on the live bar, to the start of its scene. */
    select({ eventId, teamId, time }) {
        const at = this.start + (eventId ? this.analysis.event(eventId).time : time) * 1000;
        const mark = this.app.liveEvents.marks(this.timeshift.cameraId).find(({ item, time: t }) => (
            eventId ? item.eventId === eventId : item.teamId === teamId && Math.abs(t - at) < 1));
        // A phase has no mark
        this.go(mark?.start ?? at, mark?.id ?? null, mark?.name ?? this.analysis.type(this.analysis.event(eventId).typeId).name);
    }

    openScene(sceneId) {
        const { scene } = this.places.find(p => p.scene.id === sceneId);
        this.go(TimeshiftPlayer.savedSceneStart(scene, this.app.settings), sceneId, `Scene ${scene.label || 'A'}`);
    }

    /** `momentId`: its time shows below the bar. */
    go(time, momentId, name) {
        const { timeshift } = this;
        timeshift.momentId = momentId;
        timeshift.flash(name);
        timeshift.seekTo(time);
        timeshift.showControls();
    }
}
