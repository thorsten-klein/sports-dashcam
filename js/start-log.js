/**
 * StartLog - for now: a log on the loading page when the start takes long, to
 * find out why it hangs on a device. It only reads, and opens one small
 * test database that is deleted again.
 */
class StartLog {
    static WAIT_MS = 5000; // no answer from a check for this long

    constructor(from) {
        this.from = from;
        this.lines = [];
        this.shownStep = '';
        this.element = document.getElementById('loadingLog');
    }

    add(text) {
        this.lines.push(`${((Date.now() - this.from) / 1000).toFixed(1)}s ${text}`);
        this.show();
    }

    /** A new step of the start: one line. */
    step(text) {
        if (text === this.shownStep) return;
        this.shownStep = text;
        this.add(`step: ${text}`);
    }

    show() {
        this.element.classList.remove('hidden');
        this.element.textContent = [...this.lines, ...DevLog.lines.slice(-10)].join('\n');
    }

    /** All checks, once. Each has its own time limit: one that hangs does not stop the others. */
    async check() {
        this.checked = true;
        const mb = (bytes) => `${Math.round(bytes / 1e6)} MB`;
        this.add(navigator.userAgent);
        await Promise.all([
            this.run('databases', async () => (await indexedDB.databases()).map(d => `${d.name} v${d.version}`).join(', ') || 'none'),
            this.run('new database', () => StartLog.probe()),
            this.run('storage', async () => {
                const { usage, quota } = await navigator.storage.estimate();
                return `${mb(usage)} of ${mb(quota)}`;
            }),
            this.run('offline copy', async () => ((await navigator.serviceWorker.getRegistrations()).length ? 'yes' : 'no'))
        ]);
        this.add('checks done');
    }

    async run(name, job) {
        const late = new Promise(resolve => setTimeout(() => resolve('NO ANSWER'), StartLog.WAIT_MS));
        const result = await Promise.race([job().catch(error => `ERROR ${error.name}: ${error.message}`), late]);
        this.add(`${name}: ${result}`);
    }

    /** Can this browser open any database? */
    static probe() {
        return new Promise((resolve, reject) => {
            const name = `SportsDashcamProbe${Date.now()}`;
            const request = indexedDB.open(name, 1);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                request.result.close();
                indexedDB.deleteDatabase(name);
                resolve('works');
            };
        });
    }
}
