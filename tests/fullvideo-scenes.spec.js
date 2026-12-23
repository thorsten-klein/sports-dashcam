const { test, expect } = require('./test-config');

// Scene a scene while watching a full video. Plus the Record / Stop label.

test.describe('Scene scenes from full videos', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.preTagDuration = 2;
            app.settings.postTagDuration = 1;
        });
    });

    // Records ~6 s as 2-second WebM files (key frame at each start), joined.
    async function addWebmFullVideo(page) {
        return page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
            const stream = canvas.captureStream(30);
            const files = [];
            for (let i = 0; i < 3; i++) {
                const rec = new MediaRecorder(stream, { mimeType: 'video/webm' });
                const chunks = [];
                rec.ondataavailable = e => chunks.push(e.data);
                rec.start();
                await new Promise(r => setTimeout(r, 2000));
                await new Promise(r => { rec.onstop = r; rec.stop(); });
                files.push(new Blob(chunks, { type: 'video/webm' }));
            }
            const blob = await WebmJoin.join(files, 'video/webm');
            const start = new Date(2026, 10, 20, 15, 0, 0).getTime();
            const sessionId = `fullvideo_cam1_${start}`;
            await app.cacheManager.storeClip(sessionId, 'cam1', blob, { type: 'full-video', duration: 6 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Goal', { sessionId, duration: 6, type: 'full-video', size: blob.size }, start);
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
            return sessionId;
        });
    }

    async function openFullVideo(page) {
        await page.locator('#fullVideosTab').click();
        await page.locator('#fullVideosList .scene-item .scene-title').first().click();
        await expect(page.locator('#videoPlayerFullscreen')).toBeVisible();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
    }

    test('scenes a WebM scene at the playback position', { tag: '@records' }, async ({ page }) => {
        await addWebmFullVideo(page);
        await openFullVideo(page);
        const buttons = page.locator('#playerSceneButtons .timeshift-scene');
        await expect(buttons).toHaveText(['A', 'B', 'C', 'D']); // default label count
        await expect(buttons.first()).toBeEnabled();

        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        await page.evaluate(async () => {
            const v = document.getElementById('videoPlayer');
            v.pause();
            v.currentTime = 4.5;
            await new Promise(r => { v.onseeked = r; });
        });
        await buttons.nth(1).click(); // B
        await expect(page.locator('.toast')).toContainText('Scene saved: B: Goal-');

        const scene = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()[0]);
        expect(scene.label).toBe('B');
        expect(scene.cameraName).toBe('Goal');
        // Scene starts at the key frame at or before 4.5 - 2 = 2.5 s, which is about 2 s
        expect(scene.filename).toMatch(/^Goal-20261120-15000[12]-at-[23]s$/);
        expect(scene.duration).toBeGreaterThan(2.5);
        expect(scene.duration).toBeLessThan(4.5);
        // Listed under the date of the full video, not today
        expect(scene.timestamp.startsWith('2026-11-20')).toBe(true);
        expect(scene.size).toBeGreaterThan(0); // shown as file size in the list

        // Same position again: name gets a counter
        await buttons.nth(1).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()[0].filename)).toBe(`${scene.filename}-2`);

        // The clip plays
        await page.locator('#closeVideoPlayer').click();
        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-item .scene-title').first().click();
        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        // Scene clips have no scene buttons
        await expect(page.locator('#playerSceneButtons')).toBeHidden();
    });

    test('scenes an MJPEG scene by frames', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 18;
            const frames = [];
            for (let i = 0; i < 50; i++) {
                canvas.getContext('2d').fillStyle = `hsl(${i * 7}, 80%, 50%)`;
                canvas.getContext('2d').fillRect(0, 0, 32, 18);
                frames.push(window.__jpeg(canvas));
            }
            const start = new Date(2026, 10, 21, 9, 0, 0).getTime();
            const sessionId = `fullvideo_cam2_${start}`;
            await app.cacheManager.storeClip(sessionId, 'cam2', frames, { type: 'mjpeg-full-video', duration: 5, frameCount: 50 });
            const video = app.fullVideoManager.addFullVideo('cam2', 'Corner', { sessionId, duration: 5, type: 'mjpeg-full-video', frameCount: 50 }, start);
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        // Repeat: it stays open
        await page.evaluate(() => localStorage.setItem('sportsDashcam_playerRepeat', '1'));
        await openFullVideo(page);
        await page.evaluate(() => {
            const { player } = window.sportsDashcamApp.playerControls;
            player.pause();
            player.seek(0);
        });
        // Position 0: no time before it, 1 s after it at 10 fps
        await page.locator('#playerSceneButtons .timeshift-scene').first().click();
        await expect(page.locator('.toast')).toContainText('Scene saved: A: Corner-20261121-090000-at-0s');
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const scene = app.sceneManager.getAllScenes()[0];
            const clip = await app.cacheManager.getClip(scene.clipId);
            return { frames: clip.data.length, type: clip.metadata.type, isMjpeg: scene.isMjpeg, duration: scene.duration };
        });
        expect(result).toEqual({ frames: 10, type: 'mjpeg-sequence', isMjpeg: true, duration: 1 });
    });

    test('MP4 cut: from the key frame before, with sound, without encoding again', async ({ page }) => {
        const r = await page.evaluate(async () => {
            // 6 s, 30 fps, a key frame each second, B-frames, AAC sound
            const blob = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            const started = performance.now();
            const cut = await Mp4Cut.cut(blob, 1.5, 4.5);
            const ms = performance.now() - started;
            const movie = Mp4Cut.parseMovie(await Mp4Cut.readMoov(cut.blob));
            const [video] = movie.tracks;
            return {
                ms,
                start: cut.start,
                duration: cut.duration,
                type: cut.blob.type,
                tracks: movie.tracks.map(t => t.handler),
                frames: video.samples.length,
                firstIsKey: video.samples[0].sync,
                played: await Utils.videoDuration(cut.blob)
            };
        });
        expect(r.ms).toBeLessThan(1000);
        expect(r.start).toBeCloseTo(1, 5); // key frame at 1 s
        expect(r.duration).toBeCloseTo(3.5, 1);
        expect(r.type).toBe('video/mp4');
        expect(r.tracks).toEqual(['vide', 'soun']);
        expect(r.frames).toBeGreaterThanOrEqual(105); // + a P-frame that B-frames need
        expect(r.frames).toBeLessThanOrEqual(106);
        expect(r.firstIsKey).toBe(true);
        expect(r.played).toBeGreaterThan(3.3);
        expect(r.played).toBeLessThan(3.7);

        // Not an MP4: throws, so the caller can record instead
        const error = await page.evaluate(() => Mp4Cut.cut(new Blob(['not a video']), 0, 1).catch(e => e.message));
        expect(error).toBe('No MP4 index (moov)');
    });

    test('scenes a scene of an imported MP4 at once', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const file = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            const sessionId = 'fullvideo_imported_cam';
            await app.cacheManager.storeClip(sessionId, 'imported', file, { type: 'imported', mimeType: file.type });
            const video = app.fullVideoManager.addFullVideo('imported', 'Imported', { sessionId, duration: 6, type: 'imported' }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        await openFullVideo(page);
        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        await page.evaluate(async () => {
            const v = document.getElementById('videoPlayer');
            v.pause();
            v.currentTime = 3.5;
            await new Promise(r => { v.onseeked = r; });
        });
        await page.locator('#playerSceneButtons .timeshift-scene').nth(1).click();
        await expect(page.locator('.toast')).toContainText('Scene saved: B: Imported-', { timeout: 2000 });
        const r = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const scene = app.sceneManager.getAllScenes()[0];
            const clip = await app.cacheManager.getClip(scene.clipId);
            return { type: clip.data.type, duration: scene.duration, filename: scene.filename };
        });
        expect(r.type).toBe('video/mp4');
        expect(r.duration).toBe(3.5); // key frame at 1 s to 3.5 + 1 s
        expect(r.filename).toMatch(/-at-3s$/);
    });

    test('a video without an MP4 index is recorded again, and the buttons follow the scene letters', { tag: '@records' }, async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            app.settings.enabledTags = ['A', 'B', 'C', 'D', 'E', 'F'];
            // A 5 s WebM. No sound: headless Firefox (no sound device) stalls
            // the second video with sound. (A fragmented MP4 is cut directly.)
            const mimeType = 'video/webm';
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            let n = 0;
            const timer = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
            const stream = canvas.captureStream(30);
            const rec = new MediaRecorder(stream, { mimeType });
            const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data);
            rec.start();
            await new Promise(r => setTimeout(r, 5000));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            clearInterval(timer);
            // Stored as MP4, but it is a WebM: no MP4 index, so it is recorded again
            const file = new Blob(chunks, { type: 'video/mp4' });
            const sessionId = 'fullvideo_imported_mp4';
            await app.cacheManager.storeClip(sessionId, 'imported', file, { type: 'imported', mimeType: file.type });
            const video = app.fullVideoManager.addFullVideo('imported', 'Imported', { sessionId, duration: 5, type: 'imported' }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        await openFullVideo(page);
        const buttons = page.locator('#playerSceneButtons .timeshift-scene');
        await expect(buttons).toHaveCount(6);
        await expect(buttons.first()).toBeEnabled();

        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        await page.evaluate(async () => {
            const v = document.getElementById('videoPlayer');
            v.pause();
            v.currentTime = 3;
            await new Promise(r => { v.onseeked = r; });
        });
        await buttons.first().click();
        // While recording: all buttons off, the pressed one shows the progress
        await expect(page.locator('.toast')).toContainText('Recording scene A');
        await expect(buttons.nth(1)).toBeDisabled();
        await expect(buttons.first()).toContainText('%');
        await expect(page.locator('.toast')).toContainText('Scene saved: A: Imported-', { timeout: 15000 });
        await expect(buttons.first()).toHaveText('A');
        await expect(buttons.nth(1)).toBeEnabled();

        // 2 s before and 1 s after the position, as a WebM with sound
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const scene = app.sceneManager.getAllScenes()[0];
            const clip = await app.cacheManager.getClip(scene.clipId);
            const duration = await Utils.videoDuration(clip.data);
            return { label: scene.label, type: clip.data.type, duration, sceneDuration: scene.duration, filename: scene.filename };
        });
        expect(result.label).toBe('A');
        expect(result.type).toContain('webm');
        expect(result.filename).toMatch(/-at-2s$/);
        expect(result.duration).toBeGreaterThan(2.5);
        expect(result.duration).toBeLessThan(3.6);
        expect(result.sceneDuration).toBeGreaterThan(2.5);
    });

    test('cut starts at a key frame and keeps the right clusters', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const W = WebmJoin;
            const concat = (parts) => {
                const flat = parts.flat(Infinity);
                const out = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
                let pos = 0;
                for (const p of flat) { out.set(p, pos); pos += p.length; }
                return out;
            };
            const el = (id, ...parts) => concat(W.element(id, parts));
            const block = (track, rel, key) => new Uint8Array([0x80 | track, (rel >> 8) & 0xFF, rel & 0xFF, key ? 0x80 : 0x00, 0xAA]);
            const simple = (track, rel, key) => el(0xA3, block(track, rel, key));
            const group = (track, rel, ref) => el(0xA0, el(0xA1, block(track, rel, false)), ...(ref ? [el(0xFB, W.uint(1))] : []));
            const ebml = el(0x1A45DFA3, new Uint8Array([0x42, 0x86, 0x81, 0x01]));
            // Track 2 = audio, track 1 = video, plus an entry without a number
            const tracks = el(0x1654AE6B,
                el(0xAE, el(0xD7, W.uint(2)), el(0x83, W.uint(2))),
                el(0xAE, el(0x83, W.uint(1))),
                el(0xAE, el(0xD7, W.uint(1)), el(0x83, W.uint(1))),
                el(0xEC));
            const cluster = (time, ...blocks) => el(0x1F43B675, el(0xE7, W.uint(time)), ...blocks);
            const file = concat([ebml, el(0x18538067,
                el(0x1549A966, el(0x2AD7B1, W.uint(1000000))), tracks,
                cluster(0, simple(2, 0, true), simple(1, 0, true)), // audio first, then video key
                cluster(1000, simple(1, 0, false)), // no key frame
                cluster(2000, group(1, 0, false)), // block group without reference: key
                cluster(3000, group(1, 0, true)), // block group with reference: no key
                cluster(4000, simple(2, 0, true)), // only audio: no key
                cluster(5000, el(0xA0, el(0xEC)), simple(1, 50, true)) // empty group, then video key
            )]);
            const blob = new Blob([file], { type: 'video/webm' });
            const times = async (from, to) => {
                const cut = await W.cut(blob, from, to);
                const parsed = await W.read(cut.blob);
                return { start: cut.start, times: parsed.clusters.map(c => c.time), duration: Math.round(cut.duration * 1000) };
            };
            const noVideo = concat([ebml, el(0x18538067, el(0x1549A966), el(0x1654AE6B),
                cluster(0, simple(1, 0, false)), cluster(1000, simple(1, 0, true)))]);
            const nv = await W.cut(new Blob([noVideo], { type: 'video/webm' }), 1.5, 2);
            return {
                middle: await times(1.5, 2.5),
                fromKey: await times(2.2, 2.5),
                late: await times(4.5, 9),
                noVideoStart: nv.start
            };
        });
        expect(result.middle).toEqual({ start: 0, times: [0, 1000, 2000], duration: 2033 });
        expect(result.fromKey).toEqual({ start: 2, times: [0], duration: 33 });
        expect(result.late).toEqual({ start: 2, times: [0, 1000, 2000, 3000], duration: 3083 });
        expect(result.noVideoStart).toBe(1);
    });
});

test.describe('Record button label', () => {
    test('shows Record, then Stop while recording', async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const label = page.locator('#startRecordingBtn .record-btn-label');
        await expect(label).toHaveText('Record');

        await page.locator('#addFirstCamera').click();
        await page.locator('#sourceUrlBtn').click();
        await page.locator('#cameraName').fill('Cam');
        await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
        await page.locator('#confirmAddCamera').click();
        await expect(page.locator('#startRecordingBtn')).toBeEnabled({ timeout: 15000 });

        await page.locator('#startRecordingBtn').click();
        await expect(label).toHaveText('Stop');
        await page.locator('#startRecordingBtn').click();
        await expect(label).toHaveText('Record');
    });
});

test.describe('Full video player: scene markers', () => {
    test('a marker for each scene in the video; a tap jumps to the scene start', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const id = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const x = c.getContext('2d');
            const frames = [];
            for (let i = 0; i < 100; i++) {
                x.fillStyle = `hsl(${i * 7}, 80%, 50%)`;
                x.fillRect(0, 0, 160, 90);
                frames.push(window.__jpeg(c));
            }
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_p', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'B', preTagDuration: 2 });
            scene.tagTimestamp = start + 5000;
            app.sceneManager.addScene('cam1', 'Cam', { filename: 'b', clipId: 'c2', label: 'A' }).tagTimestamp = start + 30000; // after the video
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_p', type: 'mjpeg-full-video', duration: 10, frameCount: 100 }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            app.playerControls.player.pause(); // the time stays where the marker puts it
            return scene.id;
        });
        const markers = page.locator('#playerSceneMarkers .player-scene-marker');
        await expect(markers).toHaveCount(1);
        await expect(markers).toHaveText('B');
        await expect(markers).toHaveAttribute('style', /left: 50%/);
        const moment = page.locator('.fsc-scene-moment');
        await expect(moment).toBeHidden();
        await page.locator(`#playerSceneMarkers [data-scene-id="${id}"]`).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.playerControls.player.time)).toBeCloseTo(3, 0);
        // Above its dot: the scene and its time, the same wherever the video is
        await expect(moment).toHaveText('Scene B: 0:05.00');
        await expect(moment.locator('.fsc-scene-moment-label')).toHaveAttribute('style', /left: 50%/);
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.seek(6));
        await expect(moment).toHaveText('Scene B: 0:05.00');
    });

    test('player: a tap beside a marker still hits it; a long press adjusts the scene: moved, its event, deleted', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const { id, start } = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const frames = [];
            for (let i = 0; i < 100; i++) frames.push(window.__jpeg(c));
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_l', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'B', preTagDuration: 2, tagTimestamp: start + 5000 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_l', type: 'mjpeg-full-video', duration: 10, frameCount: 100 }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            app.playerControls.player.pause();
            return { id: scene.id, start };
        });
        const marker = () => page.locator(`#playerSceneMarkers [data-scene-id="${id}"]`);
        const time = () => page.evaluate(() => window.sportsDashcamApp.playerControls.player.time);
        const scene = () => page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id), id);

        // 8 px beside it: still the marker (its start), not the picture (play)
        const box = await marker().boundingBox();
        await expect(page.locator('.fsc-wrapper')).not.toHaveClass(/opening/); // a double click that opened it is over
        await page.evaluate(() => window.sportsDashcamApp.playerControls.show()); // the bar is there
        await page.mouse.click(box.x + box.width + 6, box.y + box.height / 2);
        await expect.poll(time).toBeCloseTo(3, 0);
        expect(await page.evaluate(() => window.sportsDashcamApp.playerControls.player.playing)).toBe(false);

        // Long press: a menu, Adjust or Open in ...
        await marker().dispatchEvent('contextmenu');
        await expect(page.locator('.context-menu-item')).toHaveText([/Adjust/, /Open in/]);
        // Adjust: the dialog, over the player
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        const dialog = page.locator('#analysisAdjustDialog');
        await expect(dialog).toHaveClass(/active/);
        expect(await page.evaluate(() => {
            const b = document.querySelector('#analysisAdjustDialog .dialog').getBoundingClientRect();
            return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('#analysisAdjustDialog') !== null;
        })).toBe(true);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene B');
        await expect(page.locator('#analysisAdjustDelete')).toBeVisible();
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustEvent').click();
        await page.locator('#sceneDetailsBody [data-type="goal"]').click();
        await page.locator('#sceneDetailsOk').click();
        await page.locator('#analysisAdjustSave').click();
        const saved = await scene();
        expect(saved.tagTimestamp - start).toBe(6000);
        expect(saved.details.typeId).toBe('goal');
        await expect(marker()).toHaveAttribute('style', /left: 60%/);

        // Again: Delete
        await marker().dispatchEvent('contextmenu');
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect.poll(scene).toBeUndefined(); // after its clip
        await expect(page.locator('#playerSceneMarkers .player-scene-marker')).toHaveCount(0);
    });

    test('player: the menu of a scene and Adjust have "Open in ...": saved first, then opened there', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const { id, start } = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frames = [];
            for (let i = 0; i < 100; i++) frames.push(window.__jpeg(c));
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_o', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'B', preTagDuration: 2, tagTimestamp: start + 5000 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_o', type: 'mjpeg-full-video', duration: 10, frameCount: 100 }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            app.playerControls.player.pause();
            // What opens: the editor is a fake here
            window.__opened = [];
            app.editorUI.open = async (item, options) => { window.__opened.push([item.id, options.tab]); };
            return { id: scene.id, start };
        });
        const marker = page.locator(`#playerSceneMarkers [data-scene-id="${id}"]`);
        await expect(page.locator('.fsc-wrapper')).not.toHaveClass(/opening/);
        await page.evaluate(() => window.sportsDashcamApp.playerControls.show()); // the bar is there
        // Only its event: saved, no new cut
        await marker.click({ button: 'right' });
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await page.locator('#analysisAdjustEvent').click();
        await page.locator('#sceneDetailsBody [data-type="goal"]').click();
        await page.locator('#sceneDetailsOk').click();
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id).details.typeId, id)).toBe('goal');
        // "Open in ..." of the menu: the same choice as in Adjust
        await marker.click({ button: 'right' });
        await page.locator('.context-menu-item', { hasText: 'Open in ...' }).click();
        await expect(page.locator('.context-menu-item')).toHaveText([/QuickDraw$/, /Studio$/]);
        await page.keyboard.press('Escape');
        await expect(page.locator('.context-menu')).toBeHidden();
        // Moved, then "Open in ..."
        await marker.click({ button: 'right' });
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSaveOpen').click();
        await expect(page.locator('.context-menu-item')).toHaveText([/QuickDraw$/, /Studio$/]);
        await page.locator('.context-menu-item').filter({ hasText: /^\S*QuickDraw$/ }).click();
        // Saved, the player closed, open in QuickDraw
        await expect.poll(() => page.evaluate(() => window.__opened)).toEqual([[id, 'editor']]);
        expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id).tagTimestamp, id)).toBe(start + 6000);
        await expect(page.locator('#analysisAdjustDialog')).not.toHaveClass(/active/);
        await expect(page.locator('#videoPlayerFullscreen')).toBeHidden();
    });

    test('a scene saved in the player: its circle shows at once', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const frames = [];
            for (let i = 0; i < 100; i++) frames.push(window.__jpeg(c));
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_n', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_n', type: 'mjpeg-full-video', duration: 10, frameCount: 100 }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            app.playerControls.player.pause();
            app.playerControls.player.seek(4);
        });
        const markers = page.locator('#playerSceneMarkers .player-scene-marker');
        await expect(markers).toHaveCount(0);
        await page.locator('#playerSceneButtons button', { hasText: 'C' }).click();
        await expect(markers).toHaveCount(1);
        await expect(markers).toHaveText('C');
        await expect(markers).toHaveAttribute('style', /left: 40%/);

        // Long press on a top scene button: pick event, team and player first
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.seek(7));
        await page.locator('#playerSceneButtons button', { hasText: 'B' }).dispatchEvent('contextmenu');
        await expect(page.locator('#sceneDetailsDialog')).toHaveClass(/active/);
        await page.locator('#sceneDetailsBody [data-type="goal"]').click();
        await page.locator('#sceneDetailsBody [data-team="team-b"]').click();
        await page.locator('#sceneDetailsBody [data-player="team-b:7"]').click();
        await page.locator('#sceneDetailsOk').click();
        await expect(markers).toHaveCount(2);
        const withScenes = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().find(t => t.label === 'B'));
        expect(withScenes.details).toEqual({ typeId: 'goal', teamId: 'team-b', players: ['team-b:7'] });
        await expect(markers.filter({ hasText: 'B' })).toHaveAttribute('style', /left: 70%/);
    });

    test('MP4 full video: a marker on the bar; a tap jumps to the scene start', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const id = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const file = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            // A 6 s full video; a scene at 4 s with 1 s before it
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_v', 'cam1', file,
                { type: 'full-video', duration: 6, mimeType: 'video/mp4', startTime: start, endTime: start + 6000 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'C', preTagDuration: 1 });
            scene.tagTimestamp = start + 4000;
            app.sceneManager.addScene('cam2', 'Cam2', { filename: 'b', clipId: 'c2', label: 'A' }).tagTimestamp = start + 2000; // other camera
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_v', type: 'full-video', duration: 6, mimeType: 'video/mp4' }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            app.playerControls.player.pause(); // the time stays where the marker puts it
            return scene.id;
        });
        const markers = page.locator('#playerSceneMarkers .player-scene-marker');
        await expect(markers).toHaveCount(1);
        await expect(markers).toHaveText('C');
        const left = await markers.evaluate(m => parseFloat(m.style.left));
        expect(left).toBeCloseTo(66.67, 1);

        // Paused, so the time stays where the marker put it
        const player = page.locator('#videoPlayer');
        await player.evaluate(v => new Promise(resolve => {
            if (v.readyState >= 1) resolve(); else v.addEventListener('loadedmetadata', resolve, { once: true });
        }));
        await player.evaluate(v => v.pause());
        await page.locator(`#playerSceneMarkers [data-scene-id="${id}"]`).click();
        await expect.poll(() => player.evaluate(v => v.currentTime)).toBeCloseTo(3, 0);
    });

    test('short MP4 full video: Scene B label stays directly above its circle when metadata duration differs from video duration', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const file = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            // Wall-clock metadata duration (10 s) differs from actual video duration (~6 s)
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_short', 'cam1', file,
                { type: 'full-video', duration: 10, mimeType: 'video/mp4', startTime: start, endTime: start + 10000 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'b', clipId: 'cb', label: 'B', preTagDuration: 1 });
            scene.tagTimestamp = start + 2000;
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_short', type: 'full-video', duration: 10, mimeType: 'video/mp4' }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
        });
        const player = page.locator('#videoPlayer');
        await player.evaluate(v => new Promise(resolve => {
            if (v.readyState >= 1) resolve(); else v.addEventListener('loadedmetadata', resolve, { once: true });
        }));
        await player.evaluate(v => v.pause());
        const marker = page.locator('#playerSceneMarkers .player-scene-marker', { hasText: 'B' });
        await marker.click();
        const label = page.locator('#videoPlayerFullscreen .fsc-scene-moment-label');
        await expect(label).toBeVisible();
        await expect(label).toContainText('Scene B:');
        const [mBox, lBox] = [await marker.boundingBox(), await label.boundingBox()];
        const circleCenter = mBox.x + mBox.width / 2;
        const labelAnchor = (await label.evaluate(el => el.classList.contains('flip'))) ? lBox.x + lBox.width : lBox.x;
        expect(Math.abs(circleCenter - labelAnchor)).toBeLessThan(2);
    });
});
