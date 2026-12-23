const { test, expect } = require('./test-config');

// Downloads from the settings of a video: the video file, MJPEG made into WebM, and raw MJPEG.

test.describe('Download from the settings', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    // A scene with this clip, its settings open. `frames`: MJPEG frames (JPEG blobs).
    const openScene = (page, { clipId, data = null, frames = 0, type, filename = 'Scene', isMjpeg = false }) => page.evaluate(async (o) => {
        const app = window.sportsDashcamApp;
        let clipData = o.data === null ? null : new Blob([o.data], { type: o.type });
        if (o.frames) {
            const c = document.createElement('canvas');
            c.width = 32;
            c.height = 18;
            clipData = [];
            for (let i = 0; i < o.frames; i++) {
                c.getContext('2d').fillStyle = `hsl(${i * 40}, 80%, 50%)`;
                c.getContext('2d').fillRect(0, 0, 32, 18);
                clipData.push(window.__jpeg(c));
            }
        }
        if (o.isMjpeg && !o.frames) clipData = [];
        if (clipData !== null) {
            await app.cacheManager.storeClip(o.clipId, 'cam1', clipData, o.isMjpeg ? { type: 'mjpeg-sequence', frameCount: o.frames, duration: 1 } : { type: 'video' });
        }
        const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: o.filename, clipId: o.clipId, label: 'A', isMjpeg: o.isMjpeg, duration: 1 });
        app.itemSettings.open(scene);
        return scene;
    }, { clipId, data, frames, type, filename, isMjpeg });

    const toast = (page) => page.locator('.toast');

    test('a WebM or MP4 scene downloads its file with the right ending', async ({ page }) => {
        await openScene(page, { clipId: 'w', data: 'webm-bytes', type: 'video/webm', filename: 'Goal' });
        await expect(page.locator('#downloadVideo')).toContainText('Download (webm)');
        let [download] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadVideo').click()]);
        expect(download.suggestedFilename()).toBe('Goal.webm');
        await expect(page.locator('#downloadProgress')).toBeHidden();
        await expect(page.locator('#downloadVideo')).toBeEnabled();

        await page.evaluate(() => window.sportsDashcamApp.itemSettings.close());
        await openScene(page, { clipId: 'm', data: 'mp4-bytes', type: 'video/mp4', filename: 'Save' });
        await expect(page.locator('#downloadVideo')).toContainText('Download (mp4)'); // the label says the real format
        [download] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadVideo').click()]);
        expect(download.suggestedFilename()).toBe('Save.mp4');
    });

    test('missing clip, or nothing open: nothing is downloaded', async ({ page }) => {
        await openScene(page, { clipId: 'gone', type: 'video/webm' }); // no clip stored
        await page.locator('#downloadVideo').click();
        await expect(toast(page)).toContainText('Video clip not found in cache');

        await page.locator('#downloadMjpeg').evaluate(el => el.click());
        await expect(toast(page)).toContainText('No frames available for download');

        // The clip cannot be read: the label stays at webm. Another scene opened meanwhile: not its label
        const labels = await page.evaluate(async () => {
            const { itemSettings, cacheManager, sceneManager } = window.sportsDashcamApp;
            const type = () => document.getElementById('downloadVideoType').textContent;
            const scene = sceneManager.getAllScenes()[0];
            cacheManager.getClip = async () => { throw new Error('broken'); };
            await itemSettings.showDownloads(scene);
            const list = [type()];
            cacheManager.getClip = async () => ({ data: new Blob(['x'], { type: 'video/mp4' }) });
            await itemSettings.showDownloads({ other: true });
            list.push(type());
            await itemSettings.showDownloads(scene);
            return [...list, type()];
        });
        expect(labels).toEqual(['webm', 'webm', 'mp4']);
    });

    test('an MJPEG scene is made into a WebM video, with progress', { tag: '@records' }, async ({ page }) => {
        await openScene(page, { clipId: 'mj', frames: 4, isMjpeg: true, filename: 'Corner' });
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#downloadVideo').click().then(() => expect(page.locator('#progressText')).toContainText('Processing frames'))
        ]);
        expect(download.suggestedFilename()).toBe('Corner.webm');
        await expect(page.locator('#downloadProgress')).toBeHidden({ timeout: 3000 });
    });

    test('an MJPEG scene without frames: a message', async ({ page }) => {
        await openScene(page, { clipId: 'empty', isMjpeg: true });
        await page.locator('#downloadVideo').click();
        await expect(toast(page)).toContainText('No frames available for download');
    });

    test('the download of an MJPEG video can be cancelled', { tag: '@records' }, async ({ page }) => {
        await openScene(page, { clipId: 'long', frames: 40, isMjpeg: true });
        let downloads = 0;
        page.on('download', () => { downloads++; });
        await page.locator('#downloadVideo').click();
        await expect(page.locator('#progressText')).toContainText('Processing frames');
        await page.locator('#abortDownload').click();
        await expect(toast(page)).toContainText('Download cancelled');
        await expect(page.locator('#downloadProgress')).toBeHidden();
        await page.waitForTimeout(500);
        expect(downloads).toBe(0);

        // Cancel without a running download: only hides the progress
        await page.locator('#abortDownload').evaluate(el => el.click());
        await expect(page.locator('#downloadVideo')).toBeEnabled();
    });

    test('broken frames or an already cancelled download: an error, no file', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const broken = [new Blob(['not a jpeg'], { type: 'image/jpeg' })];
            const errors = [];
            await app.createVideoFromFrames(broken, 'x').catch(e => errors.push(e.type || e.message));
            const aborted = new AbortController();
            aborted.abort();
            await app.createVideoFromFrames(broken, 'x', null, aborted.signal).catch(e => errors.push(e.message));
            return errors;
        });
        expect(result).toEqual(['error', 'Download aborted']);
        await expect(toast(page)).toContainText('Failed to create video from frames');

        // In the settings: the failed conversion shows the download error
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.cacheManager.storeClip('bad', 'cam1', [new Blob(['x'], { type: 'image/jpeg' })], { type: 'mjpeg-sequence', frameCount: 1, duration: 1 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'Bad', clipId: 'bad', label: 'A', isMjpeg: true, duration: 1 });
            await app.downloadVideo(scene);
        });
        await expect(toast(page)).toContainText('Failed to download video');
    });

    test('Download (mjpeg) saves the raw frames; a read error shows a message', async ({ page }) => {
        await openScene(page, { clipId: 'raw', frames: 3, isMjpeg: true, filename: 'Raw' });
        await expect(page.locator('#downloadMjpeg')).toBeVisible();
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadMjpeg').click()]);
        expect(download.suggestedFilename()).toBe('Raw.mjpeg');

        await page.evaluate(() => {
            window.sportsDashcamApp.cacheManager.getClip = async () => { throw new Error('broken'); };
        });
        await page.locator('#downloadMjpeg').click();
        await expect(toast(page)).toContainText('Failed to download MJPEG');
    });
});
