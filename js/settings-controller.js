/**
 * SettingsController - manages loading, saving and the settings dialog.
 *
 * Receives `app` for cross-module calls (renderHotkeysList, populateTagSelector,
 * videoRecorders, updateTagButtonVisibility).
 */

const DEFAULT_HOTKEYS = [
    // Tag A - 1, KeyA
    { type: 'keyboard', label: '1', tagLabel: 'A', key: '1', code: 'Digit1', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'a', tagLabel: 'A', key: 'a', code: 'KeyA', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag B - 2, KeyB
    { type: 'keyboard', label: '2', tagLabel: 'B', key: '2', code: 'Digit2', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'b', tagLabel: 'B', key: 'b', code: 'KeyB', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag C - 3, KeyC
    { type: 'keyboard', label: '3', tagLabel: 'C', key: '3', code: 'Digit3', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    { type: 'keyboard', label: 'c', tagLabel: 'C', key: 'c', code: 'KeyC', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },

    // Tag D - 4, KeyD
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
        this.teams = new TeamSettings(document.getElementById('teamLibList'), document.getElementById('teamLibAdd'));
        this.preTagInput = document.getElementById('preTagDuration');
        this.timeshiftInput = document.getElementById('timeshiftMinutes');
        this.fullVideoInput = document.getElementById('fullVideoMinutes');
        this.joinEveryInput = document.getElementById('joinEveryMinutes');
        // − and + next to a number: one step, within its min and max
        this.stepButtons = [...document.querySelectorAll('[data-step-for]')];
        this.stepButtons.forEach(button => {
            const input = document.getElementById(button.dataset.stepFor);
            button.addEventListener('click', () => {
                SettingsController.step(input, Number(button.dataset.step));
                input.dispatchEvent(new Event('input')); // e.g. the tag button preview
            });
            input.addEventListener('input', () => this.updateStepButtons());
        });
        // "Default: 10 s" under each number (its id is the name of the setting)
        document.querySelectorAll('[data-default-for]').forEach(el => {
            const value = SettingsController.DEFAULTS[el.dataset.defaultFor];
            el.textContent = `Default: ${Array.isArray(value) ? value.join(' ') : value}${el.dataset.unit}`;
        });
        // The mouse wheel on such a number: up is +, down is − (the dialog does not scroll)
        new Set(this.stepButtons.map(button => button.dataset.stepFor)).forEach(id => {
            const input = document.getElementById(id);
            input.addEventListener('wheel', (e) => {
                if (e.deltaY === 0) return;
                e.preventDefault();
                SettingsController.step(input, e.deltaY < 0 ? 1 : -1);
                input.dispatchEvent(new Event('input'));
            }, { passive: false });
        });
        this.postTagInput = document.getElementById('postTagDuration');
        this.tagToggles = document.getElementById('tagToggles');
        this.selectedTags = null; // the letters switched on in the open dialog; null: closed
        this.viewAngleInput = document.getElementById('editorViewAngle');
        this.freezeInput = document.getElementById('editorFreezeSeconds');
        this.lineWidthInput = document.getElementById('editorLineWidth');
        this.analysisInputs = ['analysisMomentPre', 'analysisMomentPost', 'analysisPhasePre', 'analysisPhasePost', 'analysisReaction']
            .map(id => document.getElementById(id));
        // Developer tab
        document.getElementById('reloadApp').addEventListener('click', () => this.reloadApp());
        document.getElementById('appLoadedAt').textContent = `This version was loaded at ${new Date().toLocaleString()}.`;
        this.debugInput = document.getElementById('debugMode');
        this.tabletInput = document.getElementById('tabletMode');
        this.renderEventToggles();
        this.keepScreenFastInput = document.getElementById('keepScreenFast');
        this.liveBufferInput = document.getElementById('liveBufferMs');
        this.keyFrameInput = document.getElementById('keyFrameEvery');
        this.errorLogInput = document.getElementById('errorLogOnScreen');
        this.devLogList = document.getElementById('devLogList');
        document.getElementById('devLogCopy').addEventListener('click', () => this.copyLog());
        document.getElementById('devLogClear').addEventListener('click', () => DevLog.clear());
        DevLog.onChange(() => { if (this.dialog.classList.contains('active')) this.renderLog(); });
        // Project → Save folder
        this.saveFolderInput = document.getElementById('saveToFolder');
        this.saveFolderInput.addEventListener('change', () => this.toggleSaveFolder());
        document.getElementById('chooseSaveFolder').addEventListener('click', () => this.chooseSaveFolder());
        // Project → Clear Data
        document.getElementById('clearRecordingCache').addEventListener('click', () => this.clearRecordingCache());
        document.getElementById('clearAllData').addEventListener('click', () => this.clearAllData());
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

    /** The settings before the user changes them. */
    static get DEFAULTS() {
        return {
            preTagDuration: 10,
            postTagDuration: 2,
            timeshiftMinutes: 15, // how far back rewinding goes; 0: to the start of the recording
            fullVideoMinutes: 15, // full videos are saved in parts this long; 0: one for the whole recording
            joinEveryMinutes: 0, // join the full video so far this often while recording; 0: only at Stop
            hotkeys: DEFAULT_HOTKEYS,
            enabledTags: ['A', 'B', 'C', 'D'], // the tag letters with a button (A to J)
            // Editor drawing
            editorViewAngleMode: 'basic', // 'basic': 17°, same shape everywhere; 'none': from above (90°); 'custom'
            editorViewAngle: 17, // default camera on the middle line, looking down 17°
            editorFreezeSeconds: 2,
            editorLineWidth: 4,
            // Studio export: seconds before / after an event
            analysisMomentPre: 10,
            analysisMomentPost: 2,
            analysisPhasePre: 0,
            analysisPhasePost: 0,
            analysisReaction: 1, // seconds: marked this much earlier while playing
            labels: [], // project labels: to pick, also before a video has them
            tabletMode: null, // true / false: set by hand; null: found out (SettingsController.isTablet)
            // Developer
            debug: false, // live fullscreen shows measurements (LiveStats)
            debugHiddenEvents: [], // kinds of events left out of its log
            keepScreenFast: false, // live fullscreen: keep the screen at 60 Hz
            liveBufferMs: 0, // phone cameras: hold live video this long (jitterBufferTarget)
            keyFrameEvery: 1000, // ms between key frames while recording
            errorLogOnScreen: false // DevLog box over the app
        };
    }

    load() {
        const defaultSettings = SettingsController.DEFAULTS;

        const saved = JSON.parse(localStorage.getItem('sportsDashcam_settings') || 'null') || {};
        const settings = { ...defaultSettings, ...saved };

        if (!settings.hotkeys || settings.hotkeys.length === 0) {
            settings.hotkeys = DEFAULT_HOTKEYS;
        } else {
            // Migration: add tagLabel to existing hotkeys that don't have it.
            // Gestures (of the old lock screen) are gone: only keys are left.
            settings.hotkeys = settings.hotkeys
                .filter(hotkey => hotkey.type === 'keyboard')
                .map(hotkey => (hotkey.tagLabel ? hotkey : { ...hotkey, tagLabel: 'A' }));
        }

        // Older settings had a number of tag buttons: the first letters
        if (!Array.isArray(saved.enabledTags) && saved.tagLabelCount) {
            settings.enabledTags = SportsDashcamApp.TAG_LETTERS.slice(0, saved.tagLabelCount);
        }
        if (!Array.isArray(settings.enabledTags)) settings.enabledTags = defaultSettings.enabledTags;
        settings.enabledTags = SettingsController.sortTags(settings.enabledTags);
        if (settings.enabledTags.length === 0) settings.enabledTags = SettingsController.DEFAULTS.enabledTags;
        delete settings.tagLabelCount;

        return settings;
    }

    saveToStorage() {
        localStorage.setItem('sportsDashcam_settings', JSON.stringify(this.app.settings));
    }

    // ── Dialog ────────────────────────────────────────────────────────────────

    open() {
        this.preTagInput.value = this.app.settings.preTagDuration;
        this.timeshiftInput.value = this.app.settings.timeshiftMinutes;
        this.fullVideoInput.value = this.app.settings.fullVideoMinutes;
        this.joinEveryInput.value = this.app.settings.joinEveryMinutes;
        this.postTagInput.value = this.app.settings.postTagDuration;
        this.selectedTags = [...this.app.settings.enabledTags];
        this.renderTagToggles();
        this.updateStepButtons();
        this.viewAngleInput.value = this.app.settings.editorViewAngle;
        this.setAngleMode(this.app.settings.editorViewAngleMode || 'basic');
        this.freezeInput.value = this.app.settings.editorFreezeSeconds;
        this.lineWidthInput.value = this.app.settings.editorLineWidth;
        this.analysisInputs.forEach(input => { input.value = this.app.settings[input.id]; });
        const s = this.app.settings;
        this.debugInput.checked = Boolean(s.debug);
        this.tabletInput.checked = SettingsController.tabletMode(s);
        document.getElementById('tabletModeHint').textContent = SettingsController.isTablet()
            ? 'On at the start when this device is a tablet. This device is a tablet.'
            : 'On at the start when this device is a tablet. This device is no tablet.';
        this.eventInputs().forEach(input => { input.checked = !(s.debugHiddenEvents || []).includes(input.dataset.event); });
        this.keepScreenFastInput.checked = Boolean(s.keepScreenFast);
        this.liveBufferInput.value = String(s.liveBufferMs || 0);
        this.keyFrameInput.value = String(s.keyFrameEvery || VideoRecorder.KEY_FRAME_EVERY);
        this.errorLogInput.checked = Boolean(s.errorLogOnScreen);
        this.renderLog();
        this.renderAnglePreview();
        this.labels = [...this.app.settings.labels];
        this.renderLabels();
        this.app.hotkeyController.renderHotkeysList();
        this.switchTab('app');
        this.dialog.classList.add('active');
    }

    close() {
        this.dialog.classList.remove('active');
        this.selectedTags = null;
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

    /**
     * Change a number input by `change`, within its min and max. 0 is a
     * number too (not "empty"); an empty field counts as its min.
     */
    static step(input, change) {
        const min = Number(input.min);
        const max = Number(input.max);
        const value = parseInt(input.value);
        input.value = Math.min(max, Math.max(min, (Number.isNaN(value) ? min : value) + change));
    }

    /** − is grey at the lowest value, + at the highest. */
    updateStepButtons() {
        this.stepButtons.forEach(button => {
            const input = document.getElementById(button.dataset.stepFor);
            const value = parseInt(input.value);
            const limit = Number(button.dataset.step) < 0 ? Number(input.min) : Number(input.max);
            button.disabled = value === limit;
        });
    }

    /** Known letters only, each once, in the order A to J. */
    static sortTags(tags) {
        return SportsDashcamApp.TAG_LETTERS.filter(label => tags.includes(label));
    }

    /** The letters switched on: as chosen in the open dialog, else as saved. */
    currentTags() {
        return this.selectedTags || this.app.settings.enabledTags;
    }

    /**
     * A to J: tap a letter to switch its tag button on or off. Off is grey,
     * on has a white ring. At least one stays on.
     */
    renderTagToggles() {
        this.tagToggles.innerHTML = '';
        SportsDashcamApp.TAG_LETTERS.forEach(label => {
            const on = this.selectedTags.includes(label);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'tag-toggle' + (on ? ' on' : '');
            button.textContent = label;
            button.title = on ? `Tag ${label}: on (tap to switch off)` : `Tag ${label}: off (tap to switch on)`;
            button.setAttribute('aria-pressed', String(on));
            button.dataset.tag = label;
            SportsDashcamApp.paintTag(button, label);
            button.addEventListener('click', () => this.toggleTag(label));
            this.tagToggles.appendChild(button);
        });
    }

    toggleTag(label) {
        if (this.selectedTags.includes(label)) {
            if (this.selectedTags.length === 1) {
                this.app.showToast('At least one tag button stays on');
                return;
            }
            this.selectedTags = this.selectedTags.filter(l => l !== label);
        } else {
            this.selectedTags = SettingsController.sortTags([...this.selectedTags, label]);
        }
        this.renderTagToggles();
    }

    save() {
        const preTagDuration = parseInt(this.preTagInput.value);
        const postTagDuration = parseInt(this.postTagInput.value);

        if (preTagDuration < 0 || preTagDuration > 120 || postTagDuration < 0 || postTagDuration > 120) return;
        const timeshiftMinutes = Number(this.timeshiftInput.value);
        const fullVideoMinutes = Number(this.fullVideoInput.value);
        const joinEveryMinutes = Number(this.joinEveryInput.value);
        const minutesOk = (value) => Number.isInteger(value) && value >= 0 && value <= 600;
        if (!minutesOk(timeshiftMinutes) || !minutesOk(fullVideoMinutes) || !minutesOk(joinEveryMinutes)) return;
        const viewAngle = Number(this.viewAngleInput.value);
        const freeze = Math.round(Number(this.freezeInput.value) * 2) / 2; // 0.5 s steps
        const lineWidth = Number(this.lineWidthInput.value);
        if (!(viewAngle >= 5 && viewAngle <= 90) || !(freeze >= 0.5 && freeze <= 60) || !(lineWidth >= 1 && lineWidth <= 20)) return;
        const analysisSeconds = this.analysisInputs.map(input => Number(input.value));
        if (!analysisSeconds.every(v => Number.isFinite(v) && v >= 0 && v <= 300)) return;

        this.app.settings.preTagDuration = preTagDuration;
        this.app.settings.postTagDuration = postTagDuration;
        this.app.settings.timeshiftMinutes = timeshiftMinutes;
        this.app.settings.fullVideoMinutes = fullVideoMinutes;
        this.app.settings.joinEveryMinutes = joinEveryMinutes;
        this.app.remoteControl.save();
        this.app.settings.enabledTags = [...this.currentTags()];
        this.app.settings.editorViewAngleMode = this.angleMode;
        this.app.settings.editorViewAngle = viewAngle;
        this.app.settings.editorFreezeSeconds = freeze;
        this.app.settings.editorLineWidth = lineWidth;
        this.analysisInputs.forEach((input, i) => { this.app.settings[input.id] = analysisSeconds[i]; });
        this.app.settings.labels = this.labels;
        this.app.settings.debug = this.debugInput.checked;
        // Like the device: back to automatic
        this.app.settings.tabletMode = this.tabletInput.checked === SettingsController.isTablet() ? null : this.tabletInput.checked;
        SettingsController.applyTabletMode(this.app.settings);
        this.app.settings.debugHiddenEvents = this.eventInputs().filter(input => !input.checked).map(input => input.dataset.event);
        this.app.settings.keepScreenFast = this.keepScreenFastInput.checked;
        this.app.settings.liveBufferMs = Number(this.liveBufferInput.value);
        this.app.settings.keyFrameEvery = Number(this.keyFrameInput.value);
        this.app.settings.errorLogOnScreen = this.errorLogInput.checked;
        this.saveToStorage();
        this.app.editorUI.detection.follow(); // a longer default duration: follow the players further
        DevLog.show(this.app.settings.errorLogOnScreen);
        this.app.cameraController.setLiveBuffer(this.app.settings.liveBufferMs);
        // The filters show the project labels too
        this.app.tagUI.refreshLabelFilters();
        this.app.tagUI.applyTagFilters();
        this.app.fullVideoUI.refreshLabelFilters();
        this.app.fullVideoUI.applyLabelFilters();
        this.app.editorUI.board.render();
        this.app.editorUI.renderDrawings(); // the ones with the default time

        this.app.videoRecorders.forEach(recorder => recorder.updateSettings(this.app.settings));
        this.app.updateTagButtonVisibility();
        this.close();
    }

    /**
     * A tablet: a touch screen, at least 600 px on its short side (not a phone).
     * iPads say they are a Mac, but they have touch points.
     */
    static isTablet() {
        const touch = navigator.maxTouchPoints > 1 && window.matchMedia('(pointer: coarse), (any-pointer: coarse)').matches;
        return touch && Math.min(screen.width, screen.height) >= 600;
    }

    /** Tablet mode on? Set by hand, else found out. */
    static tabletMode(settings) {
        return typeof settings.tabletMode === 'boolean' ? settings.tabletMode : SettingsController.isTablet();
    }

    /** The class "tablet-mode" on <html>: CSS and code can ask for it. */
    static applyTabletMode(settings) {
        document.documentElement.classList.toggle('tablet-mode', SettingsController.tabletMode(settings));
    }

    /** Like "12.3 MB". */
    static formatBytes(bytes) {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
        if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
        return `${(bytes / 1073741824).toFixed(2)} GB`;
    }

    /** Bytes of this app's keys in localStorage (2 bytes a character). */
    static settingsBytes() {
        let bytes = 0;
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key.startsWith('sportsDashcam')) bytes += (key.length + (localStorage.getItem(key) || '').length) * 2;
        }
        return bytes;
    }

    /** Project → Clear Data: how much is stored now. */
    /** The folder switch: on when a folder is chosen; grey where the browser cannot. */
    renderSaveFolder() {
        const folder = this.app.saveFolder;
        const supported = SaveFolder.supported;
        document.getElementById('saveFolderGroup').classList.toggle('unsupported', !supported);
        document.getElementById('saveFolderUnsupported').classList.toggle('hidden', supported);
        this.saveFolderInput.disabled = !supported;
        this.saveFolderInput.checked = Boolean(folder.handle);
        document.getElementById('chooseSaveFolder').disabled = !supported || !folder.handle;
        document.getElementById('saveFolderName').textContent = folder.name || '';
    }

    async toggleSaveFolder() {
        if (this.saveFolderInput.checked) await this.chooseSaveFolder();
        else await this.app.saveFolder.forget();
        this.renderSaveFolder();
    }

    async chooseSaveFolder() {
        try {
            await this.app.saveFolder.choose();
        } catch (error) {
            if (error.name !== 'AbortError') {
                console.error('Could not choose the folder:', error);
                this.app.showToast('Could not use this folder');
            }
        }
        this.renderSaveFolder();
    }

    async renderStorage() {
        const set = (id, text) => { document.getElementById(id).textContent = text; };
        const size = SettingsController.formatBytes;
        const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
        try {
            const stats = await this.app.cacheManager.storageStats();
            const cacheBytes = stats.recordings.bytes + stats.frames.bytes + stats.indices.bytes;
            const cacheCount = stats.recordings.count + stats.frames.count + stats.indices.count;
            set('storageRecordings', `${size(cacheBytes)} · ${count(cacheCount, 'item', 'items')}`);
            set('storageClips', `${size(stats.clips.bytes)} · ${count(stats.clips.count, 'video', 'videos')}`);
            set('storageThumbnails', `${size(stats.thumbnails.bytes)} · ${stats.thumbnails.count}`);
        } catch (error) {
            console.warn('Could not measure the stored data:', error);
            ['storageRecordings', 'storageClips', 'storageThumbnails'].forEach(id => set(id, '?'));
        }
        set('storageSettings', size(SettingsController.settingsBytes()));
        // The browser's own number: all of this site, with what it needs itself
        const estimate = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null;
        set('storageTotal', estimate && estimate.usage !== undefined
            ? `${size(estimate.usage)} used of ${size(estimate.quota)}`
            : '?');
    }

    isRecording() {
        return [...this.app.videoRecorders.values()].some(recorder => recorder.isRecording);
    }

    async clearRecordingCache() {
        if (this.isRecording()) {
            this.app.showToast('Stop recording first');
            return;
        }
        if (!(await Modal.confirm('Clear the cache (recording buffer, scrub previews and video indices)? Saved videos stay.', { ok: 'Clear cache', danger: true }))) return;
        await this.app.cacheManager.clearCache();
        this.app.showToast('Cache cleared');
        await this.renderStorage();
    }

    async clearAllData() {
        if (!(await Modal.confirm('Clear all data? This removes all videos, tags, full videos, cameras, settings and the cache on this device. It cannot be undone.', { ok: 'Clear all data', danger: true }))) return;
        this.app.videoRecorders.forEach(recorder => recorder.stop());
        const cache = this.app.cacheManager;
        await cache.clearClips();
        await cache.clearRecordings();
        await cache.clearThumbnails();
        await this.app.saveFolder.forget();
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key.startsWith('sportsDashcam')) keys.push(key);
        }
        keys.forEach(key => localStorage.removeItem(key));
        this.app.showToast('All data cleared. Reloading...');
        setTimeout(() => this.app.reloadPage(), 1000);
    }

    /** One switch per kind of event in the Debug log (LiveStats.EVENTS). */
    renderEventToggles() {
        const box = document.getElementById('debugEventToggles');
        Object.entries(LiveStats.EVENTS).forEach(([kind, meaning]) => {
            const id = `debugEvent-${kind.replace(/\s+/g, '-')}`;
            const row = document.createElement('label');
            row.className = 'toggle-row toggle-row-small';
            row.htmlFor = id;
            row.title = meaning;
            row.innerHTML = `<span><code></code> <small></small></span>
                <input type="checkbox" role="switch" class="toggle-switch toggle-switch-small" id="${id}">`;
            row.querySelector('code').textContent = kind;
            row.querySelector('small').textContent = meaning;
            row.querySelector('input').dataset.event = kind;
            box.appendChild(row);
        });
    }

    eventInputs() {
        return [...document.querySelectorAll('#debugEventToggles input')];
    }

    /** Get all script and style files new from the server (not from the cache), then reload. Asked first while recording. */
    async reloadApp() {
        const recording = [...this.app.videoRecorders.values()].some(r => r.isRecording);
        if (recording && !(await Modal.confirm('A recording is running. It stops when the app reloads.', { ok: 'Reload', danger: true }))) return;
        const urls = [...document.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map(el => el.src || el.href);
        const status = document.getElementById('reloadAppStatus');
        const button = document.getElementById('reloadApp');
        button.disabled = true;
        let done = 0;
        let failed = 0;
        const show = () => { status.textContent = `Loading files: ${done} of ${urls.length}${failed ? `, ${failed} failed` : ''}`; };
        show();
        await Promise.all(urls.map(url => fetch(url, { cache: 'reload' })
            .then(response => { if (!response.ok) failed++; }, () => { failed++; })
            .finally(() => { done++; show(); })));
        status.textContent = `${urls.length - failed} of ${urls.length} files new${failed ? ` (${failed} failed)` : ''}. Starting again ...`;
        // Long enough to read it
        await new Promise(resolve => setTimeout(resolve, SettingsController.RELOAD_PAUSE));
        SettingsController.reload();
    }

    static RELOAD_PAUSE = 1000; // ms: the result shows this long before the reload

    static reload() {
        location.reload();
    }

    /** All collected warnings and errors, newest first. */
    renderLog() {
        this.devLogList.textContent = DevLog.lines.length ? [...DevLog.lines].reverse().join('\n') : 'No warnings or errors';
    }

    async copyLog() {
        try {
            await navigator.clipboard.writeText(DevLog.text());
            this.app.showToast('Log copied');
        } catch (error) {
            // No clipboard (e.g. plain HTTP): select it, to copy by hand
            const range = document.createRange();
            range.selectNodeContents(this.devLogList);
            const selection = getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            this.app.showToast('Selected. Copy it by hand.');
        }
    }

    switchTab(tab) {
        document.getElementById('generalSettingsTab').classList.toggle('active', tab === 'general');
        document.getElementById('appSettingsTab').classList.toggle('active', tab === 'app');
        document.getElementById('appSettingsContent').classList.toggle('hidden', tab !== 'app');
        document.getElementById('teamsSettingsTab').classList.toggle('active', tab === 'teams');
        document.getElementById('teamsSettingsContent').classList.toggle('hidden', tab !== 'teams');
        if (tab === 'teams') this.teams.render();
        document.getElementById('hotkeySettingsTab').classList.toggle('active', tab === 'hotkey');
        document.getElementById('remoteSettingsTab').classList.toggle('active', tab === 'remote');
        document.getElementById('remoteSettingsContent').classList.toggle('hidden', tab !== 'remote');
        document.getElementById('projectSettingsTab').classList.toggle('active', tab === 'project');
        document.getElementById('editorSettingsTab').classList.toggle('active', tab === 'editor');
        document.getElementById('developerSettingsTab').classList.toggle('active', tab === 'developer');
        document.getElementById('editorSettingsContent').classList.toggle('hidden', tab !== 'editor');
        document.getElementById('developerSettingsContent').classList.toggle('hidden', tab !== 'developer');
        document.getElementById('generalSettingsContent').classList.toggle('hidden', tab !== 'general');
        document.getElementById('hotkeySettingsContent').classList.toggle('hidden', tab !== 'hotkey');
        document.getElementById('projectSettingsContent').classList.toggle('hidden', tab !== 'project');
        document.getElementById('hotkeyControlsBar').classList.toggle('hidden', tab !== 'hotkey');

        // On narrow screens the tab row scrolls: show the picked tab in full
        Utils.showInScrollRow(document.querySelector('.settings-tab.active'));

        if (tab === 'project') {
            this.renderStorage();
            this.renderSaveFolder();
        }

        if (tab === 'remote') this.app.remoteControl.open();

        if (tab === 'hotkey') {
            this.app.hotkeyController.renderHotkeysList();
            this.app.hotkeyController.populateTagSelector();
        }
    }
}
