/**
 * PlayKey - Space plays or pauses the video that is open, in all screens
 * and also while a dialog is open over it:
 *
 *   the video player, a camera in fullscreen, the QuickEdit, the Studio
 *
 * Not in the Adjust dialog: it has no Play button.
 * In a text field Space stays a space. No video open: Space works as usual.
 */
class PlayKey {
    // Fields to type in. Not those for numbers: they need no space.
    static TEXT = ['textarea', ...['input:not([type])', 'input[type="text"]', 'input[type="search"]', 'input[type="password"]', 'input[type="url"]']
        .map(field => `${field}:not([inputmode="numeric"])`)].join(', ');

    constructor(app) {
        this.app = app;
        this.used = false; // this press played or paused
        // On window: before the keys of the screens, dialogs and menus
        window.addEventListener('keydown', (e) => this.down(e), true);
        window.addEventListener('keyup', (e) => this.up(e), true);
    }

    down(e) {
        if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey || this.app.isLocked) return;
        // Settings: waiting for the key of a tag
        if (!document.getElementById('hotkeyDetector').classList.contains('hidden')) return;
        // (a field in a closed dialog may keep the focus: that is not typing)
        if (e.target.matches?.(PlayKey.TEXT) && !e.target.closest('.dialog-overlay:not(.active)')) return;
        const toggle = this.target();
        if (!toggle) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.used = true;
        if (!e.repeat) toggle(); // held down: only once
    }

    /** A button "clicks" when Space goes up: not after play or pause. */
    up(e) {
        if (e.key !== ' ' || !this.used) return;
        this.used = false;
        e.preventDefault();
    }

    /** What plays or pauses the open video; null: none is open. */
    target() {
        const { videoPlayerDialog, cameraController, editorUI, settings } = this.app;
        if (videoPlayerDialog.classList.contains('active')) {
            const mjpeg = document.getElementById('mjpegPlayPause');
            if (mjpeg) return () => mjpeg.click();
            const video = document.getElementById('videoPlayer');
            return video && (() => (video.paused ? video.play().catch(() => {}) : video.pause()));
        }
        if (cameraController.timeshift) {
            // Space can be the key of a tag
            const tags = settings.hotkeys.some(hotkey => hotkey.type === 'keyboard' && hotkey.key === ' ');
            return tags ? null : () => cameraController.timeshift.togglePlay();
        }
        if (!editorUI.player || !editorUI.isShown()) return null;
        if (editorUI.analysis.adjust.isOpen) return null; // it has no Play button
        // The Studio keys can be changed: Space may be another one
        if (editorUI.main.classList.contains('studio') && AnalysisUI.commandKeys().play !== ' ') return null;
        return () => editorUI.togglePlay();
    }
}
