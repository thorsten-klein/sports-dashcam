const { test, expect } = require('./test-config');

// Longer words (German) must not make the app scroll: not the page, not the
// main tab row, not QuickDraw or the Studio, not the dialogs.

const SIZES = [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1024, height: 768 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 }
];

async function start(page, lang, size) {
    await page.addInitScript((l) => localStorage.setItem('sportsDashcam_language', l), lang);
    await page.setViewportSize(size);
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

async function openVideo(page, tab) {
    await page.evaluate(async (tab) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        c.getContext('2d').fillRect(0, 0, 640, 360);
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('lay', 'cam1', Array(30).fill(frame), { type: 'mjpeg-sequence', frameCount: 30, duration: 2 });
        await app.editorUI.open({ clipId: 'lay', filename: 'Match', cameraName: 'Cam', timestamp: Date.now() }, { tab });
    }, tab);
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.media()?.naturalWidth || 0)).toBe(640);
}

/** How much too wide (or high) things are: 0 is right. */
function overflow(page, selector, axis = 'x') {
    return page.evaluate(([selector, axis]) => {
        const el = selector === 'page' ? document.documentElement : document.querySelector(selector);
        if (!el || !el.getClientRects().length) return 0;
        if (selector === 'page') return axis === 'x' ? el.scrollWidth - innerWidth : el.scrollHeight - innerHeight;
        return axis === 'x' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    }, [selector, axis]);
}

/** Buttons in `selector` that stick out of it, e.g. into the padding of the dialog. */
function buttonsOutside(page, selector) {
    return page.evaluate((selector) => {
        const box = document.querySelector(selector);
        const right = box.getBoundingClientRect().right;
        return [...box.querySelectorAll('button, .btn, select')]
            .filter(b => b.getClientRects().length && b.getBoundingClientRect().right > right + 0.5)
            .map(b => b.id || b.textContent.trim());
    }, selector);
}

async function expectNoScroll(page, where) {
    expect(await overflow(page, 'page', 'x'), `${where}: the page is too wide`).toBeLessThanOrEqual(0);
    expect(await overflow(page, 'page', 'y'), `${where}: the page is too high`).toBeLessThanOrEqual(0);
    expect(await overflow(page, '.main-tabs'), `${where}: the main tabs do not fit`).toBeLessThanOrEqual(0);
}

for (const lang of ['en', 'de']) {
    test.describe(`Layout in ${lang}: nothing scrolls`, () => {
        for (const size of SIZES) {
            const at = `${size.width} × ${size.height}`;

            test(`tabs and dialogs at ${at}`, async ({ page }) => {
                await start(page, lang, size);
                for (const tab of ['cameras', 'scenes', 'fullVideos']) {
                    await page.evaluate((t) => window.sportsDashcamApp.switchTab(t), tab);
                    await expectNoScroll(page, tab);
                }
                await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
                for (const tab of ['app', 'general', 'hotkey', 'remote', 'project', 'editor', 'developer']) {
                    await page.evaluate((t) => window.sportsDashcamApp.switchSettingsTab(t), tab);
                    expect(await overflow(page, '#settingsDialog.active .dialog-content'), `Settings → ${tab}`).toBeLessThanOrEqual(0);
                    expect(await buttonsOutside(page, '#settingsDialog.active .settings-tab-content:not(.hidden)'), `Settings → ${tab}: buttons stick out`).toEqual([]);
                }
                await page.evaluate(() => window.sportsDashcamApp.closeSettingsDialog());
                await page.locator('#infoBtn').click();
                expect(await overflow(page, '#infoDialog .dialog-content'), 'About').toBeLessThanOrEqual(0);
            });

            test(`QuickDraw and Studio with a video at ${at}`, async ({ page }) => {
                await start(page, lang, size);
                await openVideo(page, 'editor');
                await expectNoScroll(page, 'QuickDraw');
                expect(await overflow(page, '#editorMain'), 'QuickDraw is too wide').toBeLessThanOrEqual(0);
                await openVideo(page, 'studio');
                for (const tab of ['info', 'draw', 'tag', 'list', 'collections', 'settings']) {
                    await page.evaluate((t) => window.sportsDashcamApp.editorUI.analysis.openTab(t), tab);
                    expect(await overflow(page, 'page', 'x'), `Studio → ${tab}: the page is too wide`).toBeLessThanOrEqual(0);
                    expect(await overflow(page, '.main-tabs'), `Studio → ${tab}: the main tabs do not fit`).toBeLessThanOrEqual(0);
                    // Portrait: the video reaches over the side padding on purpose; nothing scrolls there
                    const scrolls = await page.evaluate(() => getComputedStyle(document.getElementById('editorMain')).overflowX !== 'visible');
                    expect(await overflow(page, scrolls ? '#editorMain' : '#studioHost'), `Studio → ${tab} is too wide`).toBeLessThanOrEqual(0);
                }
                // The sidebar openers: no label is cut off
                const cut = await page.evaluate(() => [...document.querySelectorAll('.analysis-opener')]
                    .filter(b => b.getClientRects().length && b.scrollWidth > b.clientWidth).map(b => b.textContent.trim()));
                expect(cut, 'Sidebar openers with a cut-off label').toEqual([]);
            });
        }
    });
}
