const { test, expect } = require('./test-config');

// Export the whole project as a ZIP and open it again.

async function ready(page) {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

test.describe('Project export and open', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
    });

    // A scene with a WebM clip, a full MJPEG video, a camera and settings.
    async function seed(page) {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 32;
            c.height = 18;
            const x = c.getContext('2d');
            let n = 0;
            const t = setInterval(() => { x.fillStyle = `hsl(${n++ * 9},80%,50%)`; x.fillRect(0, 0, 32, 18); }, 33);
            const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
            const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data);
            rec.start();
            await new Promise(r => setTimeout(r, 800));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            clearInterval(t);
            await app.cacheManager.storeClip('clip_p', 'cam1', new Blob(chunks, { type: 'video/webm' }), { type: 'video' });
            const scene = app.sceneManager.addScene('cam1', 'Goal', { filename: 'Goal-scene', clipId: 'clip_p', label: 'B', duration: 1, size: 1 });
            app.sceneManager.updateScene(scene.id, { labels: ['save'] });

            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            await app.cacheManager.storeClip('fullvideo_p', 'cam2', [frame, frame, frame], { type: 'mjpeg-full-video', frameCount: 3, duration: 1 });
            app.fullVideoManager.addFullVideo('cam2', 'Corner', { sessionId: 'fullvideo_p', duration: 1, type: 'mjpeg-full-video', frameCount: 3 }, Date.now());

            app.cameraManager.addCamera('Goal', 'http://localhost:8900/stream');
            app.cameraManager.updateCamera(app.cameraManager.getAllCameras()[0].id, { isConnected: false });
            app.settings.preTagDuration = 17;
            app.saveSettingsToStorage();
        });
    }

    test('export, wipe, open: everything is back', { tag: '@records' }, async ({ page }) => {
        await seed(page);

        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportProject').click()]);
        expect(download.suggestedFilename()).toMatch(/^sports-dashcam-\d{8}-\d{6}\.zip$/);
        await expect(page.locator('.toast')).toContainText('Exported 2 videos');
        const path = await download.path();

        // Wipe everything
        await page.evaluate(async () => {
            localStorage.clear();
            await window.sportsDashcamApp.cacheManager.clearClips();
        });
        await page.reload();
        await ready(page);
        await expect(page.locator('#emptyState')).toBeVisible();

        // Open the project
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await page.locator('#openProjectInput').setInputFiles(path);
        await page.locator('#modalOk').click();
        await expect(page.locator('.toast')).toContainText('Opened project with 2 videos');
        await page.waitForEvent('load');
        await ready(page);

        const state = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const clip = await app.cacheManager.getClip('clip_p');
            const frames = await app.cacheManager.getClip('fullvideo_p');
            return {
                scenes: app.sceneManager.getAllScenes().map(t => [t.filename, t.label, t.labels]),
                videos: app.fullVideoManager.getAllFullVideos().map(v => v.cameraName),
                cameras: app.cameraManager.getAllCameras().map(c => c.name),
                pre: app.settings.preTagDuration,
                clipType: clip.data.type,
                clipSize: clip.data.size,
                frames: frames.data.length,
                frameType: frames.data[0].type
            };
        });
        expect(state.scenes).toEqual([['Goal-scene', 'B', ['save']]]);
        expect(state.videos).toEqual(['Corner']);
        expect(state.cameras).toEqual(['Goal']);
        expect(state.pre).toBe(17);
        expect(state.clipType).toBe('video/webm');
        expect(state.clipSize).toBeGreaterThan(100);
        expect(state.frames).toBe(3);
        expect(state.frameType).toBe('image/jpeg');

        // The video plays
        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-item .scene-title').first().click();
        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
    });

    test('cancel keeps the current project', { tag: '@records' }, async ({ page }) => {
        await seed(page);
        const blob = await page.evaluate(async () => {
            const { blob } = await ProjectFile.export(window.sportsDashcamApp.cacheManager);
            return Array.from(new Uint8Array(await blob.arrayBuffer()));
        });
        await page.evaluate(() => window.sportsDashcamApp.sceneManager.clearAll());
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await page.locator('#openProjectInput').setInputFiles({ name: 'p.zip', mimeType: 'application/zip', buffer: Buffer.from(blob) });
        await page.locator('#modalCancel').click();
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().length)).toBe(0);
    });

    test('wrong files show an error', async ({ page }) => {
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await page.locator('#openProjectInput').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.alloc(200, 1) });
        await page.locator('#modalOk').click();
        await expect(page.locator('.toast')).toContainText('Could not open project: Not a project ZIP of this app');

        // Our ZIP format, but without project.json
        const zip = await page.evaluate(async () => {
            const blob = await Zip.create([{ name: 'other.txt', blob: new Blob(['hi']) }]);
            return Array.from(new Uint8Array(await blob.arrayBuffer()));
        });
        await page.locator('#openProjectInput').setInputFiles({ name: 'y.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
        await page.keyboard.press('Enter'); // Enter is OK
        await expect(page.locator('.toast')).toContainText('No project.json in this ZIP');
    });

    test('open replaces videos and settings (without reload)', { tag: '@records' }, async ({ page }) => {
        await seed(page);
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const { blob } = await ProjectFile.export(app.cacheManager);
            // Change things after the export
            await app.cacheManager.storeClip('clip_new', 'cam9', new Blob(['x']), {});
            localStorage.setItem('sportsDashcam_extra', 'gone after open');
            localStorage.setItem('sportsDashcam_activeTab', 'scenes');
            const opened = await ProjectFile.open(new File([blob], 'p.zip'), app.cacheManager);
            const ids = (await app.cacheManager.getAllClips()).map(c => c.id).sort();
            return {
                opened,
                ids,
                extra: localStorage.getItem('sportsDashcam_extra'),
                tab: localStorage.getItem('sportsDashcam_activeTab'),
                scenes: JSON.parse(localStorage.getItem('sportsDashcam_tags')).map(t => t.filename)
            };
        });
        expect(result).toEqual({
            opened: { clips: 2 },
            ids: ['clip_p', 'fullvideo_p'],
            extra: null, // not in the project: removed
            tab: 'scenes', // per-browser: kept
            scenes: ['Goal-scene']
        });
    });

    test('New removes everything after asking', { tag: '@records' }, async ({ page }) => {
        await seed(page);
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await expect(page.locator('#projectSettingsContent')).toBeVisible();
        await expect(page.locator('#generalSettingsContent')).toBeHidden();

        // Cancel: nothing happens
        await page.locator('#newProject').click();
        await page.keyboard.press('Escape'); // Escape is Cancel
        expect(await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().length)).toBe(1);

        // Confirm: all gone after the reload
        await page.locator('#newProject').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('.toast')).toContainText('New project');
        await page.waitForEvent('load');
        await ready(page);
        const state = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            return {
                scenes: app.sceneManager.getAllScenes().length,
                videos: app.fullVideoManager.getAllFullVideos().length,
                cameras: app.cameraManager.getAllCameras().length,
                clips: (await app.cacheManager.getAllClips()).length,
                pre: app.settings.preTagDuration
            };
        });
        expect(state).toEqual({ scenes: 0, videos: 0, cameras: 0, clips: 0, pre: 10 });
    });

    test('helpers: checksum, file endings, skipped keys', async ({ page }) => {
        const result = await page.evaluate(async () => {
            Zip.CHUNK = 4; // read in small pieces
            const crc = (await Zip.crc32(new Blob(['123456789']))).toString(16);
            localStorage.setItem('sportsDashcam_activeTab', 'scenes');
            localStorage.setItem('otherApp_key', 'x');
            return {
                crc,
                ext: ['image/jpeg', 'video/quicktime', 'video/x-matroska', 'video/webm;codecs=vp9', 'audio/ogg', ''].map(t => ProjectFile.extension(t)),
                keys: ProjectFile.projectKeys()
            };
        });
        expect(result.crc).toBe('cbf43926'); // standard CRC-32 check value
        expect(result.ext).toEqual(['jpg', 'mov', 'mkv', 'webm', 'ogg', 'bin']);
        expect(result.keys).not.toContain('sportsDashcam_activeTab');
        expect(result.keys).not.toContain('otherApp_key');
    });
});
