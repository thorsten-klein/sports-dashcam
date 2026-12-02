/**
 * SettingsController - manages loading, saving and the settings dialog.
 *
 * Receives `app` for cross-module calls (renderHotkeysList, populateTagSelector,
 * videoRecorders, updateTagButtonVisibility).
 */

const DEFAULT_HOTKEYS = [
    // Tag A - Swipe Left, 1, KeyA
    { type: 'gesture', label: 'Swipe Left', tagLabel: 'A', gestureType: 'swipe', direction: 'left' },
    { type: 'keyboard', label: '1', tagLabel: 'A', key: '1', code: 'Digit1', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'a', tagLabel: 'A', key: 'a', code: 'KeyA', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag B - Swipe Right, 2, KeyB
    { type: 'gesture', label: 'Swipe Right', tagLabel: 'B', gestureType: 'swipe', direction: 'right' },
    { type: 'keyboard', label: '2', tagLabel: 'B', key: '2', code: 'Digit2', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'b', tagLabel: 'B', key: 'b', code: 'KeyB', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag C - Swipe Up, 3, KeyC
    { type: 'gesture', label: 'Swipe Up', tagLabel: 'C', gestureType: 'swipe', direction: 'up' },
    { type: 'keyboard', label: '3', tagLabel: 'C', key: '3', code: 'Digit3', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'c', tagLabel: 'C', key: 'c', code: 'KeyC', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag D - Swipe Down, 4, KeyD
    { type: 'gesture', label: 'Swipe Down', tagLabel: 'D', gestureType: 'swipe', direction: 'down' },
    { type: 'keyboard', label: '4', tagLabel: 'D', key: '4', code: 'Digit4', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'd', tagLabel: 'D', key: 'd', code: 'KeyD', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag E - 5, KeyE
    { type: 'keyboard', label: '5', tagLabel: 'E', key: '5', code: 'Digit5', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'e', tagLabel: 'E', key: 'e', code: 'KeyE', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag F - 6, KeyF
    { type: 'keyboard', label: '6', tagLabel: 'F', key: '6', code: 'Digit6', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'f', tagLabel: 'F', key: 'f', code: 'KeyF', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag G - 7, KeyG
    { type: 'keyboard', label: '7', tagLabel: 'G', key: '7', code: 'Digit7', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'g', tagLabel: 'G', key: 'g', code: 'KeyG', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag H - 8, KeyH
    { type: 'keyboard', label: '8', tagLabel: 'H', key: '8', code: 'Digit8', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'h', tagLabel: 'H', key: 'h', code: 'KeyH', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag I - 9, KeyI
    { type: 'keyboard', label: '9', tagLabel: 'I', key: '9', code: 'Digit9', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'i', tagLabel: 'I', key: 'i', code: 'KeyI', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag J - 0, KeyJ
    { type: 'keyboard', label: '0', tagLabel: 'J', key: '0', code: 'Digit0', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'j', tagLabel: 'J', key: 'j', code: 'KeyJ', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }
];

class SettingsController {
    constructor(app) {
        this.app = app;
        this.dialog = document.getElementById('settingsDialog');
        this.preTagInput = document.getElementById('preTagDuration');
        this.postTagInput = document.getElementById('postTagDuration');
        this.tagLabelCountInput = document.getElementById('tagLabelCount');
        this.viewAngleInput = document.getElementById('editorViewAngle');
        this.freezeInput = document.getElementById('editorFreezeSeconds');
        this.lineWidthInput = document.getElementById('editorLineWidth');
        this.viewAngleInput.addEventListener('input', () => this.renderAnglePreview());
        this.angleModeButtons = document.querySelectorAll('[data-angle-mode]');
        this.angleModeButtons.forEach(button => button.addEventListener('click', () => this.setAngleMode(button.dataset.angleMode)));
    }

    /** View angle: 'basic' (17°, same shape everywhere), 'none' (from above, 90°) or 'custom' (slider and preview). */
    setAngleMode(mode) {
        this.angleMode = mode;
        this.angleModeButtons.forEach(button => button.classList.toggle('active', button.dataset.angleMode === mode));
        document.getElementById('editorViewAngleCustom').classList.toggle('hidden', mode !== 'custom');
    }

    /** Show how a circle on the pitch looks at the chosen view angle. */
    renderAnglePreview() {
        const angle = Number(this.viewAngleInput.value);
        document.getElementById('editorViewAngleValue').textContent = `${angle}°`;
        const canvas = document.getElementById('editorAnglePreview');
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#2e7d32'; // pitch
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(255, 235, 59, 0.25)';
        ctx.strokeStyle = '#FFEB3B';
        ctx.lineWidth = 3;

        // A circle and a rectangle on the pitch, seen by the default camera
        const picture = { x: 0, y: 0, w: canvas.width, h: canvas.height };
        const view = { field: EditorDrawing.defaultField(angle, canvas.width / canvas.height) };
        const ground = (x, y) => PitchField.toPicture(view.field, PitchField.toGround(view.field, [x, y]));
        const shapes = [
            { tool: 'circle', points: [[0.3, 0.55], ground(0.38, 0.55)] },
            { tool: 'rect', points: [[0.55, 0.3], [0.85, 0.85]] }
        ];
        shapes.forEach(shape => {
            ctx.beginPath();
            EditorDrawing.outline(shape, picture, view).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        });
    }

    // ── Persistence ──────────────────────────────────────────────────────────

    load() {
        const defaultSettings = {
            preTagDuration: 10,
            postTagDuration: 2,
            hotkeys: DEFAULT_HOTKEYS,
            tagLabelCount: 4,
            enabledTags: ['A', 'B', 'C', 'D'],
            // Editor drawing
            editorViewAngleMode: 'basic', // 'basic': 17°, same shape everywhere; 'none': from above (90°); 'custom'
            editorViewAngle: 17, // default camera on the middle line, looking down 17°
            editorFreezeSeconds: 3,
            editorLineWidth: 4,
            labels: [] // project labels: to pick, also before a video has them
        };

        const saved = localStorage.getItem('sportsDashcam_settings');
        const settings = saved ? { ...defaultSettings, ...JSON.parse(saved) } : defaultSettings;

        if (!settings.hotkeys || settings.hotkeys.length === 0) {
            settings.hotkeys = DEFAULT_HOTKEYS;
        } else {
            // Migration: add tagLabel to existing hotkeys that don't have it
            settings.hotkeys = settings.hotkeys.map(hotkey =>
                hotkey.tagLabel ? hotkey : { ...hotkey, tagLabel: 'A' }
            );
        }

        if (!settings.enabledTags) {
            settings.enabledTags = ['A', 'B', 'C', 'D'].slice(0, settings.tagLabelCount);
        }

        return settings;
    }

    saveToStorage() {
        localStorage.setItem('sportsDashcam_settings', JSON.stringify(this.app.settings));
    }

    // ── Dialog ────────────────────────────────────────────────────────────────

    open() {
        this.preTagInput.value = this.app.settings.preTagDuration;
        this.postTagInput.value = this.app.settings.postTagDuration;
        this.tagLabelCountInput.value = this.app.settings.tagLabelCount;
        this.renderTagCountPreview();
        this.viewAngleInput.value = this.app.settings.editorViewAngle;
        this.setAngleMode(this.app.settings.editorViewAngleMode || 'basic');
        this.freezeInput.value = this.app.settings.editorFreezeSeconds;
        this.lineWidthInput.value = this.app.settings.editorLineWidth;
        this.renderAnglePreview();
        this.labels = [...this.app.settings.labels];
        this.renderLabels();
        this.app.hotkeyController.renderHotkeysList();
        this.switchTab('general');
        this.dialog.classList.add('active');
    }

    close() {
        this.dialog.classList.remove('active');
    }

    /** Project labels: each with × to remove; + adds one. Saved with Save. */
    renderLabels() {
        const box = document.getElementById('projectLabels');
        box.innerHTML = '';
        this.labels.forEach(label => {
            const chip = document.createElement('span');
            chip.className = 'label-chip';
            chip.textContent = label;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'label-remove';
            remove.textContent = '×';
            remove.title = `Remove "${label}" (videos keep it)`;
            remove.addEventListener('click', () => {
                this.labels = this.labels.filter(l => l !== label);
                this.renderLabels();
            });
            chip.appendChild(remove);
            box.appendChild(chip);
        });
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'label-add';
        add.id = 'projectLabelAdd';
        add.textContent = '+';
        add.title = 'New label';
        add.addEventListener('click', () => this.addLabel());
        box.appendChild(add);
    }

    async addLabel() {
        const text = await Modal.prompt('', { title: 'New label', ok: 'Add' });
        const label = (text || '').trim();
        if (!label || this.labels.some(l => l.toLowerCase() === label.toLowerCase())) return;
        this.labels = [...this.labels, label].sort((a, b) => a.localeCompare(b));
        this.renderLabels();
    }

    adjustDuration(type, change) {
        const input = type === 'preTag' ? this.preTagInput : this.postTagInput;
        const newValue = Math.min(120, Math.max(0, (parseInt(input.value) || 10) + change));
        input.value = newValue;
    }

    adjustTagLabelCount(change) {
        const newValue = Math.min(10, Math.max(1, (parseInt(this.tagLabelCountInput.value) || 4) + change));
        this.tagLabelCountInput.value = newValue;
        this.renderTagCountPreview();
    }

    /** Show the active tag buttons for the chosen number, e.g. 5: A B C D E. */
    renderTagCountPreview() {
        const count = Math.min(10, Math.max(1, parseInt(this.tagLabelCountInput.value) || 1));
        const preview = document.getElementById('tagCountPreview');
        preview.innerHTML = '';
        Object.entries(SportsDashcamApp.TAG_COLORS).slice(0, count).forEach(([label, color]) => {
            const chip = document.createElement('span');
            chip.className = 'tag-count-chip';
            chip.textContent = label;
            chip.style.backgroundColor = color;
            preview.appendChild(chip);
        });
    }

    save() {
        const preTagDuration = parseInt(this.preTagInput.value);
        const postTagDuration = parseInt(this.postTagInput.value);
        const tagLabelCount = parseInt(this.tagLabelCountInput.value);

        if (preTagDuration < 0 || preTagDuration > 120 || postTagDuration < 0 || postTagDuration > 120) return;
        if (tagLabelCount < 1 || tagLabelCount > 10) return;
        const viewAngle = Number(this.viewAngleInput.value);
        const freeze = Math.round(Number(this.freezeInput.value) * 2) / 2; // 0.5 s steps
        const lineWidth = Number(this.lineWidthInput.value);
        if (!(viewAngle >= 5 && viewAngle <= 90) || !(freeze >= 0.5 && freeze <= 60) || !(lineWidth >= 1 && lineWidth <= 20)) return;

        const allTags = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
        this.app.settings.preTagDuration = preTagDuration;
        this.app.settings.postTagDuration = postTagDuration;
        this.app.settings.tagLabelCount = tagLabelCount;
        this.app.settings.enabledTags = allTags.slice(0, tagLabelCount);
        this.app.settings.editorViewAngleMode = this.angleMode;
        this.app.settings.editorViewAngle = viewAngle;
        this.app.settings.editorFreezeSeconds = freeze;
        this.app.settings.editorLineWidth = lineWidth;
        this.app.settings.labels = this.labels;
        this.saveToStorage();
        // The filters show the project labels too
        this.app.tagUI.refreshLabelFilters();
        this.app.tagUI.applyTagFilters();
        this.app.fullVideoUI.refreshLabelFilters();
        this.app.fullVideoUI.applyLabelFilters();
        this.app.editorUI.drawing.render();

        this.app.videoRecorders.forEach(recorder => recorder.updateSettings(this.app.settings));
        this.app.updateTagButtonVisibility();
        this.close();
    }

    switchTab(tab) {
        document.getElementById('generalSettingsTab').classList.toggle('active', tab === 'general');
        document.getElementById('hotkeySettingsTab').classList.toggle('active', tab === 'hotkey');
        document.getElementById('projectSettingsTab').classList.toggle('active', tab === 'project');
        document.getElementById('editorSettingsTab').classList.toggle('active', tab === 'editor');
        document.getElementById('editorSettingsContent').classList.toggle('hidden', tab !== 'editor');
        document.getElementById('generalSettingsContent').classList.toggle('hidden', tab !== 'general');
        document.getElementById('hotkeySettingsContent').classList.toggle('hidden', tab !== 'hotkey');
        document.getElementById('projectSettingsContent').classList.toggle('hidden', tab !== 'project');
        document.getElementById('hotkeyControlsBar').classList.toggle('hidden', tab !== 'hotkey');

        if (tab === 'hotkey') {
            this.app.hotkeyController.renderHotkeysList();
            this.app.hotkeyController.populateTagSelector();
        }
    }
}
