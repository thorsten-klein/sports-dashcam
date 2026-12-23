const { test, expect } = require('./test-config');

// Full Videos: row 2 shows resolution and frame rate, row 3 duration and size.

test.describe('Full video: resolution and frame rate', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    test('a recorded MJPEG camera: its size and real frame rate', async ({ page, browserName }) => {
        // Firefox takes only one frame of the test MJPEG stream: no frame rate to measure
        test.skip(browserName === 'firefox', 'Firefox records one frame of the test stream');
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
        await page.locator('#startRecordingBtn').click();
        await page.waitForTimeout(2000);
        await page.locator('#startRecordingBtn').click();

        await page.locator('#fullVideosTab').click();
        const info = page.locator('#fullVideosList .scene-item .scene-video-info');
        await expect(info).toHaveText(/aspect_ratio\s+\d+×\d+ · \d+ fps/, { timeout: 10000 });
        const video = await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0]);
        expect(video.width).toBeGreaterThan(0);
        expect(video.height).toBeGreaterThan(0);
        expect(video.frameRate).toBeGreaterThan(0);

        // Row 3: duration and size next to each other
        const rows = page.locator('#fullVideosList .scene-item .scene-info-row');
        await expect(rows).toHaveCount(3);
        const last = rows.nth(2);
        await expect(last).toContainText('timer');
        await expect(last).toContainText('storage');
        const [timer, storage] = await last.locator('.material-icons').evaluateAll(els => els.map(e => e.getBoundingClientRect().top));
        expect(Math.abs(timer - storage)).toBeLessThan(2);
    });

    test('rows for known, partly known and unknown values', async ({ page }) => {
        const rows = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.fullVideoUI;
            const base = { id: 'v', timestamp: Date.now(), duration: 65, size: 2048, type: 'full-video', filename: 'Cam' };
            const text = (video, inProgress = false) => {
                const info = ui.createFullVideoItem(video, inProgress).querySelector('.scene-video-info');
                return info ? info.textContent.replace(/\s+/g, ' ').trim() : null;
            };
            return {
                full: text({ ...base, width: 1280, height: 720, frameRate: 30 }),
                noRate: text({ ...base, width: 640, height: 480, frameRate: null }),
                old: text(base),
                noHeight: text({ ...base, width: 640 }),
                recording: text({ ...base, isRecording: true }, true)
            };
        });
        expect(rows).toEqual({
            full: 'aspect_ratio 1280×720 · 30 fps',
            noRate: 'aspect_ratio 640×480',
            old: null,
            noHeight: null,
            recording: null
        });
    });

    test('stored values: from the recording, or none', async ({ page }) => {
        const result = await page.evaluate(() => {
            const manager = window.sportsDashcamApp.fullVideoManager;
            const known = manager.addFullVideo('c', 'Cam', { sessionId: 's1', duration: 1, width: 640, height: 360, frameRate: 25 }, Date.now());
            const unknown = manager.addFullVideo('c', 'Cam', { sessionId: 's2', duration: 1 }, Date.now());
            manager.addInProgressRecording('c', 'Cam', Date.now());
            const sessionId = manager.getAllFullVideos()[0].id;
            const done = manager.updateInProgressToCompleted(sessionId, { duration: 2, width: 320, height: 180, frameRate: 15 });
            const pick = (v) => [v.width, v.height, v.frameRate];
            return { known: pick(known), unknown: pick(unknown), done: pick(done) };
        });
        expect(result).toEqual({ known: [640, 360, 25], unknown: [null, null, null], done: [320, 180, 15] });
    });

    test('recorder: size of the video or of the turned canvas, frame rate of the track', async ({ page }) => {
        const info = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const video = document.createElement('video');
            const rec = new VideoRecorder(video, 'x', app.settings, app.cacheManager);
            const out = { empty: rec.videoInfo() };
            Object.defineProperty(video, 'videoWidth', { value: 1920 });
            Object.defineProperty(video, 'videoHeight', { value: 1080 });
            rec.videoTrack = { getSettings: () => ({ frameRate: 29.97 }) };
            out.video = rec.videoInfo();
            rec.rotationCanvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1920 });
            rec.videoTrack = { getSettings: () => ({}) };
            out.turned = rec.videoInfo();
            return out;
        });
        expect(info).toEqual({
            empty: { width: null, height: null, frameRate: null },
            video: { width: 1920, height: 1080, frameRate: 30 },
            turned: { width: 1080, height: 1920, frameRate: null }
        });
    });
});
