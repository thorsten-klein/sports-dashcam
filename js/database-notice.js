/**
 * DatabaseNotice - the app does not start: say why, instead of a page that
 * does not react.
 *
 * - Another tab with an old version holds the database: the loading page says
 *   to close it. No "Reload" then: it does not help. After that, all goes on.
 * - Another tab with a newer version wants to update it: this tab is the old one.
 * - Any other error at the start.
 * - It takes long (e.g. an update of the database): the loading page says so.
 *   No quick "Reload" then: it would stop the work, and all starts from zero.
 *
 * When the start stops, no button of the app works. So nothing here needs it.
 */
class DatabaseNotice {
    static SLOW_MS = 5000; // then the loading page says why it takes longer
    static STUCK_MS = 90000; // then it also has a button to reload

    constructor(app) {
        this.app = app;
        this.from = Date.now();
        this.timers = [
            setInterval(() => this.slow(), 1000), // the seconds count up
            setTimeout(() => this.stuck(), DatabaseNotice.STUCK_MS)
        ];
        document.getElementById('loadingReload').addEventListener('click', () => this.app.settingsController.reloadApp());
        app.cacheManager.onBlocked = () => this.blocked();
        app.cacheManager.onNewer = () => this.newer();
    }

    /** The database does not even open. An update of it is another step. */
    get opening() {
        return this.app.cacheManager.step.startsWith('open ');
    }

    slow() {
        if (Date.now() - this.from < DatabaseNotice.SLOW_MS) return;
        if (this.opening) this.blocked();
        else document.getElementById('loadingSlow').classList.remove('hidden');
        document.getElementById('loadingDetails').textContent = this.details();
    }

    stuck() {
        if (!this.opening) document.getElementById('loadingReload').classList.remove('hidden');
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
        this.showOtherTab(false);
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

    /** Another tab holds the database. When it is closed, the start goes on by itself. */
    blocked() {
        this.showOtherTab(true);
    }

    showOtherTab(on) {
        document.getElementById('loadingOtherTab').classList.toggle('hidden', !on);
        document.getElementById('loadingText').classList.toggle('hidden', on);
    }

    /** Not while recording: the other tab waits and says so. */
    async newer() {
        if ([...this.app.videoRecorders.values()].some(r => r.isRecording)) return;
        this.app.cacheManager.db.close();
        await this.ask('A newer version of this app was opened in another tab. This one is old now. Reload it.');
        await this.app.settingsController.reloadApp();
    }
}
