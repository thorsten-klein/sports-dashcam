/**
 * LiveEvents - the Events tab of the Studio over a camera in fullscreen,
 * while it records. An event goes into the Studio data of the full videos
 * being recorded: of all cameras, like the tag buttons. The Studio shows it
 * when the video opens there.
 *
 * It has its own analysis. The video open in the Studio is not touched.
 */
class LiveEvents extends AnalysisUI {
    /** `studio`: the Studio's AnalysisUI. Its Events tab and player picker are used here. */
    constructor(studio) {
        super(studio.editor);
        this.studioUI = studio;
        this.buttons = studio.buttons;
        this.court = studio.court;
        this.picker = studio.picker;
        this.onKeyDown = (e) => this.sheetKey(e);
    }

    /** The moment the button was pressed: in seconds of the video. */
    get time() { return this.at; }

    get markTime() { return this.at; }

    /** The full video of a camera that is recorded (or was, before a new part) at `at` (ms), or undefined. */
    videoAt(cameraId, at) {
        const start = TimeshiftPlayer.recordingStart(this.app, cameraId);
        if (start === null) return undefined;
        return this.app.fullVideoManager.getAllFullVideos()
            .filter(v => v.cameraId === cameraId && v.timestamp >= start && v.timestamp <= at)
            .sort((a, b) => b.timestamp - a.timestamp)[0];
    }

    /**
     * Show the Events tab in `layer`, for the moment `at` (ms) of a camera.
     * `playing`: the video played before. `closed(play)`: the tab is gone;
     * `play`: the video shall play.
     */
    open(layer, cameraId, at, playing, closed) {
        if (this.shown || !this.prepare(cameraId, at)) return;
        this.shown = true;
        document.addEventListener('keydown', this.onKeyDown, true);
        const sheet = this.openTagSheet(layer, playing, (play) => {
            document.removeEventListener('keydown', this.onKeyDown, true);
            this.shown = false;
            // The tab is the Studio's again
            this.studioUI.stateKey = '';
            this.studioUI.update();
            closed(play);
        });
        this.playerSheet = {
            end: sheet.end,
            done: () => {
                sheet.done();
                this.showAdded();
            }
        };
        this.refresh();
    }

    /** Load the videos recorded at `at` (ms): of this camera, and of the others. False: it does not record. */
    prepare(cameraId, at) {
        const video = this.videoAt(cameraId, at);
        if (!video) return false;
        const others = [...this.app.recordingStartTimes.keys()].filter(id => id !== cameraId).map(id => this.videoAt(id, at)).filter(Boolean);
        this.videos = [video, ...others];
        const saved = Analysis.readAll();
        this.before = this.videos.map(v => saved[v.id]); // for Undo
        this.clipId = video.id;
        this.analysis = Analysis.load(video.id);
        this.at = (at - video.timestamp) / 1000;
        this.selected = null;
        return true;
    }

    /** The camera's fullscreen closes. */
    close() {
        if (this.shown) this.playerSheet.end(false);
    }

    refresh() {
        if (!this.shown) return; // closed meanwhile: the buttons are the Studio's
        this.renderButtons(this.time);
        this.renderCourt(this.time);
    }

    /** Change the analysis and save it, for the videos of all cameras. */
    change(fn) {
        const before = JSON.parse(JSON.stringify(this.analysis.toJSON()));
        const result = fn(this.analysis);
        const [video, ...others] = this.videos;
        others.forEach(other => this.copyChanges(before, other, (video.timestamp - other.timestamp) / 1000));
        this.save(video.id, this.analysis);
        this.refresh();
        return result;
    }

    /** The same changes in the video of another camera. Its times are `shift` seconds later. */
    copyChanges(before, video, shift) {
        const now = this.analysis.toJSON();
        const other = Analysis.load(video.id).toJSON();
        const changed = (list, old) => list.filter(item => !old.some(o => JSON.stringify(o) === JSON.stringify(item)));
        const moved = (list) => list.map(item => ({ ...item, time: item.time + shift })).filter(item => item.time >= 0);
        const gone = changed(before.events, now.events).map(e => e.id);
        const goneLineups = moved(changed(before.lineups, now.lineups));
        const same = (a, b) => a.teamId === b.teamId && Math.abs(a.time - b.time) < Analysis.SAME_TIME;
        this.save(video.id, new Analysis({
            ...other,
            events: [...other.events.filter(e => !gone.includes(e.id)), ...moved(changed(now.events, before.events))],
            lineups: [...other.lineups.filter(l => !goneLineups.some(g => same(g, l))), ...moved(changed(now.lineups, before.lineups))]
        }));
    }

    /** `analysis`: null removes it. An earlier part of the match can be open in the Studio: it shows the change. */
    save(clipId, analysis) {
        if (analysis) analysis.save(clipId);
        else Analysis.remove(clipId);
        if (this.studioUI.clipId === clipId) this.studioUI.load(clipId);
    }

    /** What was added, with Undo. */
    showAdded() {
        const event = this.selectedEvent();
        const text = !event ? 'Substitution' : event.typeId === Analysis.END ? 'End of the phase' : this.analysis.type(event.typeId).name;
        const { videos, before } = this;
        this.app.showToast(`Added: ${text}`, 6000, {
            label: 'Undo',
            run: () => videos.forEach((video, i) => this.save(video.id, before[i] ? new Analysis(before[i]) : null))
        });
    }

    /** The keys of the events, as in the Studio. Escape closes the tab. */
    sheetKey(e) {
        if (this.picker.isOpen || e.repeat) return;
        if (e.key === 'Escape') this.close();
        else if (!this.useKey(e)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
    }

    /** An event, a phase or a substitution by its key. True if the key was used. */
    useKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        if (e.key.toLowerCase() !== AnalysisUI.commandKeys().substitution) return this.eventKey(e);
        this.substitution();
        return true;
    }
}
