const { test, expect } = require('./test-config');

// Tag a scene while watching a full video. Plus the Record / Stop label.

test.describe('Tag scenes from full videos', () => {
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
        await page.locator('#fullVideosList .tag-item .tag-details').first().click();
        await expect(page.locator('#videoPlayerDialog')).toHaveClass(/active/);
    }

    test('tags a WebM scene at the playback position', async ({ page }) => {
        await addWebmFullVideo(page);
        await openFullVideo(page);
        const buttons = page.locator('#playerTagButtons .player-tag-btn');
        await expect(buttons).toHaveText(['A', 'B', 'C', 'D']); // default label count
        // Full video: Download below the info, not in the actions
        await expect(page.locator('.video-player-content .player-downloads #downloadVideo')).toBeVisible();
        const info = await page.locator('.video-player-content .video-player-info').boundingBox();
        expect((await page.locator('#downloadVideo').boundingBox()).y).toBeGreaterThan(info.y);
        await expect(buttons.first()).toBeEnabled();

        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        await page.evaluate(async () => {
            const v = document.getElementById('videoPlayer');
            v.pause();
            v.currentTime = 4.5;
            await new Promise(r => { v.onseeked = r; });
        });
        await buttons.nth(1).click(); // B
        await expect(page.locator('.toast')).toContainText('Tagged B: Goal-');

        const tag = await page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags()[0]);
        expect(tag.label).toBe('B');
        expect(tag.cameraName).toBe('Goal');
        // Scene starts at the key frame at or before 4.5 - 2 = 2.5 s, which is about 2 s
        expect(tag.filename).toMatch(/^Goal-20261120-15000[12]-at-[23]s$/);
        expect(tag.duration).toBeGreaterThan(2.5);
        expect(tag.duration).toBeLessThan(4.5);
        // Listed under the date of the full video, not today
        expect(tag.timestamp.startsWith('2026-11-20')).toBe(true);
        expect(tag.size).toBeGreaterThan(0); // shown as file size in the list

        // Same position again: name gets a counter
        await buttons.nth(1).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags()[0].filename)).toBe(`${tag.filename}-2`);

        // The clip plays
        await page.locator('#closeVideoPlayer').click();
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item .tag-details').first().click();
        await page.waitForFunction(() => (document.getElementById('videoPlayer') || {}).readyState >= 1);
        // Tag clips have no tag buttons; Download is back in the actions
        await expect(page.locator('#playerTagButtons')).toBeHidden();
        await expect(page.locator('#videoPlayerDialog .dialog-actions #downloadVideo')).toBeVisible();
    });

    test('tags an MJPEG scene by frames', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const canvas = document.createElement('canvas');
            canvas.width = 32;
            canvas.height = 18;
            const frames = [];
            for (let i = 0; i < 50; i++) {
                canvas.getContext('2d').fillStyle = `hsl(${i * 7}, 80%, 50%)`;
                canvas.getContext('2d').fillRect(0, 0, 32, 18);
                frames.push(await new Promise(r => canvas.toBlob(r, 'image/jpeg')));
            }
            const start = new Date(2026, 10, 21, 9, 0, 0).getTime();
            const sessionId = `fullvideo_cam2_${start}`;
            await app.cacheManager.storeClip(sessionId, 'cam2', frames, { type: 'mjpeg-full-video', duration: 5, frameCount: 50 });
            const video = app.fullVideoManager.addFullVideo('cam2', 'Corner', { sessionId, duration: 5, type: 'mjpeg-full-video', frameCount: 50 }, start);
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        await openFullVideo(page);
        // Position 0: no time before it, 1 s after it at 10 fps
        await page.locator('#playerTagButtons .player-tag-btn').first().click();
        await expect(page.locator('.toast')).toContainText('Tagged A: Corner-20261121-090000-at-0s');
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.getAllTags()[0];
            const clip = await app.cacheManager.getClip(tag.clipId);
            return { frames: clip.data.length, type: clip.metadata.type, isMjpeg: tag.isMjpeg, duration: tag.duration };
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

    test('tags a scene of an imported MP4 at once', async ({ page }) => {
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
        await page.locator('#playerTagButtons .player-tag-btn').nth(1).click();
        await expect(page.locator('.toast')).toContainText('Tagged B: Imported-', { timeout: 2000 });
        const r = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.getAllTags()[0];
            const clip = await app.cacheManager.getClip(tag.clipId);
            return { type: clip.data.type, duration: tag.duration, filename: tag.filename };
        });
        expect(r.type).toBe('video/mp4');
        expect(r.duration).toBe(3.5); // key frame at 1 s to 3.5 + 1 s
        expect(r.filename).toMatch(/-at-3s$/);
    });

    test('a video without an MP4 index is recorded again, and the buttons follow the tag letters', async ({ page }) => {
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
        const buttons = page.locator('#playerTagButtons .player-tag-btn');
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
        await expect(page.locator('.toast')).toContainText('Tagged A: Imported-', { timeout: 15000 });
        await expect(buttons.first()).toHaveText('A');
        await expect(buttons.nth(1)).toBeEnabled();

        // 2 s before and 1 s after the position, as a WebM with sound
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.getAllTags()[0];
            const clip = await app.cacheManager.getClip(tag.clipId);
            const duration = await Utils.videoDuration(clip.data);
            return { label: tag.label, type: clip.data.type, duration, tagDuration: tag.duration, filename: tag.filename };
        });
        expect(result.label).toBe('A');
        expect(result.type).toContain('webm');
        expect(result.filename).toMatch(/-at-2s$/);
        expect(result.duration).toBeGreaterThan(2.5);
        expect(result.duration).toBeLessThan(3.6);
        expect(result.tagDuration).toBeGreaterThan(2.5);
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
                const parsed = W.parse(new Uint8Array(await cut.blob.arrayBuffer()));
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

test.describe('Change the label of a tag in the player', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    // Adds an MJPEG tag with a few frames.
    async function addTag(page, label) {
        return page.evaluate(async (lbl) => {
            const app = window.sportsDashcamApp;
            const canvas = document.createElement('canvas');
            canvas.width = 16;
            canvas.height = 9;
            canvas.getContext('2d').fillRect(0, 0, 16, 9);
            const frame = await new Promise(r => canvas.toBlob(r, 'image/jpeg'));
            const clipId = `clip_label_${lbl}`;
            await app.cacheManager.storeClip(clipId, 'cam1', [frame, frame, frame], { type: 'mjpeg-sequence', frameCount: 3, duration: 1 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: `tag-${lbl}`, clipId, label: lbl, isMjpeg: true, frameCount: 3, duration: 1 });
            app.tagUI.renderTag(tag);
            app.tagUI.updateTagsEmptyState();
            return tag.id;
        }, label);
    }

    test('clicking the badge opens a dialog to change the label', async ({ page }) => {
        const id = await addTag(page, 'A');
        await page.locator('#tagsTab').click();
        await page.locator(`#tag-${id} .tag-details`).click();
        const badge = page.locator('#videoPlayerTitle .tag-category-indicator');
        await expect(badge).toHaveText('A');

        await badge.click();
        const dialog = page.locator('#tagLabelDialog');
        await expect(dialog).toHaveClass(/active/);
        const options = page.locator('#tagLabelOptions .player-tag-btn');
        await expect(options).toHaveText(['A', 'B', 'C', 'D']);
        await expect(options.first()).toHaveClass(/current/);

        // Hide category C in the list, then change to C: the item hides
        await page.evaluate(() => {
            const filter = document.querySelector('.tag-filter[data-category="C"]');
            window.sportsDashcamApp.tagUI.toggleTagFilter(filter);
        });
        await options.nth(2).click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect(badge).toHaveText('C');
        await expect(page.locator('.toast')).toContainText('Category changed to C');
        expect(await page.evaluate((tagId) => window.sportsDashcamApp.tagManager.getTag(tagId).label, id)).toBe('C');
        await expect(page.locator(`#tag-${id} .tag-category-indicator`)).toHaveText('C');
        await expect(page.locator(`#tag-${id}`)).toBeHidden();

        // Close with the X and by clicking outside
        await badge.click();
        await page.locator('#closeTagLabelDialog').click();
        await expect(dialog).not.toHaveClass(/active/);
        await badge.click();
        await dialog.click({ position: { x: 5, y: 5 } });
        await expect(dialog).not.toHaveClass(/active/);
        // Clicking inside the dialog keeps it open
        await badge.click();
        await page.locator('#tagLabelDialog .dialog-header h2').click();
        await expect(dialog).toHaveClass(/active/);
    });

    test('a label above the label count is still offered', async ({ page }) => {
        const id = await addTag(page, 'F');
        await page.locator('#tagsTab').click();
        await page.evaluate(() => {
            // Not in the list (filter hidden): open the player directly
            const app = window.sportsDashcamApp;
            app.openVideoPlayer(app.tagManager.getAllTags()[0]);
        });
        await page.locator('#videoPlayerTitle .tag-category-indicator').click();
        await expect(page.locator('#tagLabelOptions .player-tag-btn')).toHaveText(['A', 'B', 'C', 'D', 'F']);

        // Tag not shown in the list: label still changes
        await page.evaluate((tagId) => document.getElementById(`tag-${tagId}`).remove(), id);
        await page.locator('#tagLabelOptions .player-tag-btn').first().click();
        expect(await page.evaluate((tagId) => window.sportsDashcamApp.tagManager.getTag(tagId).label, id)).toBe('A');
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

test.describe('Full video player: tag markers', () => {
    test('a marker for each tag in the video; a tap jumps to the tag start', async ({ page }) => {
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
                frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            }
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_p', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'B', preTagDuration: 2 });
            tag.tagTimestamp = start + 5000;
            app.tagManager.addTag('cam1', 'Cam', { filename: 'b', clipId: 'c2', label: 'A' }).tagTimestamp = start + 30000; // after the video
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_p', type: 'mjpeg-full-video', duration: 10, frameCount: 100 }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            return tag.id;
        });
        const markers = page.locator('#mjpegTagMarkers .player-tag-marker');
        await expect(markers).toHaveCount(1);
        await expect(markers).toHaveText('B');
        await expect(markers).toHaveAttribute('style', /left: 50%/);
        await page.locator(`#mjpegTagMarkers [data-tag-id="${id}"]`).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.mjpegTime())).toBeCloseTo(3, 0);
    });

    test('MP4 full video: a marker under the video; a tap jumps to the tag start', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const id = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const file = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            // A 6 s full video; a tag at 4 s with 1 s before it
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_v', 'cam1', file,
                { type: 'full-video', duration: 6, mimeType: 'video/mp4', startTime: start, endTime: start + 6000 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'C', preTagDuration: 1 });
            tag.tagTimestamp = start + 4000;
            app.tagManager.addTag('cam2', 'Cam2', { filename: 'b', clipId: 'c2', label: 'A' }).tagTimestamp = start + 2000; // other camera
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_v', type: 'full-video', duration: 6, mimeType: 'video/mp4' }, start);
            await app.fullVideoUI.openFullVideoPlayer(video);
            return tag.id;
        });
        await expect(page.locator('#downloadVideoType')).toHaveText('mp4');
        const markers = page.locator('#videoTagMarkers .player-tag-marker');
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
        await page.locator(`#videoTagMarkers [data-tag-id="${id}"]`).click();
        await expect.poll(() => player.evaluate(v => v.currentTime)).toBeCloseTo(3, 0);
    });
});
