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
 */
const PitchField = {
    DEFAULT_CORNERS: [[0.15, 0.35], [0.85, 0.35], [0.95, 0.9], [0.05, 0.9]],
    DEFAULT_SIZE: { length: 105, width: 68 },

    /** From a saved calibration { corners, length, width }. null if it is no field. */
    create(calibration) {
        const { corners, length, width } = calibration;
        const ground = [[0, 0], [length, 0], [length, width], [0, width]];
        const H = this.solve(ground, corners);
        const inverse = H && this.invert(H);
        if (!inverse) return null;
        // All corners must be in front of the camera (same side of the horizon)
        const signs = ground.map(([x, y]) => Math.sign(H[6] * x + H[7] * y + H[8]));
        if (new Set(signs).size !== 1) return null;
        return { H, inverse, length, width };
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

    toGround(field, point) { return this.apply(field.inverse, point); },
    toPicture(field, ground) { return this.apply(field.H, ground); },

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
 * EditorFieldDialog - the Editor's settings: place the field on the video
 * (drag each corner) and enter its real size.
 */
class EditorFieldDialog {
    static HANDLE = 14; // px: how close a click must be to a corner

    constructor(editor) {
        this.editor = editor;
        this.corners = null;
        this.dragging = -1;
    }

    init() {
        this.dialog = document.getElementById('editorFieldDialog');
        this.canvas = document.getElementById('editorFieldCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.lengthInput = document.getElementById('fieldLength');
        this.widthInput = document.getElementById('fieldWidth');
        this.info = document.getElementById('fieldInfo');

        document.getElementById('editorSettingsBtn').addEventListener('click', () => this.open());
        document.getElementById('closeEditorField').addEventListener('click', () => this.close());
        document.getElementById('cancelEditorField').addEventListener('click', () => this.close());
        document.getElementById('saveEditorField').addEventListener('click', () => this.save());
        document.getElementById('removeEditorField').addEventListener('click', () => this.remove());
        this.lengthInput.addEventListener('input', () => this.render());
        this.widthInput.addEventListener('input', () => this.render());

        this.canvas.addEventListener('pointerdown', (e) => this.start(e));
        this.canvas.addEventListener('pointermove', (e) => this.move(e));
        this.canvas.addEventListener('pointerup', () => { this.dragging = -1; });
        this.canvas.addEventListener('pointercancel', () => { this.dragging = -1; });
    }

    open() {
        const media = this.editor.media();
        const saved = this.editor.drawing.calibration;
        this.corners = (saved ? saved.corners : PitchField.DEFAULT_CORNERS).map(p => [...p]);
        this.lengthInput.value = saved ? saved.length : PitchField.DEFAULT_SIZE.length;
        this.widthInput.value = saved ? saved.width : PitchField.DEFAULT_SIZE.width;

        // A still of the current frame
        const width = media.videoWidth || media.naturalWidth || 16;
        const height = media.videoHeight || media.naturalHeight || 9;
        this.aspect = width / height;
        this.canvas.width = 640;
        this.canvas.height = Math.round(640 / this.aspect);
        this.frame = document.createElement('canvas');
        this.frame.width = this.canvas.width;
        this.frame.height = this.canvas.height;
        this.frame.getContext('2d').drawImage(media, 0, 0, this.frame.width, this.frame.height);

        this.editor.pause();
        this.dialog.classList.add('active');
        this.render();
    }

    close() {
        this.dialog.classList.remove('active');
        this.dragging = -1;
    }

    size() {
        return { length: Number(this.lengthInput.value), width: Number(this.widthInput.value) };
    }

    /** The field from the current corners and size, or null. */
    field() {
        const { length, width } = this.size();
        if (!(length > 0 && length <= 500 && width > 0 && width <= 500)) return null;
        return PitchField.create({ corners: this.corners, length, width });
    }

    save() {
        if (!this.field()) {
            this.info.textContent = 'Not saved: the corners or the size do not make a field.';
            this.info.classList.add('form-warning');
            return;
        }
        this.editor.drawing.setCalibration({ corners: this.corners, ...this.size() });
        this.close();
        this.editor.app.showToast('Field saved');
    }

    remove() {
        this.editor.drawing.setCalibration(null);
        this.close();
        this.editor.app.showToast('Field removed');
    }

    // ── Dragging the corners ────────────────────────────────────────────────

    toCanvas([x, y]) {
        return [x * this.canvas.width, y * this.canvas.height];
    }

    pointer(e) {
        const box = this.canvas.getBoundingClientRect();
        // The canvas may be shown smaller than its size
        return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
    }

    start(e) {
        const [px, py] = this.pointer(e);
        const box = this.canvas.getBoundingClientRect();
        let best = -1;
        let bestDistance = EditorFieldDialog.HANDLE;
        this.corners.forEach(([x, y], i) => {
            const distance = Math.hypot((x - px) * box.width, (y - py) * box.height);
            if (distance <= bestDistance) {
                best = i;
                bestDistance = distance;
            }
        });
        this.dragging = best;
        if (best >= 0) this.canvas.setPointerCapture(e.pointerId);
    }

    move(e) {
        if (this.dragging < 0) return;
        const [x, y] = this.pointer(e);
        this.corners[this.dragging] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
        this.render();
    }

    render() {
        const ctx = this.ctx;
        ctx.drawImage(this.frame, 0, 0);
        const points = this.corners.map(p => this.toCanvas(p));
        const field = this.field();

        ctx.save();
        ctx.lineWidth = 2;
        ctx.strokeStyle = field ? '#FFEB3B' : '#F44336';
        ctx.fillStyle = 'rgba(255, 235, 59, 0.12)';
        ctx.beginPath();
        points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (field) {
            // Halfway line and center circle, to check the fit
            const { length, width } = this.size();
            const line = [[length / 2, 0], [length / 2, width]].map(g => this.toCanvas(PitchField.toPicture(field, g)));
            ctx.beginPath();
            ctx.moveTo(...line[0]);
            ctx.lineTo(...line[1]);
            const radius = Math.min(9.15, width / 4);
            for (let k = 0; k <= 48; k++) {
                const t = (k / 48) * Math.PI * 2;
                const p = this.toCanvas(PitchField.toPicture(field, [length / 2 + radius * Math.cos(t), width / 2 + radius * Math.sin(t)]));
                if (k === 0) ctx.moveTo(...p);
                else ctx.lineTo(...p);
            }
            ctx.stroke();
        }

        points.forEach(([x, y], i) => {
            ctx.beginPath();
            ctx.arc(x, y, 10, 0, Math.PI * 2);
            ctx.fillStyle = '#0ea5e9';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = '600 12px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(i + 1), x, y);
        });
        ctx.restore();

        this.info.classList.toggle('form-warning', !field);
        if (field) {
            const { length, width } = this.size();
            const angle = PitchField.viewAngle(field, [length / 2, width / 2], this.aspect);
            this.info.textContent = `View angle at the center of the field: ${Math.round(angle)}°. It changes over the field: far away circles look flatter.`;
        } else {
            this.info.textContent = 'The corners or the size do not make a field.';
        }
    }
}
