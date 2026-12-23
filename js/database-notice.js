/**
 * DatabaseNotice - the app and its database do not fit together: say so at
 * once and load the app again. Without this the page would just stay empty.
 *
 * - The app files are old, the database is newer (old files from a cache, or
 *   an older version on the server at the same address).
 * - The database is old, and another tab still uses it: it cannot be updated.
 * - Another tab with a newer version wants to update it: this tab is the old one.
 * - Any other error at the start, or no answer from the database.
 *
 * When the start stops, no button of the app works. So nothing here needs it.
 */
class DatabaseNotice {
    static TRIED_KEY = 'sportsDashcam_oldFiles'; // in this tab: loaded again already

    static SLOW_MS = 8000; // the database did not open for this long

    constructor(app) {
        this.app = app;
        this.waiting = false; // for another tab, or a slow database
        this.timer = setTimeout(() => this.wait('The app does not start: its database does not answer. Close other tabs of this app, then reload. Your videos are safe.'), DatabaseNotice.SLOW_MS);
        app.cacheManager.onBlocked = () => this.blocked();
        app.cacheManager.onNewer = () => this.newer();
    }

    async ask(text) {
        await Modal.alert(text, { title: 'Load the app again', ok: 'Reload' });
    }

    /** The database is open: all fits. */
    opened() {
        clearTimeout(this.timer);
        sessionStorage.removeItem(DatabaseNotice.TRIED_KEY);
        if (!this.waiting) return;
        this.waiting = false;
        Modal.close(false);
    }

    /** The app did not start. */
    async failed(error) {
        clearTimeout(this.timer);
        if (error.name !== 'VersionError') {
            await this.ask(`The app could not start. Reload it. Your videos are safe. (${error.message})`);
            await this.app.settingsController.reloadApp();
            return;
        }
        const again = sessionStorage.getItem(DatabaseNotice.TRIED_KEY);
        sessionStorage.setItem(DatabaseNotice.TRIED_KEY, '1');
        await this.ask(again
            ? 'This is still an old version of the app. The server at this address has no newer one, or cannot be reached. Start the newest version there, then reload. Your videos are safe.'
            : 'This is an old version of the app. Your data was saved with a newer one. Reload to get the newest version. Your videos are safe.');
        await this.app.settingsController.reloadApp();
    }

    blocked() {
        clearTimeout(this.timer);
        return this.wait('An old version of this app is still open in another tab or window. Close it. Then the app goes on here by itself.');
    }

    /** Ask to reload. If the database opens meanwhile, the message goes away. */
    async wait(text) {
        this.waiting = true;
        await this.ask(text);
        if (this.waiting) await this.app.settingsController.reloadApp();
    }

    /** Not while recording: the other tab waits and says so. */
    async newer() {
        if ([...this.app.videoRecorders.values()].some(r => r.isRecording)) return;
        this.app.cacheManager.db.close();
        await this.ask('A newer version of this app was opened in another tab. This one is old now. Reload it.');
        await this.app.settingsController.reloadApp();
    }
}
