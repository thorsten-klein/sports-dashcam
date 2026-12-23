/**
 * LiveEvents - the Events tab of the Studio over a camera in fullscreen,
 * while it records. An event goes into the Studio data of the full videos
 * being recorded: of all cameras, like the scene buttons. The Studio shows it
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
        const sheet = this.openEventSheet(layer, playing, (play) => {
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

    /** Load the videos recorded at `at` (ms): of this camera, and of the others (not with `only`). False: it does not record. */
    prepare(cameraId, at, only = false) {
        const video = this.videoAt(cameraId, at);
        if (!video) return false;
        const others = [...this.app.recordingStartTimes.keys()].filter(id => !only && id !== cameraId).map(id => this.videoAt(id, at)).filter(Boolean);
        this.videos = [video, ...others];
        const saved = Analysis.readAll();
        this.before = this.videos.map(v => saved[v.id]); // for Undo
        this.clipId = video.id;
        this.analysis = Analysis.load(video.id);
        this.at = (at - video.timestamp) / 1000;
        this.selected = null;
        return true;
    }

    /**
     * The events and substitutions (no phases) of a camera since its recording started, for
     * the marks on the live bar: [{ id, item, time, start, name, color }]. `item`:
     * for the Adjust dialog. `time` and `start` (of its scene) in ms. Read again only when something was saved.
     */
    marks(cameraId) {
        const start = TimeshiftPlayer.recordingStart(this.app, cameraId);
        if (start === null) return [];
        const videos = this.app.fullVideoManager.getAllFullVideos().filter(v => v.cameraId === cameraId && v.timestamp >= start);
        const saved = localStorage.getItem(Analysis.STORAGE_KEY);
        const key = [cameraId, JSON.stringify(this.defaults()), ...videos.map(v => v.id)].join();
        if (this.marksKey !== key || this.marksSaved !== saved) {
            this.marksKey = key;
            this.marksSaved = saved;
            this.marksList = videos.flatMap(video => this.videoMarks(video));
        }
        return this.marksList;
    }

    videoMarks(video) {
        const a = Analysis.load(video.id);
        const mark = (item, seconds, pre, name, color) => {
            const time = video.timestamp + seconds * 1000;
            return { id: [video.id, ...Object.values(item)].join('-'), item, time, start: Math.max(video.timestamp, time - pre * 1000), name, color };
        };
        return [
            ...a.events.filter(e => a.groupOf(e).kind === 'moment').map(e => {
                const { name, color } = a.type(e.typeId);
                return mark({ eventId: e.id }, e.time, a.secondsAround(e, this.defaults()).pre, name, color);
            }),
            ...a.lineups.map(l => mark({ teamId: l.teamId, time: l.time }, l.time, this.defaults().moment.pre, 'Substitution', a.team(l.teamId).color))
        ];
    }

    /**
     * For the Adjust dialog of a mark at `at` (ms): the analysis of its video, and
     * how to change it (in the videos of all cameras). `start`: of the video (ms).
     */
    adjustUi(cameraId, at) {
        this.prepare(cameraId, at);
        return {
            start: this.videos[0].timestamp,
            editor: this.editor,
            analysis: this.analysis,
            defaults: () => this.defaults(),
            label: (scene) => this.label(scene),
            change: (fn) => this.change(fn),
            select: () => {} // nothing is selected in the live view
        };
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
        others.forEach(other => this.copyChanges(before, this.analysis.toJSON(), other, (video.timestamp - other.timestamp) / 1000));
        this.save(video.id, this.analysis);
        this.refresh();
        return result;
    }

    /** The changes from `before` to `now` in another video, too. Its times are `shift` seconds later. */
    copyChanges(before, now, video, shift) {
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

    /**
     * A phase or event from a phone remote: { typeId, teamId, players }, or
     * { endGroup }: end the phase of a bar, or { teamId, out, into }: a substitution. `ago`: ms since the tap. `only`: just this camera (null:
     * all). `by`: the phone's name. Returns { result, name, team }. result:
     * 'added', 'already' (the phase goes on, or a double tap), 'idle' (no phase to end),
     * 'none' (nothing records) or 'unknown' (no such button any more).
     */
    addRemote({ typeId, teamId, players = [], endGroup, out, into, ago = 0 }, only, by) {
        const at = Date.now() - Math.max(0, Number(ago) || 0);
        const cameraId = this.recorded(only, at);
        if (!cameraId) return { result: 'none' };
        this.prepare(cameraId, at, Boolean(only));
        const a = this.analysis;
        if (out && into) return this.addSubstitution(a.team(teamId), out.map(String), into.map(String), by);
        const type = a.type(typeId);
        const bar = a.group(type ? type.groupId : endGroup);
        if (!bar) return { result: 'unknown' };
        const team = a.team(teamId);
        const name = type ? type.name : 'End of the phase';
        const phase = bar.kind === 'phase' ? a.phaseAt(bar.id, this.at) : null;
        if (!type && !phase) return { result: 'idle' };
        const same = (e) => e.typeId === typeId && e.teamId === (team?.id || null);
        const twice = a.events.some(e => same(e) && Math.abs(this.at - e.time) * 1000 < RecordingController.DOUBLE_MS);
        if (type && (twice || (phase && same(phase)))) return { result: 'already', name };
        const event = this.change(an => {
            if (!type) return an.endPhase(bar.id, this.at);
            const { id } = an.addEvent(typeId, team?.id || null, this.at);
            return an.updateEvent(id, { players: players.map(String).filter(p => a.player(...p.split(':'))) });
        });
        this.selected = { eventId: event.id };
        this.app.liveEvents.takeEvents();
        this.showAdded(by);
        return { result: 'added', name, ...(type && team && { team: team.name }) };
    }

    /** A substitution from a phone. Who is off (or on) already is left out: another phone was first. */
    addSubstitution(team, out, into, by) {
        if (!team) return { result: 'unknown' };
        const name = 'Substitution';
        const on = this.analysis.onCourt(team.id, this.at);
        const off = out.filter(n => on.includes(n));
        const come = into.filter(n => !on.includes(n) && this.analysis.player(team.id, n));
        if (!off.length && !come.length) return { result: 'already', name };
        this.changeCourt(team.id, this.at, a => a.substitute(team.id, this.at, off, come));
        this.selected = { teamId: team.id, time: this.at };
        this.app.liveEvents.takeEvents();
        this.showAdded(by);
        return { result: 'added', name, team: team.name };
    }

    /** The first camera with a video being recorded at `at` (only this one, if given), or undefined. */
    recorded(only, at) {
        return [...this.app.recordingStartTimes.keys()].find(id => (!only || id === only) && this.videoAt(id, at));
    }

    /** The bars, types, teams and who is on the court, for a phone remote: of the video being recorded, or of the next one. */
    remoteSetup(only) {
        const at = Date.now();
        const cameraId = this.recorded(only, at);
        const a = cameraId ? Analysis.load(this.videoAt(cameraId, at).id) : new Analysis();
        return { ...a.setup(), lineups: a.lineups };
    }

    /** A phone added an event: take it in here too, or the next change here would drop it. */
    takeEvents() {
        if (!this.clipId) return;
        const saved = Analysis.load(this.clipId);
        // What did not change stays the same object: the Adjust dialog can work on it
        const take = (list, old) => list.map(item => old.find(o => JSON.stringify(o) === JSON.stringify(item)) || item);
        this.analysis.events = take(saved.events, this.analysis.events);
        this.analysis.lineups = take(saved.lineups, this.analysis.lineups);
        this.refresh();
    }

    /** What was added, with Undo. `by`: the phone remote. */
    showAdded(by = null) {
        const event = this.selectedEvent();
        const text = !event ? 'Substitution' : event.typeId === Analysis.END ? 'End of the phase' : this.analysis.type(event.typeId).name;
        const { videos, before } = this;
        const saved = Analysis.readAll();
        const after = videos.map(v => saved[v.id]);
        this.app.showToast(`Added: ${text}${by ? ` by ${by}` : ''}`, 6000, {
            label: 'Undo',
            run: () => videos.forEach((video, i) => this.undo(video, before[i], after[i]))
        });
    }

    /** Take back the step from `before` to `after`. What was added since then (e.g. by a phone) stays. */
    undo(video, before, after) {
        this.copyChanges(after, before || { events: [], lineups: [] }, video, 0);
        const { events, lineups } = Analysis.load(video.id);
        if (!before && !events.length && !lineups.length) this.save(video.id, null);
        this.app.liveEvents.takeEvents();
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
