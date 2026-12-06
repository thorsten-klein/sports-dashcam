const { test, expect } = require('./test-config');

// A tablet may close the page while it sleeps, or Chrome is closed while
// recording. The full video is then made from the stored pieces at the next
// start; without pieces it shows as lost. Pieces are deleted once a
// recording is saved, and the error log stays after a reload.

const ready = async (page) => {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
};

const pieceCount = (page) => page.evaluate(async () =>
    (await window.sportsDashcamApp.cacheManager.storageStats()).recordings.count);

test.describe('Lost videos and recording pieces', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
    });

    test('a full video without its file shows as lost; Delete still works', async ({ page }) => {
        await page.evaluate(() => {
            const time = Date.now() - 60000;
            const lost = { id: `fullvideo_cam1_${time}`, sessionId: `fullvideo_cam1_${time}`, cameraId: 'cam1', cameraName: 'Cam1', filename: 'Cam1-lost', timestamp: time, duration: 2700, type: 'full-video', size: 1000 };
            // Still "recording" when the page closed
            const cut = { ...lost, id: `fullvideo_cam1_${time + 1}`, sessionId: `fullvideo_cam1_${time + 1}`, filename: 'Cam1-cut', type: 'in-progress', isRecording: true, duration: 0 };
            localStorage.setItem('sportsDashcam_fullVideos', JSON.stringify([cut, lost]));
        });
        await page.reload();
        await ready(page);
        await page.evaluate(() => window.sportsDashcamApp.switchTab('fullVideos'));

        const items = page.locator('#fullVideosList .tag-item');
        await expect(items).toHaveCount(2);
        await expect(page.locator('#fullVideosList .tag-item.video-lost')).toHaveCount(2);
        await expect(items.first().locator('.video-lost-note')).toHaveText(/Video lost/);
        await expect(items.first().locator('.tag-open-editor, .tag-details')).toHaveCount(0);

        // A click does not open a player
        await items.first().click();
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);

        await items.first().locator('.tag-delete').click();
        await page.locator('#modalOk').click();
        await expect(items).toHaveCount(1);
    });

    test('pieces left from a closed page are deleted at start', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.cacheManager.storeRecordingChunk('cam1', new Blob(['x']), Date.now(), 'video-piece'));
        expect(await pieceCount(page)).toBe(1);
        await page.reload();
        await ready(page);
        await expect.poll(() => pieceCount(page)).toBe(0);
    });

    test('Chrome closed while recording: the full video is made at the next start', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test stream');
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
        await page.locator('#startRecordingBtn').click();
        await expect.poll(() => pieceCount(page), { timeout: 10000 }).toBeGreaterThan(1);

        // Closed without Stop
        await page.reload();
        await ready(page);

        const video = () => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0]);
        await expect.poll(async () => (await video()).type, { timeout: 15000 }).toMatch(/full-video$/);
        const saved = await video();
        expect(saved.isRecording).toBe(false);
        expect(saved.duration).toBeGreaterThan(0);
        expect(await page.evaluate((s) => window.sportsDashcamApp.cacheManager.hasClip(s), saved.sessionId)).toBe(true);
        await expect.poll(() => pieceCount(page)).toBe(0);
        await expect(page.locator('#fullVideosList .tag-item.video-lost')).toHaveCount(0);
    });

    test('a saved recording drops its pieces; storage is asked to persist', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test stream');
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            window.persistCalls = 0;
            app.cacheManager.persist = async () => { window.persistCalls++; return true; };
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);

        await page.locator('#startRecordingBtn').click();
        await expect.poll(() => pieceCount(page), { timeout: 10000 }).toBeGreaterThan(0);
        await page.locator('#startRecordingBtn').click();

        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
            .filter(v => v.type !== 'in-progress').length), { timeout: 10000 }).toBe(1);
        await expect.poll(() => pieceCount(page), { timeout: 10000 }).toBe(0);
        const saved = await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0].sessionId);
        expect(await page.evaluate((s) => window.sportsDashcamApp.cacheManager.hasClip(s), saved)).toBe(true);
        expect(await page.evaluate(() => window.persistCalls)).toBe(1);
    });

    test('the error log stays after a reload', async ({ page }) => {
        await page.evaluate(() => console.warn('before the reload'));
        await page.reload();
        await ready(page);
        const lines = await page.evaluate(() => DevLog.lines);
        expect(lines.some(l => l.includes('before the reload'))).toBe(true);
        expect(lines.some(l => l.startsWith('--- Page loaded'))).toBe(true);

        // Clear empties it for good
        await page.evaluate(() => DevLog.clear());
        await page.reload();
        await ready(page);
        expect(await page.evaluate(() => DevLog.lines.some(l => l.includes('before the reload')))).toBe(false);
    });
});
