const { test, expect } = require('./test-config');

// Every text of the app has a German translation: a new button, tooltip or
// message without one fails here. I18n.missing collects the texts that went
// through the translation without a match (see js/i18n.js).

// Test data, not app texts
const DATA = ['Match', 'Cam'];

async function missing(page) {
    return page.evaluate((data) => [...I18n.missing].filter(t => !data.includes(t)).sort(), DATA);
}

async function start(page) {
    await page.addInitScript(() => localStorage.setItem('sportsDashcam_language', 'de'));
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

test.describe('German: no text without a translation', () => {
    test('the page: all buttons, tooltips and dialogs of index.html', async ({ page }) => {
        await start(page);
        expect(await missing(page)).toEqual([]);
    });

    test('a new button without a translation is found', async ({ page }) => {
        await start(page);
        await page.evaluate(() => {
            const b = document.createElement('button');
            b.title = 'Brand new tooltip';
            b.textContent = 'Brand new button';
            document.body.appendChild(b);
        });
        await expect.poll(() => missing(page)).toEqual(['Brand new button', 'Brand new tooltip']);
    });

    test('the tabs, Settings and About', async ({ page }) => {
        await start(page);
        for (const tab of ['cameras', 'scenes', 'fullVideos', 'editor', 'studio']) {
            await page.evaluate((t) => window.sportsDashcamApp.switchTab(t), tab);
        }
        await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
        for (const tab of ['app', 'general', 'hotkey', 'remote', 'devices', 'project', 'editor', 'studio', 'developer']) {
            await page.evaluate((t) => window.sportsDashcamApp.switchSettingsTab(t), tab);
        }
        await page.evaluate(() => window.sportsDashcamApp.closeSettingsDialog());
        await page.locator('#infoBtn').click();
        expect(await missing(page)).toEqual([]);
    });

    test('QuickDraw and the Studio with a video: all sidebar tabs', async ({ page }) => {
        await start(page);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 640;
            c.height = 360;
            c.getContext('2d').fillRect(0, 0, 640, 360);
            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            await app.cacheManager.storeClip('tr', 'cam1', Array(30).fill(frame), { type: 'mjpeg-sequence', frameCount: 30, duration: 2 });
            const item = { clipId: 'tr', filename: 'Match', cameraName: 'Cam', timestamp: Date.now() };
            await app.editorUI.open(item, { tab: 'editor' });
            await app.editorUI.open(item, { tab: 'studio' });
            for (const tab of ['info', 'draw', 'tag', 'list', 'collections', 'settings']) app.editorUI.analysis.openTab(tab);
        });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.media()?.naturalWidth || 0)).toBe(640);
        expect(await missing(page)).toEqual([]);
    });
});
