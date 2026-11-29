/**
 * EditorDrawing - freeze moments and drawings in the Editor,
 * like in match analysis.
 *
 * Freeze moment: the video stops there for some seconds. The drawings
 * of that moment show while it stands still.
 *
 * Tools (key): select (Space), pen (D), text (T), arrow (A), line (L),
 * rectangle (R), circle (C). Select is the default tool.
 *
 * Circles and rectangles lie on the pitch. They are made on the ground
 * (in meters) and then shown in the picture with perspective:
 * - with a field (Editor settings, see PitchField): that field's perspective
 * - without: a default camera on the middle line of the field, looking
 *   down by the view angle (Settings → Editor), see EditorDrawing.defaultField.
 * They also move and resize on the ground, so their real size stays.
 *
 * Saved per video: { freezes: [{ time, duration }], drawings: [...] }.
 * Points are stored from 0 to 1 of the picture, so they fit any size.
 */
class EditorDrawing {
    static STORAGE_KEY = 'sportsDashcam_editor';
    static COLORS = ['#FFEB3B', '#F44336', '#FFFFFF', '#2196F3'];
    static SAME_MOMENT = 0.05; // seconds: closer than this is the same moment
    static TOOL_KEYS = { ' ': 'select', d: 'pen', t: 'text', a: 'arrow', l: 'line', r: 'rect', c: 'circle' };
    static HIT = 8; // px: how close a click must be to a line

    constructor(editor) {
        this.editor = editor;
        this.tool = 'select';
        this.color = EditorDrawing.COLORS[0];
        this.current = null; // drawing in progress
        this.selected = null; // drawing picked with the select tool
        this.dragging = null; // { from, points } while moving the selected drawing
        this.clipId = null;
        this.calibration = null; // { corners, length, width } of the field, or null
        this.field = null; // PitchField made from the calibration
        this.drawings = [];
        this.freezes = [];
        this.undoStack = []; // earlier states, for Ctrl+Z
        this.redoStack = []; // undone states, for Ctrl+Y
        this.changing = false;
        this.onChange = () => {};
    }

    init() {
        this.canvas = document.getElementById('editorCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.textInput = document.getElementById('editorTextInput');
        this.sizeControls = document.getElementById('editorSizeControls');
        this.sizeControls.querySelectorAll('button').forEach(button => {
            button.addEventListener('click', () => this.resizeSelected(Number(button.dataset.scale)));
        });

        document.querySelectorAll('#editorTools [data-tool]').forEach(button => {
            button.addEventListener('click', () => this.setTool(button.dataset.tool));
        });
        const colors = document.getElementById('editorColors');
        EditorDrawing.COLORS.forEach(color => {
            const swatch = document.createElement('button');
            swatch.className = 'editor-color' + (color === this.color ? ' active' : '');
            swatch.style.backgroundColor = color;
            swatch.dataset.color = color;
            swatch.title = 'Color';
            swatch.addEventListener('click', () => this.setColor(color));
            colors.appendChild(swatch);
        });
        document.getElementById('editorUndo').addEventListener('click', () => this.undo());
        document.getElementById('editorRedo').addEventListener('click', () => this.redo());
        document.getElementById('editorClear').addEventListener('click', () => this.clear());

        this.canvas.addEventListener('pointerdown', (e) => this.start(e));
        this.canvas.addEventListener('pointermove', (e) => this.move(e));
        this.canvas.addEventListener('pointerup', () => this.end());
        this.canvas.addEventListener('pointercancel', () => this.end());
        this.textInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') this.commitText();
            if (e.key === 'Escape') this.cancelText();
        });
        this.textInput.addEventListener('blur', () => this.commitText());
        new ResizeObserver(() => this.render()).observe(this.canvas.parentElement);
        this.setTool('select');
    }

    // ── Settings and storage ────────────────────────────────────────────────

    settings() {
        const s = this.editor.app.settings;
        return { angle: s.editorViewAngle, freeze: s.editorFreezeSeconds, width: s.editorLineWidth };
    }

    readAll() {
        try {
            return JSON.parse(localStorage.getItem(EditorDrawing.STORAGE_KEY)) || {};
        } catch (error) {
            return {};
        }
    }

    /** Show the freezes and drawings of this video (null: no video). */
    load(clipId) {
        this.clipId = clipId;
        const saved = (clipId && this.readAll()[clipId]) || {};
        this.drawings = saved.drawings || [];
        this.freezes = saved.freezes || [];
        this.calibration = saved.calibration || null;
        this.field = this.calibration ? PitchField.create(this.calibration) : null;
        this.current = null;
        this.selected = null;
        this.undoStack = [];
        this.redoStack = [];
        this.render();
        this.onChange();
    }

    save() {
        const all = this.readAll();
        if (this.drawings.length || this.freezes.length || this.calibration) {
            all[this.clipId] = { freezes: this.freezes, drawings: this.drawings, calibration: this.calibration };
        } else {
            delete all[this.clipId];
        }
        try {
            localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(all));
        } catch (error) {
            console.warn('Could not save editor data:', error);
        }
        this.onChange();
    }

    /** Set or remove (null) the field of this video. */
    setCalibration(calibration) {
        this.calibration = calibration;
        this.field = calibration ? PitchField.create(calibration) : null;
        this.save();
        this.render();
    }

    /** How shapes on the pitch look: the field if there is one, else the default camera. */
    view() {
        const angle = this.settings().angle;
        if (this.field) return { angle, field: this.field };
        const r = this.pictureRect();
        return { angle, field: EditorDrawing.defaultField(angle, r.w && r.h ? r.w / r.h : 16 / 9) };
    }

    /** Circles and rectangles live on the ground. */
    static onGround(d) {
        return d.tool === 'circle' || d.tool === 'rect';
    }

    // ── Undo / redo ─────────────────────────────────────────────────────────

    snapshot() {
        return JSON.stringify({ freezes: this.freezes, drawings: this.drawings });
    }

    restore(state) {
        const { freezes, drawings } = JSON.parse(state);
        this.freezes = freezes;
        this.drawings = drawings;
        this.selected = null;
        this.save();
        this.render();
    }

    /** Make a change that can be undone. Nested changes count as one step. */
    change(fn) {
        if (this.changing) return fn();
        this.undoStack.push(this.snapshot());
        this.redoStack = [];
        this.changing = true;
        try {
            return fn();
        } finally {
            this.changing = false;
            this.save();
            this.render();
        }
    }

    undo() {
        if (this.undoStack.length === 0) return;
        this.redoStack.push(this.snapshot());
        this.restore(this.undoStack.pop());
    }

    redo() {
        if (this.redoStack.length === 0) return;
        this.undoStack.push(this.snapshot());
        this.restore(this.redoStack.pop());
    }

    // ── Freeze moments ──────────────────────────────────────────────────────

    freezeAt(time) {
        return this.freezes.find(f => Math.abs(f.time - time) <= EditorDrawing.SAME_MOMENT) || null;
    }

    /** How long this freeze moment stops. `duration` null: the default time. */
    freezeDuration(freeze) {
        return freeze.duration ?? this.settings().freeze;
    }

    /** Freeze moments with their real duration (for playback and export). */
    effectiveFreezes() {
        return this.freezes.map(f => ({ time: f.time, duration: this.freezeDuration(f) }));
    }

    /** Add a freeze moment here (or return the one that is already here). */
    addFreeze(time) {
        const existing = this.freezeAt(time);
        if (existing) return existing;
        return this.change(() => {
            const freeze = { time, duration: null }; // null: use the default time
            this.freezes.push(freeze);
            this.freezes.sort((a, b) => a.time - b.time);
            return freeze;
        });
    }

    setFreezeDuration(freeze, duration) {
        this.change(() => {
            freeze.duration = duration;
        });
    }

    /** Remove a freeze moment and its drawings. */
    removeFreeze(freeze) {
        this.change(() => {
            this.freezes = this.freezes.filter(f => f !== freeze);
            this.drawings = this.drawings.filter(d => Math.abs(d.time - freeze.time) > EditorDrawing.SAME_MOMENT);
        });
    }

    // ── Tools ───────────────────────────────────────────────────────────────

    /**
     * Pick a tool. With `toggle`, the same tool again goes back to Select.
     * null also means Select (the default). A drawing tool pauses the video.
     */
    setTool(tool, { toggle = true } = {}) {
        this.tool = !tool || (toggle && this.tool === tool) ? 'select' : tool;
        if (this.tool !== 'select') this.selected = null;
        document.querySelectorAll('#editorTools [data-tool]').forEach(button => {
            button.classList.toggle('active', button.dataset.tool === this.tool);
        });
        this.canvas.classList.toggle('selecting', this.tool === 'select');
        if (this.tool !== 'select') this.editor.pause();
        this.render();
    }

    setColor(color) {
        this.color = color;
        document.querySelectorAll('#editorColors .editor-color').forEach(swatch => {
            swatch.classList.toggle('active', swatch.dataset.color === color);
        });
    }

    /**
     * Keys without Ctrl (see EditorUI.onKey). Returns true if used.
     * Tool keys, Delete/Backspace (remove selected), Escape (no tool).
     */
    handleKey(e) {
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const tool = EditorDrawing.TOOL_KEYS[key];
        if (tool) {
            this.setTool(tool, { toggle: false });
            return true;
        }
        if ((key === 'Delete' || key === 'Backspace') && this.selected) {
            this.removeSelected();
            return true;
        }
        if (key === 'Escape') {
            this.setTool(null, { toggle: false });
            return true;
        }
        return false;
    }

    time() {
        return this.editor.player ? this.editor.player.time : 0;
    }

    /** Drawings of the moment at this time. */
    visible(time = this.time()) {
        return this.drawings.filter(d => Math.abs(d.time - time) <= EditorDrawing.SAME_MOMENT);
    }

    /** Remove all drawings of this moment. */
    clear() {
        const shown = new Set(this.visible());
        if (shown.size === 0) return;
        this.change(() => {
            this.drawings = this.drawings.filter(d => !shown.has(d));
        });
    }

    /**
     * Make the selected drawing bigger or smaller (− / + next to it).
     * Circle: around its center. Text: font size. Others: around their middle.
     */
    resizeSelected(factor) {
        const d = this.selected;
        if (!d) return;
        this.change(() => {
            if (d.tool === 'text') {
                d.width = Math.max(1, d.width * factor);
                return;
            }
            // Circles and rectangles: on the ground, so they keep their shape
            const field = EditorDrawing.onGround(d) ? this.view().field : null;
            const toSpace = p => (field ? PitchField.toGround(field, p) : p);
            const toPicture = p => (field ? PitchField.toPicture(field, p) : p);
            const points = d.points.map(toSpace);
            let cx;
            let cy;
            if (d.tool === 'circle') {
                [cx, cy] = points[0];
            } else {
                const xs = points.map(p => p[0]);
                const ys = points.map(p => p[1]);
                cx = (Math.min(...xs) + Math.max(...xs)) / 2;
                cy = (Math.min(...ys) + Math.max(...ys)) / 2;
            }
            d.points = points.map(([x, y]) => toPicture([cx + (x - cx) * factor, cy + (y - cy) * factor]));
        });
    }

    removeSelected() {
        const selected = this.selected;
        this.selected = null;
        this.change(() => {
            this.drawings = this.drawings.filter(d => d !== selected);
        });
    }

    // ── Pointer ─────────────────────────────────────────────────────────────

    start(e) {
        this.editor.pause();
        const point = this.toPicture(e);
        if (this.tool === 'select') return this.startSelect(e, point);
        if (this.tool === 'text') return this.startText(e, point);

        this.canvas.setPointerCapture(e.pointerId);
        this.current = {
            time: this.time(),
            tool: this.tool,
            color: this.color,
            width: this.settings().width,
            ref: this.pictureRect().w, // picture width while drawing: scales the line later
            points: [point, point]
        };
        this.render();
    }

    move(e) {
        const point = this.toPicture(e);
        if (this.dragging) {
            // Circles and rectangles move on the ground, so they keep their real size
            const field = EditorDrawing.onGround(this.selected) ? this.view().field : null;
            const toSpace = p => (field ? PitchField.toGround(field, p) : p);
            const toPicture = p => (field ? PitchField.toPicture(field, p) : p);
            const from = toSpace(this.dragging.from);
            const to = toSpace(point);
            this.selected.points = this.dragging.points.map(p => {
                const [x, y] = toSpace(p);
                return toPicture([x + to[0] - from[0], y + to[1] - from[1]]);
            });
            this.dragging.moved = true;
            this.render();
            return;
        }
        if (!this.current) return;
        if (this.current.tool === 'pen') this.current.points.push(point);
        else this.current.points[1] = point;
        this.render();
    }

    end() {
        if (this.dragging) {
            const { moved } = this.dragging;
            this.dragging = null;
            if (moved) {
                this.redoStack = [];
                this.save();
            } else {
                this.undoStack.pop(); // only a click: nothing changed
            }
            this.render();
            return;
        }
        if (!this.current) return;
        const drawing = this.current;
        this.current = null;
        const [a, b] = drawing.points;
        // A click without moving draws nothing
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.002 || drawing.points.length > 2) {
            this.addDrawing(drawing);
        }
        this.render();
    }

    /** One undo step: the drawing and (if needed) its new freeze moment. */
    addDrawing(drawing) {
        this.change(() => {
            // Drawings belong to a freeze moment: use the one here or add one
            drawing.time = this.addFreeze(drawing.time).time;
            this.drawings.push(drawing);
        });
    }

    /** Select tool: pick the top drawing under the pointer, and drag it. */
    startSelect(e, point) {
        const r = this.pictureRect();
        const [x, y] = [r.x + point[0] * r.w, r.y + point[1] * r.h];
        const hits = this.visible().filter(d => this.hit(d, x, y, r));
        this.selected = hits.length ? hits[hits.length - 1] : null;
        if (this.selected) {
            this.canvas.setPointerCapture(e.pointerId);
            this.undoStack.push(this.snapshot()); // moving is one undo step
            this.dragging = { from: point, points: this.selected.points.map(p => [...p]), moved: false };
        }
        this.render();
    }

    /** Text tool: a text field at the click. Enter adds the text. */
    startText(e, point) {
        const box = this.canvas.getBoundingClientRect();
        this.textAt = { point, time: this.time() };
        this.textInput.style.left = `${e.clientX - box.left}px`;
        this.textInput.style.top = `${e.clientY - box.top}px`;
        this.textInput.style.color = this.color;
        this.textInput.value = '';
        this.textInput.classList.remove('hidden');
        setTimeout(() => this.textInput.focus(), 0);
    }

    commitText() {
        if (!this.textAt) return;
        const text = this.textInput.value.trim();
        const { point, time } = this.textAt;
        this.textAt = null;
        this.textInput.blur(); // give the keys back to the Editor
        this.textInput.classList.add('hidden');
        if (!text) return;
        this.addDrawing({
            time,
            tool: 'text',
            text,
            color: this.color,
            width: this.settings().width,
            ref: this.pictureRect().w,
            points: [point]
        });
    }

    cancelText() {
        this.textAt = null;
        this.textInput.blur();
        this.textInput.classList.add('hidden');
    }

    // ── Coordinates ─────────────────────────────────────────────────────────

    /** Where the picture is inside the canvas (the video keeps its shape). */
    pictureRect() {
        const media = this.editor.media();
        const width = media ? (media.videoWidth || media.naturalWidth) : 0;
        const height = media ? (media.videoHeight || media.naturalHeight) : 0;
        const cw = this.canvas.clientWidth;
        const ch = this.canvas.clientHeight;
        if (!width || !height) return { x: 0, y: 0, w: cw, h: ch };
        const scale = Math.min(cw / width, ch / height);
        const w = width * scale;
        const h = height * scale;
        return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
    }

    toPicture(e) {
        const box = this.canvas.getBoundingClientRect();
        const r = this.pictureRect();
        return [(e.clientX - box.left - r.x) / r.w, (e.clientY - box.top - r.y) / r.h];
    }

    /** Is the screen point (x, y) on this drawing? */
    hit(d, x, y, r) {
        const view = this.view();
        const points = d.points.map(([px, py]) => [r.x + px * r.w, r.y + py * r.h]);
        const near = Math.max(EditorDrawing.HIT, EditorDrawing.lineWidth(d, r));
        if (d.tool === 'circle' || d.tool === 'rect') {
            const outline = EditorDrawing.outline(d, r, view);
            if (EditorDrawing.inside(x, y, outline)) return true;
            return outline.some((p, i) => EditorDrawing.segmentDistance(x, y, p, outline[(i + 1) % outline.length]) <= near);
        }
        if (d.tool === 'text') {
            const b = EditorDrawing.bounds(this.ctx, d, r, view);
            return x >= b.x - near && x <= b.x + b.w + near && y >= b.y - near && y <= b.y + b.h + near;
        }
        for (let i = 1; i < points.length; i++) {
            if (EditorDrawing.segmentDistance(x, y, points[i - 1], points[i]) <= near) return true;
        }
        return false;
    }

    /** Is (x, y) inside the polygon? */
    static inside(x, y, polygon) {
        let result = false;
        for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
            const [xi, yi] = polygon[i];
            const [xj, yj] = polygon[j];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
        }
        return result;
    }

    static segmentDistance(x, y, [ax, ay], [bx, by]) {
        const dx = bx - ax;
        const dy = by - ay;
        const length = dx * dx + dy * dy;
        const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
        return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    }

    // ── Drawing ─────────────────────────────────────────────────────────────

    render() {
        const dpr = window.devicePixelRatio || 1;
        const w = this.canvas.clientWidth;
        const h = this.canvas.clientHeight;
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.ctx.clearRect(0, 0, w, h);
        const r = this.pictureRect();
        const view = this.view();
        this.drawAll(this.ctx, r, this.time());
        if (this.current) EditorDrawing.drawShape(this.ctx, this.current, r, view);
        const showSelected = this.selected && this.visible().includes(this.selected);
        this.sizeControls.classList.toggle('hidden', !showSelected);
        if (showSelected) {
            const b = EditorDrawing.bounds(this.ctx, this.selected, r, view);
            this.ctx.save();
            this.ctx.setLineDash([6, 4]);
            this.ctx.strokeStyle = '#ffffff';
            this.ctx.lineWidth = 1.5;
            this.ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
            this.ctx.restore();
            // − / + at the top right corner, kept inside the picture
            const left = Math.min(b.x + b.w + 10, w - this.sizeControls.offsetWidth - 4);
            const top = Math.max(b.y - 10, 4);
            this.sizeControls.style.left = `${Math.max(4, left)}px`;
            this.sizeControls.style.top = `${top}px`;
        }
    }

    /** Draw the drawings of the moment at `time` into `ctx`, picture at `rect`. */
    drawAll(ctx, rect, time) {
        const view = this.view();
        ctx.save();
        // Only on the picture, not on the black bars beside it
        ctx.beginPath();
        ctx.rect(rect.x, rect.y, rect.w, rect.h);
        ctx.clip();
        this.visible(time).forEach(d => EditorDrawing.drawShape(ctx, d, rect, view));
        ctx.restore();
    }

    /** Line width on this picture size (drawn on a picture of width `ref`). */
    static lineWidth(d, r) {
        return d.width * (r.w / (d.ref || r.w));
    }

    static font(d, r) {
        return `600 ${Math.round(EditorDrawing.lineWidth(d, r) * 5)}px Inter, Roboto, sans-serif`;
    }

    /** Box around a drawing, in screen pixels. */
    static bounds(ctx, d, r, view) {
        const points = d.points.map(([x, y]) => [r.x + x * r.w, r.y + y * r.h]);
        if (d.tool === 'text') {
            ctx.save();
            ctx.font = EditorDrawing.font(d, r);
            const width = ctx.measureText(d.text).width;
            ctx.restore();
            const size = EditorDrawing.lineWidth(d, r) * 5;
            return { x: points[0][0], y: points[0][1], w: width, h: size * 1.2 };
        }
        const corners = d.tool === 'rect' || d.tool === 'circle' ? EditorDrawing.outline(d, r, view) : points;
        const xs = corners.map(p => p[0]);
        const ys = corners.map(p => p[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }

    /**
     * Outline of a circle or rectangle on the pitch, in screen pixels.
     * Made on the ground, then shown with the perspective of `view.field`.
     */
    static outline(d, r, view) {
        const toScreen = ([x, y]) => [r.x + x * r.w, r.y + y * r.h];
        const [ga, gb] = d.points.map(p => PitchField.toGround(view.field, p));
        let ground;
        if (d.tool === 'circle') {
            const radius = Math.hypot(gb[0] - ga[0], gb[1] - ga[1]);
            ground = Array.from({ length: 64 }, (_, k) => {
                const t = (k / 64) * Math.PI * 2;
                return [ga[0] + radius * Math.cos(t), ga[1] + radius * Math.sin(t)];
            });
        } else {
            // Sides along the field lines
            ground = [ga, [gb[0], ga[1]], gb, [ga[0], gb[1]]];
        }
        return ground.map(g => toScreen(PitchField.toPicture(view.field, g)));
    }

    static drawShape(ctx, d, r, view) {
        const points = d.points.map(([x, y]) => [r.x + x * r.w, r.y + y * r.h]);
        const width = EditorDrawing.lineWidth(d, r);
        ctx.save();
        ctx.strokeStyle = d.color;
        ctx.fillStyle = d.color;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = 4;

        const [a, b] = points;
        if (d.tool === 'circle' || d.tool === 'rect') {
            ctx.beginPath();
            EditorDrawing.outline(d, r, view).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
            ctx.closePath();
            ctx.globalAlpha = d.tool === 'circle' ? 0.25 : 0.15;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.stroke();
        } else if (d.tool === 'text') {
            const box = EditorDrawing.bounds(ctx, d, r, view);
            ctx.shadowBlur = 0;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
            ctx.fillRect(box.x - 6, box.y - 4, box.w + 12, box.h + 8);
            ctx.fillStyle = d.color;
            ctx.font = EditorDrawing.font(d, r);
            ctx.textBaseline = 'top';
            ctx.fillText(d.text, a[0], a[1]);
        } else if (d.tool === 'pen') {
            ctx.beginPath();
            points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
            ctx.stroke();
        } else {
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]);
            ctx.lineTo(b[0], b[1]);
            ctx.stroke();
            if (d.tool === 'arrow') {
                const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
                const head = Math.max(12, width * 4);
                ctx.beginPath();
                ctx.moveTo(b[0], b[1]);
                ctx.lineTo(b[0] - head * Math.cos(dir - Math.PI / 6), b[1] - head * Math.sin(dir - Math.PI / 6));
                ctx.lineTo(b[0] - head * Math.cos(dir + Math.PI / 6), b[1] - head * Math.sin(dir + Math.PI / 6));
                ctx.closePath();
                ctx.fill();
            }
        }
        ctx.restore();
    }

    /**
     * Perspective of a default camera: on the middle line of the field,
     * looking down at `angle` degrees, lens 60° wide, aimed at the middle
     * of the picture. A small circle in the middle of the picture looks
     * sin(angle) as high as wide. 90°: from straight above, no perspective.
     * Ground in camera heights: X to the right, Z away from the camera.
     * Returns a field like PitchField.create (homography and inverse).
     */
    static defaultField(angle, aspect) {
        const key = `${angle}:${aspect}`;
        if (EditorDrawing.defaultCache && EditorDrawing.defaultCache.key === key) return EditorDrawing.defaultCache.field;
        const t = (angle * Math.PI) / 180;
        const sin = Math.sin(t);
        const cos = Math.cos(t);
        const fx = 0.5 / Math.tan(Math.PI / 6); // focal length in picture widths (60° lens)
        const fy = fx * aspect; // ... in picture heights
        // depth along the view: z = Z·cos + sin; picture: x = 0.5 + fx·X/z, y = 0.5 + fy·(cos − Z·sin)/z
        const H = [
            fx, 0.5 * cos, 0.5 * sin,
            0, 0.5 * cos - fy * sin, 0.5 * sin + fy * cos,
            0, cos, sin
        ];
        const field = { H, inverse: PitchField.invert(H) };
        EditorDrawing.defaultCache = { key, field };
        return field;
    }
}
