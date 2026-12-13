/**
 * PitchField - where the real field is in the picture, and its real size.
 *
 * From the 4 field corners in the picture and the field size in meters we
 * get a homography: a mapping between the ground (meters) and the picture
 * (0 to 1). With it, circles and rectangles on the pitch get the true
 * perspective at every place: far away they are smaller and flatter.
 *
 * Corners: 1 → 2 is the length, 2 → 3 the width (ground (0,0), (L,0), (L,W), (0,W)).
 * Matrices are flat arrays of 9 numbers.
 *
 * Bows: a wide lens bends straight field lines. Each side i (corner i to
 * corner i+1) can bow: bows[i] is how far its middle moves in the picture.
 * The bend fades to 0 at the corners and toward the other sides.
 */
const PitchField = {
    DEFAULT_CORNERS: [[0.15, 0.35], [0.85, 0.35], [0.95, 0.9], [0.05, 0.9]],
    DEFAULT_SIZE: { length: 105, width: 68 },

    /** From a saved calibration { corners, length, width, bows }. null if it is no field. */
    create(calibration) {
        const { corners, length, width, bows } = calibration;
        const ground = [[0, 0], [length, 0], [length, width], [0, width]];
        const H = this.solve(ground, corners);
        const inverse = H && this.invert(H);
        if (!inverse) return null;
        // All corners must be in front of the camera (same side of the horizon)
        const signs = ground.map(([x, y]) => Math.sign(H[6] * x + H[7] * y + H[8]));
        if (new Set(signs).size !== 1) return null;
        const bent = bows && bows.some(([x, y]) => x || y);
        return { H, inverse, length, width, bows: bent ? bows : null };
    },

    /** Homography that maps the 4 `from` points onto the 4 `to` points, or null. */
    solve(from, to) {
        const A = [];
        from.forEach(([X, Y], i) => {
            const [x, y] = to[i];
            A.push([X, Y, 1, 0, 0, 0, -x * X, -x * Y, x]);
            A.push([0, 0, 0, X, Y, 1, -y * X, -y * Y, y]);
        });
        // Gaussian elimination with pivoting on the 8×9 system
        for (let col = 0; col < 8; col++) {
            let pivot = col;
            for (let row = col + 1; row < 8; row++) {
                if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
            }
            if (Math.abs(A[pivot][col]) < 1e-12) return null; // corners on one line
            [A[col], A[pivot]] = [A[pivot], A[col]];
            for (let row = 0; row < 8; row++) {
                if (row === col) continue;
                const f = A[row][col] / A[col][col];
                for (let k = col; k < 9; k++) A[row][k] -= f * A[col][k];
            }
        }
        const h = A.map((row, i) => row[8] / row[i]);
        return [...h, 1];
    },

    invert(M) {
        const [a, b, c, d, e, f, g, h, i] = M;
        const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
        if (Math.abs(det) < 1e-12) return null;
        return [
            (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
            (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
            (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det
        ];
    },

    apply(M, [x, y]) {
        const w = M[6] * x + M[7] * y + M[8];
        return [(M[0] * x + M[1] * y + M[2]) / w, (M[3] * x + M[4] * y + M[5]) / w];
    },

    /** How far the bows move this ground point in the picture. */
    bend(field, [x, y]) {
        const u = Math.min(1, Math.max(0, x / field.length));
        const v = Math.min(1, Math.max(0, y / field.width));
        const along = 4 * u * (1 - u); // 1 in the middle of a length side, 0 at its ends
        const across = 4 * v * (1 - v);
        const weights = [along * (1 - v), across * u, along * v, across * (1 - u)];
        return weights.reduce(([bx, by], w, i) => [bx + w * field.bows[i][0], by + w * field.bows[i][1]], [0, 0]);
    },

    toPicture(field, ground) {
        const [x, y] = this.apply(field.H, ground);
        if (!field.bows) return [x, y];
        const [bx, by] = this.bend(field, ground);
        return [x + bx, y + by];
    },

    /** Undo the bend step by step: it is small, so a few steps are exact enough. */
    toGround(field, point) {
        let ground = this.apply(field.inverse, point);
        if (!field.bows) return ground;
        for (let k = 0; k < 12; k++) {
            const [bx, by] = this.bend(field, ground);
            ground = this.apply(field.inverse, [point[0] - bx, point[1] - by]);
        }
        return ground;
    },

    /**
     * View angle at a place on the ground (degrees): how flat a small circle
     * there looks. 90° = round (from above). `aspect`: picture width / height.
     */
    viewAngle(field, ground, aspect) {
        const center = this.toPicture(field, ground);
        const radii = [];
        for (let k = 0; k < 36; k++) {
            const t = (k / 36) * Math.PI * 2;
            const p = this.toPicture(field, [ground[0] + Math.cos(t), ground[1] + Math.sin(t)]);
            radii.push(Math.hypot((p[0] - center[0]) * aspect, p[1] - center[1]));
        }
        const ratio = Math.min(...radii) / Math.max(...radii);
        return (Math.asin(Math.min(1, ratio)) * 180) / Math.PI;
    }
};

/**
 * EditorFieldDialog - place the field on a picture: pick the field type,
 * drag the corners, bow the sides, and set its real size.
 *
 * It fills the whole screen. The picture sits in the middle with a black
 * frame around it, so corners can lie outside the picture. Zoom: − / +.
 * While dragging a point, a loupe shows the picture under it, bigger.
 *
 * Used for the Editor, a camera (on its live picture) and each video.
 */
class EditorFieldDialog {
    static HANDLE = 14; // px on screen: how close a click must be to a point
    static HANDLE_TOUCH = 26; // px: the same for a finger or pen
    static PRESETS = {
        soccer: { length: 105, width: 68, circle: 9.15 },
        indoor: { length: 40, width: 20, circle: 3 }
    };
    static PAD = { left: 0.3, right: 0.3, top: 0.25, bottom: 0.5 }; // space around it, in video sizes
    static ZOOM = { min: 0.4, max: 2.4, step: 0.2 };
    static LOUPE = { radius: 52, zoom: 2.5 };
    static NO_BOWS = [[0, 0], [0, 0], [0, 0], [0, 0]];

    constructor(app) {
        this.app = app;
        this.type = 'none'; // 'none', a PRESETS key, or 'custom'
        this.corners = null;
        this.bows = null;
        this.dragging = -1; // 0..3: corner, 4..7: middle of side (dragging - 4)
        this.zoom = 1;
    }

    init() {
        this.dialog = document.getElementById('editorFieldDialog');
        this.canvas = document.getElementById('editorFieldCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.typeButtons = this.dialog.querySelectorAll('.choice-btn');
        this.setup = document.getElementById('fieldSetup'); // size: only with a field
        this.hint = document.getElementById('fieldHint');
        this.lengthInput = document.getElementById('fieldLength');
        this.widthInput = document.getElementById('fieldWidth');
        this.info = document.getElementById('fieldInfo');
        this.zoomLabel = document.getElementById('fieldZoomLevel');
        this.moveBtn = document.getElementById('fieldZoomMove');
        this.pan = { x: 0, y: 0 };
        this.panMode = false;
        this.panning = null;

        this.title = document.getElementById('editorFieldTitle');
        this.stage = document.getElementById('fieldStage');
        document.getElementById('closeEditorField').addEventListener('click', () => this.close());
        document.getElementById('cancelEditorField').addEventListener('click', () => this.close());
        document.getElementById('saveEditorField').addEventListener('click', () => this.save());
        this.typeButtons.forEach(button => button.addEventListener('click', () => {
            if (button.dataset.type === this.type) return;
            this.remember();
            this.setType(button.dataset.type);
        }));
        this.resetBtn = document.getElementById('fieldReset');
        this.undoBtn = document.getElementById('fieldUndo');
        this.redoBtn = document.getElementById('fieldRedo');
        this.resetBtn.addEventListener('click', () => this.reset());
        this.undoBtn.addEventListener('click', () => this.undo());
        this.redoBtn.addEventListener('click', () => this.redo());
        const { step } = EditorFieldDialog.ZOOM;
        document.getElementById('fieldZoomIn').addEventListener('click', () => this.setZoom(this.zoom + step));
        document.getElementById('fieldZoomOut').addEventListener('click', () => this.setZoom(this.zoom - step));
        document.getElementById('fieldZoomReset').addEventListener('click', () => this.setZoom(1));
        this.moveBtn.addEventListener('click', () => this.setPanMode(!this.panMode));
        for (const input of [this.lengthInput, this.widthInput]) {
            input.addEventListener('input', () => this.onSizeInput());
            // Typing a size is one step for Undo
            input.addEventListener('focus', () => { this.before = this.snapshot(); });
            input.addEventListener('change', () => this.rememberChange());
        }

        this.canvas.addEventListener('pointerdown', (e) => this.start(e));
        this.canvas.addEventListener('pointermove', (e) => this.move(e));
        this.canvas.addEventListener('pointerup', () => this.stop());
        this.canvas.addEventListener('pointercancel', () => this.stop());
        window.addEventListener('resize', () => { if (this.resolve) this.fit(); });
    }

    /** "Soccer (105 × 68 m)", "Custom (50 × 30 m)" or "None". */
    static describe(calibration) {
        if (!calibration) return 'None';
        const type = EditorFieldDialog.typeOf(calibration.length, calibration.width);
        const name = type === 'custom' ? 'Custom' : type[0].toUpperCase() + type.slice(1);
        return `${name} (${calibration.length} × ${calibration.width} m)`;
    }

    /** Draw a picture (video, image, canvas) into `canvas`, up to 1280 px wide. */
    static drawStill(source, canvas) {
        const width = source.videoWidth || source.naturalWidth || source.width || 16;
        const height = source.videoHeight || source.naturalHeight || source.height || 9;
        const scale = Math.min(1, 1280 / width);
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    }

    /** The preset with this size, or 'custom'. */
    static typeOf(length, width) {
        const found = Object.entries(EditorFieldDialog.PRESETS).find(([, p]) => p.length === length && p.width === width);
        return found ? found[0] : 'custom';
    }

    /**
     * Place the field. `draw(canvas)` draws the picture into the canvas and
     * sets its size. `live`: draw it again on each screen frame.
     * Resolves with the new field, null (no field), or undefined (cancelled).
     */
    edit({ calibration = null, draw, live = false, title = 'Field' }) {
        this.finish(undefined);
        this.corners = (calibration ? calibration.corners : PitchField.DEFAULT_CORNERS).map(p => [...p]);
        this.bows = (calibration && calibration.bows ? calibration.bows : EditorFieldDialog.NO_BOWS).map(b => [...b]);
        const size = calibration || PitchField.DEFAULT_SIZE;
        this.lengthInput.value = size.length;
        this.widthInput.value = size.width;
        this.title.textContent = title;

        this.frame = document.createElement('canvas');
        // No picture yet (a camera still connecting): black, 16:9
        this.frame.width = 1280;
        this.frame.height = 720;
        this.draw = draw;
        draw(this.frame);
        this.aspect = this.frame.width / this.frame.height;

        this.zoom = 1;
        this.pan = { x: 0, y: 0 };
        this.panning = null;
        this.setPanMode(false);
        this.dragging = -1;
        this.undoStack = [];
        this.redoStack = [];
        this.dialog.classList.add('active');
        const done = new Promise(resolve => { this.resolve = resolve; });
        this.setType(calibration ? EditorFieldDialog.typeOf(calibration.length, calibration.width) : 'none', { keepSize: true });
        if (live) this.animate();
        return done;
    }

    /** Live picture: draw it again on each screen frame. */
    animate() {
        this.frameRequest = requestAnimationFrame(() => {
            if (!this.resolve) return;
            this.draw(this.frame);
            // The picture came, or its size changed: fit again
            const aspect = this.frame.width / this.frame.height;
            if (aspect !== this.aspect) {
                this.aspect = aspect;
                this.fit();
            }
            this.render();
            this.animate();
        });
    }

    /**
     * Size the canvas to the free space of the screen. The picture keeps
     * its shape; the black frame around it is room for corners outside.
     */
    fit() {
        const pad = EditorFieldDialog.PAD;
        const across = 1 + pad.left + pad.right;
        const down = 1 + pad.top + pad.bottom;
        const box = this.stage.getBoundingClientRect();
        const room = { w: Math.max(200, box.width), h: Math.max(150, box.height) };
        // Width of the picture that fits both ways
        const w = Math.min(room.w / across, (room.h / down) * this.aspect);
        this.video = { w: Math.round(w), h: Math.round(w / this.aspect) };
        this.video.x = Math.round(this.video.w * pad.left);
        this.video.y = Math.round(this.video.h * pad.top);
        this.canvas.width = Math.round(this.video.w * across);
        this.canvas.height = Math.round(this.video.h * down);
        this.canvas.style.width = `${this.canvas.width}px`;
        this.canvas.style.height = `${this.canvas.height}px`;
        this.render();
    }

    close() {
        this.finish(undefined);
    }

    /** Close and answer edit(). */
    finish(result) {
        this.dialog.classList.remove('active');
        this.dragging = -1;
        this.panning = null;
        this.setPanMode(false);
        cancelAnimationFrame(this.frameRequest);
        if (this.frame) {
            this.frame.width = 0;
            this.frame.height = 0;
            this.frame = null;
        }
        this._fieldBow = null;
        this._fieldStraight = null;
        const resolve = this.resolve;
        this.resolve = null;
        if (resolve) resolve(result);
    }

    /** Pick the field type. A preset fills in its size. */
    setType(type, { keepSize = false } = {}) {
        this.type = type;
        this.typeButtons.forEach(button => button.classList.toggle('active', button.dataset.type === type));
        const preset = EditorFieldDialog.PRESETS[type];
        if (preset && !keepSize) {
            this.lengthInput.value = preset.length;
            this.widthInput.value = preset.width;
        }
        // None: only the picture
        this.setup.classList.toggle('hidden', type === 'none');
        this.hint.classList.toggle('hidden', type === 'none');
        this.resetBtn.classList.toggle('hidden', type === 'none');
        this.updateHistory();
        this.fit();
        this.setZoom(this.zoom);
    }

    /** A typed size picks its preset, or Custom. */
    onSizeInput() {
        const { length, width } = this.size();
        this.setType(EditorFieldDialog.typeOf(length, width), { keepSize: true });
    }

    setZoom(value) {
        const { min, max } = EditorFieldDialog.ZOOM;
        this.zoom = Math.min(max, Math.max(min, Math.round(value * 10) / 10));
        this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
        if (this.zoom <= 1) {
            this.pan = { x: 0, y: 0 };
            this.setPanMode(false);
        } else {
            this.clampPan();
        }
        this.moveBtn.disabled = this.zoom <= 1;
        this.render();
    }

    /** Toggle pan/move mode for dragging the zoomed view. */
    setPanMode(on) {
        this.panMode = Boolean(on && this.zoom > 1);
        this.moveBtn.classList.toggle('active', this.panMode);
        this.moveBtn.setAttribute('aria-pressed', String(this.panMode));
        this.canvas.classList.toggle('pan-mode', this.panMode);
        if (!this.panMode) {
            this.panning = null;
            this.canvas.classList.remove('grabbing');
        }
    }

    /** Keep pan offset within the zoomed canvas bounds. */
    clampPan() {
        const maxX = Math.max(0, (this.canvas.width * (this.zoom - 1)) / 2);
        const maxY = Math.max(0, (this.canvas.height * (this.zoom - 1)) / 2);
        this.pan.x = Math.min(maxX, Math.max(-maxX, this.pan.x));
        this.pan.y = Math.min(maxY, Math.max(-maxY, this.pan.y));
    }

    size() {
        return { length: Number(this.lengthInput.value), width: Number(this.widthInput.value) };
    }

    /** Radius of the center circle (m) of a preset field. */
    centerCircleRadius() {
        return EditorFieldDialog.PRESETS[this.type].circle;
    }

    /** Grid step (m) of a custom field: 1, 2, 5, 10, 20, ... so the longer side has at most 12 cells. */
    static gridStep(length, width) {
        const longest = Math.max(length, width);
        const steps = [1, 2, 5];
        let step = 1;
        for (let k = 1; longest / step > 12; k++) step = steps[k % 3] * 10 ** Math.floor(k / 3);
        return step;
    }

    /** The field from the corners, bows and size, or null. `bows` false: straight sides. */
    field({ bows = true } = {}) {
        if (this.type === 'none') return null;
        const { length, width } = this.size();
        if (!(length > 0 && length <= 500 && width > 0 && width <= 500)) return null;
        const key = `${this.type}|${length}|${width}|${this.corners}|${bows ? this.bows : ''}`;
        const slot = bows ? '_fieldBow' : '_fieldStraight';
        if (this[slot] && this[slot].key === key) return this[slot].value;
        const value = PitchField.create({ corners: this.corners, bows: bows ? this.bows : null, length, width });
        this[slot] = { key, value };
        return value;
    }

    save() {
        if (this.type === 'none') {
            this.finish(null);
            return;
        }
        if (!this.field()) {
            this.info.textContent = 'Not saved: the corners or the size do not make a field.';
            this.info.classList.add('form-warning');
            return;
        }
        this.finish({ corners: this.corners, bows: this.bows, ...this.size() });
    }

    // ── Points ──────────────────────────────────────────────────────────────

    /** Picture point (0..1 of the video) to canvas px, without zoom. */
    toCanvas([x, y]) {
        return [this.video.x + x * this.video.w, this.video.y + y * this.video.h];
    }

    /** Canvas px without zoom to canvas px with zoom and pan (around the middle). */
    zoomed([x, y]) {
        const cx = this.canvas.width / 2;
        const cy = this.canvas.height / 2;
        return [cx + (x - cx) * this.zoom + this.pan.x, cy + (y - cy) * this.zoom + this.pan.y];
    }

    /** Pointer in canvas px with zoom. */
    pointerCanvas(e) {
        const box = this.canvas.getBoundingClientRect();
        return [(e.clientX - box.left) * (this.canvas.width / box.width), (e.clientY - box.top) * (this.canvas.height / box.height)];
    }

    /** Pointer as a picture point (0..1 of the video, can be outside). */
    pointer(e) {
        const [zx, zy] = this.pointerCanvas(e);
        const cx = this.canvas.width / 2;
        const cy = this.canvas.height / 2;
        const x = cx + (zx - cx - this.pan.x) / this.zoom;
        const y = cy + (zy - cy - this.pan.y) / this.zoom;
        return [(x - this.video.x) / this.video.w, (y - this.video.y) / this.video.h];
    }

    /** Middle of side i (corner i to corner i+1) without its bow. */
    straightMiddle(i) {
        const field = this.field({ bows: false });
        if (field) {
            const { length, width } = this.size();
            const middles = [[length / 2, 0], [length, width / 2], [length / 2, width], [0, width / 2]];
            return PitchField.toPicture(field, middles[i]);
        }
        const [a, b] = [this.corners[i], this.corners[(i + 1) % 4]];
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }

    /** The handle that bows side i. */
    middle(i) {
        const [x, y] = this.straightMiddle(i);
        return [x + this.bows[i][0], y + this.bows[i][1]];
    }

    /** All 8 handles: 4 corners, then the 4 side middles. */
    handles() {
        return [...this.corners, ...[0, 1, 2, 3].map(i => this.middle(i))];
    }

    start(e) {
        if (this.panMode && this.zoom > 1) {
            const at = this.pointerCanvas(e);
            this.panning = { startX: at[0], startY: at[1], panX: this.pan.x, panY: this.pan.y };
            this.canvas.classList.add('grabbing');
            this.canvas.setPointerCapture(e.pointerId);
            return;
        }
        if (this.type === 'none') return;
        const at = this.pointerCanvas(e);
        const box = this.canvas.getBoundingClientRect();
        let best = -1;
        const handle = e.pointerType === 'mouse' ? EditorFieldDialog.HANDLE : EditorFieldDialog.HANDLE_TOUCH;
        let bestDistance = handle * (this.canvas.width / box.width);
        this.handles().forEach((p, i) => {
            const [x, y] = this.zoomed(this.toCanvas(p));
            const distance = Math.hypot(x - at[0], y - at[1]);
            if (distance <= bestDistance) {
                best = i;
                bestDistance = distance;
            }
        });
        this.dragging = best;
        this.before = this.snapshot(); // Undo: how it was before the drag
        if (best >= 0) this.canvas.setPointerCapture(e.pointerId);
        this.render();
    }

    move(e) {
        if (this.panning) {
            const at = this.pointerCanvas(e);
            this.pan.x = this.panning.panX + (at[0] - this.panning.startX);
            this.pan.y = this.panning.panY + (at[1] - this.panning.startY);
            this.clampPan();
            this.render();
            return;
        }
        if (this.dragging < 0) return;
        const pad = EditorFieldDialog.PAD;
        const [x, y] = this.pointer(e);
        const point = [Math.min(1 + pad.right, Math.max(-pad.left, x)), Math.min(1 + pad.bottom, Math.max(-pad.top, y))];
        if (this.dragging < 4) {
            this.corners[this.dragging] = point;
        } else {
            const i = this.dragging - 4;
            const [sx, sy] = this.straightMiddle(i);
            this.bows[i] = [point[0] - sx, point[1] - sy];
        }
        this.render();
    }

    stop() {
        if (this.panning) {
            this.panning = null;
            this.canvas.classList.remove('grabbing');
            return;
        }
        if (this.dragging >= 0) this.rememberChange();
        this.dragging = -1;
        this.render();
    }

    // ── Undo, redo, reset ───────────────────────────────────────────────────

    /** The whole state: type, size, corners and bows. */
    snapshot() {
        return JSON.stringify({ type: this.type, corners: this.corners, bows: this.bows, length: this.lengthInput.value, width: this.widthInput.value });
    }

    restore(state) {
        const { type, corners, bows, length, width } = JSON.parse(state);
        this.corners = corners;
        this.bows = bows;
        this.lengthInput.value = length;
        this.widthInput.value = width;
        this.setType(type, { keepSize: true });
    }

    /** Keep the state now, before a change. */
    remember(state = this.snapshot()) {
        this.undoStack.push(state);
        this.redoStack = [];
        this.updateHistory();
    }

    /** A drag or typed size ended: keep the state before it, if it changed. */
    rememberChange() {
        if (this.before && this.before !== this.snapshot()) this.remember(this.before);
        this.before = null;
    }

    undo() {
        if (!this.undoStack.length) return;
        this.redoStack.push(this.snapshot());
        this.restore(this.undoStack.pop());
        this.updateHistory();
    }

    redo() {
        if (!this.redoStack.length) return;
        this.undoStack.push(this.snapshot());
        this.restore(this.redoStack.pop());
        this.updateHistory();
    }

    /** Corners and sides back to the start; type and size stay. */
    reset() {
        this.remember();
        this.corners = PitchField.DEFAULT_CORNERS.map(p => [...p]);
        this.bows = EditorFieldDialog.NO_BOWS.map(b => [...b]);
        this.setZoom(1);
    }

    updateHistory() {
        this.undoBtn.disabled = this.undoStack.length === 0;
        this.redoBtn.disabled = this.redoStack.length === 0;
    }

    // ── Drawing ─────────────────────────────────────────────────────────────

    /** Ground line from a to b as canvas points (bent by the bows). */
    groundLine(field, a, b, steps = 24) {
        return Array.from({ length: steps + 1 }, (_, k) => {
            const t = k / steps;
            return this.toCanvas(PitchField.toPicture(field, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
        });
    }

    render() {
        if (!this.frame || !this.video) return;
        const ctx = this.ctx;
        const { x, y, w, h } = this.video;
        ctx.fillStyle = '#000000'; // the black frame around the picture
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        ctx.save();
        const [ox, oy] = this.zoomed([0, 0]);
        ctx.setTransform(this.zoom, 0, 0, this.zoom, ox, oy);
        ctx.drawImage(this.frame, x, y, w, h);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 1.5 / this.zoom;
        ctx.strokeRect(x, y, w, h);
        if (this.type !== 'none') this.drawField(ctx);
        ctx.restore();

        if (this.dragging >= 0) this.drawLoupe(ctx, this.handles()[this.dragging]);
        this.showInfo();
    }

    /** Field outline, halfway line, center circle and the handles. */
    drawField(ctx) {
        const field = this.field();
        const color = field ? '#FFEB3B' : '#F44336';
        const px = 1 / this.zoom; // 1 screen px in canvas units
        ctx.lineWidth = 2 * px;
        ctx.strokeStyle = color;
        ctx.fillStyle = 'rgba(255, 235, 59, 0.12)';
        ctx.beginPath();
        if (field) {
            const { length, width } = this.size();
            const ground = [[0, 0], [length, 0], [length, width], [0, width]];
            ground.forEach((g, i) => this.groundLine(field, g, ground[(i + 1) % 4]).forEach(([cx, cy]) => ctx.lineTo(cx, cy)));
        } else {
            this.corners.map(p => this.toCanvas(p)).forEach(([cx, cy]) => ctx.lineTo(cx, cy));
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (field && this.type === 'custom') {
            // A grid of square cells, to check the fit
            const { length, width } = this.size();
            const step = EditorFieldDialog.gridStep(length, width);
            const line = (a, b) => this.groundLine(field, a, b).forEach(([cx, cy], k) => (k ? ctx.lineTo(cx, cy) : ctx.moveTo(cx, cy)));
            ctx.beginPath();
            for (let x = step; x < length - 1e-6; x += step) line([x, 0], [x, width]);
            for (let y = step; y < width - 1e-6; y += step) line([0, y], [length, y]);
            ctx.stroke();
        } else if (field) {
            // Halfway line and center circle, to check the fit
            const { length, width } = this.size();
            const radius = this.centerCircleRadius();
            ctx.beginPath();
            this.groundLine(field, [length / 2, 0], [length / 2, width]).forEach(([cx, cy], k) => (k ? ctx.lineTo(cx, cy) : ctx.moveTo(cx, cy)));
            for (let k = 0; k <= 48; k++) {
                const t = (k / 48) * Math.PI * 2;
                const [cx, cy] = this.toCanvas(PitchField.toPicture(field, [length / 2 + radius * Math.cos(t), width / 2 + radius * Math.sin(t)]));
                k === 0 ? ctx.moveTo(cx, cy) : ctx.lineTo(cx, cy);
            }
            ctx.stroke();
        }

        this.handles().forEach((p, i) => {
            const [cx, cy] = this.toCanvas(p);
            const corner = i < 4;
            ctx.beginPath();
            ctx.arc(cx, cy, (corner ? 10 : 7) * px, 0, Math.PI * 2);
            ctx.fillStyle = corner ? '#0ea5e9' : '#ffffff';
            ctx.fill();
            ctx.strokeStyle = corner ? '#ffffff' : color;
            ctx.lineWidth = 2 * px;
            ctx.stroke();
            if (corner) {
                ctx.fillStyle = '#ffffff';
                ctx.font = `600 ${12 * px}px Inter, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(i + 1), cx, cy);
            }
        });
    }

    /** A round loupe near the dragged point: the picture under it, bigger, with a cross. */
    drawLoupe(ctx, point) {
        const { radius, zoom } = EditorFieldDialog.LOUPE;
        const [hx, hy] = this.toCanvas(point);
        const [sx, sy] = this.zoomed([hx, hy]);
        // Above the point, or below if there is no room
        const lx = Math.min(this.canvas.width - radius - 6, Math.max(radius + 6, sx));
        const ly = sy - 80 - radius > 0 ? sy - 80 : sy + 80;
        const scale = zoom * this.zoom;

        ctx.save();
        ctx.beginPath();
        ctx.arc(lx, ly, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#0b0f19';
        ctx.fill();
        ctx.clip();
        ctx.setTransform(scale, 0, 0, scale, lx - hx * scale, ly - hy * scale);
        ctx.drawImage(this.frame, this.video.x, this.video.y, this.video.w, this.video.h);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.strokeStyle = '#FFEB3B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(([dx, dy]) => {
            ctx.moveTo(lx + dx * 4, ly + dy * 4);
            ctx.lineTo(lx + dx * 16, ly + dy * 16);
        });
        ctx.stroke();
        ctx.restore();

        ctx.beginPath();
        ctx.arc(lx, ly, radius, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
    }

    showInfo() {
        const field = this.field();
        this.info.classList.toggle('form-warning', !field && this.type !== 'none');
        if (this.type === 'none') {
            this.info.textContent = 'No field. Pick a field type to place one.';
        } else if (field) {
            const { length, width } = this.size();
            const angle = PitchField.viewAngle(field, [length / 2, width / 2], this.aspect);
            this.info.textContent = `View angle at the center of the field: ${Math.round(angle)}°. Far away circles look flatter.`;
        } else {
            this.info.textContent = 'The corners or the size do not make a field.';
        }
    }
}
