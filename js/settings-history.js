/**
 * SettingsHistory - undo and redo in the settings dialog, from when it opens
 * until it closes. Many parts save settings, so it looks at what is stored
 * a few times a second and keeps each state.
 *
 * In it: the settings, teams, presets and all keys. Not in it: linked phones
 * and devices, the folder, deleted data, and the keys of a video that is open
 * in the Studio (they are undone there).
 */
class SettingsHistory {
    static LOOK_MS = 400;

    constructor(app) {
        this.app = app;
        this.undoButton = document.getElementById('settingsUndo');
        this.redoButton = document.getElementById('settingsRedo');
        this.undoButton.addEventListener('click', () => this.go(this.undoStack, this.redoStack));
        this.redoButton.addEventListener('click', () => this.go(this.redoStack, this.undoStack));
    }

    static get KEYS() {
        return [TeamLibrary.KEY, PresetLibrary.KEY, PresetLibrary.ACTIVE_KEY, AnalysisUI.KEYS_KEY, EditorDrawing.KEYS_KEY, Analysis.SETUP_KEY];
    }

    /** The dialog opens: nothing to undo yet. */
    start() {
        this.stop();
        this.undoStack = [];
        this.redoStack = [];
        this.now = this.read();
        this.show();
        this.timer = setInterval(() => this.look(), SettingsHistory.LOOK_MS);
    }

    stop() {
        clearInterval(this.timer);
    }

    /** All settings as text. */
    read() {
        const { remotes, tagNames: sceneNames, ...settings } = this.app.settings;
        // An empty name is no name
        settings.tagNames = Object.fromEntries(Object.entries(sceneNames || {}).filter(([, name]) => name));
        const sorted = Object.fromEntries(Object.keys(settings).sort().map(key => [key, settings[key]]));
        return JSON.stringify({ settings: sorted, storage: SettingsHistory.KEYS.map(key => localStorage.getItem(key)) });
    }

    /** Something changed since the last look: one step. */
    look() {
        const state = this.read();
        if (state === this.now) return;
        this.undoStack.push(this.now);
        this.redoStack.length = 0;
        this.now = state;
        this.show();
    }

    show() {
        this.undoButton.disabled = !this.undoStack.length;
        this.redoButton.disabled = !this.redoStack.length;
    }

    go(from, to) {
        this.look(); // changed just now
        if (!from.length) return; // redo, but there was a new change
        to.push(this.now);
        this.put(JSON.parse(from.pop()));
        this.now = this.read();
        this.show();
    }

    put({ settings, storage }) {
        const { app } = this;
        SettingsHistory.KEYS.forEach((key, i) => {
            if (storage[i] === null) localStorage.removeItem(key);
            else localStorage.setItem(key, storage[i]);
        });
        Object.assign(app.settings, settings); // the same object: other parts keep it
        app.settingsController.showAgain();
        const { analysis } = app.editorUI;
        AnalysisUI.showKeys();
        analysis.toolKeysChanged();
        analysis.renderSetup();
    }
}
