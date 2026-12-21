const { test, expect } = require('./test-config');

// The fullscreen icon on the video (QuickEdit and Studio) opens the same
// fullscreen player as a full video. Closed: back at the player's time.

test.describe('Editor: the fullscreen player', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frames = [];
            for (let i = 0; i < 100; i++) frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_e', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            window.__video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_e', type: 'mjpeg-full-video', duration: 10, frameCount: 100 }, start);
        });
    });

    const time = (page) => page.evaluate(() => window.sportsDashcamApp.playerControls?.player.time);

    for (const tab of ['editor', 'studio']) {
        test(`${tab}: the icon opens the player at this time; closed, back at its time`, async ({ page }) => {
            await page.evaluate(async (tab) => {
                const app = window.sportsDashcamApp;
                await app.editorUI.open(app.fullVideoUI.playerItem(window.__video), { tab });
                await app.editorUI.seek(4);
            }, tab);
            await page.locator('#editorStageFullscreen').click();
            await expect.poll(() => time(page)).toBeCloseTo(4, 0);
            // It stands still, like the video in the editor
            expect(await page.evaluate(() => window.sportsDashcamApp.playerControls.player.playing)).toBe(false);
            await expect(page.locator('#playerTagMarkers')).toBeAttached();
            await page.evaluate(() => window.sportsDashcamApp.playerControls.player.seek(6));
            await page.evaluate(() => window.sportsDashcamApp.closeVideoPlayer());
            await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(6, 0);
            expect(await page.evaluate(() => window.sportsDashcamApp.playerControls)).toBeNull();
        });
    }

    test('playing in the editor: it plays on in the player', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.open(app.fullVideoUI.playerItem(window.__video));
            await app.editorUI.seek(2);
            app.editorUI.player.play();
        });
        await page.locator('#editorStageFullscreen').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.playerControls?.player.playing)).toBe(true);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.player.playing)).toBe(false);
    });

    test('opened from a list in fullscreen: the player over it does not go back to the list', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.openFrom(app.fullVideoUI.playerItem(window.__video), 'fullVideos');
        });
        await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('editorMain');
        await page.locator('#editorStageFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement === window.sportsDashcamApp.playerLayer)).toBe(true);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.returnTab)).toBe('fullVideos');
        // Closed: back in the editor's fullscreen, not in the list
        await page.evaluate(() => window.sportsDashcamApp.closeVideoPlayer());
        await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('editorMain');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.returnTab)).toBe('fullVideos');
    });

    test('nothing open: the icon does nothing', async ({ page }) => {
        const opened = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.openPlayer();
            return !document.getElementById('videoPlayerFullscreen')?.classList.contains('hidden');
        });
        expect(opened).toBe(false);
    });
});
