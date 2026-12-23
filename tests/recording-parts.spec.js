const { test, expect } = require('./test-config');

// A long recording is saved in parts (15 min each; here 3 s). Each part
// is its own full video. No frame is lost between parts, none is in two.

test('a long recording is saved in parts, without gap or overlap', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox records too few frames of the test stream');
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const id = await page.evaluate(() => {
        RecordingController.CHECK_MS = 300;
        const app = window.sportsDashcamApp;
        app.settings.fullVideoMinutes = 0.05; // 3 s
        const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
        app.cameraController.renderCamera(camera);
        app.cameraController.updateEmptyState();
        return camera.id;
    });
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);

    await page.locator('#startRecordingBtn').click();
    // Two parts done, the third one running
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
        .filter(v => !v.isRecording).length), { timeout: 20000 }).toBeGreaterThanOrEqual(2);
    // Rewinding still goes back to the first part
    const rewind = await page.evaluate((i) => {
        const a = window.sportsDashcamApp;
        const oldest = Object.getOwnPropertyDescriptor(TimeshiftPlayer.prototype, 'oldest').get.call({ app: a, cameraId: i });
        return { oldest, first: a.videoRecorders.get(i).startedAt, part: a.recordingStartTimes.get(i) };
    }, id);
    expect(rewind.part).toBeGreaterThan(rewind.first);
    expect(rewind.oldest).toBe(rewind.first);
    expect(await page.evaluate(async ({ i, from }) => (await window.sportsDashcamApp.cacheManager
        .getRecordingChunks(i, from, from + 1000)).length, { i: id, from: rewind.first })).toBeGreaterThan(0);

    await page.locator('#startRecordingBtn').click();

    const app = (fn) => page.evaluate(fn);
    await expect.poll(() => app(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
        .some(v => v.isRecording)), { timeout: 15000 }).toBe(false);

    const parts = await app(async () => {
        const a = window.sportsDashcamApp;
        const videos = a.fullVideoManager.getAllFullVideos().sort((x, y) => x.timestamp - y.timestamp);
        return Promise.all(videos.map(async v => {
            const clip = await a.cacheManager.getClip(v.sessionId);
            return { type: v.type, frames: clip ? clip.data.length : 0, start: v.timestamp };
        }));
    });
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const part of parts) {
        expect(part.type).toBe('mjpeg-full-video');
        expect(part.frames).toBeGreaterThan(0);
    }

    // The frames of all parts together: each one once
    const frameTimes = await app(async () => {
        const a = window.sportsDashcamApp;
        const all = [];
        for (const v of a.fullVideoManager.getAllFullVideos()) {
            const clip = await a.cacheManager.getClip(v.sessionId);
            all.push({ start: clip.metadata.startTime, end: clip.metadata.endTime });
        }
        return all.sort((x, y) => x.start - y.start);
    });
    for (let i = 1; i < frameTimes.length; i++) {
        expect(frameTimes[i].start).toBeGreaterThan(frameTimes[i - 1].end - 1);
    }
    await expect.poll(() => app(async () => (await window.sportsDashcamApp.cacheManager.storageStats()).recordings.count)).toBe(0);
});

test('rewind limit: 15 minutes by default, set in Settings, 0 is the whole recording', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);

    // How far back, for a recording that started 40 minutes ago
    const oldest = () => page.evaluate(() => {
        const app = window.sportsDashcamApp;
        const start = Date.now() - 40 * 60000;
        const fake = { cameraId: 'c', app: { settings: app.settings, recordingStartTimes: new Map([['c', start]]), videoRecorders: new Map() } };
        const value = Object.getOwnPropertyDescriptor(TimeshiftPlayer.prototype, 'oldest').get.call(fake);
        return Math.round((Date.now() - value) / 60000);
    });
    expect(await page.evaluate(() => window.sportsDashcamApp.settings.timeshiftMinutes)).toBe(15);
    expect(await oldest()).toBe(15);

    const setMinutes = async (value, input = '#timeshiftMinutes') => {
        await page.evaluate(() => window.sportsDashcamApp.settingsController.open());
        await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
        await page.locator(input).fill(String(value));
        await page.evaluate(() => window.sportsDashcamApp.settingsController.save());
    };
    await setMinutes(30);
    expect(await oldest()).toBe(30);
    await setMinutes(0);
    expect(await oldest()).toBe(40);
    // Not a whole number: rounded
    await setMinutes(2.5);
    expect(await page.evaluate(() => window.sportsDashcamApp.settings.timeshiftMinutes)).toBe(3);
    await setMinutes(0);
    // Kept after a reload
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_settings')).timeshiftMinutes)).toBe(0);
});

test('full video length: 60 minutes by default; 0 does not split', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    expect(await page.evaluate(() => window.sportsDashcamApp.settings.fullVideoMinutes)).toBe(60);

    await page.evaluate(() => window.sportsDashcamApp.settingsController.open());
    await page.locator('#generalSettingsTab').click(); // Camera Scenes: not the first tab
    const input = page.locator('#fullVideoMinutes');
    await expect(input).toHaveValue('60');
    // − and +: one minute each, not below 0, not above 600
    const less = page.locator('[data-step-for="fullVideoMinutes"][data-step="-1"]');
    const more = page.locator('[data-step-for="fullVideoMinutes"][data-step="1"]');
    await expect(less).toBeVisible();
    await more.click();
    await expect(input).toHaveValue('61');
    await input.fill('1');
    await less.click();
    await expect(input).toHaveValue('0');
    await expect(less).toBeDisabled(); // grey at 0
    await input.fill('600');
    await expect(more).toBeDisabled(); // grey at the highest value
    await expect(less).toBeEnabled();
    await page.locator('[data-step-for="timeshiftMinutes"][data-step="1"]').click();
    await expect(page.locator('#timeshiftMinutes')).toHaveValue('16');
    await input.fill('0');
    await page.evaluate(() => window.sportsDashcamApp.settingsController.save());
    expect(await page.evaluate(() => window.sportsDashcamApp.settings.fullVideoMinutes)).toBe(0);

    // 0: a recording older than any limit is not split
    const splits = await page.evaluate(async () => {
        RecordingController.CHECK_MS = 50;
        const controller = window.sportsDashcamApp.recordingController;
        const calls = [];
        controller.splitRecording = (id) => calls.push(id);
        window.sportsDashcamApp.recordingStartTimes.set('cam', Date.now() - 3600000);
        controller.watchPartLength();
        await new Promise(r => setTimeout(r, 200));
        const withZero = calls.length;
        window.sportsDashcamApp.settings.fullVideoMinutes = 30; // now it is long enough
        await new Promise(r => setTimeout(r, 200));
        window.sportsDashcamApp.recordingStartTimes.delete('cam');
        return { withZero, with30: calls.length };
    });
    expect(splits.withZero).toBe(0);
    expect(splits.with30).toBeGreaterThan(0);
});
