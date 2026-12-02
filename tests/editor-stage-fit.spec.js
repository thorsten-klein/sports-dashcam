const { test, expect } = require('./test-config');

// Editor: the video area has the shape of the video (no black bars), and
// takes the room the tools and controls leave: the page does not scroll.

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
    const area = document.querySelector('.editor-stage-area').getBoundingClientRect();
    const editor = document.querySelector('#editorTabContent .editor');
    return {
        ratio: r.width / r.height, width: r.width, height: r.height,
        areaWidth: area.width, areaHeight: area.height,
        scrolls: editor.scrollHeight > editor.clientHeight + 1,
        pageScrolls: document.documentElement.scrollHeight > innerHeight + 1
    };
});

for (const [name, viewport, w, h] of [
    ['phone, wide video', { width: 390, height: 844 }, 320, 180],
    ['tablet, wide video', { width: 1280, height: 800 }, 320, 180],
    ['tablet, tall video', { width: 1280, height: 800 }, 180, 320],
    ['small laptop, wide video', { width: 1366, height: 650 }, 320, 180]
]) {
    test(`${name}: the video keeps its shape, fills the room left, and nothing scrolls`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await open(page, w, h);
        const s = await shape(page);
        expect(Math.abs(s.ratio - w / h)).toBeLessThan(0.02); // no black bars
        expect(s.scrolls).toBe(false); // the editor fits the screen
        expect(s.pageScrolls).toBe(false);
        expect(s.width).toBeLessThanOrEqual(s.areaWidth + 1);
        expect(s.height).toBeLessThanOrEqual(s.areaHeight + 1);
        // As big as it may be: as wide or as high as the room
        expect(Math.abs(s.width - s.areaWidth) < 2 || Math.abs(s.height - s.areaHeight) < 2).toBe(true);
    });
}

test('a phone held wide is too low for all: the video keeps 140 px, the editor scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await open(page, 320, 180);
    const s = await shape(page);
    expect(Math.abs(s.ratio - 16 / 9)).toBeLessThan(0.02);
    expect(s.height).toBeGreaterThanOrEqual(139);
    expect(s.scrolls).toBe(true); // the editor, not the page
    expect(s.pageScrolls).toBe(false);
});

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
