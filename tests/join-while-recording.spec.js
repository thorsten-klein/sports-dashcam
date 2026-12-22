const { test, expect } = require('./test-config');

// Settings → "Prepare the full video while recording (every N minutes)".
// The video so far is joined and stored while it records. Stop (or the
// next start after a crash) only adds the rest.

async function open(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// A demo camera (a clock): no network needed. Returns its id.
async function addDemo(page) {
    const id = await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        const camera = app.cameraManager.addCamera('Demo', DemoCamera.URL, { type: 'demo' });
        app.cameraController.renderCamera(camera);
        return camera.id;
    });
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 10000 }).toBe(true);
    return id;
}

// An MJPEG camera of the test server
async function addMjpeg(page) {
    const id = await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        const camera = app.cameraManager.addCamera('Mjpeg', 'http://localhost:8900/stream');
        app.cameraController.renderCamera(camera);
        return camera.id;
    });
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 10000 }).toBe(true);
    return id;
}

const toggle = (page, id) => page.evaluate((i) => window.sportsDashcamApp.recordingController.toggleRecording(i), id);
const join = (page, id) => page.evaluate((i) => window.sportsDashcamApp.recordingController.joinSoFar(i), id);
const video = (page) => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0]);
// Join until something new is joined: it needs a new key frame, and a busy machine is slow.
// Returns how far it is joined.
const joinMore = async (page, id, after = 0) => {
    await expect.poll(async () => {
        await join(page, id);
        return (await video(page)).joinedUpTo || 0;
    }, { timeout: 10000 }).toBeGreaterThan(after);
    return (await video(page)).joinedUpTo;
};
const stored = (page) => page.evaluate(async () => {
    const v = window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0];
    const clip = await window.sportsDashcamApp.cacheManager.getClip(v.sessionId);
    if (!clip) return null;
    const frames = Array.isArray(clip.data) ? clip.data.length : null;
    const seconds = frames === null ? await Utils.videoDuration(clip.data) : null;
    return { duration: clip.metadata.duration, frames, seconds };
});

test.describe('Join the full video while recording', () => {
    test.beforeEach(async ({ page }) => {
        await open(page);
    });

    test('the setting is saved; a wrong value is not', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
        await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
        await expect(page.locator('#joinEveryMinutes')).toHaveValue('0');
        // − and + beside the number, like the other number fields (not above and below)
        const row = await page.evaluate(() => {
            const input = document.getElementById('joinEveryMinutes').getBoundingClientRect();
            const [less, more] = [...document.querySelectorAll('[data-step-for="joinEveryMinutes"]')].map(b => b.getBoundingClientRect());
            const middle = (r) => r.top + r.height / 2;
            return { left: less.right <= input.left + 1, right: more.left >= input.right - 1, level: Math.abs(middle(less) - middle(input)) < 4 && Math.abs(middle(more) - middle(input)) < 4 };
        });
        expect(row).toEqual({ left: true, right: true, level: true });
        await page.locator('#joinEveryMinutes').fill('3');
        await page.evaluate(() => window.sportsDashcamApp.saveSettings());
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.joinEveryMinutes)).toBe(3);
        await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
        await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
        await expect(page.locator('#joinEveryMinutes')).toHaveValue('3');
        await page.locator('#joinEveryMinutes').fill('-1');
        await page.evaluate(() => window.sportsDashcamApp.saveSettings());
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.joinEveryMinutes)).toBe(3);
    });

    test('joined twice while recording, then Stop adds the rest: one whole video', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox makes a key frame only about every 10 s');
        const id = await addDemo(page);
        await toggle(page, id);
        // Right at the start: no key frame after the start yet
        await join(page, id);
        expect((await video(page)).joinedUpTo).toBeUndefined();

        await page.waitForTimeout(2500);
        const first = await joinMore(page, id);
        const part = await stored(page);
        expect(part.duration).toBeGreaterThan(0.8);

        await page.waitForTimeout(2000);
        await joinMore(page, id, first);
        expect((await stored(page)).duration).toBeGreaterThan(part.duration);

        await page.waitForTimeout(1500);
        await toggle(page, id);
        await expect.poll(async () => (await video(page)).type, { timeout: 20000 }).toBe('full-video');
        const done = await video(page);
        expect(done.joinedUpTo).toBeUndefined();
        expect(done.duration).toBeGreaterThan(5);
        // It plays to the end: no part is missing
        if (browserName === 'chromium') expect((await stored(page)).seconds).toBeGreaterThan(5);
    });

    test('the timer joins by itself; a running join is not started twice', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox makes a key frame only about every 10 s');
        await page.evaluate(() => {
            RecordingController.CHECK_MS = 200;
            window.sportsDashcamApp.settings.joinEveryMinutes = 0.01; // 0.6 s
            window.sportsDashcamApp.settings.fullVideoMinutes = 0;
        });
        const id = await addDemo(page);
        await toggle(page, id);
        await expect.poll(async () => (await video(page)).joinedUpTo || 0, { timeout: 15000 }).toBeGreaterThan(0);
        const same = await page.evaluate((i) => {
            const rc = window.sportsDashcamApp.recordingController;
            return rc.joinSoFar(i) === rc.joinSoFar(i);
        }, id);
        expect(same).toBe(true);
        await toggle(page, id);
        await expect.poll(async () => (await video(page)).type, { timeout: 20000 }).toBe('full-video');
    });

    test('after a crash: the joined part and the pieces after it; without pieces the joined part alone', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox makes a key frame only about every 10 s');
        const id = await addDemo(page);
        await toggle(page, id);
        await page.waitForTimeout(2500);
        await joinMore(page, id);
        const part = await stored(page);
        await page.waitForTimeout(2000);
        // The page dies while recording: open it again
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect.poll(async () => (await video(page)).type, { timeout: 20000 }).toBe('full-video');
        expect((await stored(page)).duration).toBeGreaterThan(part.duration);

        // Again, but the pieces are gone: the joined part is kept
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const again = await addDemo(page);
        await toggle(page, again);
        await page.waitForTimeout(2500);
        await joinMore(page, again);
        const kept = await stored(page);
        await page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            const recorder = app.videoRecorders.get(i);
            recorder.stop();
            await recorder.stopped;
            await recorder.written; // its last pieces come after stop()
            await app.cacheManager.clearRecordings();
        }, again);
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect.poll(async () => (await video(page)).type, { timeout: 20000 }).toBe('full-video');
        expect((await video(page)).duration).toBeCloseTo(kept.duration, 1);
    });

    test('MJPEG: frames joined while recording, the rest at Stop; after a crash without new frames', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test MJPEG stream');
        const id = await addMjpeg(page);
        await toggle(page, id);
        await page.waitForTimeout(1500);
        await join(page, id);
        const part = await stored(page);
        expect(part.frames).toBeGreaterThan(3);
        await page.waitForTimeout(1000);
        await toggle(page, id);
        await expect.poll(async () => (await video(page)).type, { timeout: 20000 }).toBe('mjpeg-full-video');
        const all = await stored(page);
        expect(all.frames).toBeGreaterThan(part.frames);
        expect((await video(page)).frameCount).toBe(all.frames);

        // The page dies right after a join: no new frames to add
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const again = await addMjpeg(page);
        await toggle(page, again);
        await page.waitForTimeout(1500);
        const frames = await page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            app.videoRecorders.get(i).stop();
            await app.recordingController.joinSoFar(i); // not recording any more: nothing
            app.videoRecorders.get(i).isRecording = true;
            await app.recordingController.joinSoFar(i);
            app.videoRecorders.get(i).isRecording = false;
            const v = app.fullVideoManager.getAllFullVideos()[0];
            await app.cacheManager.deleteRecordings(i, Date.now());
            return (await app.cacheManager.getClip(v.sessionId)).data.length;
        }, again);
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect.poll(async () => (await video(page)).type, { timeout: 20000 }).toBe('mjpeg-full-video');
        expect((await video(page)).frameCount).toBe(frames);
    });

    test('rare paths: during a split, nothing joined, an error, an unknown video', async ({ page }) => {
        const id = await addMjpeg(page);
        await toggle(page, id);
        await expect.poll(async () => page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            const rec = app.videoRecorders.get(i);
            if (rec && rec.batch?.length) await rec.flush();
            const start = app.recordingStartTimes.get(i);
            return Boolean(start && await app.cacheManager.getRecordingStart(i, Date.now(), start + 1));
        }, id), { timeout: 8000 }).toBe(true);
        const result = await page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            const rc = app.recordingController;
            const errors = [];
            const original = console.error;
            console.error = (...args) => { errors.push(String(args[0])); original(...args); };
            // A split is being saved: no join now
            rc.splits.set(i, Promise.resolve());
            await rc.joinSoFar(i);
            rc.splits.delete(i);
            const afterSplit = app.fullVideoManager.getAllFullVideos()[0].joinedUpTo;
            // Nothing could be made: not marked as joined
            const build = rc.buildFullVideo;
            rc.buildFullVideo = async () => null;
            await rc.joinSoFar(i);
            const afterNull = app.fullVideoManager.getAllFullVideos()[0].joinedUpTo;
            rc.buildFullVideo = async () => { throw new Error('disk full'); };
            await rc.joinSoFar(i);
            rc.buildFullVideo = build;
            console.error = original;
            app.fullVideoManager.setJoined('no-such-video', 5);
            return { afterSplit, afterNull, errors };
        }, id);
        expect(result.afterSplit).toBeUndefined();
        expect(result.afterNull).toBeUndefined();
        expect(result.errors).toContain('Could not join the full video so far:');
        await toggle(page, id);
    });
});
