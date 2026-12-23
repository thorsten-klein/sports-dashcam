const { test, expect } = require('./test-config');

// Dragging the slider over an MP4: key frames while it moves (quick to
// show), the exact picture when it rests. The controls are drawn once a frame.

test.describe('Scrubbing an MP4', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'MP4 recording: Chromium');

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        // 4 s of video, a key frame each second (one fragment each)
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const type = 'video/mp4;codecs=avc1';
            const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
            const x = c.getContext('2d');
            let i = 0;
            const timer = setInterval(() => { x.fillStyle = `hsl(${i++ * 9}, 80%, 50%)`; x.fillRect(0, 0, 320, 180); }, 33);
            const rec = new MediaRecorder(c.captureStream(30), { mimeType: type });
            const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data);
            rec.start(1000);
            await new Promise(r => setTimeout(r, 4200));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            clearInterval(timer);
            const blob = await Mp4Frag.join([new Blob(chunks, { type })], type);
            await app.cacheManager.storeClip('scrub', 'cam1', blob, { type: 'full-video', duration: 4 });
            await app.editorUI.open({ clipId: 'scrub', filename: 'Scrub' });
            const v = document.getElementById('editorVideo');
            if (v.readyState < 1) await new Promise(r => v.addEventListener('loadedmetadata', r, { once: true }));
        });
    });

    test('moving: the key frame before; resting: the exact place; one draw a frame', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const ed = window.sportsDashcamApp.editorUI;
            const { player } = ed;
            player.frames.stop();
            player.frames = null; // no stored pictures: the key frames
            const v = document.getElementById('editorVideo');
            const seeked = () => new Promise(r => v.addEventListener('seeked', r, { once: true }));
            // The first one: exact (the key frames are read meanwhile)
            let done = seeked();
            player.preview(0.5);
            await done;
            const first = v.currentTime;
            await new Promise(r => { const t = setInterval(() => { if (player.keys) { clearInterval(t); r(); } }, 20); });
            const keys = player.keys;
            const between = (keys[1] + keys[2]) / 2;
            done = seeked();
            player.preview(between);
            await done;
            const moving = v.currentTime;
            await new Promise(r => setTimeout(r, VideoEditorPlayer.SETTLE_MS + 300));
            const resting = v.currentTime;
            // On a key frame: that one
            player.preview(keys[2]);
            await seeked();
            const onKey = v.currentTime;
            // Many in one frame: the controls are drawn once
            let draws = 0;
            const update = ed.updateControls.bind(ed);
            ed.updateControls = () => { draws++; update(); };
            ed.drag = { bar: ed.seekBar, wasPlaying: false };
            for (const t of [0.3, 0.6, 0.9, 1.2]) ed.preview(t);
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            ed.drag = null;
            ed.updateControls = update;
            return { first, keys: keys.length, moving, key1: keys[1], resting, between, onKey, key2: keys[2], draws };
        });
        expect(result.first).toBeCloseTo(0.5, 1);
        expect(result.keys).toBeGreaterThanOrEqual(3);
        expect(result.moving).toBeCloseTo(result.key1, 1);
        expect(result.resting).toBeCloseTo(result.between, 1);
        expect(result.onKey).toBeCloseTo(result.key2, 1);
        expect(result.draws).toBe(1);
    });

    test('stored pictures: made once, shown while dragging over the video, the exact frame after', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const { player } = app.editorUI;
            const v = document.getElementById('editorVideo');
            const origBatch = ScrubFrames.BATCH;
            ScrubFrames.BATCH = 2; // also tests batched writes in make()
            // Pause briefly while making pictures, then resume
            player.frames.pause();
            await new Promise(r => setTimeout(r, ScrubFrames.YIELD_MS + 20));
            player.frames.resume();
            await player.frames.ready;
            ScrubFrames.BATCH = origBatch;
            const made = player.frames.times.length;
            const stored = (await app.cacheManager.getFrames('scrub')).length;
            player.preview(2.2);
            clearTimeout(player.settle); // still moving, also when the drawing is slow
            while (player.drawing) await new Promise(r => setTimeout(r, 5));
            const canvas = document.querySelector('#editorStage .scrub-picture');
            const during = { shown: !canvas.hidden, time: player.time, video: v.currentTime };
            player.preview(2.3); // still moving: shown
            await new Promise(r => v.addEventListener('seeked', r, { once: true }));
            const after = { hidden: canvas.hidden, video: v.currentTime };
            // A jump while it shows: it goes when the frame is there; play: at once
            player.preview(1);
            await new Promise(r => setTimeout(r, 30));
            player.seek(3);
            await new Promise(r => v.addEventListener('seeked', r, { once: true }));
            const jumped = canvas.hidden;
            player.preview(1);
            await new Promise(r => setTimeout(r, 30));
            player.play();
            const played = canvas.hidden;
            player.pause();
            // A broken picture: the video shows
            await player.showPicture({ time: 99, blob: new Blob(['x']) });
            const broken = canvas.hidden;
            // Hidden while its picture is still made: it is not shown
            const pictures = await app.cacheManager.getFrames('scrub');
            const drawing = player.showPicture(pictures[pictures.length - 1]);
            player.hidePicture();
            await drawing;
            const hiddenMeanwhile = canvas.hidden;
            // Opened again: from the store, nothing made
            const again = new ScrubFrames(app.cacheManager, 'scrub', new Blob(['x'], { type: 'video/mp4' }));
            await again.ready;
            const reloaded = again.times.length;
            const none = new ScrubFrames(app.cacheManager, 'none', new Blob(['x'], { type: 'video/mp4' }));
            await none.ready;
            await app.cacheManager.deleteClip('scrub');
            return { made, stored, during, after, jumped, played, broken, hiddenMeanwhile, reloaded, left: (await app.cacheManager.getFrames('scrub')).length,
                plan: ScrubFrames.plan(null, 4),
                shortPlan: ScrubFrames.plan([0, 2, 4, 6, 8, 10], 12),
                longPlan: ScrubFrames.plan(Array.from({ length: 120 }, (_, i) => i * 2), 240).length,
                capped: ScrubFrames.plan(Array.from({ length: 5000 }, (_, i) => i), 5000).length, max: ScrubFrames.MAX };
        });
        expect(result.made).toBeGreaterThanOrEqual(15);
        expect(result.stored).toBe(result.made);
        expect(result.during.shown).toBe(true);
        expect(result.during.time).toBeCloseTo(2.2, 5);
        expect(result.during.video).toBeLessThan(0.1); // no seek while moving
        expect(result.hiddenMeanwhile).toBe(true);
        expect(result.after.hidden).toBe(true);
        expect(result.after.video).toBeCloseTo(2.3, 1);
        expect(result.jumped).toBe(true);
        expect(result.played).toBe(true);
        expect(result.broken).toBe(true);
        expect(result.reloaded).toBe(result.made);
        expect(result.left).toBe(0);
        // Short videos (e.g. 4s or 12s scene clips) get dense 0.2s scrub pictures, coarse to fine
        expect(result.plan.length).toBe(21);
        expect(result.plan.slice(0, 4)).toEqual([0, 3.2, 1.6, 0.8]);
        expect(result.shortPlan.length).toBe(61); // 12s scene clip: 0.2s steps instead of 6 sparse keyframes
        expect(result.longPlan).toBe(120); // long video keeps its key frames
        expect(result.capped).toBeLessThanOrEqual(result.max + 1);
    });

    test('a jump while a stored picture is still drawn: the picture does not cover the new place', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { player } = window.sportsDashcamApp.editorUI;
            const v = document.getElementById('editorVideo');
            await player.frames.ready;
            // A slow machine: drawing the picture takes longer than the seek
            const create = window.createImageBitmap;
            window.createImageBitmap = async (blob) => {
                await new Promise(r => setTimeout(r, 400));
                return create(blob);
            };
            try {
                player.preview(1);
                player.seek(3);
                await new Promise(r => v.addEventListener('seeked', r, { once: true }));
                await new Promise(r => setTimeout(r, 500)); // the picture would be drawn by now
            } finally {
                window.createImageBitmap = create;
            }
            return { hidden: player.overlay ? player.overlay.hidden : true, time: player.time };
        });
        expect(result).toEqual({ hidden: true, time: 3 });
    });

    test('Adjust modal uses ScrubFrames pictures immediately while dragging a handle', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const ed = app.editorUI;
            const { player } = ed;
            VideoEditorPlayer.SETTLE_MS = 1500; // the quick picture stays longer: a busy computer misses 120 ms
            await player.frames.ready;
            const drawing = ed.board.addDrawing(1);
            await ed.analysis.adjust.open({ drawing: drawing.time });
            const pic = document.getElementById('analysisAdjustPicture');
            const pixel = () => [...pic.getContext('2d').getImageData(pic.width >> 1, pic.height >> 1, 1, 1).data.slice(0, 3)];
            await new Promise(r => setTimeout(r, 120));
            const at1 = pixel();
            // Dragging the handle to 3s shows the cached ScrubFrames picture right away, before video settles
            const slider = document.getElementById('analysisAdjustMark');
            slider.value = '3';
            slider.dispatchEvent(new Event('input'));
            // Soon, but not always in 50 ms on a busy computer
            const shown = () => player.overlay && !player.overlay.hidden && String(ed.analysis.adjust.lastDrawn).startsWith('pic:'); // the dialog draws it a frame later
            for (let i = 0; i < 100 && !shown(); i++) await new Promise(r => setTimeout(r, 10));
            const during = {
                overlayShown: Boolean(player.overlay && !player.overlay.hidden),
                lastDrawn: ed.analysis.adjust.lastDrawn,
                videoTime: document.getElementById('editorVideo').currentTime,
                rgb: pixel()
            };
            // After settle, exact video frame replaces the preview picture
            for (let i = 0; i < 500 && !player.overlay.hidden; i++) await new Promise(r => setTimeout(r, 10));
            const after = {
                overlayHidden: player.overlay.hidden,
                lastDrawn: ed.analysis.adjust.lastDrawn,
                videoTime: document.getElementById('editorVideo').currentTime
            };
            ed.analysis.adjust.cancel();
            return { at1, during, after };
        });
        expect(result.during.overlayShown).toBe(true);
        expect(String(result.during.lastDrawn)).toMatch(/^pic:/);
        expect(result.during.videoTime).toBeCloseTo(1, 0); // video did not stall while dragging
        expect(result.during.rgb).not.toEqual(result.at1); // Adjust canvas updated immediately!
        expect(result.after.overlayHidden).toBe(true);
        expect(result.after.videoTime).toBeCloseTo(3, 1);
    });

    test('Adjust dialog: many pictures of its part, so the picture follows a drag at once', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const ed = window.sportsDashcamApp.editorUI;
            const { player } = ed;
            await player.frames.ready;
            const stored = player.frames.times.length;
            const drawing = ed.board.addDrawing(1);
            await ed.analysis.adjust.open({ drawing: drawing.time });
            // It plays its part once, hidden: about 15 pictures a second
            const until = (fn) => new Promise(r => { const t = setInterval(() => { if (fn()) { clearInterval(t); r(); } }, 20); });
            await until(() => player.frames.times.length >= stored + 20);
            const dense = player.frames.times.length;
            const slider = document.getElementById('analysisAdjustMark');
            const shown = [];
            for (const t of [1.3, 1.6, 1.9, 2.2]) {
                slider.value = String(t);
                slider.dispatchEvent(new Event('input'));
                await until(() => player.shownPicture !== null && Math.abs(player.shownPicture - t) < 0.1);
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                shown.push(ed.analysis.adjust.lastDrawn);
            }
            // The same part again: not made twice
            const before = player.frames.denseRun;
            ed.analysis.adjust.fitView();
            const same = player.frames.denseRun === before;
            ed.analysis.adjust.cancel();
            const after = player.frames.times.length;
            // A short part, to its end (a busy machine makes only a few pictures a second); a broken file: none
            await player.frames.dense(1, 2.5);
            const short = player.frames.times.length - after;
            player.frames.dropDense();
            const broken = new ScrubFrames(window.sportsDashcamApp.cacheManager, 'none', new Blob(['x'], { type: 'video/mp4' }));
            await broken.dense(0, 1);
            return { stored, dense, shown, same, after, short, none: broken.times.length };
        });
        expect(result.dense).toBeGreaterThanOrEqual(result.stored + 20);
        expect(new Set(result.shown).size).toBe(4); // a new picture for each place
        result.shown.forEach(s => expect(String(s)).toMatch(/^pic:/));
        expect(result.same).toBe(true);
        expect(result.after).toBe(result.stored); // gone with the dialog
        expect(result.short).toBeGreaterThanOrEqual(3);
        expect(result.none).toBe(0);
    });

    test('a new place while it seeks: one after the other; closed meanwhile: nothing more', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { player } = window.sportsDashcamApp.editorUI;
            const v = document.getElementById('editorVideo');
            player.keys = [];
            player.keysRead = true;
            player.preview(1);
            player.preview(2); // waits for the first
            player.preview(3); // instead of 2
            await new Promise(r => v.addEventListener('seeked', r, { once: true }));
            await new Promise(r => v.addEventListener('seeked', r, { once: true }));
            const last = v.currentTime;
            // A settle timer: gone with the player
            player.keys = [0, 2];
            player.preview(1);
            window.sportsDashcamApp.editorUI.close();
            await new Promise(r => setTimeout(r, VideoEditorPlayer.SETTLE_MS + 100));
            return { last, closed: !v.getAttribute('src') };
        });
        expect(result.last).toBeCloseTo(3, 1);
        expect(result.closed).toBe(true);
    });

    test('key frames: from the index, in 2 reads; no index: none', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const clip = await window.sportsDashcamApp.cacheManager.getClip('scrub');
            const blob = clip.data ?? clip.blob;
            let reads = 0;
            const slice = Blob.prototype.slice;
            Blob.prototype.slice = function (...args) { reads++; return slice.apply(this, args); };
            const keys = await Mp4Frag.keys(blob);
            Blob.prototype.slice = slice;
            // The same file without its index (sidx): no key frames
            const file = await Mp4Frag.read(blob);
            const none = await Mp4Frag.keys(new Blob([Mp4Frag.withDuration(file.header, 4), file.pieces[0].moof]));
            // Version 0 (32-bit times): 2 fragments of 1 s, the second without a key frame
            const v0 = new Uint8Array(32 + 24);
            const view = new DataView(v0.buffer);
            view.setUint32(0, v0.length);
            v0.set([0x73, 0x69, 0x64, 0x78], 4);
            view.setUint32(16, 1000); // timescale
            view.setUint32(20, 500); // the first at 0.5 s
            view.setUint16(30, 2);
            view.setUint32(36, 1000); view.setUint32(40, 0x90000000);
            view.setUint32(48, 1000); view.setUint32(52, 0);
            return { count: keys.length, first: keys[0], reads, none, v0: Mp4Frag.sidxEntries(v0, 100), empty: await Mp4Frag.keys(new Blob([])) };
        });
        expect(result.count).toBeGreaterThanOrEqual(3);
        expect(result.first).toBe(0);
        expect(result.reads).toBeLessThanOrEqual(4);
        expect(result.none).toBeNull();
        expect(result.v0).toEqual([{ pos: 156, time: 0.5, key: true }, { pos: 156, time: 1.5, key: false }]);
        expect(result.empty).toBeNull();
    });

    test('a scene cut: with the index, only its fragments are read; the same scene as without', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const clip = await window.sportsDashcamApp.cacheManager.getClip('scrub');
            const blob = clip.data ?? clip.blob;
            const file = await Mp4Frag.read(blob);
            const plain = new Blob([Mp4Frag.withDuration(file.header, 4), ...file.pieces.flatMap(p => [p.moof, p.mdat])], { type: blob.type });
            let reads = 0;
            const slice = Blob.prototype.slice;
            Blob.prototype.slice = function (...args) { reads++; return slice.apply(this, args); };
            const fast = await Mp4Frag.cut(blob, 2.5, 2.8);
            const fastReads = reads;
            reads = 0;
            const slow = await Mp4Frag.cut(plain, 2.5, 2.8);
            const slowReads = reads;
            Blob.prototype.slice = slice;
            return { fast: [fast.start, fast.duration, fast.blob.size], slow: [slow.start, slow.duration, slow.blob.size], fastReads, slowReads };
        });
        expect(result.fast).toEqual(result.slow);
        expect(result.fast[0]).toBeGreaterThan(1);
        expect(result.fastReads).toBeLessThan(result.slowReads);
    });

    test('not a fragmented MP4: exact places only', async ({ page }) => {
        const keys = await page.evaluate(async () => {
            const player = new VideoEditorPlayer(document.createElement('video'), new Blob(['xxxxxxxxxxxxxxxx'], { type: 'video/mp4' }), () => {});
            player.preview(1);
            await new Promise(r => setTimeout(r, 200));
            const webm = new VideoEditorPlayer(document.createElement('video'), new Blob(['x'], { type: 'video/webm' }), () => {});
            webm.preview(1);
            const result = [player.keys, webm.keysRead ?? false];
            player.destroy();
            webm.destroy();
            return result;
        });
        expect(keys).toEqual([null, false]);
    });
});
