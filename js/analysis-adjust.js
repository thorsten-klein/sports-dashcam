/**
 * AnalysisAdjust - the "Adjust" dialog of the Studio, with the picture.
 * A phase: its begin and end. An event: its time (the mark), and the begin and
 * end of the scene around it. A drawing: its time. A change of players or the end of a phase: its time.
 *
 * The picture is a copy of the Studio's player, so there is only one video.
 * Nothing is changed before Save (then it is one step for Undo).
 */
class AnalysisAdjust {
    static MARGIN = 5; // s: at least this much is shown before and after the scene
    static DRAG_PX = 3; // less than this is a click on a handle, not a drag
    static SIDES = { phase: ['begin', 'end'], moment: ['mark', 'begin', 'end'], point: ['mark'] }; // what can be moved
    static WIDTH = 1920; // px: the picture is at most this wide

    constructor(ui) {
        this.studio = ui;
        this.ui = ui; // whose events: the Studio's, or `host.ui` (events of the live view)
        const $ = (id) => document.getElementById(id);
        this.dialog = $('analysisAdjustDialog');
        this.title = $('analysisAdjustTitle');
        this.picture = $('analysisAdjustPicture');
        this.track = $('analysisAdjustTrack');
        this.hint = $('analysisAdjustHint');
        this.sliders = { mark: $('analysisAdjustMark'), begin: $('analysisAdjustBegin'), end: $('analysisAdjustEnd') };
        $('analysisAdjustClose').addEventListener('click', () => this.cancel());
        $('analysisAdjustCancel').addEventListener('click', () => this.cancel());
        $('analysisAdjustSave').addEventListener('click', () => this.save());
        this.saveOpenBtn = $('analysisAdjustSaveOpen');
        this.saveOpenBtn.addEventListener('click', () => {
            this.ui.editor.app.openInMenu(this.point, this.saveOpenBtn, { open: (view) => this.saveAndOpen(view) });
        });
        this.deleteBtn = $('analysisAdjustDelete');
        this.deleteBtn.addEventListener('click', () => this.deleteItem());
        // A drawing: freeze and duration, saved with Save
        this.drawingRow = $('analysisAdjustDrawingRow');
        this.freezeInput = $('analysisAdjustFreeze');
        this.freezeInput.addEventListener('change', () => { this.freeze = this.freezeInput.checked; });
        this.durationOut = $('analysisAdjustDuration');
        this.drawingRow.querySelectorAll('[data-duration]').forEach(button => button.addEventListener('click', () => {
            this.duration = Math.min(60, Math.max(0.2, Math.round((this.duration + Number(button.dataset.duration)) * 100) / 100));
            this.durationOut.textContent = `${this.duration.toFixed(1)} s`;
        }));
        this.eventRow = $('analysisAdjustEventRow');
        this.eventBtn = $('analysisAdjustEvent');
        this.eventBtn.addEventListener('click', () => this.pickEvent());
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.cancel(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isOpen) this.cancel(); });
        Object.keys(this.sliders).forEach(side => {
            const slider = this.sliders[side];
            // Firefox moves a handle a bit on a click: that does not count
            let pressed = null; // x of the press, null: not pressed or dragged
            slider.addEventListener('pointerdown', (e) => { pressed = e.clientX; });
            slider.addEventListener('pointermove', (e) => {
                if (Math.abs(e.clientX - pressed) >= AnalysisAdjust.DRAG_PX) pressed = null;
            });
            slider.addEventListener('pointerup', () => { pressed = null; });
            slider.addEventListener('input', () => {
                if (pressed === null) this.set(side, Number(slider.value));
            });
            slider.addEventListener('change', () => this.fitView());
            // A click on a handle (or Tab to it): its picture
            ['pointerdown', 'focus'].forEach(name => slider.addEventListener(name, () => this.show(this[side])));
            const box = this.dialog.querySelector(`[data-side="${side}"]`);
            box.addEventListener('click', (e) => {
                if (!e.target.closest('button')) this.player.seek(this[side]);
            });
            box.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', () => {
                const { step } = button.dataset;
                this.set(side, this[side] + (step.endsWith('f') ? parseInt(step, 10) * this.player.frame : Number(step)), true);
                this.fitView();
            }));
            box.querySelector('[data-reset]').addEventListener('click', () => {
                this.reset(side);
                this.fitView();
            });
        });
    }

    get isOpen() { return this.dialog.classList.contains('active'); }
    /** The player the dialog works on: the Studio's, or another one (a scene in the live view). */
    get player() { return this.host.player; }

    /**
     * `item`: { eventId }, { teamId, time } or { drawing: time }, like AnalysisUI.selected.
     * Or { scene: { scene, time } } (a scene and its time in the video), with `host` for another player
     * (like EditorUI: player, media(), seek(), saveScene(), deleteScene(); and openIn(): "Open in ...").
     * `host.ui`: events of another analysis (see LiveEvents.adjustUi).
     */
    async open(item, host = this.ui.editor) {
        this.ui = host.ui || this.studio;
        const { editor, analysis } = this.ui;
        this.host = host;
        const drawing = item.drawing !== undefined && editor.board.drawings.find(f => f.time === item.drawing);
        if (drawing && !(await editor.mayMove(drawing, { title: 'Adjust drawing', action: 'Changing its time', ok: 'Continue' }))) return;
        const { duration } = this.player;
        this.item = item;
        this.back = this.player.time; // Cancel goes back there
        let title;
        let hint;
        const scene = item.eventId && analysis.scenes(duration, this.ui.defaults()).find(s => s.event.id === item.eventId);
        if (scene) {
            title = this.ui.label(scene).title;
            this.kind = scene.group.kind === 'phase' ? 'phase' : 'moment';
        } else if (item.scene && !item.scene.own) {
            this.kind = 'moment';
        } else {
            this.kind = 'point';
        }
        if (this.kind === 'phase') {
            this.begin = scene.start;
            this.end = scene.end;
            this.mark = null;
            hint = 'Phases follow each other: the phase before ends where this one begins, and the next one begins where it ends.';
        } else if (scene) {
            const { pre, post } = analysis.secondsAround(scene.event, this.ui.defaults());
            this.mark = scene.start;
            this.begin = Math.max(0, this.mark - pre);
            this.end = Math.min(duration, this.mark + post);
            hint = 'Drag Begin, Time or End independently.';
        } else if (item.scene) {
            const { settings } = editor.app;
            this.point = item.scene.scene;
            this.mark = item.scene.time;
            const pre = this.kind === 'moment' ? (this.point.preTagDuration ?? settings.preTagDuration) : 0;
            const post = this.kind === 'moment' ? (this.point.postTagDuration ?? settings.postTagDuration) : 0;
            this.begin = Math.max(0, this.mark - pre);
            this.end = Math.min(duration, this.mark + post);
            title = `Scene ${this.point.label || 'A'}`;
            hint = this.kind === 'moment'
                ? 'Drag Begin, Time or End independently. Its clip is updated on Save.'
                : 'Its clip stays as it is: the moment of the scene moves.';
            this.details = this.point.details;
            this.renderEvent();
        } else if (item.drawing !== undefined) {
            this.point = drawing;
            this.begin = this.end = this.mark = item.drawing;
            title = 'Drawing';
            hint = 'Its shapes move along. It stays between the drawings before and after it.';
            this.freeze = drawing.freeze !== false;
            this.duration = editor.board.drawingDuration(drawing);
            this.freezeInput.checked = this.freeze;
            this.freezeInput.disabled = Boolean(drawing.off);
            this.durationOut.textContent = `${this.duration.toFixed(1)} s`;
        } else if (item.voiceId) {
            this.point = editor.voices.items.find(v => v.id === item.voiceId);
            this.begin = this.end = this.mark = this.point.time;
            title = `Voice ${editor.voices.items.indexOf(this.point) + 1}`;
            hint = 'The moment where the voice overlay starts.';
        } else {
            this.point = item.eventId ? analysis.event(item.eventId) : analysis.lineupAt(item.teamId, item.time);
            this.begin = this.end = this.mark = this.point.time;
            title = item.eventId ? `End of ${analysis.groupOf(this.point).name}` : `Substitution · ${analysis.team(item.teamId).name}`;
            hint = item.eventId
                ? 'The phase before it ends here.'
                : 'It stays between the substitutions of this team before and after it.';
        }
        const { begin, end, mark } = this;
        this.before = { begin, end, mark };
        this.title.textContent = `Adjust: ${title}`;
        this.hint.textContent = hint;
        const sides = AnalysisAdjust.SIDES[this.kind];
        Object.entries(this.sliders).forEach(([side, slider]) => {
            slider.classList.toggle('hidden', !sides.includes(side));
            this.dialog.querySelector(`[data-side="${side}"]`).classList.toggle('hidden', !sides.includes(side));
        });
        document.getElementById('analysisAdjustLength').classList.toggle('hidden', this.kind === 'point');
        this.deleteBtn.classList.toggle('hidden', !item.scene && !drawing);
        this.drawingRow.classList.toggle('hidden', !drawing);
        this.saveOpenBtn.classList.toggle('hidden', !(item.scene && host.openIn));
        this.eventRow.classList.toggle('hidden', !item.scene);
        this.dialog.classList.add('active');
        host.seek(this.mark ?? this.begin); // also pauses
        this.fitView();
        this.draw();
    }

    /** How far each side can move now. For moments, Begin <= Time <= End and each handle moves independently. */
    limits(side) {
        const { analysis } = this.ui;
        const { duration } = this.player;
        if (this.kind === 'moment') {
            if (side === 'mark') return { min: this.begin, max: this.end };
            return side === 'begin'
                ? { min: Math.max(0, this.mark - Analysis.MAX_SECONDS), max: this.mark }
                : { min: this.mark, max: Math.min(duration, this.mark + Analysis.MAX_SECONDS) };
        }
        if (this.item.scene) return { min: 0, max: duration };
        if (this.item.drawing !== undefined) return this.ui.editor.board.drawingLimits(this.point, duration - this.player.frame); // the last picture
        if (this.item.voiceId) return { min: 0, max: duration };
        if (this.kind === 'point') return analysis.pointLimits(this.point, duration);
        const limits = analysis.sceneLimits(this.item.eventId, duration)[side];
        // The scene keeps a length
        return side === 'begin'
            ? { min: limits.min, max: Math.min(limits.max, this.end - Analysis.SAME_TIME) }
            : { min: Math.max(limits.min, this.begin + Analysis.SAME_TIME), max: limits.max };
    }

    /** The part of the video the sliders show: the scene and some room around it. */
    fitView() {
        const margin = Math.max(AnalysisAdjust.MARGIN, (this.end - this.begin) / 4);
        this.from = Math.max(0, this.begin - margin);
        this.to = Math.min(this.player.duration, this.end + margin);
        Object.values(this.sliders).forEach(slider => {
            slider.min = this.from;
            slider.max = this.to;
        });
        const { frames } = this.player; // a video's ScrubFrames; an MJPEG player has its frames there
        if (frames instanceof ScrubFrames) frames.dense(this.from, this.to); // many pictures of this part: a smooth drag
        this.render();
    }

    /** Move the mark, the begin or the end (as far as it may go) and show that picture. */
    set(side, time, exact = false) {
        const { min, max } = this.limits(side);
        this[side] = Math.max(min, Math.min(max, time));
        if (this.kind === 'point') this.begin = this.end = this.mark;
        if (exact) this.player.seek(this[side]);
        else this.show(this[side]);
        this.render();
    }

    /** Back to where this side was when the dialog opened. */
    reset(side) {
        this.set(side, this.before[side], true);
    }

    /** Is this side where it was when the dialog opened? */
    unchanged(side) {
        return this[side] === this.before[side];
    }

    /** Show the picture at `time`. */
    show(time) {
        if (this.player.preview) this.player.preview(time);
        else this.player.seek(time);
    }

    percent(time) {
        return `${Math.max(0, Math.min(100, ((time - this.from) / (this.to - this.from)) * 100))}%`;
    }

    render() {
        AnalysisAdjust.SIDES[this.kind].forEach(side => {
            this.sliders[side].value = this[side];
            this.dialog.querySelector(`[data-side="${side}"] output`).textContent = EditorUI.clock(this[side]);
            this.dialog.querySelector(`[data-side="${side}"] [data-reset]`).disabled = this.unchanged(side);
        });
        this.track.style.setProperty('--begin', this.percent(this.begin));
        this.track.style.setProperty('--end', this.percent(this.end));
        this.track.style.setProperty('--mark', this.percent(this.mark ?? 0));
        this.track.classList.toggle('has-mark', this.mark !== null);
        document.getElementById('analysisAdjustFrom').textContent = EditorUI.clock(this.from);
        document.getElementById('analysisAdjustTo').textContent = EditorUI.clock(this.to);
        document.getElementById('analysisAdjustLength').textContent = `Length: ${(this.end - this.begin).toFixed(1)} s.`;
    }

    /** While it is open: copy the picture of the player (or its instant scrub picture while dragging). */
    draw() {
        if (!this.isOpen) return;
        const pic = this.player.overlay && !this.player.overlay.hidden ? this.player.overlay : null;
        const media = pic || this.host.media();
        const width = media.videoWidth || media.naturalWidth || media.width;
        const height = media.videoHeight || media.naturalHeight || media.height;
        const time = this.player.time;
        const ready = Boolean(pic) || (!media.seeking && media.complete !== false);
        const frame = pic ? `pic:${this.player.shownPicture}` : (media.videoWidth ? media.currentTime : media.src);
        if (width && height && ready && (this.player.playing || frame !== this.lastDrawn)) {
            this.lastDrawn = frame;
            const scale = Math.min(1, AnalysisAdjust.WIDTH / width);
            const size = [Math.round(width * scale), Math.round(height * scale)];
            if (this.picture.width !== size[0] || this.picture.height !== size[1]) [this.picture.width, this.picture.height] = size;
            this.picture.getContext('2d').drawImage(media, 0, 0, ...size);
            if (this.item.drawing !== undefined) this.drawShapes(size);
        }
        this.track.style.setProperty('--now', this.percent(time));
        this.rafId = requestAnimationFrame(() => this.draw());
    }

    /** A drawing: its shapes on the picture, as at its own time (also while it moves). */
    drawShapes([w, h]) {
        const { board } = this.ui.editor;
        const time = this.item.drawing;
        const ctx = this.picture.getContext('2d');
        const view = board.view();
        board.visible(time).forEach(d => EditorDrawing.drawShape(ctx, EditorDrawing.placed(d, time), { x: 0, y: 0, w, h }, view));
    }

    close() {
        cancelAnimationFrame(this.rafId);
        const frames = this.host?.player?.frames;
        if (frames instanceof ScrubFrames) frames.dropDense();
        this.lastDrawn = null;
        this.dialog.classList.remove('active');
    }

    cancel() {
        this.close();
        this.host.seek(this.back);
    }

    save() {
        this.close();
        const { item, begin, end, mark } = this;
        const changed = !AnalysisAdjust.SIDES[this.kind].every(side => this.unchanged(side));
        if (item.scene) {
            if (changed || this.details !== this.point.details) {
                const round = (n) => Math.round(n * 100) / 100;
                const change = { seconds: mark - this.before.mark, keepScene: this.kind === 'moment', details: this.details };
                if (this.kind === 'moment' && changed) {
                    const pre = round(mark - begin);
                    const post = round(end - mark);
                    if (pre !== round(this.before.mark - this.before.begin)) change.pre = pre;
                    if (post !== round(this.before.end - this.before.mark)) change.post = post;
                    change.begin = begin;
                    change.end = end;
                }
                return this.host.saveScene(this.point, change); // a new clip: when it is cut
            }
            return null;
        }
        if (item.drawing !== undefined) {
            const { editor } = this.ui;
            const drawing = this.point;
            if (changed) editor.board.moveDrawing(drawing, mark); // open() has asked
            if (this.duration !== editor.board.drawingDuration(drawing)) editor.board.setDrawingDuration(drawing, this.duration);
            if (this.freeze !== (drawing.freeze !== false)) editor.setFreeze(drawing, this.freeze);
            editor.openDrawing(drawing);
            return;
        }
        if (item.voiceId) {
            if (changed) this.ui.editor.voices.setTime(this.point, mark);
            this.ui.openVoice(this.point);
            return;
        }
        if (changed) {
            this.ui.change(a => {
                if (this.kind === 'phase') a.setPhase(item.eventId, begin, end, this.player.duration);
                else if (item.teamId) a.moveLineup(a.lineupAt(item.teamId, item.time), mark);
                else a.updateEvent(item.eventId, this.patch());
            });
        }
        this.ui.select(item.teamId ? { teamId: item.teamId, time: mark } : item, true);
    }

    /** A scene: save, then open it in QuickDraw or the Studio (`view`), when its new clip is cut. */
    async saveAndOpen(view) {
        const scene = this.point;
        await this.save();
        await this.host.openIn(scene, view);
    }

    /** Delete the scene or drawing, after a question. */
    async deleteItem() {
        if (this.item.drawing !== undefined) {
            if (!(await Modal.confirm('Delete this drawing and its shapes?', { ok: 'Delete', danger: true }))) return;
            this.close();
            this.ui.editor.board.removeDrawing(this.point);
            return;
        }
        const scene = this.point;
        if (!(await Modal.confirm(`Delete scene ${scene.label || 'A'} and its clip?`, { ok: 'Delete', danger: true }))) return;
        this.close();
        await this.host.deleteScene(scene);
    }

    /** A scene: pick its event, team and players (SceneDetails). Saved with Save. */
    async pickEvent() {
        const details = await this.ui.editor.app.sceneDetails.open(this.point.label || 'A', { details: this.details, ok: 'OK' });
        if (!details) return;
        this.details = details;
        this.renderEvent();
    }

    /** "Goal · Team B · 2 players", or "None". */
    renderEvent() {
        const setup = new Analysis({});
        const { typeId, teamId, players = [] } = this.details || {};
        const parts = [setup.type(typeId)?.name, setup.team(teamId)?.name, players.length ? `${players.length} player${players.length > 1 ? 's' : ''}` : null];
        this.eventBtn.textContent = parts.filter(Boolean).join(' · ') || 'None';
    }

    /** What changed of an event (or the end of a phase). The seconds only if they were changed: else its type has them. */
    patch() {
        const { begin, end, mark, before } = this;
        const round = (n) => Math.round(n * 100) / 100;
        const pre = round(mark - begin);
        const post = round(end - mark);
        return {
            time: mark,
            ...(pre !== round(before.mark - before.begin) && { pre }),
            ...(post !== round(before.end - before.mark) && { post })
        };
    }
}
