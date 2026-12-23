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

test('old app files, newer database: says so, Reload gets the files new; still old: another text', async ({ page, context }) => {
    const tab = await otherTab(context);
    expect(await openAs(tab, 99)).toBe('open');
    await tab.close();
    await start(page);
    await expect(message(page)).toContainText('This is an old version of the app');
    await countReloads(page);
    await page.locator('#modalOk').click();
    await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
    // The server has no newer one
    await page.reload();
    await expect(message(page)).toContainText('This is still an old version of the app');
    // The newest version: all is fine, the next time starts from the first text
    await page.evaluate((name) => new Promise(r => { indexedDB.deleteDatabase(name).onsuccess = r; }), DB);
    await start(page);
    await ready(page);
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    expect(await page.evaluate(() => sessionStorage.getItem('sportsDashcam_oldFiles'))).toBeNull();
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
    await expect(message(page)).toContainText('The app could not start. Reload it. Your videos are safe. (Disk is broken)');
    await countReloads(page);
    await page.locator('#modalOk').click();
    await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
});

test('the database does not answer: a message; it goes away when the database opens', async ({ page }) => {
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
        DatabaseNotice.SLOW_MS = 300;
        const { init } = CacheManager.prototype;
        CacheManager.prototype.init = async function () {
            await new Promise(r => { window.__answer = r; });
            return init.call(this);
        };
    }));
    await start(page);
    await expect(message(page)).toContainText('its database does not answer');
    await page.evaluate(() => window.__answer());
    await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    await ready(page);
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
