/**
 * DatabaseNotice - the app does not start: say why, instead of a page that
 * does not react.
 *
 * - The database is old, and another tab still uses it: it cannot be updated.
 * - Another tab with a newer version wants to update it: this tab is the old one.
 * - Any other error at the start.
 * - It takes long (most often an old tab blocks the database): the loading page says so.
 *   No quick "Reload" then: it would stop the work, and all starts from zero.
 *
 * When the start stops, no button of the app works. So nothing here needs it.
 */
class DatabaseNotice {
    static SLOW_MS = 8000; // the loading page says that it takes longer
    static STUCK_MS = 90000; // then it also has a button to reload

    constructor(app) {
        this.app = app;
        this.waiting = false; // for another tab
        this.from = Date.now();
        this.log = new StartLog(this.from);
        this.timers = [
            setInterval(() => this.slow(), 1000), // the seconds count up
            setTimeout(() => document.getElementById('loadingReload').classList.remove('hidden'), DatabaseNotice.STUCK_MS)
        ];
        document.getElementById('loadingReload').addEventListener('click', () => this.app.settingsController.reloadApp());
        app.cacheManager.onBlocked = () => this.blocked();
        app.cacheManager.onNewer = () => this.newer();
    }

    slow() {
        if (Date.now() - this.from < DatabaseNotice.SLOW_MS) return;
        document.getElementById('loadingSlow').classList.remove('hidden');
        document.getElementById('loadingDetails').textContent = this.details();
        this.log.step(this.app.cacheManager.step);
        if (!this.log.checked) this.log.check();
    }

    /** What to tell when asking for help. */
    details(error = null) {
        const where = /[\w-]+\.js[^\s)]*:\d+/.exec(error?.stack || '');
        return [this.app.cacheManager.step, `${Math.round((Date.now() - this.from) / 1000)} s`,
            error && `${error.name}: ${error.message}`, where?.[0]].filter(Boolean).join(' · ');
    }

    stopTimers() {
        this.timers.forEach(timer => clearInterval(timer)); // for both kinds
    }

    async ask(text) {
        await Modal.alert(text, { title: 'Load the app again', ok: 'Reload' });
    }

    /** The database is open. */
    opened() {
        if (!this.waiting) return;
        this.waiting = false;
        Modal.close(false);
    }

    /** The app works. */
    started() {
        this.stopTimers();
    }

    /** The app did not start. */
    async failed(error) {
        this.stopTimers();
        await this.ask(`The app could not start. Reload it. Your videos are safe. (${this.details(error)})`);
        await this.app.settingsController.reloadApp();
    }

    /** If the database opens meanwhile, the message goes away. */
    async blocked() {
        this.waiting = true;
        await this.ask('An old version of this app is still open in another tab or window. Close it. Then the app goes on here by itself.');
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
