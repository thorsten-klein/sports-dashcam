const { test, expect } = require('./test-config');

// A camera that is gone: the app connects again, and ends a recording that
// gets no video any more. Saving shows how much is done. If saving fails,
// the pieces are kept and the next start tries again.

const ready = async (page) => {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
};

/** A demo camera that has a picture. Returns its id. */
async function addDemo(page) {
    const id = await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        const camera = app.cameraManager.addCamera('Demo', DemoCamera.URL, { type: 'demo' });
        app.cameraController.renderCamera(camera);
        app.cameraController.updateEmptyState();
        return camera.id;
    });
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
    return id;
}

const toggle = (page, id) => page.evaluate((i) => window.sportsDashcamApp.toggleRecording(i), id);
const check = (page, times = 1) => page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) await window.sportsDashcamApp.cameraWatch.check();
}, times);
const types = (page) => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().map(v => v.type));
const recording = (page, id) => page.evaluate((i) => window.sportsDashcamApp.recordingStartTimes.has(i), id);
const log = (page) => page.evaluate(() => DevLog.text());

test.describe('Cameras that are gone', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        // The tests check by hand
        await page.evaluate(() => clearInterval(window.sportsDashcamApp.cameraWatch.timer));
    });

    test('a camera of this device: the recording is ended and saved; it connects and records again', async ({ page }) => {
        const id = await addDemo(page);
        await toggle(page, id);
        await page.waitForTimeout(2500);
        // Gone, and it cannot be opened
        await page.evaluate((i) => {
            const cameras = window.sportsDashcamApp.cameraController;
            cameras.localSources.get(i).stop();
            window.__open = cameras.initializeLocalCamera;
            cameras.initializeLocalCamera = async () => {};
        }, id);
        await check(page, 2);
        await expect(page.locator(`#stream-status-${id}`)).toHaveText('Connection lost. Trying again...');
        expect(await recording(page, id)).toBe(true); // it may come back
        await check(page, 5);
        expect(await recording(page, id)).toBe(false);
        await expect.poll(() => types(page), { timeout: 20000 }).toEqual(['full-video']);

        // It can be opened again
        await page.evaluate(() => { window.sportsDashcamApp.cameraController.initializeLocalCamera = window.__open; });
        await check(page);
        await expect.poll(() => recording(page, id)).toBe(true);
        await check(page);
        await expect(page.locator(`#stream-status-${id}`)).toHaveText('Recording');
        const text = await log(page);
        expect(text).toContain('Camera "Demo": connection lost');
        expect(text).toContain('Camera "Demo": no video for a minute');
        expect(text).toContain('Camera "Demo": connected again');

        // Disconnect: saved at once, not "Recording..." for ever
        await page.waitForTimeout(1500);
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.disconnectCamera(i), id);
        await expect.poll(() => types(page), { timeout: 20000 }).toEqual(['full-video', 'full-video']);
        await check(page); // disconnected by hand: not connected again
        expect(await page.evaluate((i) => window.sportsDashcamApp.cameraConnections.get(i), id)).toBe(false);
    });

    test('remove a camera while it records: the video is saved', async ({ page }) => {
        const id = await addDemo(page);
        await toggle(page, id);
        await page.waitForTimeout(2000);
        await page.evaluate((i) => { window.sportsDashcamApp.cameraController.removeCamera(i); }, id);
        await page.locator('#modalOk').click();
        await expect.poll(() => types(page), { timeout: 20000 }).toEqual(['full-video']);
    });

    test('back after a long time: it does not record again; no recorder: skipped', async ({ page }) => {
        const result = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const watch = app.cameraWatch;
            watch.endedAt.set('a', Date.now() - CameraWatch.RESUME_MS - 1000);
            watch.endedAt.set('b', Date.now() - 1000);
            app.recordingStartTimes.set('gone', Date.now());
            watch.endLostRecordings();
            const silent = watch.silent.has('gone');
            app.recordingStartTimes.delete('gone');
            return [watch.mayResume('a'), watch.mayResume('b'), watch.mayResume('c'), silent];
        });
        expect(result).toEqual([false, true, true, false]);
    });

    test('a network camera: connected again once it answers', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const cameras = app.cameraController;
            const watch = app.cameraWatch;
            const camera = app.cameraManager.addCamera('Net', 'http://example.invalid/stream');
            const { id } = camera;
            document.body.insertAdjacentHTML('beforeend', `<span id="stream-status-${id}"></span><img id="video-${id}">`);
            const status = () => document.getElementById(`stream-status-${id}`).textContent;
            const answers = CameraWatch.answers;
            const picture = CameraWatch.picture;
            const reload = cameras.reloadVideoStream;
            const reloaded = [];
            cameras.reloadVideoStream = (i) => reloaded.push(i);
            const out = {};
            let answer = false;
            let shows = 'a';
            CameraWatch.answers = async () => answer;
            CameraWatch.picture = () => shows;

            await watch.checkCamera(camera); // never had a picture: left alone
            out.unknown = watch.pictures.has(id);
            cameras.worked.add(id);
            app.cameraReady.set(id, true);
            await watch.checkCamera(camera); // the first look
            await watch.checkCamera(camera); // the same picture, no answer
            out.lost = [status(), app.cameraReady.get(id)];
            await watch.checkCamera(camera);
            answer = true;
            await watch.checkCamera(camera); // it answers: load the picture again
            out.src = document.getElementById(`video-${id}`).src.includes('_t=');
            shows = 'b';
            await watch.checkCamera(camera);
            out.once = app.cameraReady.get(id); // maybe only a last frame
            shows = 'c';
            await watch.checkCamera(camera);
            out.back = [status(), app.cameraReady.get(id)];
            shows = ''; // broken: not a new picture
            out.broken = watch.isGone(camera);
            shows = null; // not allowed to read the picture: not known
            await watch.checkCamera(camera);
            await watch.checkCamera(camera);
            out.unread = watch.lost.has(id);

            // A video: an error, a file, paused, standing still
            const video = { tagName: 'VIDEO', duration: Infinity, paused: false, ended: false, currentTime: 4 };
            const get = document.getElementById.bind(document);
            document.getElementById = (name) => (name === `video-${id}` ? video : get(name));
            app.cameraErrors.set(id, true);
            await watch.checkCamera(camera);
            app.cameraErrors.set(id, false);
            out.reloaded = reloaded.length;
            out.gone = [
                (video.duration = 9, watch.isGone(camera)),
                (video.duration = Infinity, video.paused = true, watch.isGone(camera)),
                (video.paused = false, watch.isGone(camera)),
                watch.isGone(camera),
                (video.currentTime = 5, watch.isGone(camera))
            ];
            document.getElementById = get;
            CameraWatch.answers = answers;
            CameraWatch.picture = picture;
            cameras.reloadVideoStream = reload;
            return out;
        });
        expect(result).toEqual({
            unknown: false,
            lost: ['Connection lost. Trying again...', false],
            src: true,
            once: false,
            back: ['Connected', true],
            broken: true,
            unread: false,
            reloaded: 1,
            gone: [false, false, false, true, false]
        });
    });

    test('the picture of an MJPEG camera; does an address answer?', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const img = new Image();
            const empty = CameraWatch.picture(img);
            const canvas = document.createElement('canvas');
            img.src = canvas.toDataURL();
            await img.decode();
            const real = CameraWatch.picture(img).startsWith('data:');
            const toDataURL = HTMLCanvasElement.prototype.toDataURL;
            HTMLCanvasElement.prototype.toDataURL = () => { throw new Error('tainted'); };
            const tainted = CameraWatch.picture(img);
            HTMLCanvasElement.prototype.toDataURL = toDataURL;

            const yes = await CameraWatch.answers(location.href);
            // No answer in time
            const fetch = window.fetch;
            const wait = CameraWatch.PROBE_MS;
            CameraWatch.PROBE_MS = 20;
            window.fetch = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
            const no = await CameraWatch.answers('http://example.invalid/');
            window.fetch = fetch;
            CameraWatch.PROBE_MS = wait;
            return { empty, real, tainted, yes, no };
        });
        expect(result).toEqual({ empty: '', real: true, tainted: null, yes: true, no: false });
    });

    test('checks run by a timer, one at a time; an error is logged', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const every = CameraWatch.EVERY_MS;
            CameraWatch.EVERY_MS = 20;
            const watch = new CameraWatch(app);
            CameraWatch.EVERY_MS = every;
            let calls = 0;
            watch.endLostRecordings = () => { calls++; throw new Error('check broken'); };
            await new Promise(r => setTimeout(r, 200));
            clearInterval(watch.timer);
            const before = calls;
            watch.checking = true;
            await watch.check();
            return { ran: before > 0, same: calls === before };
        });
        expect(result).toEqual({ ran: true, same: true });
        expect(await log(page)).toContain('Could not check the cameras: Error: check broken');
    });

    test('MJPEG: "loaded" after the connection broke does not count; the recorder goes on', async ({ page }) => {
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
        await toggle(page, id);
        const same = await page.evaluate((i) => {
            const app = window.sportsDashcamApp;
            const recorder = app.videoRecorders.get(i);
            app.cameraReady.set(i, false);
            app.cameraWatch.lost.set(i, 0);
            document.getElementById(`video-${i}`).onload();
            const notReady = !app.cameraReady.get(i);
            app.cameraWatch.back(app.cameraManager.getCamera(i));
            return notReady && app.videoRecorders.get(i) === recorder && recorder.isRecording
                && document.getElementById(`stream-status-${i}`).textContent === 'Recording (MJPEG)';
        }, id);
        expect(same).toBe(true);
        await toggle(page, id);
    });
});

test.describe('Saving a recording', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
    });

    test('the page closed while recording: the next start saves it and shows how much is done', async ({ page }) => {
        const id = await addDemo(page);
        await toggle(page, id);
        await page.waitForTimeout(2500);
        // Some of it is stored (a slow machine needs longer)
        await expect.poll(() => page.evaluate(async (i) =>
            (await window.sportsDashcamApp.cacheManager.getRecordingChunks(i, 0, Date.now())).length, id), { timeout: 15000 }).toBeGreaterThan(0);
        // Slow storing: the list can be seen while it saves
        await page.addInitScript(() => {
            document.addEventListener('DOMContentLoaded', () => {
                const store = CacheManager.prototype.storeClip;
                CacheManager.prototype.storeClip = async function (...args) {
                    await new Promise(r => { window.__go = r; });
                    return store.apply(this, args);
                };
            });
        });
        await page.reload();
        await ready(page);
        await page.locator('#fullVideosTab').click();
        const item = page.locator('#fullVideosList .tag-item');
        await expect(item.locator('.video-saving-text')).toHaveText('Saving... 90%', { timeout: 20000 });
        await expect(item).not.toContainText('Recording...');
        await page.waitForFunction(() => window.__go);
        await page.evaluate(() => window.__go());
        await expect.poll(() => types(page), { timeout: 20000 }).toEqual(['full-video']);
        await expect(item.locator('.tag-open-in')).toBeVisible();
        expect(await log(page)).toContain('was cut off');
    });

    test('saving fails: "Show log"; the next start saves it', async ({ page }) => {
        const id = await addDemo(page);
        await toggle(page, id);
        await page.waitForTimeout(2500);
        await page.evaluate(() => { window.sportsDashcamApp.cacheManager.storeClip = async () => { throw new Error('disk full'); }; });
        await toggle(page, id);
        await page.locator('#fullVideosTab').click();
        const item = page.locator('#fullVideosList .tag-item');
        await expect(item.locator('.video-lost-note')).toContainText('The next start of the app tries again', { timeout: 20000 });
        await item.locator('.video-log').click();
        await expect(page.locator('#devLogList')).toBeVisible();
        await expect(page.locator('#devLogList')).toContainText('disk full');
        await expect(page.locator('#videoPlayerFullscreen')).toBeHidden();
        await page.reload();
        await ready(page);
        await expect.poll(() => types(page), { timeout: 20000 }).toEqual(['full-video']);
    });

    test('joined before: the rest is added, the progress only goes up; pieces without a key frame are left out', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox makes a key frame only about every 10 s');
        const id = await addDemo(page);
        await toggle(page, id);
        await page.waitForTimeout(3500);
        const result = await page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            const rc = app.recordingController;
            const video = () => app.fullVideoManager.getAllFullVideos()[0];
            // It needs a new key frame, and a busy machine is slow
            for (let n = 0; n < 20 && !video().joinedUpTo; n++) {
                await rc.joinSoFar(i);
                await new Promise(r => setTimeout(r, 300));
            }
            await new Promise(r => setTimeout(r, 2500));
            const steps = [];
            await rc.buildFullVideo(video(), Date.now(), (done) => steps.push(done));
            // Only pieces that cannot play
            await app.cacheManager.storeRecordingChunk('no-key', new Blob(['x']), 5, 'video-piece', { key: false });
            const nothing = await rc.buildFullVideo({ id: 'n', cameraId: 'no-key', timestamp: 1 }, 10);
            app.fullVideoUI.showProgress({ id: 'not-in-the-list' }, 0.5);
            return { joined: Boolean(video().joinedUpTo), steps, nothing };
        }, id);
        expect(result.joined).toBe(true);
        expect(result.steps.length).toBeGreaterThan(1);
        expect(result.steps).toEqual([...result.steps].sort((a, b) => a - b));
        expect(result.steps.at(-1)).toBeCloseTo(0.9, 5);
        expect(result.nothing).toBeNull();
        await toggle(page, id);
    });

    test('progress of a join on the page (no worker): WebM and MP4', async ({ page }) => {
        const id = await addDemo(page);
        await toggle(page, id);
        // A key piece and some after it are stored (a slow machine needs longer than 2.5 s)
        await expect.poll(() => page.evaluate(async (i) => {
            const chunks = await window.sportsDashcamApp.cacheManager.getRecordingChunks(i, 0, Date.now());
            const first = chunks.findIndex(c => c.key);
            return first < 0 ? 0 : chunks.length - first;
        }, id), { timeout: 15000 }).toBeGreaterThanOrEqual(3);
        const result = await page.evaluate(async (i) => {
            const chunks = await window.sportsDashcamApp.cacheManager.getRecordingChunks(i, 0, Date.now());
            const first = chunks.findIndex(c => c.key);
            const type = chunks[first].mimeType;
            const blob = new Blob([chunks[first].header, ...chunks.slice(first).map(c => c.data)], { type });
            const steps = [];
            await MediaJobs.join({ blobs: [blob, blob], type }, (done) => steps.push(done));

            // The other format, made by the app's own writer
            const other = type.includes('mp4') ? WebmJoin : Mp4Frag;
            const read = other.read;
            const seen = [];
            other.read = async (b, onProgress) => { onProgress(b.size); throw new Error('stop here'); };
            await other.join([new Blob(['abcd'])], '', (done) => seen.push(done)).catch(() => {});
            other.read = read;
            return { steps, seen };
        }, id);
        expect(result.steps.length).toBeGreaterThan(1);
        expect(Math.max(...result.steps)).toBeLessThanOrEqual(1);
        expect(Math.max(...result.steps)).toBeGreaterThan(0.6);
        expect(result.seen).toEqual([1]);
        await toggle(page, id);
    });

    test('nothing waits for ever: the last data, the thumbnail', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const flush = BaseRecorder.FLUSH_MS;
            BaseRecorder.FLUSH_MS = 20;
            await BaseRecorder.flushed({ stopped: new Promise(() => {}) });
            BaseRecorder.FLUSH_MS = flush;
            const wait = Utils.THUMB_WAIT;
            Utils.THUMB_WAIT = 0;
            const create = document.createElement.bind(document);
            // A video that never loads
            document.createElement = (tag) => (tag === 'video' ? { load() {}, addEventListener() {}, removeAttribute() {} } : create(tag));
            const thumbnail = await Utils.thumbnailFromVideoBlob(new Blob(['x']));
            document.createElement = create;
            Utils.THUMB_WAIT = wait;
            return thumbnail;
        });
        expect(result).toBeNull();
        const text = await log(page);
        expect(text).toContain('The recorder did not finish');
    });

    test('the log: date and time; the same line again is counted', async ({ page }) => {
        const lines = await page.evaluate(() => {
            DevLog.clear();
            console.warn('again');
            console.warn('again');
            console.warn('other');
            return DevLog.lines;
        });
        expect(lines).toHaveLength(2);
        expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d WARN again \(×2\)$/);
        expect(lines[1]).toMatch(/ WARN other$/);
    });
});
