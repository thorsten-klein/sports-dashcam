const { test, expect } = require('./test-config');

test.describe('Import videos as scenes', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.locator('#scenesTab').click();
    });

    // Makes a short WebM in the browser. Raw recorder output has no length in
    // its header. The joined file has one. Returns both as byte arrays.
    async function makeVideos(page) {
        const result = await page.evaluate(async () => {
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            let n = 0;
            const timer = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
            const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
            const chunks = [];
            recorder.ondataavailable = e => chunks.push(e.data);
            recorder.start();
            await new Promise(r => setTimeout(r, 1500));
            await new Promise(r => { recorder.onstop = r; recorder.stop(); });
            clearInterval(timer);
            const raw = new Blob(chunks, { type: 'video/webm' });
            const joined = await WebmJoin.join([raw], 'video/webm');
            const bytes = async (b) => Array.from(new Uint8Array(await b.arrayBuffer()));
            return { raw: await bytes(raw), joined: await bytes(joined) };
        });
        return { raw: Buffer.from(result.raw), joined: Buffer.from(result.joined) };
    }

    test('Import button sits in the scene filter row', async ({ page }) => {
        await expect(page.locator('#sceneFilters #importScenesBtn')).toBeVisible();
        await expect(page.locator('#importScenesBtn')).toContainText('Import');
    });

    test('imports videos under today with "Imported-<date>-<time>-<name>"', { tag: '@records' }, async ({ page }) => {
        const videos = await makeVideos(page);

        await page.locator('#importScenesInput').setInputFiles([
            { name: 'goal.webm', mimeType: 'video/webm', buffer: videos.joined },
            { name: 'goal.webm', mimeType: 'video/webm', buffer: videos.raw },
            { name: 'notes.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a video') }
        ]);
        await expect(page.locator('#scenesList .scene-item')).toHaveCount(3);
        await expect(page.locator('.toast')).toContainText('Imported 3 videos');

        const scenes = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()
            .map(t => ({ filename: t.filename, duration: t.duration, camera: t.cameraName, thumb: Boolean(t.thumbnail) }))
            .reverse());
        const stamp = scenes[0].filename.match(/^Imported-(\d{8}-\d{6})-goal$/)[1];
        expect(scenes.map(t => t.filename)).toEqual([
            `Imported-${stamp}-goal`,
            `Imported-${stamp}-goal-2`, // same name twice: counter
            `Imported-${stamp}-notes`
        ]);
        expect(scenes[0].duration).toBeGreaterThan(1); // length from the header
        expect(scenes[1].duration).toBeGreaterThan(1); // length found by seeking
        expect(scenes[2].duration).toBe(0); // broken file
        expect(scenes.map(t => t.thumb)).toEqual([true, true, false]);
        expect(scenes.every(t => t.camera === 'Imported')).toBe(true);

        // Listed under today's date
        const today = await page.evaluate(() => Utils.getDateString(new Date()));
        const under = await page.evaluate((d) => Utils.itemsUnderDate(document.getElementById('scenesList'), d).length, today);
        expect(under).toBe(3);

        // Plays in the video player
        await page.locator('#scenesList .scene-item').filter({ hasText: `Imported-${stamp}-goal-2` }).click({ position: { x: 20, y: 20 } });
        await expect(page.locator('#videoPlayer')).toBeVisible();
        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
    });

    test('the same file can be imported again', { tag: '@records' }, async ({ page }) => {
        const videos = await makeVideos(page);
        const file = { name: 'clip.webm', mimeType: 'video/webm', buffer: videos.joined };
        await page.locator('#importScenesInput').setInputFiles([file]);
        await expect(page.locator('.toast')).toContainText('Imported 1 video');
        await page.locator('#importScenesInput').setInputFiles([file]);
        await expect(page.locator('#scenesList .scene-item')).toHaveCount(2);
    });

    test('imports videos as full videos too', { tag: '@records' }, async ({ page }) => {
        const videos = await makeVideos(page);
        await page.locator('#fullVideosTab').click();
        await expect(page.locator('#fullVideosTabContent #importFullVideosBtn')).toBeVisible();

        await page.locator('#importFullVideosInput').setInputFiles([
            { name: 'match.webm', mimeType: 'video/webm', buffer: videos.joined },
            { name: 'match.webm', mimeType: 'video/webm', buffer: videos.raw }
        ]);
        await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(2);
        await expect(page.locator('.toast')).toContainText('Imported 2 videos');

        const list = await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
            .map(v => ({ filename: v.filename, camera: v.cameraName, type: v.type, long: v.duration > 1, id: v.sessionId })).reverse());
        const stamp = list[0].filename.match(/^Imported-(\d{8}-\d{6})-match$/)[1];
        expect(list.map(v => v.filename)).toEqual([`Imported-${stamp}-match`, `Imported-${stamp}-match-2`]);
        expect(list.every(v => v.camera === 'Imported' && v.type === 'imported' && v.long)).toBe(true);

        // Kept after a reload, under today's date
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.locator('#fullVideosTab').click();
        const today = await page.evaluate(() => Utils.getDateString(new Date()));
        await expect(page.locator(`#fullVideosList .date-separator[data-date="${today}"]`)).toHaveCount(1);
        await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(2);

        // Plays
        await page.locator('#fullVideosList .scene-item .scene-title').first().click();
        await expect(page.locator('#videoPlayer')).toBeVisible();
        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        await page.evaluate(() => window.sportsDashcamApp.closeVideoPlayer()); // it may be at its end by now

        // Date delete removes the imported data
        await page.locator(`#fullVideosList .date-delete-btn[data-date="${today}"]`).click();
        await page.locator('#confirmDeleteDate').click();
        await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(0);
        const left = await page.evaluate(async (ids) => {
            const out = [];
            for (const id of ids) out.push(Boolean(await window.sportsDashcamApp.cacheManager.getClip(id)));
            return out;
        }, list.map(v => v.id));
        expect(left).toEqual([false, false]);
    });

    test('videoDuration gives up after a while', { tag: '@records' }, async ({ page }) => {
        const seconds = await page.evaluate(async () => {
            const canvas = document.createElement('canvas');
            const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' });
            const chunks = [];
            recorder.ondataavailable = e => chunks.push(e.data);
            recorder.start();
            canvas.getContext('2d').fillRect(0, 0, 10, 10);
            await new Promise(r => setTimeout(r, 300));
            await new Promise(r => { recorder.onstop = r; recorder.stop(); });
            // Length never becomes known
            Object.defineProperty(HTMLMediaElement.prototype, 'duration', { get: () => Infinity, configurable: true });
            return Utils.videoDuration(new Blob(chunks, { type: 'video/webm' }));
        });
        expect(seconds).toBe(0);
    });
});
