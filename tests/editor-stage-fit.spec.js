const { test, expect } = require('./test-config');

// Editor: the video area has the shape of the video. No black bars beside
// or above it, so the page can be scrolled by touch anywhere beside the video.

async function open(page, w, h) {
    await page.evaluate(async ({ w, h }) => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
        c.getContext('2d').fillRect(0, 0, w, h);
        const f = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('clip_fit', 'cam1', [f, f], { type: 'mjpeg-sequence', frameCount: 2, duration: 1 });
        const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Fit', clipId: 'clip_fit', label: 'A', isMjpeg: true, frameCount: 2, duration: 1 });
        await app.editorUI.open(tag);
    }, { w, h });
    await page.locator('#editorTab').click();
    await expect.poll(() => page.evaluate(() => document.getElementById('editorImage').naturalWidth)).toBe(w);
}

const shape = (page) => page.evaluate(() => {
    const r = document.getElementById('editorStage').getBoundingClientRect();
    return { ratio: r.width / r.height, width: r.width, height: r.height, screen: innerHeight, page: document.getElementById('editorMain').getBoundingClientRect().width };
});

for (const [name, viewport, w, h] of [
    ['phone, wide video', { width: 390, height: 844 }, 320, 180],
    ['tablet, wide video', { width: 1280, height: 800 }, 320, 180],
    ['tablet, tall video', { width: 1280, height: 800 }, 180, 320]
]) {
    test(`${name}: the video area has the shape of the video`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await open(page, w, h);
        const s = await shape(page);
        expect(Math.abs(s.ratio - w / h)).toBeLessThan(0.02); // no black bars
        expect(s.width).toBeLessThanOrEqual(s.page + 1); // not wider than the page
        expect(s.height).toBeLessThanOrEqual(s.screen * 0.62 + 1); // not higher than 62% of the screen
        expect(Math.abs(s.width - s.page) < 2 || Math.abs(s.height - Math.min(s.screen * 0.62, 640)) < 2).toBe(true); // as big as it may be
    });
}

test('size not known: the shape stays as it is', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await open(page, 320, 180);
    const ratio = await page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        const player = ui.player;
        ui.player = null;
        ui.fitStage(); // nothing loaded
        ui.player = player;
        const media = ui.media;
        ui.media = () => ({ videoWidth: 0, naturalWidth: 0 });
        ui.fitStage(); // no size yet
        ui.media = media;
        return ui.stage.style.getPropertyValue('--ratio');
    });
    expect(ratio).toBe('320 / 180');
});
