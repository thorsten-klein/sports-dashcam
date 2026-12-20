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
        this.ui = ui;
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
        this.deleteBtn = $('analysisAdjustDelete');
        this.deleteBtn.addEventListener('click', () => this.deleteTag());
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
            this.dialog.querySelectorAll(`[data-side="${side}"] [data-step]`).forEach(button => button.addEventListener('click', () => {
                const { step } = button.dataset;
                this.set(side, this[side] + (step.endsWith('f') ? parseInt(step, 10) * this.player.frame : Number(step)));
                this.fitView();
            }));
            this.dialog.querySelector(`[data-side="${side}"] [data-reset]`).addEventListener('click', () => {
                this.reset(side);
                this.fitView();
            });
        });
    }

    get isOpen() { return this.dialog.classList.contains('active'); }
    /** The player the dialog works on: the Studio's, or another one (a tag in the live view). */
    get player() { return this.host.player; }

    /**
     * `item`: { eventId }, { teamId, time } or { drawing: time }, like AnalysisUI.selected.
     * Or { tag: { tag, time } } (see EditorUI.tagHere), with `host` for another player
     * (like EditorUI: player, media(), seek(), saveTag(), deleteTag()).
     */
    async open(item, host = this.ui.editor) {
        const { editor, analysis } = this.ui;
        this.host = host;
        const drawing = item.drawing !== undefined && editor.board.drawings.find(f => f.time === item.drawing);
        if (drawing && !(await editor.mayMove(drawing, { title: 'Adjust drawing', action: 'Changing its time', ok: 'Continue' }))) return;
        const { duration } = this.player;
        this.item = item;
        this.back = this.player.time; // Cancel goes back there
        this.pre = this.post = 0; // an event: the seconds before and after the mark
        let title;
        let hint;
        const scene = item.eventId && analysis.scenes(duration, this.ui.defaults()).find(s => s.event.id === item.eventId);
        if (scene) {
            title = this.ui.label(scene).title;
            this.kind = scene.group.kind === 'phase' ? 'phase' : 'moment';
        } else if (item.tag && !item.tag.own) {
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
            Object.assign(this, analysis.secondsAround(scene.event, this.ui.defaults()));
            this.mark = scene.start;
            hint = 'The scene moves along with the time of the event.';
        } else if (item.tag) {
            const { settings } = editor.app;
            this.point = item.tag.tag;
            this.mark = item.tag.time;
            if (this.kind === 'moment') {
                this.pre = this.point.preTagDuration ?? settings.preTagDuration;
                this.post = this.point.postTagDuration ?? settings.postTagDuration;
            }
            title = `Tag ${this.point.label || 'A'}`;
            hint = this.kind === 'moment'
                ? 'The scene moves along with the moment of the tag. Its clip stays as it is.'
                : 'Its clip stays as it is: the moment of the tag moves.';
            this.details = this.point.details;
            this.renderEvent();
        } else if (item.drawing !== undefined) {
            this.point = drawing;
            this.mark = item.drawing;
            title = 'Drawing';
            hint = 'Its shapes move along. It stays between the drawings before and after it.';
        } else if (item.voiceId) {
            this.point = editor.voices.items.find(v => v.id === item.voiceId);
            this.mark = this.point.time;
            title = `Voice ${editor.voices.items.indexOf(this.point) + 1}`;
            hint = 'The moment where the voice overlay starts.';
        } else {
            this.point = item.eventId ? analysis.event(item.eventId) : analysis.lineupAt(item.teamId, item.time);
            this.mark = this.point.time;
            title = item.eventId ? `End of ${analysis.groupOf(this.point).name}` : `Substitution · ${analysis.team(item.teamId).name}`;
            hint = item.eventId
                ? 'The phase before it ends here.'
                : 'It stays between the substitutions of this team before and after it.';
        }
        this.around();
        const { begin, end, mark, pre, post } = this;
        this.before = { begin, end, mark, pre, post };
        this.title.textContent = `Adjust: ${title}`;
        this.hint.textContent = hint;
        const sides = AnalysisAdjust.SIDES[this.kind];
        Object.entries(this.sliders).forEach(([side, slider]) => {
            slider.classList.toggle('hidden', !sides.includes(side));
            this.dialog.querySelector(`[data-side="${side}"]`).classList.toggle('hidden', !sides.includes(side));
        });
        document.getElementById('analysisAdjustLength').classList.toggle('hidden', this.kind === 'point');
        this.deleteBtn.classList.toggle('hidden', !item.tag);
        this.eventRow.classList.toggle('hidden', !item.tag);
        this.dialog.classList.add('active');
        host.seek(this.mark ?? this.begin); // also pauses
        this.fitView();
        this.draw();
    }

    /** Not a phase: the begin and the end are around the mark. */
    around() {
        if (this.kind === 'phase') return;
        this.begin = Math.max(0, this.mark - this.pre);
        this.end = Math.min(this.player.duration, this.mark + this.post);
    }

    /** How far each side can move now. */
    limits(side) {
        const { analysis } = this.ui;
        const { duration } = this.player;
        if (this.item.tag) {
            if (side === 'mark') return { min: 0, max: duration };
            return side === 'begin'
                ? { min: Math.max(0, this.mark - Analysis.MAX_SECONDS), max: this.mark }
                : { min: this.mark, max: Math.min(duration, this.mark + Analysis.MAX_SECONDS) };
        }
        if (this.item.drawing !== undefined) return this.ui.editor.board.drawingLimits(this.point, duration - this.player.frame); // the last picture
        if (this.item.voiceId) return { min: 0, max: duration };
        if (this.kind === 'point') return analysis.pointLimits(this.point, duration);
        if (side === 'mark') return { min: 0, max: duration };
        const limits = analysis.sceneLimits(this.item.eventId, duration, this.mark)[side];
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
        this.render();
    }

    /** Move the mark, the begin or the end (as far as it may go) and show that picture. */
    set(side, time) {
        const { min, max } = this.limits(side);
        this[side] = Math.max(min, Math.min(max, time));
        if (side === 'begin') this.pre = this.mark - this.begin;
        else if (side === 'end') this.post = this.end - this.mark;
        else this.around();
        this.show(this[side]);
        this.render();
    }

    /** Back to where it was. Begin and end of an event: as far from the mark as before. */
    reset(side) {
        if (this.kind !== 'moment' || side === 'mark') {
            this.set(side, this.before[side]);
            return;
        }
        const seconds = side === 'begin' ? 'pre' : 'post';
        this[seconds] = this.before[seconds];
        this.around();
        this.show(this[side]);
        this.render();
    }

    /** Is this side where it was when the dialog opened? */
    unchanged(side) {
        if (this.kind !== 'moment' || side === 'mark') return this[side] === this.before[side];
        return side === 'begin' ? this.pre === this.before.pre : this.post === this.before.post;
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

    /** While it is open: copy the picture of the player once the sought frame is ready. */
    draw() {
        if (!this.isOpen) return;
        const media = this.host.media();
        const width = media.videoWidth || media.naturalWidth;
        const height = media.videoHeight || media.naturalHeight;
        const time = this.player.time;
        const ready = !media.seeking && media.complete !== false;
        const frame = media.videoWidth ? time : media.src;
        if (width && height && ready && (this.player.playing || frame !== this.lastDrawn)) {
            this.lastDrawn = frame;
            const scale = Math.min(1, AnalysisAdjust.WIDTH / width);
            const size = [Math.round(width * scale), Math.round(height * scale)];
            if (this.picture.width !== size[0] || this.picture.height !== size[1]) [this.picture.width, this.picture.height] = size;
            this.picture.getContext('2d').drawImage(media, 0, 0, ...size);
        }
        this.track.style.setProperty('--now', this.percent(time));
        this.rafId = requestAnimationFrame(() => this.draw());
    }

    close() {
        cancelAnimationFrame(this.rafId);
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
        if (item.tag) {
            if (changed || this.details !== this.point.details) {
                const round = (n) => Math.round(n * 100) / 100;
                const change = { seconds: mark - this.before.mark, keepScene: this.kind === 'moment', details: this.details };
                if (this.kind === 'moment') {
                    if (this.pre !== this.before.pre) change.pre = round(this.pre);
                    if (this.post !== this.before.post) change.post = round(this.post);
                }
                this.host.saveTag(this.point, change);
            }
            return;
        }
        if (item.drawing !== undefined) {
            if (changed) this.ui.editor.board.moveDrawing(this.point, mark); // open() has asked
            this.ui.editor.openDrawing(this.point);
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

    /** A tag: delete it, after a question. */
    async deleteTag() {
        const tag = this.point;
        if (!(await Modal.confirm(`Delete tag ${tag.label || 'A'} and its clip?`, { ok: 'Delete', danger: true }))) return;
        this.close();
        await this.host.deleteTag(tag);
    }

    /** A tag: pick its event, team and players (TagDetails). Saved with Save. */
    async pickEvent() {
        const details = await this.ui.editor.app.tagDetails.open(this.point.label || 'A', { details: this.details, ok: 'OK' });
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
        const { mark, pre, post, before } = this;
        return { time: mark, ...(pre !== before.pre && { pre }), ...(post !== before.post && { post }) };
    }
}
