const { test, expect } = require('./test-config');

// The app and its database do not fit together (old files, or an old tab):
// a message at once, and a button that gets all files new.

const DB = 'SportsDashcamDB';
const message = (page) => page.locator('#modalMessage');
const start = async (page) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
};
const ready = (page) => page.evaluate(() => window.sportsDashcamApp.ready);
const countReloads = (page) => page.evaluate(() => {
    window.__reloads = 0;
    SettingsController.RELOAD_PAUSE = 0;
    SettingsController.reload = () => { window.__reloads++; };
});
// Another tab of the same address, without the app
const otherTab = async (context) => {
    const tab = await context.newPage();
    await tab.route('**/empty', route => route.fulfill({ contentType: 'text/html', body: '<p>other</p>' }));
    await tab.goto('/empty');
    return tab;
};
const openAs = (tab, version) => tab.evaluate(([name, v]) => new Promise((resolve, reject) => {
    const request = indexedDB.open(name, v);
    request.onsuccess = () => { window.__db = request.result; resolve('open'); };
    request.onblocked = () => resolve('blocked');
    request.onerror = () => reject(request.error);
}), [DB, version]);

const works = (page) => page.evaluate(async () => {
    const { cacheManager } = window.sportsDashcamApp;
    await cacheManager.putSync({ clipId: 'x' });
    await cacheManager.storeClip('x', 'cam', new Blob(['video']), { duration: 1 });
    return { version: cacheManager.db.version, syncs: (await cacheManager.getSyncs()).length, clip: Boolean(await cacheManager.getClip('x')) };
});

test('the database of the last version, held open by an old tab: the app starts, nothing has to wait', async ({ page, context }) => {
    await start(page);
    await ready(page);
    const tab = await otherTab(context);
    expect(await openAs(tab, 7)).toBe('open'); // as the old app does; it stays open
    await page.reload();
    await ready(page);
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    expect(await works(page)).toEqual({ version: 7, syncs: 1, clip: true });
});

test('a newer version was here: the app opens its database as it is; the videos are there', async ({ page, context }) => {
    await start(page);
    await ready(page);
    await works(page);
    const tab = await otherTab(context);
    await page.goto('about:blank'); // the app is closed
    expect(await openAs(tab, 8)).toBe('open');
    await tab.close();
    await start(page);
    await ready(page);
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    expect(await page.evaluate(async () => Boolean(await window.sportsDashcamApp.cacheManager.getClip('x')))).toBe(true);
    expect(await works(page)).toEqual({ version: 8, syncs: 1, clip: true });
});

test('an old tab holds the old database: says so; closed: the app goes on by itself', async ({ page, context }) => {
    const tab = await otherTab(context);
    expect(await openAs(tab, 1)).toBe('open');
    await page.goto('/');
    await expect(message(page)).toContainText('still open in another tab');
    await countReloads(page);
    await tab.evaluate(() => window.__db.close());
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    await ready(page);
    expect(await page.evaluate(() => [Boolean(window.sportsDashcamApp.cacheManager.db), window.__reloads])).toEqual([true, 0]);
});

test('an old tab holds the old database: Reload', async ({ page, context }) => {
    const tab = await otherTab(context);
    expect(await openAs(tab, 1)).toBe('open');
    await page.goto('/');
    await expect(message(page)).toContainText('still open in another tab');
    await countReloads(page);
    await page.locator('#modalOk').click();
    await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
});

test('a newer version opens in another tab: this one asks to reload, but not while it records', async ({ page, context }) => {
    await start(page);
    await ready(page);
    await countReloads(page);
    const tab = await otherTab(context);
    await page.evaluate(() => window.sportsDashcamApp.videoRecorders.set('cam_x', { isRecording: true }));
    expect(await openAs(tab, 99)).toBe('blocked');
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        app.videoRecorders.delete('cam_x');
        app.cacheManager.db.onversionchange({ newVersion: null }); // deleted: no message
        app.cacheManager.db.onversionchange({ newVersion: 99 });
    });
    await expect(message(page)).toContainText('A newer version of this app was opened');
    await expect.poll(() => tab.evaluate(() => Boolean(window.__db))).toBe(true); // the other tab goes on
    await page.locator('#modalOk').click();
    await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
});

test('any other error at the start: a message, and Reload works although nothing else does', async ({ page }) => {
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
        CacheManager.prototype.init = async () => { throw new Error('Disk is broken'); };
    }));
    await start(page);
    await expect(message(page)).toContainText('The app could not start. Reload it. Your videos are safe.');
    await expect(message(page)).toContainText('Error: Disk is broken');
    await countReloads(page);
    await page.locator('#modalOk').click();
    await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
});

test('a slow database: the loading page asks to wait; much later it has a Reload button; then the app starts', async ({ page }) => {
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
        DatabaseNotice.SLOW_MS = 300;
        DatabaseNotice.STUCK_MS = 1500;
        const { init } = CacheManager.prototype;
        CacheManager.prototype.init = async function () {
            this.step = 'update X from 2';
            await new Promise(r => { window.__answer = r; });
            return init.call(this);
        };
    }));
    await start(page);
    await expect(page.locator('#loadingSlow')).toBeVisible();
    await expect(page.locator('#loadingDetails')).toContainText('update X from 2 · ');
    // The seconds count up one by one
    const seconds = await page.evaluate(() => new Promise(resolve => {
        const el = document.getElementById('loadingDetails');
        const seen = [];
        new MutationObserver(() => { seen.push(Number(/(\d+) s/.exec(el.textContent)[1])); if (seen.length === 3) resolve(seen); }).observe(el, { childList: true });
    }));
    expect(seconds[2] - seconds[0]).toBeGreaterThanOrEqual(1);
    expect(seconds[2] - seconds[0]).toBeLessThanOrEqual(4); // a busy computer may skip one
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    await countReloads(page);
    await page.locator('#loadingReload').click();
    await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
    await page.evaluate(() => window.__answer());
    await ready(page);
    await expect(page.locator('#loadingPage')).toBeHidden();
});

test('no space for the database of the sync: the app works, only without sync', async ({ page }) => {
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
        const { open } = CacheManager.prototype;
        CacheManager.prototype.open = function (name, ...rest) {
            return name.endsWith('Sync') ? Promise.reject(new DOMException('Full', 'QuotaExceededError')) : open.call(this, name, ...rest);
        };
    }));
    await start(page);
    await ready(page);
    await expect(page.locator('#loadingPage')).toBeHidden();
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    const left = await page.evaluate(async () => {
        const { cacheManager } = window.sportsDashcamApp;
        await cacheManager.storeClip('x', 'cam', new Blob(['video']), { duration: 1 });
        await cacheManager.deleteClip('x');
        await cacheManager.clearClips();
        return Boolean(await cacheManager.getClip('x'));
    });
    expect(left).toBe(false);
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#settingsDialog')).toHaveClass(/active/);
});

test('a slow start shows a log with checks; one that fails or hangs does not stop the others', async ({ page }) => {
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
        DatabaseNotice.SLOW_MS = 300;
        StartLog.WAIT_MS = 1000;
        CacheManager.prototype.init = function () { this.step = 'open X'; return new Promise(() => {}); };
        Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ usage: 2e6, quota: 9e6 }) } });
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistrations: () => new Promise(() => {}) } });
        IDBFactory.prototype.databases = async () => { throw new Error('Broken'); };
    }));
    await start(page);
    const log = page.locator('#loadingLog');
    await expect(log).toContainText('checks done', { timeout: 10000 });
    for (const text of ['step: open X', 'databases: ERROR Error: Broken', 'new database: works', 'storage: 2 MB of 9 MB', 'offline copy: NO ANSWER']) await expect(log).toContainText(text);
    // The other answers
    const more = await page.evaluate(async () => {
        const lines = new StartLog(Date.now());
        IDBFactory.prototype.databases = async () => [{ name: 'A', version: 7 }];
        navigator.serviceWorker.getRegistrations = async () => [1];
        await lines.check();
        const first = lines.lines.join();
        IDBFactory.prototype.databases = async () => [];
        navigator.serviceWorker.getRegistrations = async () => [];
        const open = IDBFactory.prototype.open;
        IDBFactory.prototype.open = () => { const r = { error: new Error('No space') }; setTimeout(() => r.onerror()); return r; };
        await lines.check();
        IDBFactory.prototype.open = open;
        return [first, lines.lines.join()];
    });
    expect(more[0]).toContain('databases: A v7');
    expect(more[0]).toContain('offline copy: yes');
    for (const text of ['databases: none', 'offline copy: no', 'new database: ERROR Error: No space']) expect(more[1]).toContain(text);
});

test('a program file is broken: loaded new once, then the page itself says so', async ({ page }) => {
    let loads = 0;
    page.on('framenavigated', () => { loads++; });
    await page.route('**/js/app.js', route => route.fulfill({ contentType: 'application/javascript', body: 'old and new (' }));
    await page.goto('/');
    await expect(page.locator('#startProblem')).toContainText('The app could not start', { timeout: 15000 });
    expect(loads).toBe(2);
    await page.unroute('**/js/app.js');
    await page.locator('#startProblem button').click();
    await page.waitForFunction(() => window.sportsDashcamApp?.cacheManager.db);
    await ready(page);
    await expect(page.locator('#startProblem')).toHaveCount(0);
});

test('the pages of a phone have no loading page left', async ({ page }) => {
    for (const what of ['send', 'remote']) {
        await page.goto(`/?${what}=sdc-0123456789abcdef`);
        await expect(page.locator('#loadingPage')).toBeHidden();
    }
});
