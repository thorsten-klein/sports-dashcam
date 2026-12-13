/**
 * AnalysisAdjust - the "Adjust" dialog of the Studio: the begin and the end
 * of one scene, with its picture.
 *
 * The picture is a copy of the Studio's player, so there is only one video.
 * Nothing is changed before Save (then it is one step for Undo).
 */
class AnalysisAdjust {
    static MARGIN = 5; // s: at least this much is shown before and after the scene
    static DRAG_PX = 3; // less than this is a click on a handle, not a drag
    static WIDTH = 1920; // px: the picture is at most this wide

    constructor(ui) {
        this.ui = ui;
        const $ = (id) => document.getElementById(id);
        this.dialog = $('analysisAdjustDialog');
        this.title = $('analysisAdjustTitle');
        this.picture = $('analysisAdjustPicture');
        this.track = $('analysisAdjustTrack');
        this.hint = $('analysisAdjustHint');
        this.sliders = { begin: $('analysisAdjustBegin'), end: $('analysisAdjustEnd') };
        $('analysisAdjustClose').addEventListener('click', () => this.cancel());
        $('analysisAdjustCancel').addEventListener('click', () => this.cancel());
        $('analysisAdjustSave').addEventListener('click', () => this.save());
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.cancel(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isOpen) this.cancel(); });
        ['begin', 'end'].forEach(side => {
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
                this.set(side, this.before[side]);
                this.fitView();
            });
        });
    }

    get isOpen() { return this.dialog.classList.contains('active'); }
    get player() { return this.ui.editor.player; }

    open(eventId) {
        const { editor, analysis } = this.ui;
        const scene = analysis.scenes(this.player.duration, this.ui.defaults()).find(s => s.event.id === eventId);
        const phase = scene.group.kind === 'phase';
        this.eventId = eventId;
        this.back = this.player.time; // Cancel goes back there
        this.begin = phase ? scene.start : scene.from;
        this.end = phase ? scene.end : scene.to;
        this.before = { begin: this.begin, end: this.end };
        this.limits = analysis.sceneLimits(eventId, this.player.duration);
        this.mark = phase ? null : scene.start;
        this.title.textContent = `Adjust: ${this.ui.label(scene).title}`;
        this.hint.textContent = phase
            ? 'Phases follow each other: the phase before ends where this one begins, and the next one begins where it ends.'
            : `The mark itself stays at ${EditorUI.clock(scene.start)}.`;
        this.dialog.classList.add('active');
        editor.seek(this.begin); // also pauses
        this.fitView();
        this.draw();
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

    /** Move the begin or the end (as far as it may go) and show that picture. */
    set(side, time) {
        const { min, max } = this.limits[side];
        // The scene keeps a length
        const low = side === 'begin' ? min : Math.max(min, this.begin + Analysis.SAME_TIME);
        const high = side === 'end' ? max : Math.min(max, this.end - Analysis.SAME_TIME);
        this[side] = Math.max(low, Math.min(high, time));
        this.show(this[side]);
        this.render();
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
        ['begin', 'end'].forEach(side => {
            this.sliders[side].value = this[side];
            this.dialog.querySelector(`[data-side="${side}"] output`).textContent = EditorUI.clock(this[side]);
            this.dialog.querySelector(`[data-side="${side}"] [data-reset]`).disabled = this[side] === this.before[side];
        });
        this.track.style.setProperty('--begin', this.percent(this.begin));
        this.track.style.setProperty('--end', this.percent(this.end));
        this.track.style.setProperty('--mark', this.percent(this.mark ?? 0));
        this.track.classList.toggle('has-mark', this.mark !== null);
        document.getElementById('analysisAdjustLength').textContent = `Length: ${(this.end - this.begin).toFixed(1)} s`;
    }

    /** While it is open: copy the picture of the player. */
    draw() {
        if (!this.isOpen) return;
        const media = this.ui.editor.media();
        const width = media.videoWidth || media.naturalWidth;
        const height = media.videoHeight || media.naturalHeight;
        if (width && height) {
            const scale = Math.min(1, AnalysisAdjust.WIDTH / width);
            const size = [Math.round(width * scale), Math.round(height * scale)];
            if (this.picture.width !== size[0] || this.picture.height !== size[1]) [this.picture.width, this.picture.height] = size;
            this.picture.getContext('2d').drawImage(media, 0, 0, ...size);
        }
        this.track.style.setProperty('--now', this.percent(this.player.time));
        requestAnimationFrame(() => this.draw());
    }

    close() {
        this.dialog.classList.remove('active');
    }

    cancel() {
        this.close();
        this.ui.editor.seek(this.back);
    }

    save() {
        this.close();
        const { begin, end, before, eventId } = this;
        if (begin !== before.begin || end !== before.end) {
            this.ui.change(a => a.setScene(eventId, begin, end, this.player.duration));
        }
        this.ui.select({ eventId }, true);
    }
}
