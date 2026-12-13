/**
 * EditorDrawing - freeze moments and drawings in the Editor,
 * like in match analysis.
 *
 * Freeze moment: the video stops there for some seconds. The drawings
 * of that moment show while it stands still.
 *
 * Tools (key): select (Space), pen (D), text (T), arrow (A), line (L),
 * rectangle (R), circle (C), player (P). Select is the default tool. With Select, the
 * ends of a line or arrow can be dragged. With Text, a click on a text edits it.
 * Selecting a drawing makes its color the active one; a color click recolors it.
 * The selected one shows handles: the ends of a line or arrow, and a point
 * on the ring of a circle or player (its size). Drag them to change it.
 *
 * Touch: one finger at a time; fingers and pens get a bigger grab area.
 *
 * Player: a ring on the pitch under a player, like the highlight of the
 * selected player in a football game. Its arcs turn and it pulses.
 *
 * Circles and rectangles lie on the pitch. They are made on the ground
 * (in meters) and then shown in the picture with perspective:
 * - with a field (Editor settings, see PitchField): that field's perspective
 * - without: the view angle from Settings → Editor:
 *   Basic: 17°, the same flat shape everywhere (EditorDrawing.basicField),
 *   None: from straight above (90°),
 *   Custom: a camera on the middle line of the field, looking down by the
 *   chosen angle; far away is smaller (EditorDrawing.defaultField).
 * They also move and resize on the ground, so their real size stays.
 *
 * Saved per video: { freezes: [{ time, duration, off }], drawings: [...] }.
 * Points are stored from 0 to 1 of the picture, so they fit any size.
 */
class EditorDrawing {
    static STORAGE_KEY = 'sportsDashcam_editor';
    static COLORS = ['#FFEB3B', '#F44336', '#FFFFFF', '#2196F3', '#FF9800', '#4CAF50', '#000000'];
    static SAME_MOMENT = 0.05; // seconds: closer than this is the same moment
    static TOOL_KEYS = { ' ': 'select', d: 'pen', t: 'text', a: 'arrow', l: 'line', r: 'rect', c: 'circle', p: 'player' };
    static PLAYER_SIZE = 0.025; // part of the picture width: ring of a Player placed with a click
    static PLAYER_PARTS = 2; // turning parts of the Player ring
    static BASIC_ANGLE = 17; // view angle "Basic"
    static HIT = 8; // px: how close a click must be to a line
    static HIT_TOUCH = 22; // px: the same for a finger or pen
    static SIZE_STEP = 1.1; // − / + make the selected drawing this much smaller or bigger
    static SIDE_STEP = 0.005; // part of the picture: one click on a side arrow of a rectangle
    static SIDES = { top: [1, -1], bottom: [1, 1], left: [0, -1], right: [0, 1] }; // screen axis, outward

    constructor(editor) {
        this.editor = editor;
        this.tool = 'select';
        this.color = EditorDrawing.COLORS[0];
        this.current = null; // drawing in progress
        this.selected = null; // drawing picked with the select tool
        this.dragging = null; // { from, points } while moving the selected drawing
        this.clipId = null;
        this.calibration = null; // { corners, bows, length, width } of the field, or null
        this.field = null; // PitchField made from the calibration
        this.drawings = [];
        this.freezes = [];
        // this.onStep(): a new undo step. Set by the Studio, which keeps one history.
        this.undoStack = []; // earlier states, for Ctrl+Z
        this.redoStack = []; // undone states, for Ctrl+Y
        this.changing = false;
        this.pointerId = null; // the one pointer (finger) in use
        this.viewOnly = false; // only watching (video fullscreen): a tap plays or pauses
        this.hitSize = EditorDrawing.HIT; // grab area of the last pointer: bigger for touch
        this.onChange = () => {};
    }

    init() {
        this.canvas = document.getElementById('editorCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.textInput = document.getElementById('editorTextInput');
        this.sizeControls = document.getElementById('editorSizeControls');
        this.sizeControls.querySelectorAll('[data-step]').forEach(button => {
            button.addEventListener('click', () => this.resizeSelected(EditorDrawing.SIZE_STEP ** Number(button.dataset.step)));
        });
        document.getElementById('editorRemoveDrawing').addEventListener('click', () => this.removeSelected());
        this.sideControls = document.getElementById('editorSideControls');
        this.sideControls.querySelectorAll('[data-move]').forEach(button => {
            button.addEventListener('click', () => this.moveSide(button.parentElement.dataset.side, Number(button.dataset.move)));
        });

        document.querySelectorAll('.editor-tool').forEach(button => {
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
        // In the Studio: one history for drawings and events
        document.getElementById('editorUndo').addEventListener('click', () => this.editor.undoStep(true));
        document.getElementById('editorRedo').addEventListener('click', () => this.editor.undoStep(false));

        // Only the first finger: a second one while drawing is ignored
        this.canvas.addEventListener('pointerdown', (e) => {
            if (this.pointerId !== null) return;
            // No browser default: it would take the focus from the text field
            e.preventDefault();
            if (this.viewOnly) {
                this.editor.togglePlay();
                return;
            }
            this.pointerId = e.pointerId;
            this.canvas.setPointerCapture(e.pointerId); // its "up" comes here, even outside
            this.hitSize = e.pointerType === 'mouse' ? EditorDrawing.HIT : EditorDrawing.HIT_TOUCH;
            this.start(e);
        });
        this.canvas.addEventListener('pointermove', (e) => { if (e.pointerId === this.pointerId) this.move(e); });
        const stop = (e) => {
            if (e.pointerId !== this.pointerId) return;
            this.pointerId = null;
            this.end();
        };
        this.canvas.addEventListener('pointerup', stop);
        this.canvas.addEventListener('pointercancel', stop);
        this.canvas.addEventListener('lostpointercapture', stop);
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault()); // long press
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
        const mode = s.editorViewAngleMode || 'basic'; // 'basic', 'none' or 'custom'
        const angle = { basic: EditorDrawing.BASIC_ANGLE, none: 90 }[mode] ?? s.editorViewAngle;
        return { mode, angle, freeze: s.editorFreezeSeconds, width: s.editorLineWidth };
    }

    readAll() {
        return EditorDrawing.readStored();
    }

    static readStored() {
        try {
            return JSON.parse(localStorage.getItem(EditorDrawing.STORAGE_KEY)) || {};
        } catch (error) {
            return {};
        }
    }

    /** The field of a video (by clip ID), or null. */
    static calibrationOf(clipId) {
        const saved = EditorDrawing.readStored()[clipId];
        return (saved && saved.calibration) || null;
    }

    /** Set the field of a video that is not open in the Editor. */
    static storeCalibration(clipId, calibration) {
        const all = EditorDrawing.readStored();
        const entry = all[clipId] || { freezes: [], drawings: [] };
        entry.calibration = calibration;
        if (calibration || entry.drawings.length || entry.freezes.length) {
            all[clipId] = entry;
        } else {
            delete all[clipId];
        }
        try {
            localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(all));
        } catch (error) {
            console.warn('Could not save editor data:', error);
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
        const { mode, angle } = this.settings();
        if (this.field) return { angle, field: this.field };
        const r = this.pictureRect();
        const aspect = r.w && r.h ? r.w / r.h : 16 / 9;
        const field = mode === 'basic' ? EditorDrawing.basicField(angle, aspect) : EditorDrawing.defaultField(angle, aspect);
        return { angle, field };
    }

    /** Circles and rectangles live on the ground. */
    static onGround(d) {
        return d.tool === 'circle' || d.tool === 'player' || d.tool === 'rect';
    }

    /** Circle and Player: points are the center and a point on the ring. */
    static round(d) {
        return d.tool === 'circle' || d.tool === 'player';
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
        this.onStep();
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

    /** Freeze moments with their real duration (for playback and export). Not the ones that are off. */
    effectiveFreezes() {
        return this.freezes.filter(f => !f.off).map(f => ({ time: f.time, duration: this.freezeDuration(f) }));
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

    /** 0.2 to 60 s. The default time is stored as null, so it follows the setting. */
    setFreezeDuration(freeze, seconds) {
        const duration = Math.min(60, Math.max(0.2, Math.round(seconds * 100) / 100));
        this.change(() => {
            freeze.duration = Math.abs(duration - this.settings().freeze) < 0.001 ? null : duration;
        });
    }

    /** Switch one freeze moment off (it and its drawings are kept) or on. */
    setFreezeOff(freeze, off) {
        this.change(() => {
            if (off) freeze.off = true;
            else delete freeze.off;
        });
    }

    /** How far a freeze moment can move: between the ones before and after it. { min, max } */
    freezeLimits(freeze, last) {
        const at = this.freezes.indexOf(freeze);
        const gap = 2 * EditorDrawing.SAME_MOMENT;
        return {
            min: at > 0 ? this.freezes[at - 1].time + gap : 0,
            max: at < this.freezes.length - 1 ? this.freezes[at + 1].time - gap : last
        };
    }

    /** Another time for a freeze moment, inside its freezeLimits(). Its drawings move along. */
    moveFreeze(freeze, time) {
        this.change(() => {
            this.visible(freeze.time).forEach(d => { d.time = time; });
            freeze.time = time;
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
        document.querySelectorAll('.editor-tool').forEach(button => {
            button.classList.toggle('active', button.dataset.tool === this.tool);
        });
        this.canvas.classList.toggle('selecting', this.tool === 'select');
        if (this.tool !== 'select') this.editor.pause();
        this.render();
    }

    /** Click on a color: new drawings get it, and so does the selected drawing. */
    setColor(color) {
        this.showColor(color);
        const d = this.selected;
        if (d && d.color !== color && this.visible().includes(d)) {
            this.change(() => { d.color = color; });
        }
    }

    /** Make this color the active one. */
    showColor(color) {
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
            if (EditorDrawing.round(d)) {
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

    /** Remove the selected drawing (Remove button next to it, Delete, Backspace). */
    removeSelected() {
        const selected = this.selected;
        if (!selected) return;
        this.selected = null;
        this.change(() => {
            this.drawings = this.drawings.filter(d => d !== selected);
        });
    }

    /**
     * The 4 sides of a rectangle. A rectangle lies on the ground: each side
     * keeps one ground value (`axis` 0: x, 1: y) of one of its points (`index`).
     * `ground` / `middle`: the middle of the side on the ground / in the picture.
     */
    static rectSides(d, field) {
        const points = d.points.map(p => PitchField.toGround(field, p));
        const center = [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2];
        const sides = [];
        [0, 1].forEach(axis => [0, 1].forEach(index => {
            const ground = [...center];
            ground[axis] = points[index][axis];
            sides.push({ axis, index, ground, middle: PitchField.toPicture(field, ground) });
        }));
        return { points, sides };
    }

    /** The side that is the furthest on this screen side ('top', 'bottom', 'left', 'right'). */
    static sideAt(sides, name) {
        const [axis, out] = EditorDrawing.SIDES[name];
        return sides.reduce((best, s) => (s.middle[axis] * out > best.middle[axis] * out ? s : best));
    }

    /**
     * Move one side of the selected rectangle a small step on the screen
     * (`step` -1: up / left, 1: down / right). The other 3 sides stay.
     */
    moveSide(name, step) {
        const d = this.selected;
        if (!d || d.tool !== 'rect') return;
        const field = this.view().field;
        const { points, sides } = EditorDrawing.rectSides(d, field);
        const side = EditorDrawing.sideAt(sides, name);
        const screenAxis = EditorDrawing.SIDES[name][0];
        // How fast the side moves on the screen per ground unit
        const probe = [...side.ground];
        probe[side.axis] += 1e-3;
        const rate = (PitchField.toPicture(field, probe)[screenAxis] - side.middle[screenAxis]) / 1e-3;
        if (Math.abs(rate) < 1e-9) return;
        this.change(() => {
            points[side.index][side.axis] += (step * EditorDrawing.SIDE_STEP) / rate;
            d.points = points.map(g => PitchField.toPicture(field, g));
        });
    }

    /** Put the arrow buttons outside the middle of each side of the rectangle. */
    placeSideControls(d, r, view, w, h) {
        const { sides } = EditorDrawing.rectSides(d, view.field);
        const buttons = EditorDrawing.box(this.sizeControls);
        this.sideControls.querySelectorAll('[data-side]').forEach(group => {
            group.classList.remove('hidden'); // shown, so it has a size
            const name = group.dataset.side;
            const [axis, out] = EditorDrawing.SIDES[name];
            const middle = EditorDrawing.sideAt(sides, name).middle;
            const at = [r.x + middle[0] * r.w, r.y + middle[1] * r.h];
            at[axis] += out * 24;
            const gw = group.offsetWidth;
            const gh = group.offsetHeight;
            group.style.left = `${Math.max(4, Math.min(w - gw - 4, at[0] - gw / 2))}px`;
            group.style.top = `${Math.max(4, Math.min(h - gh - 4, at[1] - gh / 2))}px`;
            // On top of − / + / Remove: hide it
            group.classList.toggle('hidden', EditorDrawing.overlap(EditorDrawing.box(group), buttons, 4));
        });
    }

    /** Place of an element on the stage: { x, y, w, h } in px. */
    static box(el) {
        return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    }

    /** Do the boxes a and b overlap (or come closer than `margin` px)? */
    static overlap(a, b, margin = 0) {
        return a.x < b.x + b.w + margin && b.x < a.x + a.w + margin
            && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin;
    }

    // ── Pointer ─────────────────────────────────────────────────────────────

    start(e) {
        this.editor.pause();
        // Click while typing a text: same as Enter
        if (this.textAt) {
            this.commitText();
            return;
        }
        const point = this.toPicture(e);
        if (this.tool === 'select') return this.startSelect(e, point);
        if (this.tool === 'text') return this.startText(e, point);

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
        if (this.dragging && this.dragging.end !== undefined) {
            // A handle: one end of a line or arrow, the ring point of a circle or player
            this.selected.points[this.dragging.end] = point;
            this.dragging.moved = true;
            this.render();
            return;
        }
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
                this.onStep();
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
        const moved = Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.002 || drawing.points.length > 2;
        // A click without moving draws nothing; for a Player it puts a ring of the default size
        if (!moved && drawing.tool === 'player') drawing.points[1] = [a[0] + EditorDrawing.PLAYER_SIZE, a[1]];
        if (moved || drawing.tool === 'player') {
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

    /** The top drawing under the screen point (x, y), or null. */
    drawingAt(x, y, r, drawings = this.visible()) {
        const hits = drawings.filter(d => this.hit(d, x, y, r));
        return hits.length ? hits[hits.length - 1] : null;
    }

    /**
     * Select tool: pick the top drawing under the pointer, and drag it.
     * On an end of the selected line or arrow: drag only that end.
     */
    startSelect(e, point) {
        const r = this.pictureRect();
        const [x, y] = [r.x + point[0] * r.w, r.y + point[1] * r.h];
        const end = this.handleAt(this.selected, x, y, r);
        if (end < 0) this.selected = this.drawingAt(x, y, r);
        if (this.selected) this.showColor(this.selected.color);
        if (this.selected) {
            this.undoStack.push(this.snapshot()); // moving is one undo step
            this.dragging = { from: point, points: this.selected.points.map(p => [...p]), moved: false };
            if (end >= 0) this.dragging.end = end;
        }
        this.render();
    }

    /**
     * Points of this drawing that can be dragged alone (handles):
     * line / arrow: both ends; circle / player: the point on the ring.
     */
    static handles(d) {
        if (d.tool === 'line' || d.tool === 'arrow') return [0, 1];
        if (EditorDrawing.round(d)) return [1];
        return [];
    }

    /** Which handle (point index) of this drawing is at (x, y), or -1. */
    handleAt(d, x, y, r) {
        if (!d || !this.visible().includes(d)) return -1;
        const near = Math.max(this.hitSize, EditorDrawing.lineWidth(d, r)) * 1.5;
        let best = -1;
        let bestDistance = near;
        EditorDrawing.handles(d).forEach(i => {
            const distance = Math.hypot(r.x + d.points[i][0] * r.w - x, r.y + d.points[i][1] * r.h - y);
            if (distance <= bestDistance) {
                best = i;
                bestDistance = distance;
            }
        });
        return best;
    }

    /**
     * Text tool: a text field at the click. Enter (or a click outside) adds the text.
     * A click on a text of this moment edits that text.
     */
    startText(e, point) {
        const r = this.pictureRect();
        const [x, y] = [r.x + point[0] * r.w, r.y + point[1] * r.h];
        const edit = this.drawingAt(x, y, r, this.visible().filter(d => d.tool === 'text'));
        const box = this.canvas.getBoundingClientRect();
        if (edit) {
            this.textAt = { point: edit.points[0], time: edit.time, edit };
            this.textInput.style.left = `${r.x + edit.points[0][0] * r.w}px`;
            this.textInput.style.top = `${r.y + edit.points[0][1] * r.h}px`;
            this.textInput.style.color = edit.color;
            this.textInput.value = edit.text;
        } else {
            this.textAt = { point, time: this.time() };
            this.textInput.style.left = `${e.clientX - box.left}px`;
            this.textInput.style.top = `${e.clientY - box.top}px`;
            this.textInput.style.color = this.color;
            this.textInput.value = '';
        }
        this.textInput.classList.remove('hidden');
        this.render(); // hide the text being edited
        // Now (phones open the keyboard only during the tap) and again after the tap
        this.textInput.focus();
        setTimeout(() => this.textInput.focus(), 0);
    }

    /** Add the typed text, or change the edited one (empty: remove it). */
    commitText() {
        if (!this.textAt) return;
        const text = this.textInput.value.trim();
        const { point, time, edit } = this.textAt;
        this.textAt = null;
        this.textInput.blur(); // give the keys back to the Editor
        this.textInput.classList.add('hidden');
        if (edit) {
            if (!text) {
                this.change(() => { this.drawings = this.drawings.filter(d => d !== edit); });
            } else if (text !== edit.text) {
                this.change(() => { edit.text = text; });
            } else {
                this.render();
            }
            return;
        }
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
        this.render();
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
        const near = Math.max(this.hitSize, EditorDrawing.lineWidth(d, r));
        if (EditorDrawing.onGround(d)) {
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
        // Set the size only when it changes: setting it clears and is slow (animation)
        if (this.canvas.width !== Math.round(w * dpr)) this.canvas.width = Math.round(w * dpr);
        if (this.canvas.height !== Math.round(h * dpr)) this.canvas.height = Math.round(h * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.ctx.clearRect(0, 0, w, h);
        const r = this.pictureRect();
        const view = this.view();
        const through = this.editor.playsThrough; // the drawings would only flash
        if (!through) this.drawAll(this.ctx, r, this.time());
        if (this.current) EditorDrawing.drawShape(this.ctx, this.current, r, view);
        const showSelected = !through && !this.viewOnly && this.selected && this.visible().includes(this.selected);
        this.sizeControls.classList.toggle('hidden', !showSelected);
        const showSides = showSelected && this.selected.tool === 'rect';
        this.sideControls.classList.toggle('hidden', !showSides);
        if (showSelected) {
            const b = EditorDrawing.bounds(this.ctx, this.selected, r, view);
            this.ctx.save();
            this.ctx.setLineDash([6, 4]);
            this.ctx.strokeStyle = '#ffffff';
            this.ctx.lineWidth = 1.5;
            this.ctx.strokeRect(b.x - 6, b.y - 6, b.w + 12, b.h + 12);
            this.ctx.restore();
            this.drawHandles(this.selected, r);
            // − / + / Remove above the top right corner (below if no room), inside the picture,
            // so they do not cover a handle
            const cw = this.sizeControls.offsetWidth;
            const chh = this.sizeControls.offsetHeight;
            const gap = this.hitSize + 6;
            const above = b.y - gap - chh;
            const top = above >= 4 ? above : Math.min(b.y + b.h + gap, h - chh - 4);
            const left = Math.min(Math.max(4, b.x + b.w - cw), w - cw - 4);
            this.sizeControls.style.left = `${left}px`;
            this.sizeControls.style.top = `${top}px`;
            if (showSides) this.placeSideControls(this.selected, r, view, w, h);
        }
        this.animate();
    }

    /** While a Player ring is shown, draw again each frame, so it moves. */
    animate() {
        const players = this.visible().some(d => d.tool === 'player') || (this.current && this.current.tool === 'player');
        if (!players || this.animation || !this.canvas.offsetParent) return; // offsetParent: null when hidden
        this.animation = requestAnimationFrame(() => {
            this.animation = null;
            this.render();
        });
    }

    /** Round handles on the points that can be dragged: white, in the drawing's color. */
    drawHandles(d, r) {
        const radius = this.hitSize > EditorDrawing.HIT ? 11 : 7;
        this.ctx.save();
        EditorDrawing.handles(d).forEach(i => {
            const [px, py] = d.points[i];
            this.ctx.beginPath();
            this.ctx.arc(r.x + px * r.w, r.y + py * r.h, radius, 0, Math.PI * 2);
            this.ctx.fillStyle = '#ffffff';
            this.ctx.fill();
            this.ctx.lineWidth = 3;
            this.ctx.strokeStyle = d.color === '#FFFFFF' ? '#000000' : d.color;
            this.ctx.stroke();
        });
        this.ctx.restore();
    }

    /** Draw the drawings of the moment at `time` into `ctx`, picture at `rect`. */
    drawAll(ctx, rect, time) {
        const view = this.view();
        ctx.save();
        // Only on the picture, not on the black bars beside it
        ctx.beginPath();
        ctx.rect(rect.x, rect.y, rect.w, rect.h);
        ctx.clip();
        const editing = this.textAt && this.textAt.edit; // shown in the text field instead
        this.visible(time).filter(d => d !== editing).forEach(d => EditorDrawing.drawShape(ctx, d, rect, view));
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
        const corners = EditorDrawing.onGround(d) ? EditorDrawing.outline(d, r, view) : points;
        const xs = corners.map(p => p[0]);
        const ys = corners.map(p => p[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }

    /**
     * Outline of a circle, player ring or rectangle on the pitch, in screen pixels.
     * Made on the ground, then shown with the perspective of `view.field`.
     * `scale`: a round one that much bigger (the Player pulse).
     * `steps`: points of a round one.
     */
    static outline(d, r, view, scale = 1, steps = 64) {
        const toScreen = ([x, y]) => [r.x + x * r.w, r.y + y * r.h];
        const [ga, gb] = d.points.map(p => PitchField.toGround(view.field, p));
        let ground;
        if (EditorDrawing.round(d)) {
            const radius = Math.hypot(gb[0] - ga[0], gb[1] - ga[1]) * scale;
            ground = Array.from({ length: steps }, (_, k) => {
                const t = (k / steps) * Math.PI * 2;
                return [ga[0] + radius * Math.cos(t), ga[1] + radius * Math.sin(t)];
            });
        } else {
            // Sides along the field lines. A bent field bends them too.
            const corners = [ga, [gb[0], ga[1]], gb, [ga[0], gb[1]]];
            const steps = view.field.bows ? 16 : 1;
            ground = corners.flatMap((a, i) => {
                const b = corners[(i + 1) % 4];
                return Array.from({ length: steps }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
            });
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
        if (d.tool === 'player') {
            EditorDrawing.drawPlayer(ctx, d, r, view, width);
        } else if (d.tool === 'circle' || d.tool === 'rect') {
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
     * Player ring: soft inside, 2 thick parts of 180° that turn (one turn in
     * 2 s), each full color at its front and fading out to its end, and a
     * pulse that grows and fades each second. Time comes from the clock,
     * so it also moves in a freeze moment and in the export.
     */
    static drawPlayer(ctx, d, r, view, width) {
        const now = performance.now() / 1000;
        const line = (points) => {
            ctx.beginPath();
            points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
            ctx.closePath();
        };
        const ring = EditorDrawing.outline(d, r, view);

        const pulse = now % 1;
        ctx.globalAlpha = 0.6 * (1 - pulse);
        ctx.lineWidth = width * 0.6;
        line(EditorDrawing.outline(d, r, view, 1 + 0.4 * pulse));
        ctx.stroke();

        ctx.globalAlpha = 0.2;
        line(ring);
        ctx.fill();

        // The parts: many short pieces along the ring (on the ground, so the
        // perspective does not stretch them), each with its own opacity.
        // Along each part: 0 at its end, 1 at its front. The parts turn.
        const pieces = EditorDrawing.outline(d, r, view, 1, 180);
        const n = pieces.length;
        const parts = EditorDrawing.PLAYER_PARTS;
        const turn = (now / 2) % 1;
        ctx.shadowBlur = 0;
        ctx.lineCap = 'butt';
        ctx.lineWidth = width * 1.5;
        ctx.strokeStyle = d.color;
        for (let i = 0; i < n; i++) {
            const along = ((i + 0.5) / n - turn + 1) % (1 / parts);
            ctx.globalAlpha = along * parts;
            ctx.beginPath();
            ctx.moveTo(...pieces[i]);
            ctx.lineTo(...pieces[(i + 1) % n]);
            ctx.stroke();
        }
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

    /**
     * View angle "Basic": looks like the default camera in the middle of the
     * picture, but the same everywhere: a shape keeps its look when moved
     * left, right, up or down (no perspective, no skew). A flat (affine) copy
     * of defaultField at the picture center.
     */
    static basicField(angle, aspect) {
        const key = `${angle}:${aspect}`;
        if (EditorDrawing.basicCache && EditorDrawing.basicCache.key === key) return EditorDrawing.basicCache.field;
        const base = EditorDrawing.defaultField(angle, aspect);
        const [gx, gy] = PitchField.toGround(base, [0.5, 0.5]);
        // How the picture moves for a small step on the ground, at the center
        const e = 1e-4;
        const [ax, ay] = PitchField.toPicture(base, [gx + e, gy]).map(v => (v - 0.5) / e);
        const [bx, by] = PitchField.toPicture(base, [gx, gy + e]).map(v => (v - 0.5) / e);
        const H = [
            ax, bx, 0.5 - ax * gx - bx * gy,
            ay, by, 0.5 - ay * gx - by * gy,
            0, 0, 1
        ];
        const field = { H, inverse: PitchField.invert(H) };
        EditorDrawing.basicCache = { key, field };
        return field;
    }
}
