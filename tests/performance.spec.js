const { test, expect } = require('./test-config');
const { ready, addScene } = require('./player-helpers');

// Things that keep the app fast: few writes, few reads, little drawing.

test.describe('Performance', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    test('fonts and icons come with the app: nothing from another server', async ({ page }) => {
        const outside = [];
        page.on('request', r => { if (!/^(http:\/\/localhost|data:|blob:)/.test(r.url())) outside.push(r.url()); });
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(async () => {
            await document.fonts.load('24px "Material Icons"', 'home');
            await document.fonts.load('16px Inter', 'a');
            return [document.fonts.check('24px "Material Icons"', 'home'), document.fonts.check('16px Inter', 'a')];
        })).toEqual([true, true]);
        expect(outside).toEqual([]);
    });

    test('the length of a scene is read from its clip only once', async ({ page }) => {
        await addScene(page, 'mjpeg');
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem(window.sportsDashcamApp.sceneManager.storageKey))[0].durationKnown)).toBe(true);
        const reads = await page.evaluate(async () => {
            const { cacheManager, sceneManager, sceneUI } = window.sportsDashcamApp;
            sceneManager.getAllScenes()[0].thumbnail = 'data:,';
            let count = 0;
            const { getClip } = cacheManager;
            cacheManager.getClip = function (...args) { count++; return getClip.apply(this, args); };
            sceneUI.loadScenes();
            await new Promise(r => setTimeout(r, 100));
            return count;
        });
        expect(reads).toBe(0);
    });

    test('missing thumbnails: one after the other, the clip is not written again', async ({ page }) => {
        await addScene(page, 'mjpeg');
        await addScene(page, 'mjpeg', { full: true });
        const result = await page.evaluate(async () => {
            const { cacheManager, sceneManager, fullVideoManager, fullVideoUI, sceneUI } = window.sportsDashcamApp;
            while (sceneUI.filling) await new Promise(r => setTimeout(r, 10));
            const items = [sceneManager.getAllScenes()[0], fullVideoManager.getAllFullVideos()[0]];
            items.forEach(item => { item.thumbnail = null; });
            let writes = 0;
            cacheManager.storeClip = async () => { writes++; };
            let now = 0;
            let most = 0;
            const { generateMissingThumbnail } = sceneUI;
            sceneUI.generateMissingThumbnail = async function (...args) {
                most = Math.max(most, ++now);
                await generateMissingThumbnail.apply(this, args);
                now--;
            };
            // It is just being saved: not now
            fullVideoUI.saving.set(items[1].id, 0);
            await sceneUI.fillThumbnails();
            const waited = fullVideoManager.getAllFullVideos()[0].thumbnail;
            fullVideoUI.saving.delete(items[1].id);
            sceneManager.getAllScenes()[0].thumbnail = null;
            sceneUI.loadScenes();
            fullVideoUI.loadFullVideos();
            while (sceneUI.filling) await new Promise(r => setTimeout(r, 10));
            const latest = [sceneManager.getAllScenes()[0], fullVideoManager.getAllFullVideos()[0]];
            return { waited, writes, most, made: latest.every(item => item.thumbnail && item.thumbnail.startsWith('data:image')) };
        });
        expect(result).toEqual({ waited: null, writes: 0, most: 1, made: true });
    });

    test('long lists: what is not on the screen is not drawn', async ({ page, browserName }) => {
        await addScene(page, 'mjpeg');
        // Safari and Firefox draw all: else the list jumps
        expect(await page.locator('#scenesList .scene-item').evaluate(el => getComputedStyle(el).contentVisibility)).toBe(browserName === 'chromium' ? 'auto' : 'visible');
    });

    test('undo in the drawings: the last 50 steps', async ({ page }) => {
        await addScene(page, 'mjpeg', { seconds: 6 });
        const left = await page.evaluate(async () => {
            const { editorUI, sceneManager } = window.sportsDashcamApp;
            await editorUI.open(sceneManager.getAllScenes()[0]);
            const { board } = editorUI;
            for (let i = 0; i < 55; i++) board.addDrawing(i / 10);
            const steps = board.undoStack.length;
            for (let i = 0; i < 60; i++) board.undo();
            return [steps, board.drawings.length];
        });
        expect(left).toEqual([50, 5]);
    });

    test('Studio: on a screen frame the events are not compared again; a change is seen', async ({ page }) => {
        await addScene(page, 'mjpeg', { seconds: 6 });
        const result = await page.evaluate(async () => {
            const { editorUI, sceneManager } = window.sportsDashcamApp;
            await editorUI.open(sceneManager.getAllScenes()[0], { tab: 'studio' });
            const ui = editorUI.analysis;
            ui.update();
            let looks = 0;
            const { countChanges } = ui;
            ui.countChanges = function () { looks++; countChanges.call(this); };
            const before = ui.eventsVersion;
            ui.update(true);
            const onFrame = looks;
            ui.update();
            const same = ui.eventsVersion === before;
            ui.change(a => a.addEvent(a.types[0].id, a.teams[0]?.id, 1));
            return { onFrame, same, changed: ui.eventsVersion > before, marks: document.querySelectorAll('#analysisLanes button').length > 0 };
        });
        expect(result).toEqual({ onFrame: 0, same: true, changed: true, marks: true });
    });

    test('MJPEG frames are stored together and read one by one', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const cache = window.sportsDashcamApp.cacheManager;
            const batch = (...times) => cache.storeRecordingFrames('cam', times.map(timestamp => ({ data: new Blob([String(timestamp)]), timestamp })));
            await batch(100, 200, 300);
            await batch(400, 500);
            await cache.storeRecordingChunk('cam', new Blob(['old']), 600, 'mjpeg-frame'); // as older versions did
            const times = async (...args) => (await cache.getRecordingChunks('cam', ...args)).map(c => c.timestamp);
            const out = {
                all: await times(0, 1000),
                middle: await times(200, 400), // starts inside of a batch
                after: await times(650, 1000),
                two: await times(150, 1000, 2),
                start: (await cache.getRecordingStart('cam', 450, 0)).timestamp,
                type: (await cache.getRecordingChunks('cam', 0, 1000)).map(c => c.type)
            };
            await cache.deleteRecordings('cam', 450); // 500 is newer: its batch stays
            out.left = await times(0, 1000);
            await cache.deleteRecordingsBefore(501);
            out.before = await times(0, 1000);
            return out;
        });
        expect(result).toEqual({
            all: [100, 200, 300, 400, 500, 600], middle: [200, 300, 400], after: [], two: [200, 300], start: 400,
            type: Array(6).fill('mjpeg-frame'), left: [400, 500, 600], before: [600]
        });
    });

    test('MJPEG recorder: some frames per write, a clip has the newest ones, a failed write is logged', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { cacheManager } = window.sportsDashcamApp;
            const sizes = [];
            const { storeRecordingFrames } = cacheManager;
            cacheManager.storeRecordingFrames = function (id, frames) { sizes.push(frames.length); return storeRecordingFrames.call(this, id, frames); };
            const recorder = new MjpegRecorder(document.createElement('img'), 'cam', { preTagDuration: 5, postTagDuration: 1 }, cacheManager);
            let frames = 0;
            recorder._captureFrame = async () => { frames++; return new Blob(['x'], { type: 'image/jpeg' }); };
            const start = Date.now();
            await recorder.start();
            await new Promise(r => setTimeout(r, 1300));
            const soFar = frames;
            const clip = await recorder.createClipFromCache(Date.now(), 'clip');
            // A frame that is ready after Stop is stored too
            let finish;
            recorder._captureFrame = () => new Promise(r => { finish = r; });
            while (!finish) await new Promise(r => setTimeout(r, 10));
            recorder.stop();
            await recorder.written;
            const before = (await cacheManager.getRecordingChunks('cam', start, Date.now())).length;
            finish(new Blob(['last']));
            await new Promise(r => setTimeout(r, 50));
            await recorder.written;
            const after = (await cacheManager.getRecordingChunks('cam', start, Date.now())).length;
            cacheManager.storeRecordingFrames = async () => { throw new Error('full'); };
            recorder.batch = [{ data: new Blob(['x']), timestamp: 1 }];
            DevLog.clear();
            await recorder.flush();
            return { grouped: sizes[0] > 2, writes: sizes.length < frames / 2, inClip: clip.frameCount >= soFar - 1, // one may be on its way
                late: after - before, log: DevLog.text().includes('Error storing recording') };
        });
        expect(result).toEqual({ grouped: true, writes: true, inClip: true, late: 1, log: true });
    });
});
