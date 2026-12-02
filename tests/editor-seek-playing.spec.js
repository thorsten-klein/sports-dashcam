const { test, expect } = require('./test-config');

// Editor: moving the progress bar while the video plays keeps it playing.
// Paused, it stays paused.

test.describe('Editor: jump while playing', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        // MJPEG tag: 40 frames over 8 s
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const x = c.getContext('2d');
            const frames = [];
            for (let i = 0; i < 40; i++) {
                x.fillStyle = `hsl(${i * 9}, 80%, 50%)`;
                x.fillRect(0, 0, 160, 90);
                frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            }
            await app.cacheManager.storeClip('clip_sk', 'cam1', frames, { type: 'mjpeg-sequence', frameCount: 40, duration: 8 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Seek', clipId: 'clip_sk', label: 'A', isMjpeg: true, frameCount: 40, duration: 8 });
            await app.editorUI.open(tag);
            app.editorUI.drawing.addFreeze(6);
            app.editorUI.renderMarkers();
        });
        await page.locator('#editorTab').click();
    });

    const state = (page) => page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        return { playing: ui.runner.active, time: ui.player.time };
    });

    test('progress bar while playing: plays on from the new place', async ({ page }) => {
        await page.locator('#editorPlay').click();
        await expect.poll(async () => (await state(page)).playing).toBe(true);
        await page.locator('#editorSeek').fill('4');
        expect((await state(page)).playing).toBe(true);
        await expect.poll(async () => (await state(page)).time).toBeGreaterThan(4.3);
    });

    test('progress bar while paused: stays paused', async ({ page }) => {
        await page.locator('#editorSeek').fill('3');
        await page.waitForTimeout(400);
        expect(await state(page)).toEqual({ playing: false, time: 3 });
    });

    test('video fullscreen: its progress bar and a marker keep playing too', async ({ page }) => {
        await page.locator('#editorStageFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorStage');
        await page.locator('#editorStagePlay').click();
        await expect.poll(async () => (await state(page)).playing).toBe(true);

        await page.locator('#editorStageSeek').fill('2');
        expect((await state(page)).playing).toBe(true);
        await expect.poll(async () => (await state(page)).time).toBeGreaterThan(2.3);

        // A freeze marker: jumps there, shows the freeze (holds), then plays on
        await page.locator('#editorStageMarkers .editor-marker').click();
        expect((await state(page)).playing).toBe(true);
        // The hold starts with the player's next step
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null)).toBe(true);
        await expect.poll(async () => (await state(page)).time, { timeout: 8000 }).toBeGreaterThan(6.2);
        await page.evaluate(() => document.exitFullscreen());
    });
});
