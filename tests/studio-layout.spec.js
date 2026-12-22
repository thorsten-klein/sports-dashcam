const { test, expect } = require('./test-config');

// Fixes of the Studio layout: portrait uses the whole width, the openers sit
// right above the footer in one line, the titles of the boxes are turned.
// Tablet mode: a switch in the settings. Draw: Freeze and Duration of the drawing.

async function ready(page, size) {
    await page.setViewportSize(size);
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

async function studio(page) {
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('lay', 'cam1', Array(20).fill(frame), { type: 'mjpeg-sequence', frameCount: 20, duration: 2 });
        await app.editorUI.open({ clipId: 'lay', filename: 'Match', cameraName: 'Cam', timestamp: Date.now() }, { tab: 'studio' });
    });
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.media()?.naturalWidth || 0)).toBe(640);
}

const box = (page, selector) => page.locator(selector).first().boundingBox();

test.describe('Studio layout', () => {
    test('portrait: the video is as wide as the screen; nothing scrolls sideways', async ({ page }) => {
        await ready(page, { width: 390, height: 844 });
        await studio(page);
        const stage = await box(page, '#editorMain > .editor-stage-area');
        expect(stage.x).toBeCloseTo(0, 0);
        expect(stage.width).toBeCloseTo(390, 0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        // Landscape: the video keeps its padding
        await page.setViewportSize({ width: 1280, height: 800 });
        expect((await box(page, '#editorMain > .editor-stage-area')).x).toBeGreaterThan(0);
    });

    test('portrait: the openers in one line, right above the footer; the titles of the boxes are turned', async ({ page }) => {
        await ready(page, { width: 390, height: 844 });
        await studio(page);
        const openers = page.locator('#editorMain > .analysis-openers > .analysis-opener:visible');
        const boxes = await openers.evaluateAll(list => list.map(b => b.getBoundingClientRect().toJSON()));
        expect(boxes.length).toBeGreaterThan(3);
        expect(new Set(boxes.map(b => Math.round(b.top))).size).toBe(1); // one line
        const bar = await box(page, '#editorMain > .analysis-openers');
        const footer = await box(page, '#appFooter');
        expect(bar.y + bar.height).toBeCloseTo(footer.y, 0);
        expect(bar.width).toBeCloseTo(390, 0);
        // No label is cut off
        expect(await openers.evaluateAll(list => list.filter(b => b.scrollWidth > b.clientWidth).map(b => b.textContent))).toEqual([]);
        // The title of a box: on its left, turned
        await page.locator('[data-panel-tab="draw"].analysis-opener').click();
        const title = page.locator('#analysisDrawTitle');
        expect(await title.evaluate(el => getComputedStyle(el).writingMode)).toBe('vertical-rl');
        // Landscape: the openers are on the rail again, the title is flat
        await page.setViewportSize({ width: 1280, height: 800 });
        expect(await title.evaluate(el => getComputedStyle(el).writingMode)).toBe('horizontal-tb');
        expect(await page.locator('#editorMain > .analysis-openers').evaluate(el => getComputedStyle(el).position)).not.toBe('fixed');
    });

    test('Draw: Freeze and Duration of the drawing here', async ({ page }) => {
        await ready(page, { width: 1400, height: 900 });
        await studio(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('draw', true));
        const fields = page.locator('#studioDrawingFields');
        const freeze = fields.locator('#quickFreeze');
        const value = fields.locator('#quickDuration output');
        await expect(freeze).toBeVisible();
        await expect(freeze).toBeDisabled(); // no drawing here
        await expect(value).toHaveText('–');
        await page.evaluate(() => {
            const { editorUI } = window.sportsDashcamApp;
            editorUI.openDrawing(editorUI.board.addDrawing(0.5));
        });
        await expect(freeze).toBeChecked();
        await freeze.uncheck();
        await expect(value).toHaveText('2.0 s');
        await fields.locator('#quickDuration [data-step="0.2"]').click();
        await expect(value).toHaveText('2.2 s');
        expect(await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board.drawings[0];
            return [d.freeze, d.duration];
        })).toEqual([false, 2.2]);
        // Back in QuickDraw: they are in its row again
        await page.locator('#editorTab').click();
        await expect(page.locator('#quickMore #quickFreeze')).toBeAttached();
    });
});

test.describe('Tablet mode', () => {
    const open = async (page) => {
        await page.evaluate(() => {
            window.sportsDashcamApp.settingsController.open();
            window.sportsDashcamApp.switchSettingsTab('app');
        });
    };
    const save = (page) => page.locator('#closeSettings').click();
    const on = (page) => page.evaluate(() => document.documentElement.classList.contains('tablet-mode'));

    test('a switch in the settings; like the device: back to automatic', async ({ page }) => {
        await ready(page, { width: 1280, height: 800 });
        expect(await on(page)).toBe(false); // no tablet
        await open(page);
        await expect(page.locator('#tabletModeHint')).toContainText('This device is no tablet.');
        await expect(page.locator('#tabletMode')).not.toBeChecked();
        await page.locator('#tabletMode').check();
        await save(page);
        expect(await on(page)).toBe(true);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.tabletMode)).toBe(true);
        // Kept
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await on(page)).toBe(true);
        // Off: as the device is, so automatic again
        await open(page);
        await expect(page.locator('#tabletMode')).toBeChecked();
        await page.locator('#tabletMode').uncheck();
        await save(page);
        expect(await on(page)).toBe(false);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.tabletMode)).toBeNull();
    });

    test('a tablet: on by itself', async ({ page }) => {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
            const match = window.matchMedia.bind(window);
            window.matchMedia = (q) => (q.includes('coarse') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : match(q));
            Object.defineProperty(screen, 'width', { get: () => 820 });
            Object.defineProperty(screen, 'height', { get: () => 1180 });
        });
        await ready(page, { width: 820, height: 1180 });
        expect(await on(page)).toBe(true);
        await open(page);
        await expect(page.locator('#tabletModeHint')).toContainText('This device is a tablet.');
        await expect(page.locator('#tabletMode')).toBeChecked();
    });
});
