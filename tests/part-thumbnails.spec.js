const { test, expect } = require('./test-config');

// A long recording is saved in parts. Each part has its own thumbnail, made
// while the recording goes on. It must show the picture, not black.

async function open(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// Records the demo camera (a green field) in parts of 3 s
async function startRecording(page) {
    const id = await page.evaluate(() => {
        RecordingController.CHECK_MS = 300;
        const app = window.sportsDashcamApp;
        app.settings.fullVideoMinutes = 0.05; // 3 s
        const camera = app.cameraManager.addCamera('Demo', DemoCamera.URL, { type: 'demo' });
        app.cameraController.renderCamera(camera);
        app.cameraController.updateEmptyState();
        return camera.id;
    });
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 10000 }).toBe(true);
    await page.locator('#startRecordingBtn').click();
}

async function stopRecording(page) {
    await page.locator('#startRecordingBtn').click();
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().some(v => v.isRecording)), { timeout: 20000 }).toBe(false);
}

const savedParts = (page) => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
    .filter(v => v.type === 'full-video' && !v.isRecording)
    .sort((a, b) => a.timestamp - b.timestamp)
    .map(v => v.thumbnail || null));

// Mean brightness of a picture: 0 is black, 255 white. Null: no picture.
const brightness = (page, url) => page.evaluate(async (url) => {
    if (!url) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 32, 18);
    const { data } = ctx.getImageData(0, 0, 32, 18);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
    return Math.round(sum / (data.length / 4));
}, url);

// A short video of one color, as the recorder makes it
const makeVideo = (page, color) => page.evaluate(async (color) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    const timer = setInterval(() => { ctx.fillStyle = color; ctx.fillRect(0, 0, 320, 180); }, 30);
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
    const parts = [];
    recorder.ondataavailable = e => parts.push(e.data);
    recorder.start();
    await new Promise(r => setTimeout(r, 800));
    recorder.stop();
    await new Promise(r => { recorder.onstop = r; });
    clearInterval(timer);
    window.__video = new Blob(parts, { type: 'video/webm' });
}, color);

const thumbnail = (page) => page.evaluate(() => Utils.thumbnailFromVideoBlob(window.__video));

// The browser has no picture ready for the next `count` draws of a video: nothing is drawn
const noPicture = (page, count) => page.evaluate((count) => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    window.__missed = 0;
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        if (source instanceof HTMLVideoElement && window.__missed < count) {
            window.__missed++;
            return;
        }
        draw.call(this, source, ...args);
    };
}, count);

test.describe('Thumbnails of the parts of a long recording', () => {
    test.beforeEach(async ({ page }) => { await open(page); });

    test('each part shows the picture', { tag: '@records' }, async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox makes a key frame only about every 10 s');
        await startRecording(page);
        await expect.poll(async () => (await savedParts(page)).length, { timeout: 20000 }).toBeGreaterThanOrEqual(2);
        await stopRecording(page);
        for (const url of await savedParts(page)) expect(await brightness(page, url)).toBeGreaterThan(40);
    });

    test('no picture ready at first: tries again, not black', { tag: '@records' }, async ({ page }) => {
        await makeVideo(page, '#2e7d32');
        await noPicture(page, 2);
        expect(await brightness(page, await thumbnail(page))).toBeGreaterThan(40);
        expect(await page.evaluate(() => window.__missed)).toBe(2);
    });

    test('never a picture, or no video at all: no thumbnail, not a black one', { tag: '@records' }, async ({ page }) => {
        await makeVideo(page, '#2e7d32');
        await noPicture(page, Infinity);
        expect(await thumbnail(page)).toBeNull();
        await page.evaluate(() => { window.__video = new Blob(['not a video'], { type: 'video/webm' }); });
        expect(await thumbnail(page)).toBeNull();
    });

    test('a video that does not load or does not seek: no endless wait', { tag: '@records' }, async ({ page }) => {
        await makeVideo(page, '#000000');
        // No seek: the dark picture from the start
        await page.evaluate(() => {
            Utils.THUMB_WAIT = 1500;
            const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
            Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { ...time, set() {} });
        });
        expect(await brightness(page, await thumbnail(page))).toBeLessThan(10);
        // No load in time
        await page.evaluate(() => { Utils.THUMB_WAIT = 0; });
        expect(await page.evaluate(() => {
            const load = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
            Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...load, set() {} });
            return Utils.thumbnailFromVideoBlob(window.__video);
        })).toBeNull();
    });

    test('a video that is really dark keeps its dark picture', { tag: '@records' }, async ({ page }) => {
        await makeVideo(page, '#000000');
        expect(await brightness(page, await thumbnail(page))).toBeLessThan(10);
    });

    test('app in the background: parts are saved at once, the thumbnails come when it is back', { tag: '@records' }, async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox makes a key frame only about every 10 s');
        const hide = (hidden) => page.evaluate((hidden) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
            document.dispatchEvent(new Event('visibilitychange'));
        }, hidden);
        await startRecording(page);
        await hide(true);
        await expect.poll(async () => (await savedParts(page)).length, { timeout: 20000 }).toBeGreaterThanOrEqual(2);
        expect((await savedParts(page)).filter(Boolean)).toEqual([]);

        await hide(false);
        await expect.poll(async () => (await savedParts(page)).slice(0, 2).every(Boolean), { timeout: 10000 }).toBe(true);
        await stopRecording(page);
        const parts = await savedParts(page);
        for (const url of parts) expect(await brightness(page, url)).toBeGreaterThan(40);
        // The list shows them too
        await page.locator('#fullVideosTab').click();
        for (const img of await page.locator('#fullVideosList .scene-thumbnail img').all()) {
            await expect(img).toHaveAttribute('src', /^data:image\/jpeg/);
        }
    });

    test('the app goes to the background while thumbnails are made: it stops, without an error', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { sceneUI, sceneManager, cacheManager } = window.sportsDashcamApp;
            const getAllScenes = sceneManager.getAllScenes;
            const { getClip } = cacheManager;
            const asked = [];
            sceneManager.getAllScenes = () => [{ id: 'a' }, { id: 'b' }];
            cacheManager.getClip = async (id) => {
                asked.push(id);
                Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                return { metadata: { type: 'full-video' }, data: new Blob(['x']) };
            };
            DevLog.clear();
            await sceneUI.fillThumbnails();
            sceneManager.getAllScenes = getAllScenes;
            cacheManager.getClip = getClip;
            delete document.hidden;
            return { asked, log: DevLog.text(), filling: sceneUI.filling };
        });
        expect(result.asked).toEqual(['a']);
        expect(result.filling).toBe(false);
        expect(result.log).not.toContain('No thumbnail yet');
    });

    test('a missing thumbnail that cannot be made: an error in the log, the rest goes on', async ({ page }) => {
        const logs = await page.evaluate(async () => {
            const { sceneUI, cacheManager } = window.sportsDashcamApp;
            const { getClip } = cacheManager;
            cacheManager.getClip = async () => { throw new Error('broken'); };
            DevLog.clear();
            await sceneUI.generateMissingThumbnail({ id: 'x' }, 'fullvideo');
            cacheManager.getClip = getClip;
            return DevLog.text();
        });
        expect(logs).toContain('Error generating thumbnail for fullvideo x');
    });
});
