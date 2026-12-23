/**
 * GamepadController - scene with gamepads. Unlike keyboards, the browser
 * tells gamepads apart: each has its own number while it is connected.
 * So several people can scene at once, and each scene says who made it.
 *
 * Buttons 1-10 scene A-J (standard layout: A, B, X, Y, LB, RB, LT, RT,
 * Back, Start). A pad can be linked to one camera: then it scenes only that
 * camera, else all recording cameras.
 *
 * Settings: `gamepads` = { [pad number]: { name, cameraId } }. The number
 * is the browser's: pads get 0, 1, 2... in the order they connect.
 */
class GamepadController {
    static POLL_MS = 30;

    constructor(app) {
        this.app = app;
        this.down = new Map(); // pad number -> buttons held down
        this.timer = null;
        window.addEventListener('gamepadconnected', () => this.update());
        window.addEventListener('gamepaddisconnected', () => this.update());
    }

    /** The connected pads (browsers keep empty places in the list). */
    pads() {
        if (!navigator.getGamepads) return [];
        return [...navigator.getGamepads()].filter(Boolean);
    }

    /** Settings of a pad: its name ("Pad 1") and its camera (null: all recording cameras). */
    config(index) {
        const saved = (this.app.settings.gamepads || {})[index] || {};
        return { name: saved.name || `Pad ${index + 1}`, cameraId: saved.cameraId || null };
    }

    /** A pad came or went: watch the buttons while any is connected; show the list again. */
    update() {
        const any = this.pads().length > 0;
        if (any && !this.timer) this.timer = setInterval(() => this.poll(), GamepadController.POLL_MS);
        if (!any && this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.app.remoteControl.render();
    }

    /** Check the buttons. A button scenes once when pressed, not again while held. */
    poll() {
        const seen = new Set();
        for (const pad of this.pads()) {
            seen.add(pad.index);
            const before = this.down.get(pad.index) || new Set();
            const now = new Set();
            pad.buttons.forEach((button, i) => { if (button.pressed) now.add(i); });
            this.down.set(pad.index, now);
            for (const i of now) if (!before.has(i)) this.press(pad, i);
        }
        for (const index of [...this.down.keys()]) if (!seen.has(index)) this.down.delete(index);
    }

    press(pad, button) {
        this.showPressed(pad.index, button);
        const label = SportsDashcamApp.SCENE_LETTERS[button];
        if (!label || !this.app.isSceneEnabled(label)) return;
        const { name, cameraId } = this.config(pad.index);
        this.app.recordingController.addSceneToAllCameras(label, Date.now(), { by: name, cameraId });
    }

    /** Show which button was pressed, so the user knows which pad is which. */
    showPressed(index, button) {
        const el = document.querySelector(`.remote-row[data-pad="${index}"] .remote-pressed`);
        if (!el) return;
        const label = SportsDashcamApp.SCENE_LETTERS[button];
        el.textContent = `Button ${button + 1}${label ? ` → Scene ${label}` : ''}`;
    }
}
