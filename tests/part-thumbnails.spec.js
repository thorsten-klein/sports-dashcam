const { test, expect } = require('./test-config');

// A long recording is saved in parts. Each part has its own thumbnail, made
// while the recording goes on. It must show the picture, not black.

// The demo camera shows a green field. Mean brightness of a thumbnail (0 to 255), and how it was made.
const brightness = (page, urls) => page.evaluate(list => Promise.all(list.map(async url => {
    if (!url) return null;
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
    return Math.round(sum / (data.length / 4));
})), urls);

async function recordParts(page, { cameras = 1, joinEvery = 0 } = {}) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(({ cameras, joinEvery }) => {
        RecordingController.CHECK_MS = 300;
        // What the video element does while a thumbnail is made
        window.__trace = [];
        const make = Utils.thumbnailFromVideoBlob;
        const create = document.createElement.bind(document);
        Utils.thumbnailFromVideoBlob = (blob) => {
            const start = performance.now();
            const trace = [`${blob.type} ${blob.size}`];
            window.__trace.push(trace);
            document.createElement = (name) => {
                const el = create(name);
                if (name === 'video') {
                    for (const type of ['loadedmetadata', 'loadeddata', 'seeking', 'seeked', 'error']) {
                        el.addEventListener(type, () => trace.push(`${type}@${Math.round(performance.now() - start)} ready=${el.readyState} t=${el.currentTime} d=${el.duration}`));
                    }
                }
                return el;
            };
            const work = make.call(Utils, blob);
            document.createElement = create;
            return work.then(url => { trace.push(`drawn@${Math.round(performance.now() - start)}`); return url; });
        };
        const app = window.sportsDashcamApp;
        app.settings.fullVideoMinutes = 0.05; // 3 s
        app.settings.joinEveryMinutes = joinEvery;
        for (let i = 0; i < cameras; i++) {
            const camera = app.cameraManager.addCamera(`Demo${i}`, DemoCamera.URL, { type: 'demo' });
            app.cameraController.renderCamera(camera);
        }
        app.cameraController.updateEmptyState();
    }, { cameras, joinEvery });
    await expect.poll(() => page.evaluate(() => [...window.sportsDashcamApp.cameraReady.values()].filter(Boolean).length), { timeout: 10000 }).toBe(cameras);

    await page.locator('#startRecordingBtn').click();
    const done = () => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().filter(v => !v.isRecording).length);
    await expect.poll(done, { timeout: 60000 }).toBeGreaterThanOrEqual(3 * cameras);
    await page.locator('#startRecordingBtn').click();
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().some(v => v.isRecording)), { timeout: 30000 }).toBe(false);

    const videos = await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
        .sort((a, b) => a.timestamp - b.timestamp).map(v => ({ type: v.type, duration: v.duration, thumbnail: v.thumbnail })));
    const light = await brightness(page, videos.map(v => v.thumbnail));
    const info = JSON.stringify({ videos: videos.map((v, i) => [v.type, v.duration, light[i]]), trace: await page.evaluate(() => window.__trace) }, null, 1);
    console.log(info);
    return { light, info };
}

test.describe('Thumbnails of the parts of a long recording', () => {
    test.setTimeout(120000);

    test('each part shows the picture', async ({ page }) => {
        const { light, info } = await recordParts(page);
        for (const value of light) expect(value, info).toBeGreaterThan(40);
    });

    test('three cameras at once, a slow computer', async ({ page, browserName }) => {
        if (browserName === 'chromium') {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        }
        const { light, info } = await recordParts(page, { cameras: 3 });
        for (const value of light) expect(value, info).toBeGreaterThan(40);
    });

    test('joined while recording', async ({ page }) => {
        const { light, info } = await recordParts(page, { joinEvery: 0.02 });
        for (const value of light) expect(value, info).toBeGreaterThan(40);
    });
});
