const { test, expect } = require('./test-config');

// Fullscreen button in the bottom right corner of each camera video.

test.describe('Camera video fullscreen', () => {
    let id;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        // Wait until the stream runs (an MJPEG stream swaps the video element)
        await expect.poll(() => page.evaluate((i) =>
            window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
    });

    test('button in the bottom right corner toggles fullscreen', async ({ page }) => {
        const container = page.locator(`#video-container-${id}`);
        const button = page.locator(`#fullscreen-${id}`);
        await expect(button).toBeVisible();

        // Bottom right corner of the video
        const box = await container.boundingBox();
        const btn = await button.boundingBox();
        expect(box.x + box.width - (btn.x + btn.width)).toBeLessThan(20);
        expect(box.y + box.height - (btn.y + btn.height)).toBeLessThan(20);

        // Click: the page goes fullscreen, the video covers it
        await button.click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
        await expect(container).toHaveClass(/camera-fullscreen/);
        // The whole window (in fullscreen it can differ from the set viewport).
        // Wait for the layout: the window grows to the screen a moment later.
        await expect.poll(async () => {
            const full = await container.boundingBox();
            const view = await page.evaluate(() => [innerWidth, innerHeight]);
            return JSON.stringify([full.x, full.y, full.width, full.height]) === JSON.stringify([0, 0, ...view]);
        }).toBe(true);
        await expect(button.locator('.material-icons')).toHaveText('fullscreen_exit');
        await expect(button).toHaveAttribute('title', 'Exit fullscreen');
        // The click does not open the error details
        await expect(page.locator('.modal-overlay.active, dialog[open]')).toHaveCount(0);

        // Click again: back, and the page leaves fullscreen
        await button.click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
        await expect(container).not.toHaveClass(/camera-fullscreen/);
        await expect(button.locator('.material-icons')).toHaveText('fullscreen');
        await expect(button).toHaveAttribute('title', 'Fullscreen');
    });

    test('page already fullscreen: no new fullscreen, and it stays', async ({ page }) => {
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
        await page.evaluate(() => {
            window.__requests = 0;
            const original = Element.prototype.requestFullscreen;
            Element.prototype.requestFullscreen = function (options) { window.__requests++; return original.call(this, options); };
        });
        const container = page.locator(`#video-container-${id}`);
        await page.locator(`#fullscreen-${id}`).click();
        await expect(container).toHaveClass(/camera-fullscreen/);
        await page.locator(`#fullscreen-${id}`).click();
        await expect(container).not.toHaveClass(/camera-fullscreen/);
        expect(await page.evaluate(() => window.__requests)).toBe(0);
        expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true);

        // Leaving the page's fullscreen (Back, Escape) also leaves the video view
        await page.locator(`#fullscreen-${id}`).click();
        await expect(container).toHaveClass(/camera-fullscreen/);
        await page.evaluate(() => document.exitFullscreen());
        await expect(container).not.toHaveClass(/camera-fullscreen/);
        await expect(page.locator('.timeshift')).toHaveCount(0);
    });

    test('a failed fullscreen request only warns; the video still fills the window', async ({ page }) => {
        await page.evaluate(() => {
            window.__warnings = [];
            console.warn = (...args) => window.__warnings.push(String(args[0]));
            Element.prototype.requestFullscreen = () => Promise.reject(new Error('not allowed'));
        });
        await page.locator(`#fullscreen-${id}`).click();
        await expect.poll(() => page.evaluate(() => window.__warnings)).toContain('Fullscreen failed:');
        expect(await page.evaluate(() => document.fullscreenElement)).toBe(null);
        await expect(page.locator(`#video-container-${id}`)).toHaveClass(/camera-fullscreen/);
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator(`#video-container-${id}`)).not.toHaveClass(/camera-fullscreen/);
    });

    test('a failed exit from fullscreen is ignored', async ({ page }) => {
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator(`#video-container-${id}`)).toHaveClass(/camera-fullscreen/);
        await page.evaluate(() => {
            document.exitFullscreen = () => { window.__exitTried = true; return Promise.reject(new Error('no')); };
        });
        await page.locator(`#fullscreen-${id}`).click();
        await expect.poll(() => page.evaluate(() => window.__exitTried)).toBe(true);
    });

    test('the page left fullscreen already: leaving the video does not exit again', async ({ page }) => {
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator(`#video-container-${id}`)).toHaveClass(/camera-fullscreen/);
        await page.evaluate(() => {
            window.__exits = 0;
            Object.defineProperty(document, 'fullscreenElement', { get: () => null, configurable: true });
            document.exitFullscreen = () => { window.__exits++; return Promise.resolve(); };
        });
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator(`#video-container-${id}`)).not.toHaveClass(/camera-fullscreen/);
        expect(await page.evaluate(() => window.__exits)).toBe(0);
    });

    test('a turned video fills the screen in fullscreen', async ({ page }) => {
        const video = page.locator(`#video-${id}`);
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.applyRotation(i, 90), id);
        await expect(video).toHaveClass(/turned/);

        await page.locator(`#fullscreen-${id}`).click();
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
        // Before turning, the element has the swapped size of the screen
        const size = await video.evaluate(el => ({
            width: el.offsetWidth, height: el.offsetHeight,
            screenWidth: window.innerWidth, screenHeight: window.innerHeight
        }));
        expect(size.width).toBe(size.screenHeight);
        expect(size.height).toBe(size.screenWidth);
        await page.locator(`#fullscreen-${id}`).click();

        // Straight again: no longer turned
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.applyRotation(i, 0), id);
        await expect(video).not.toHaveClass(/turned/);
    });

    // ---------- Player controls in fullscreen ----------

    const player = (page) => page.evaluate(() => {
        const p = window.sportsDashcamApp.cameraController.timeshift;
        return p && { live: p.live, playing: p.playing, position: p.position, oldest: p.oldest, now: Date.now() };
    });

    const enter = async (page) => {
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator('.timeshift-bar')).toBeVisible();
    };

    // JPEG frames, `ago` ms before now
    const addFrames = (page, agos) => page.evaluate(async ({ i, agos }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 32; canvas.height = 18;
        canvas.getContext('2d').fillRect(0, 0, 32, 18);
        const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg'));
        const now = Date.now();
        const cache = window.sportsDashcamApp.cacheManager;
        for (const ago of agos) await cache.storeRecordingChunk(i, blob, now - ago, 'mjpeg-frame');
    }, { i: id, agos });

    // Short WebM pieces, like the recorder makes them, `ago` ms before now
    const addWebm = (page, agos) => page.evaluate(async ({ i, agos }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 64; canvas.height = 36;
        const ctx = canvas.getContext('2d');
        let n = 0;
        const draw = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 20}, 80%, 50%)`; ctx.fillRect(0, 0, 64, 36); }, 30);
        const stream = canvas.captureStream(30);
        const now = Date.now();
        const cache = window.sportsDashcamApp.cacheManager;
        for (const ago of agos) {
            const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
            const parts = [];
            recorder.ondataavailable = (e) => parts.push(e.data);
            const stopped = new Promise(r => { recorder.onstop = r; });
            recorder.start();
            await new Promise(r => setTimeout(r, 500));
            recorder.stop();
            await stopped;
            await cache.storeRecordingChunk(i, new Blob(parts, { type: 'video/webm' }), now - ago, 'video-chunk');
        }
        clearInterval(draw);
    }, { i: id, agos });

    // The camera records since `ago` ms
    const recordingSince = (page, ago) => page.evaluate(({ i, ago }) => {
        window.sportsDashcamApp.recordingStartTimes.set(i, Date.now() - ago);
    }, { i: id, ago });

    const tap = async (page, side, count) => {
        const box = await page.locator('.timeshift-taps').boundingBox();
        const x = side === 'left' ? 20 : box.width - 20;
        await page.locator('.timeshift-taps').click({ position: { x, y: box.height / 2 }, clickCount: count });
    };

    test('not recording: a hint, no rewind', async ({ page }) => {
        // Video of an earlier recording is in the cache: not used
        await addFrames(page, [20000, 10000]);
        await enter(page);
        await expect(page.locator('.timeshift-time')).toHaveText('LIVE');
        await expect(page.locator('.timeshift-progress')).toBeDisabled();

        // A toast at the top of the player: start recording first
        const toast = page.locator('.timeshift #toast');
        await page.locator('.timeshift-play').click();
        await expect(toast).toHaveClass(/show/);
        await expect(page.locator('#toastMessage')).toHaveText('Start recording first to pause and rewind');
        expect((await player(page)).playing).toBe(true);
        const toastBox = await toast.boundingBox();
        const barBox = await page.locator('.timeshift-bar').boundingBox();
        expect(toastBox.y + toastBox.height).toBeLessThan(barBox.y);
        expect(toastBox.y).toBeLessThan(100);

        await tap(page, 'left', 2);
        await expect(page.locator('.timeshift-flash')).toHaveText('−5 s');
        expect((await player(page)).live).toBe(true);
        // The hint goes away
        await expect(page.locator('.timeshift-flash')).toBeHidden();

        // A click on the controls does not open error details
        await expect(page.locator('.modal-overlay.active')).toHaveCount(0);

        // Leaving fullscreen removes the controls
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator('.timeshift')).toHaveCount(0);
        expect(await player(page)).toBe(null);
        // The toast is back in its place
        expect(await page.evaluate(() => {
            const el = document.getElementById('toast');
            return el.parentNode === document.body && !el.classList.contains('timeshift-toast');
        })).toBe(true);
    });

    test('MJPEG: taps rewind and go forward, pause, live', async ({ page }) => {
        // Frames each second, from 40 s ago up to 60 s ahead: playback never runs out
        await addFrames(page, Array.from({ length: 101 }, (_, k) => 40000 - k * 1000));
        // An earlier recording, before this one started
        await addFrames(page, [300000, 200000, 45000]);
        await recordingSince(page, 40500);
        await enter(page);
        await expect(page.locator('.timeshift-progress')).toBeEnabled();

        // Triple tap left: 15 s back
        await tap(page, 'left', 3);
        await expect(page.locator('.timeshift-flash')).toHaveText('−15 s');
        await expect(page.locator('.timeshift-frame')).toBeVisible();
        let state = await player(page);
        expect(state.live).toBe(false);
        expect(state.now - state.position).toBeGreaterThan(14000);
        await expect(page.locator('.timeshift-time')).toHaveText(/^−0:1\d$/);

        // Double tap left: 5 s more back
        await tap(page, 'left', 2);
        await expect(page.locator('.timeshift-flash')).toHaveText('−5 s');
        state = await player(page);
        expect(state.now - state.position).toBeGreaterThan(18000);

        // Pause and play
        await page.locator('.timeshift-play').click();
        expect((await player(page)).playing).toBe(false);
        await expect(page.locator('.timeshift-play')).toHaveAttribute('title', 'Play');
        await page.locator('.timeshift-play').click();
        expect((await player(page)).playing).toBe(true);

        // Before the start: the start of this recording, no older frame
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.seekTo(0));
        state = await player(page);
        expect(state.position).toBe(state.oldest);
        await expect(page.locator('.timeshift-time')).toHaveText(/^−0:4\d$/);
        expect(await page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            return p.frames.every(f => f.timestamp >= p.oldest);
        })).toBe(true);

        // Triple tap right: 15 s forward; again: live
        await page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            return p.seekTo(Date.now() - 20000);
        });
        await tap(page, 'right', 3);
        await expect(page.locator('.timeshift-flash')).toHaveText('+15 s');
        expect((await player(page)).live).toBe(false);
        await tap(page, 'right', 3);
        await expect.poll(async () => (await player(page)).live).toBe(true);
        await expect(page.locator('.timeshift-frame')).toBeHidden();

        // Pause while live: the newest frame stays
        await page.locator('.timeshift-play').click();
        state = await player(page);
        expect(state.live).toBe(false);
        expect(state.playing).toBe(false);
        await expect(page.locator('.timeshift-frame')).toBeVisible();
        // Live button: back to live
        await page.locator('.timeshift-live').click();
        await expect(page.locator('.timeshift-live')).toHaveClass(/is-live/);
        expect((await player(page)).playing).toBe(true);

        // The progress bar seeks
        await page.locator('.timeshift-progress').evaluate((el) => {
            el.value = Date.now() - 6000;
            el.dispatchEvent(new Event('input'));
        });
        expect((await player(page)).live).toBe(false);
        await page.locator('.timeshift-live').click();

        // A tap hides and shows the controls; while playing they hide by themselves
        const container = page.locator(`#video-container-${id}`);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.showControls());
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);
        await tap(page, 'left', 1);
        await expect(container).toHaveClass(/timeshift-controls-hidden/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.taps)).toBe(0);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.toggleControls());
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);
        await page.evaluate(() => {
            TimeshiftPlayer.HIDE_AFTER = 300;
            window.sportsDashcamApp.cameraController.timeshift.showControls();
        });
        await expect(container).toHaveClass(/timeshift-controls-hidden/);
    });

    test('MJPEG: a gap or a newer seek', async ({ page }) => {
        // Frames 100 s ago and 10 s ago, nothing in between
        await addFrames(page, [100000, 10000]);
        await recordingSince(page, 100500);
        await enter(page);

        // In the gap: no frames, so live
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.seekTo(Date.now() - 55000));
        expect((await player(page)).live).toBe(true);

        // Two seeks at once: the newer one wins
        await page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const first = p.seekTo(Date.now() - 100000);
            return Promise.all([first, p.seekTo(Date.now() - 10000)]);
        });
        const state = await player(page);
        expect(state.now - state.position).toBeLessThan(11000);

        // Playing on past the last frame (10 s ago): live
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.seekTo(Date.now() - 11000));
        expect((await player(page)).live).toBe(false);
        await expect.poll(async () => (await player(page)).live, { timeout: 8000 }).toBe(true);

        // A video time while live changes nothing
        await page.locator('.timeshift-live').click();
        await page.locator('.timeshift-video').evaluate((v) => v.dispatchEvent(new Event('timeupdate')));
        expect((await player(page)).live).toBe(true);
    });

    test('WebM: plays the recorded pieces, then live', async ({ page }) => {
        await addWebm(page, [9000, 7000, 5000]);
        await recordingSince(page, 11000);
        await enter(page);

        // Paused: the video stands still
        await page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            p.playing = false;
            return p.seekTo(Date.now() - 10000);
        });
        await expect(page.locator('.timeshift-video')).toBeVisible();
        expect(await page.locator('.timeshift-video').evaluate(v => v.autoplay)).toBe(false);

        // Play: it plays, the position moves
        await page.locator('.timeshift-play').click();
        await expect.poll(() => page.locator('.timeshift-video').evaluate(v => v.currentTime)).toBeGreaterThan(0);
        // Pause while playing back
        await page.locator('.timeshift-play').click();
        expect(await page.locator('.timeshift-video').evaluate(v => v.paused)).toBe(true);
        await page.locator('.timeshift-play').click();
        // At the end of the pieces: live
        await expect.poll(async () => (await player(page)).live, { timeout: 10000 }).toBe(true);
        await expect(page.locator('.timeshift-video')).toBeHidden();

        // A newer seek while the pieces are joined: the old one is dropped
        const dropped = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const join = VideoRecorder.joinSegments;
            VideoRecorder.joinSegments = async (blobs) => { p.goLive(); return join(blobs); };
            await p.seekTo(Date.now() - 8000);
            VideoRecorder.joinSegments = join;
            return { live: p.live, src: p.video.getAttribute('src') };
        });
        expect(dropped.live).toBe(true);
    });

    test('the screen turns like the picture, and back on leave', async ({ page }) => {
        await page.evaluate(() => {
            window.__locks = [];
            screen.orientation.lock = (o) => { window.__locks.push(o); return Promise.reject(new Error('not on desktop')); };
            screen.orientation.unlock = () => window.__locks.push('unlock');
        });
        const toggle = async () => {
            await page.locator(`#fullscreen-${id}`).click();
            await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
            const count = await page.evaluate(() => window.__locks.length);
            await page.locator(`#fullscreen-${id}`).click();
            // Wait for the unlock: the change event comes after the element is gone
            await expect.poll(() => page.evaluate(() => window.__locks.length)).toBe(count + 1);
        };
        const rotate = (deg) => page.evaluate(({ i, deg }) => {
            window.sportsDashcamApp.cameraManager.updateCamera(i, { rotation: deg });
        }, { i: id, deg });
        const setSize = (w, h) => page.evaluate(({ i, w, h }) => {
            const media = document.getElementById(`video-${i}`);
            Object.defineProperty(media, 'naturalWidth', { value: w, configurable: true });
            Object.defineProperty(media, 'naturalHeight', { value: h, configurable: true });
        }, { i: id, w, h });

        await setSize(640, 480);
        await toggle();             // wide
        await rotate(90);
        await toggle();             // wide, turned: tall
        await setSize(480, 640);
        await toggle();             // tall, turned: wide
        await rotate(0);
        await toggle();             // tall
        await setSize(0, 0);
        await toggle();             // size not known yet: wide
        await expect.poll(() => page.evaluate(() => window.__locks)).toEqual([
            'landscape', 'unlock', 'portrait', 'unlock', 'landscape', 'unlock', 'portrait', 'unlock', 'landscape', 'unlock'
        ]);

        // The page's own fullscreen: no camera, nothing locked or unlocked
        await page.evaluate(() => { window.__locks = []; });
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
        expect(await page.evaluate(() => window.__locks)).toEqual([]);
    });

    test('a tag while watching back in time tags the live moment, not the shown one', async ({ page, browserName }) => {
        // Firefox takes almost no frames of the test MJPEG stream: nothing to watch back
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test stream');
        // A real recording of 4 s
        await page.locator('#startRecordingBtn').click();
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.videoRecorders.get(i).isRecording, id)).toBe(true);
        await page.waitForTimeout(4000);

        // Watch back in time
        await enter(page);
        await tap(page, 'left', 3);
        await expect(page.locator('.timeshift-frame')).toBeVisible();
        const shown = (await player(page)).position;

        // Tag now (like a tag button or hotkey)
        const tagged = await page.evaluate(async () => {
            const before = Date.now();
            await window.sportsDashcamApp.recordingController.tagAllRecordingCameras('A');
            return { before, after: Date.now() };
        });
        const tag = await page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags()[0]);
        expect(tag.tagTimestamp).toBeGreaterThanOrEqual(tagged.before);
        expect(tag.tagTimestamp).toBeLessThanOrEqual(tagged.after);
        expect(tag.tagTimestamp - shown).toBeGreaterThan(2500); // not the shown (older) moment

        // The view back in time goes on
        const state = await player(page);
        expect(state.live).toBe(false);
        await page.evaluate(() => document.exitFullscreen());
        await page.locator('#startRecordingBtn').click();
    });

    test('a double tap on the preview opens the fullscreen; not on its buttons, not inside', async ({ page }) => {
        const container = page.locator(`#video-container-${id}`);
        // On a button: no
        await page.locator(`#reload-${id}`).dblclick();
        await page.waitForTimeout(200);
        await expect(container).not.toHaveClass(/camera-fullscreen/);
        // On the picture: yes
        const box = await container.boundingBox();
        await container.dblclick({ position: { x: box.width / 2, y: box.height / 2 } });
        await expect(container).toHaveClass(/camera-fullscreen/);
        // Inside the fullscreen a double tap jumps, it does not close
        await page.evaluate((i) => document.getElementById(`video-container-${i}`).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), id);
        await expect(container).toHaveClass(/camera-fullscreen/);
        await page.locator(`#fullscreen-${id}`).click();
        await expect(container).not.toHaveClass(/camera-fullscreen/);
    });

    test('while the tag buttons show, the page scrolls far enough to reach the fullscreen button', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 700 });
        await page.locator('#startRecordingBtn').click();
        const bar = page.locator('#tagButtonsContainer');
        await expect(bar).toBeVisible();
        // Scroll to the end: the fullscreen button is above the tag buttons
        await page.evaluate(() => {
            const list = document.querySelector('#camerasTabContent .tags-content-scrollable');
            list.scrollTop = list.scrollHeight;
        });
        await page.waitForTimeout(100);
        const button = await page.locator(`#fullscreen-${id}`).boundingBox();
        const barBox = await bar.boundingBox();
        expect(button.y + button.height).toBeLessThanOrEqual(barBox.y);
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator(`#video-container-${id}`)).toHaveClass(/camera-fullscreen/);
        await page.locator(`#fullscreen-${id}`).click();

        // Stopped: no extra room
        await page.locator('#startRecordingBtn').click();
        await expect(bar).toBeHidden();
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tag-bar-height').trim())).toBe('0px');
    });
});
