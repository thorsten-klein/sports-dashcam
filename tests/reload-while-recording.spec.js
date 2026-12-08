const { test, expect } = require('./test-config');

// Reload a camera while it records: the recording stops and is saved as
// a full video. When the camera is back, a new recording starts. The top
// bar keeps showing "Stop".

test.describe('Reload a camera while recording', () => {
    let id;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
    });

    const label = (page) => page.locator('#startRecordingBtn .record-btn-label');
    const recording = (page) => page.evaluate((i) => {
        const app = window.sportsDashcamApp;
        return {
            recorder: app.videoRecorders.get(i).isRecording,
            start: app.recordingStartTimes.get(i) || null,
            saved: app.cameraManager.getCamera(i).isRecording
        };
    }, id);

    test('the old recording is saved, a new one starts, Stop still works', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test MJPEG stream');
        await page.locator('#startRecordingBtn').click();
        await expect(label(page)).toHaveText('Stop');
        const first = await recording(page);
        expect(first.recorder).toBe(true);
        await page.waitForTimeout(1500); // some video to save

        await page.locator(`#reload-${id}`).click();

        // The first recording is a full video now (stored with "strict"
        // durability: it waits for the disk, slow on test machines)
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
            .filter(v => v.type !== 'in-progress').length), { timeout: 20000 }).toBe(1);

        // A new recording runs, with a new start; the top bar shows Stop
        await expect.poll(async () => (await recording(page)).recorder, { timeout: 10000 }).toBe(true);
        const second = await recording(page);
        expect(second.start).toBeGreaterThan(first.start);
        expect(second.saved).toBe(true);
        await expect(label(page)).toHaveText('Stop');
        await expect(page.locator(`#recording-indicator-${id}`)).toBeVisible();

        // Stop works
        await page.locator('#startRecordingBtn').click();
        await expect(label(page)).toHaveText('Record');
        expect(await recording(page)).toEqual({ recorder: false, start: null, saved: false });
        await expect(page.locator(`#recording-indicator-${id}`)).toBeHidden();
    });

    test('a video camera (not MJPEG) records again too', async ({ page }) => {
        const mp4 = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/camera.mp4'));
        await page.route('http://cam.test/v', route => route.fulfill({ body: mp4, contentType: 'video/mp4' }));
        const videoId = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Video', 'http://cam.test/v');
            app.cameraController.renderCamera(camera);
            return camera.id;
        });
        await expect(page.locator(`#stream-status-${videoId}`)).toHaveText('Connected', { timeout: 10000 });
        await page.evaluate((i) => window.sportsDashcamApp.recordingController.toggleRecording(i), videoId);
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.videoRecorders.get(i).isRecording, videoId)).toBe(true);
        const first = await page.evaluate((i) => window.sportsDashcamApp.recordingStartTimes.get(i), videoId);

        await page.locator(`#reload-${videoId}`).click();
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.recordingStartTimes.get(i) || 0, videoId),
            { timeout: 10000 }).toBeGreaterThan(first);
        expect(await page.evaluate((i) => window.sportsDashcamApp.videoRecorders.get(i).isRecording, videoId)).toBe(true);
        await expect(label(page)).toHaveText('Stop');
    });

    test('reload without recording: no recording starts', async ({ page }) => {
        await page.locator(`#reload-${id}`).click();
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 15000 }).toBe(true);
        await page.waitForTimeout(300);
        expect((await recording(page)).recorder).toBe(false);
        await expect(label(page)).toHaveText('Record');
    });
});
