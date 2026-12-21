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
            // The controls stay (a slow machine could hide them between two clicks);
            // tests about hiding set their own time
            TimeshiftPlayer.HIDE_AFTER = 60000;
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
        // No reload button over the picture: it could look like a turn button
        await expect(page.locator(`#reload-${id}`)).toBeHidden();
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
        await expect(page.locator(`#reload-${id}`)).toBeVisible();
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
        return now; // the time the frames are counted from
    }, { i: id, agos });

    // A real WebM recording of `ms` ms for this camera, with the app's recorder.
    // `gap`: stop and start again in the middle (a new recorder after an error).
    const recordWebm = (page, ms, gap = 0) => page.evaluate(async ({ i, ms, gap }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 64; canvas.height = 36;
        const ctx = canvas.getContext('2d');
        let n = 0;
        const draw = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 20}, 80%, 50%)`; ctx.fillRect(0, 0, 64, 36); }, 30);
        const stream = canvas.captureStream(30);
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = stream;
        await video.play();
        const app = window.sportsDashcamApp;
        const sleep = (t) => new Promise(r => setTimeout(r, t));
        const take = async (t) => {
            const rec = new VideoRecorder(video, i, app.settings, app.cacheManager, stream);
            await rec.start();
            await sleep(t);
            rec.stop();
            await rec.stopped;
            await rec.written;
        };
        if (gap) {
            await take(ms / 2);
            await sleep(gap);
            await take(ms / 2);
        } else {
            await take(ms);
        }
        clearInterval(draw);
    }, { i: id, ms, gap });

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

        // A tap: nothing to pause, only the controls hide and show
        const container = page.locator(`#video-container-${id}`);
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);
        await tap(page, 'left', 1);
        await expect(container).toHaveClass(/timeshift-controls-hidden/);
        expect((await player(page)).playing).toBe(true);
        await tap(page, 'left', 1);
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);

        // A toast in the player: start recording first
        const toast = page.locator('.timeshift #toast');
        await page.locator('.timeshift-play').click();
        await expect(toast).toHaveClass(/show/);
        await expect(page.locator('#toastMessage')).toHaveText('Start recording first to pause and rewind');
        expect((await player(page)).playing).toBe(true);
        // In the middle, where the jumps show
        const toastBox = await toast.boundingBox();
        const layer = await page.locator('.timeshift').boundingBox();
        expect(Math.abs(toastBox.y + toastBox.height / 2 - layer.y - layer.height / 2)).toBeLessThan(3);
        expect(Math.abs(toastBox.x + toastBox.width / 2 - layer.x - layer.width / 2)).toBeLessThan(3);

        // Nothing to jump in: only the hint, no "−15 s"
        const hideToast = () => page.evaluate(() => window.sportsDashcamApp.toastController.hide());
        for (const button of ['[data-jump="-15"]', '[data-jump="5"]', '[data-frame="-1"]']) {
            await hideToast();
            await page.locator(`.timeshift ${button}`).click();
            await expect(toast).toHaveClass(/show/);
            await expect(page.locator('.timeshift-flash')).toBeHidden();
        }
        await hideToast();
        await tap(page, 'left', 2);
        await expect(toast).toHaveClass(/show/);
        await expect(page.locator('.timeshift-flash')).toBeHidden();
        expect((await player(page)).live).toBe(true);
        // Other toasts stay at the top
        await page.evaluate(() => window.sportsDashcamApp.showToast('Hello'));
        expect((await toast.boundingBox()).y).toBeLessThan(100);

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

    test('a tag in the live view: "Open in ..." of its menu and of Adjust: QuickDraw or the Studio, with or without fullscreen', async ({ page }) => {
        await addFrames(page, Array.from({ length: 101 }, (_, k) => 40000 - k * 1000));
        await recordingSince(page, 40500);
        const tagId = await page.evaluate((id) => window.sportsDashcamApp.tagManager.addTag(id, 'Cam',
            { filename: 't', clipId: 'ct', label: 'B', preTagDuration: 2, postTagDuration: 2, tagTimestamp: Date.now() - 20000 }).id, id);
        // What opened: the editor and the fullscreen one are fakes here
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            window.__opened = [];
            app.editorUI.open = async (item, options) => { window.__opened.push(['open', item.id, options.tab]); };
            app.recordingController.openTagInEditor = async (item, from, view) => { window.__opened.push(['fullscreen', item.id, view]); };
        });
        const marker = page.locator('.timeshift-markers .player-tag-marker', { hasText: 'B' });
        const openIn = async (text) => {
            await marker.click({ button: 'right' });
            await page.locator('.context-menu-item', { hasText: 'Open in ...' }).click();
            await expect(page.locator('.context-menu-item')).toHaveText([/QuickDraw$/, /QuickDraw \(Fullscreen\)/, /Studio$/, /Studio \(Fullscreen\)/]);
            await page.locator('.context-menu-item').filter({ hasText: new RegExp(`^\\S*${text.replace(/[()]/g, '\\$&')}$`) }).click();
        };
        // Fullscreen: the camera fullscreen stays, to come back to
        await enter(page);
        await openIn('Studio (Fullscreen)');
        await expect.poll(() => page.evaluate(() => window.__opened)).toEqual([['fullscreen', tagId, 'studio']]);
        await expect(page.locator('.timeshift')).toHaveCount(1);
        // Not fullscreen: the camera fullscreen ends
        await openIn('QuickDraw');
        await expect.poll(() => page.evaluate(() => window.__opened.length)).toBe(2);
        expect(await page.evaluate(() => window.__opened[1])).toEqual(['open', tagId, 'editor']);
        await expect(page.locator('.timeshift')).toHaveCount(0);
        // Adjust: moved 1 s, saved, then opened
        await enter(page);
        await marker.click({ button: 'right' });
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        const before = await page.evaluate((t) => window.sportsDashcamApp.tagManager.getTag(t).tagTimestamp, tagId);
        await page.locator('#analysisAdjustSaveOpen').click();
        await page.locator('.context-menu-item').filter({ hasText: /^\S*Studio$/ }).click();
        await expect.poll(() => page.evaluate(() => window.__opened.length)).toBe(3);
        expect(await page.evaluate(() => window.__opened[2])).toEqual(['open', tagId, 'studio']);
        expect(await page.evaluate((t) => window.sportsDashcamApp.tagManager.getTag(t).tagTimestamp, tagId)).toBe(before + 1000);
        await expect(page.locator('#analysisAdjustDialog')).not.toHaveClass(/active/);
    });

    test('a tag in the live view: its time above its dot; adjusted: moved, its event, deleted', async ({ page }) => {
        await addFrames(page, Array.from({ length: 101 }, (_, k) => 40000 - k * 1000));
        await recordingSince(page, 40500);
        const tagId = await page.evaluate((id) => window.sportsDashcamApp.tagManager.addTag(id, 'Cam',
            { filename: 't', clipId: 'ct', label: 'B', preTagDuration: 2, postTagDuration: 2, tagTimestamp: Date.now() - 20000 }).id, id);
        const tag = () => page.evaluate((tagId) => window.sportsDashcamApp.tagManager.getTag(tagId), tagId);
        const before = (await tag()).tagTimestamp;
        await enter(page);
        const moment = page.locator('.timeshift-tag-moment');
        await expect(moment).toBeHidden();

        // A tap on its marker: its start, and above its dot the tag and its time
        await page.locator('.timeshift-markers .player-tag-marker', { hasText: 'B' }).click();
        await expect(moment).toBeVisible();
        const expected = await page.evaluate((tagId) => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            return `Tag B: ${FullscreenControls.format((window.sportsDashcamApp.tagManager.getTag(tagId).tagTimestamp - p.oldest) / 1000)}`;
        }, tagId);
        await expect(moment.locator('.timeshift-moment-text')).toHaveText(expected);

        // A long press (or a right click) on the marker: its menu, Adjust or Open in ...
        const adjust = async () => {
            await page.locator('.timeshift-markers .player-tag-marker', { hasText: 'B' }).click({ button: 'right' });
            await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        };
        await page.locator('.timeshift-markers .player-tag-marker', { hasText: 'B' }).click({ button: 'right' });
        await expect(page.locator('.context-menu-item')).toHaveText([/Adjust/, /Open in/]);
        // Adjust: over the fullscreen, with its event and Delete
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        const dialog = page.locator('#analysisAdjustDialog');
        await expect(dialog).toHaveClass(/active/);
        expect(await page.evaluate(() => {
            const box = document.querySelector('#analysisAdjustDialog .dialog').getBoundingClientRect();
            return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('#analysisAdjustDialog') !== null;
        })).toBe(true);
        expect((await player(page)).playing).toBe(false); // it stands still for it
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Tag B');
        await expect(page.locator('#analysisAdjustEvent')).toHaveText('None');
        await expect(page.locator('#analysisAdjustDelete')).toBeVisible();

        // 1 s later, and an event: Goal of team B, one player. Cancel there keeps it.
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustEvent').click();
        await expect(page.locator('#tagDetailsOk')).toHaveText('OK');
        await page.locator('#tagDetailsCancel').click();
        await expect(page.locator('#analysisAdjustEvent')).toHaveText('None');
        await page.locator('#analysisAdjustEvent').click();
        await page.locator('#tagDetailsBody [data-type="goal"]').click();
        await page.locator('#tagDetailsBody [data-team="team-b"]').click();
        await page.locator('#tagDetailsBody [data-player="team-b:7"]').click();
        await page.locator('#tagDetailsOk').click();
        await expect(page.locator('#analysisAdjustEvent')).toHaveText(/^Goal · .+ · 1 player$/);
        await page.locator('#analysisAdjustSave').click();
        let saved = await tag();
        expect(saved.tagTimestamp - before).toBe(1000);
        expect(saved.details).toEqual({ typeId: 'goal', teamId: 'team-b', players: ['team-b:7'] });

        // Again: its event is there; two players. Only the event changed: saved too.
        await adjust();
        await expect(page.locator('#analysisAdjustEvent')).toHaveText(/^Goal/);
        await page.locator('#analysisAdjustEvent').click();
        await expect(page.locator('#tagDetailsBody [data-type="goal"]')).toHaveClass(/active/);
        await page.locator('#tagDetailsBody [data-player="team-b:3"]').click();
        await page.locator('#tagDetailsOk').click();
        await expect(page.locator('#analysisAdjustEvent')).toHaveText(/2 players$/);
        await page.locator('#analysisAdjustSave').click();
        saved = await tag();
        expect(saved.tagTimestamp - before).toBe(1000);

        // With an active recorder: adjusting timing also re-cuts the stored clip from the cache
        await page.evaluate((i) => {
            const app = window.sportsDashcamApp;
            app.videoRecorders.set(i, new MjpegRecorder(null, i, app.settings, app.cacheManager));
        }, id);
        await adjust();
        await page.locator('[data-side="end"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        await expect.poll(() => page.evaluate(async () => {
            const clip = await window.sportsDashcamApp.cacheManager.getClip('ct');
            return clip ? clip.data.length : 0;
        })).toBeGreaterThan(0);
        // If no recording chunks exist for the range, save still succeeds without failing
        await page.evaluate((i) => {
            const rec = window.sportsDashcamApp.videoRecorders.get(i);
            rec.createClipFromCache = async () => ({ success: false });
        }, id);
        await adjust();
        await page.locator('[data-side="end"] [data-step="-1"]').click();
        await page.locator('#analysisAdjustSave').click();
        expect(saved.details.players).toEqual(['team-b:7', 'team-b:3']);

        // Delete: asked, then gone with its time below the bar
        await adjust();
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect.poll(tag).toBeUndefined(); // after its clip
        await expect(moment).toBeHidden();
        await expect(page.locator('.timeshift-markers .player-tag-marker')).toHaveCount(0);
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
        await expect(page.locator('.timeshift-time')).toHaveText(/^0:2\d\.\d\d \/ 0:4\d\.\d\d−0:1\d\.\d\d$/);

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
        // It plays on from there
        expect(state.position - state.oldest).toBeGreaterThanOrEqual(0);
        expect(state.position - state.oldest).toBeLessThan(1000);
        await expect(page.locator('.timeshift-time')).toHaveText(/−0:4\d\.\d\d$/);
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

        // Controls hidden: the first tap only shows them, it does not pause.
        // Then a tap pauses and plays, like a video player.
        // While playing they hide by themselves.
        const container = page.locator(`#video-container-${id}`);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.toggleControls());
        await expect(container).toHaveClass(/timeshift-controls-hidden/);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.toggleControls()); // and back
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.toggleControls());
        await tap(page, 'left', 1);
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);
        expect((await player(page)).playing).toBe(true);
        await tap(page, 'left', 1);
        await expect.poll(async () => (await player(page)).playing).toBe(false);
        await tap(page, 'right', 1);
        await expect.poll(async () => (await player(page)).playing).toBe(true);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.taps)).toBe(0);
        await page.evaluate(() => {
            TimeshiftPlayer.HIDE_AFTER = 300;
            window.sportsDashcamApp.cameraController.timeshift.showControls();
        });
        await expect(container).toHaveClass(/timeshift-controls-hidden/);
    });

    test('the same buttons as the player of full videos, and 15 s jumps', async ({ page }) => {
        await addFrames(page, Array.from({ length: 101 }, (_, k) => 40000 - k * 1000));
        await recordingSince(page, 40500);
        await enter(page);
        await page.evaluate(() => {
            TimeshiftPlayer.HIDE_AFTER = 60000;
            window.sportsDashcamApp.cameraController.timeshift.showControls();
        });
        const bar = page.locator('.timeshift-bar');
        const flash = page.locator('.timeshift-flash');
        expect(await bar.locator('.fsc-transport button').evaluateAll(list => list.map(b => b.dataset.jump || b.dataset.frame || 'play')))
            .toEqual(['-15', '-5', '-1', '-1', 'play', '1', '1', '5', '15']);
        await expect(bar.locator('.fsc-speed, .fsc-repeat')).toHaveCount(0);
        // Live is right of the progress bar, in its line
        const [progress, live] = [await bar.locator('.timeshift-progress').boundingBox(), await bar.locator('.timeshift-live').boundingBox()];
        expect(live.x).toBeGreaterThanOrEqual(progress.x + progress.width - 1);
        expect(Math.abs(live.y + live.height / 2 - progress.y - progress.height / 2)).toBeLessThan(4);

        // Live: forward goes nowhere, so nothing shows
        await bar.locator('[data-jump="15"]').click();
        await page.waitForTimeout(200);
        await expect(flash).toBeHidden();
        // The newest video is not stored yet: it says how far it really went
        await bar.locator('[data-jump="-1"]').click();
        await expect(flash).toHaveText('−4 s');
        await bar.locator('[data-jump="-15"]').click();
        await expect(flash).toHaveText('−15 s');
        // Only the last one of two quick jumps shows
        const flashes = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const texts = [];
            p.flash = (text) => texts.push(text);
            await Promise.all([p.seekBy(-1), p.seekBy(-5)]);
            delete p.flash;
            return texts;
        });
        expect(flashes).toEqual(['−5 s']);

        // One frame back and forward: paused there
        await bar.locator('[data-frame="-1"]').click();
        await expect.poll(async () => (await player(page)).playing).toBe(false);
        const steps = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            await p.seekTo(Date.now() - 20000);
            const times = [p.shownFrame.timestamp];
            for (const direction of [-1, 1]) {
                await p.step(direction);
                times.push(p.shownFrame.timestamp);
            }
            return times.map(t => t - times[0]);
        });
        expect(Math.abs(steps[2] - steps[1])).toBe(1000);

        // Near the start: only as far as there is something. Then nothing is left
        const near = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const texts = [];
            p.flash = (text) => texts.push(text);
            await p.seekTo(p.oldest + 8000);
            await p.seekBy(-15);
            await p.seekBy(-5);
            delete p.flash;
            return texts;
        });
        expect(near).toEqual(['−8 s']);

        // Over the end while it plays: live
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.seekTo(Date.now() - 5000));
        await bar.locator('.timeshift-play').click();
        await bar.locator('[data-jump="15"]').click();
        await expect(flash).toHaveText('LIVE');
        // One frame back from live: the newest frames
        await bar.locator('[data-frame="-1"]').click();
        await expect.poll(async () => { const s = await player(page); return [s.live, s.playing]; }).toEqual([false, false]);

        // The recording ends meanwhile: only the time behind live
        await page.evaluate((i) => window.sportsDashcamApp.recordingStartTimes.delete(i), id);
        await expect(page.locator('.timeshift-time')).toHaveText(/^−\d+:\d\d\.\d\d$/);
    });

    test('one frame back with nothing stored yet: it stays live; a video goes 1/30 s', async ({ page }) => {
        await recordingSince(page, 5000);
        await enter(page);
        const result = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            await p.step(-1);
            const { live } = p;
            p.position = Date.now() - 3000;
            const before = p.position;
            const times = [];
            p.seekTo = async (time) => { times.push(Math.round(time - before)); };
            await p.step(-1);
            await p.step(1);
            p.position = null;
            return { live, times };
        });
        expect(result).toEqual({ live: true, times: [-33, 33] });
    });

    test('the clock: time of day on the live picture, left of Record; kept for the camera', async ({ page }) => {
        expect(await page.evaluate(() => BaseRecorder.clockText(new Date(2026, 0, 2, 4, 5, 6, 78)))).toBe('04:05:06.07');
        await recordingSince(page, 40500);
        await addFrames(page, [30000, 29500, 29000]);
        await enter(page);
        const button = page.locator('.timeshift-clock-btn');
        const clock = page.locator('.timeshift-clock');
        await expect(clock).toBeHidden();
        // Both places at the same moment: the view may still be opening
        expect(await page.evaluate(() => {
            const [left, record] = ['.timeshift-clock-btn', '.timeshift-record'].map(q => document.querySelector(q).getBoundingClientRect());
            return left.right <= record.left && Math.abs((left.top + left.bottom) - (record.top + record.bottom)) < 4;
        })).toBe(true);

        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(clock).toHaveText(/^\d\d:\d\d:\d\d\.\d\d$/);
        // In the top left corner of the picture; the camera name is not under it
        await expect.poll(() => page.evaluate((i) => {
            const media = document.getElementById(`video-${i}`);
            const [layer, box, name] = ['.timeshift', '.timeshift-clock', '.timeshift-title'].map(q => document.querySelector(q).getBoundingClientRect());
            const [w, h] = [media.videoWidth || media.naturalWidth || 16, media.videoHeight || media.naturalHeight || 9];
            const scale = Math.min(layer.width / w, layer.height / h);
            return {
                left: Math.abs(box.left - layer.left - (layer.width - w * scale) / 2) < 1.5,
                top: Math.abs(box.top - layer.top - (layer.height - h * scale) / 2) < 1.5,
                free: name.top >= box.bottom || name.bottom <= box.top
            };
        }, id)).toEqual({ left: true, top: true, free: true });
        const first = await clock.textContent();
        await expect.poll(() => clock.textContent()).not.toBe(first); // it runs
        expect(await page.evaluate((i) => window.sportsDashcamApp.videoRecorders.get(i).clock, id)).toBe(true);
        // Rewound: the recorded picture has its own
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.seekTo(Date.now() - 29800));
        await expect(clock).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.goLive());
        await expect(clock).toBeVisible();

        // Turned by 90°: it stays inside the picture
        await page.evaluate((i) => {
            window.sportsDashcamApp.cameraManager.updateCamera(i, { rotation: 90 });
            window.sportsDashcamApp.cameraController.applyRotation(i, 90);
            window.sportsDashcamApp.cameraController.timeshift.placeClock();
        }, id);
        const layer = await page.locator('.timeshift').boundingBox();
        expect((await clock.boundingBox()).x).toBeGreaterThan(layer.x + layer.width * 0.2);

        // Next time: still on. Then off
        await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen({ keepPage: true }));
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.enterVideoFullscreen(i), id);
        await expect(clock).toBeVisible();
        await button.click();
        await expect(clock).toBeHidden();

        // A recording that takes the camera's own stream cannot change: it says so
        const toasts = await page.evaluate((i) => {
            const app = window.sportsDashcamApp;
            const recorder = { isRecording: true, draws: false };
            const before = app.videoRecorders.get(i);
            app.videoRecorders.set(i, recorder);
            const texts = [];
            app.showToast = (text) => texts.push(text);
            const p = app.cameraController.timeshift;
            p.setTimeOfDay(true);
            p.setTimeOfDay(false);
            app.videoRecorders.delete(i); // no recorder yet: only kept
            p.setTimeOfDay(true);
            p.setTimeOfDay(false);
            app.videoRecorders.set(i, before);
            delete app.showToast;
            return [...texts, recorder.clock];
        }, id);
        expect(toasts).toEqual(['The recording goes on without the clock. The next one has it.', 'The recording goes on with the clock. The next one has none.', false]);
    });

    test('the clock is in the recording: video and MJPEG', async ({ page }) => {
        const result = await page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            const canvas = document.createElement('canvas');
            canvas.width = 640; canvas.height = 360;
            const ctx = canvas.getContext('2d');
            const draw = setInterval(() => { ctx.fillStyle = '#00c000'; ctx.fillRect(0, 0, 640, 360); }, 30);
            const video = document.createElement('video');
            video.muted = true;
            video.srcObject = canvas.captureStream(30);
            await video.play();
            // Not green at the clock's place: its dark box or white text
            const covered = (context) => {
                const [r, g] = context.getImageData(1, 1, 1, 1).data;
                return g < 130 || r > 100;
            };
            const rec = new VideoRecorder(video, i, app.settings, app.cacheManager, video.srcObject);
            rec.clock = true;
            const before = rec.draws;
            await rec.start();
            await new Promise(r => setTimeout(r, 300));
            const on = [rec.draws, rec.needsElement, covered(rec.rotationCanvas.getContext('2d'))];
            rec.clock = false;
            await new Promise(r => setTimeout(r, 300));
            const off = covered(rec.rotationCanvas.getContext('2d'));
            rec.stop();
            await rec.stopped;
            clearInterval(draw);

            const img = new Image();
            img.src = canvas.toDataURL();
            await img.decode();
            const mjpeg = new MjpegRecorder(img, i, app.settings, app.cacheManager);
            mjpeg.clock = true;
            await mjpeg._captureFrame();
            return { before, on, off, mjpeg: [mjpeg.draws, covered(mjpeg.captureCanvas.getContext('2d'))] };
        }, id);
        expect(result).toEqual({ before: false, on: [true, true, true], off: false, mjpeg: [true, true] });
    });

    test('a phone camera with the clock: drawn here, not the frames of the phone', async ({ page }) => {
        const result = await page.evaluate((i) => {
            const app = window.sportsDashcamApp;
            const rec = new TapRecorder(document.createElement('video'), i, app.settings, app.cacheManager, new MediaStream(), {});
            const list = [[rec.canTap, rec.needsElement]];
            rec.clock = true;
            list.push([rec.canTap, rec.needsElement]);
            // Switched off while it records the drawn picture: it still needs the element
            rec.rotationCanvas = document.createElement('canvas');
            rec.clock = false;
            list.push([rec.canTap, rec.needsElement]);
            return list;
        }, id);
        expect(result).toEqual([[true, false], [false, false], [true, true]]);
    });

    test('while the player shows its own picture, a live stream behind it pauses', async ({ page }) => {
        await addFrames(page, [6000, 5000, 4000, 3000]);
        await recordingSince(page, 6500);
        await enter(page);
        // A live stream like a phone camera's, in place of the picture
        await page.evaluate(async (i) => {
            const old = document.getElementById(`video-${i}`);
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => { ctx.fillStyle = `hsl(${n++ * 20}, 80%, 50%)`; ctx.fillRect(0, 0, 300, 150); }, 50);
            const live = document.createElement('video');
            live.muted = true;
            live.srcObject = canvas.captureStream(10);
            old.replaceWith(live);
            live.id = `video-${i}`;
            await live.play();
            window.__live = live;
        }, id);
        const paused = () => page.evaluate(() => window.__live.paused);
        const seek = (ago) => page.evaluate((a) => window.sportsDashcamApp.cameraController.timeshift.seekTo(Date.now() - a), ago);

        await seek(5500);
        expect(await paused()).toBe(true);
        await seek(4500); // again: stays paused
        expect(await paused()).toBe(true);
        await page.locator('.timeshift-live').click();
        await expect.poll(paused).toBe(false);

        // The recording takes its picture from it: it keeps playing
        await page.evaluate((i) => {
            const app = window.sportsDashcamApp;
            window.__recorder = app.videoRecorders.get(i);
            app.videoRecorders.set(i, { isRecording: true, needsElement: true, stop() {}, flush() {} });
        }, id);
        await seek(5500);
        expect(await paused()).toBe(false);
        await page.locator('.timeshift-live').click();

        // Paused by someone else: left as it is; leaving the fullscreen plays a paused one again
        await page.evaluate((i) => {
            window.sportsDashcamApp.videoRecorders.set(i, window.__recorder);
            window.__live.pause();
        }, id);
        await seek(5500);
        await page.locator('.timeshift-live').click();
        expect(await paused()).toBe(true);
        await page.evaluate(() => window.__live.play());
        await seek(5500);
        expect(await paused()).toBe(true);
        await page.locator(`#fullscreen-${id}`).click();
        await expect.poll(paused).toBe(false);
    });

    test('the recorder needs the video element without its own stream, or when turned', async ({ page }) => {
        const needs = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const video = document.createElement('video');
            const own = document.createElement('canvas').captureStream();
            const plain = new VideoRecorder(video, 'a', app.settings, app.cacheManager);
            const phone = new VideoRecorder(video, 'b', app.settings, app.cacheManager, own);
            const turned = new VideoRecorder(video, 'c', app.settings, app.cacheManager, own);
            turned.rotationCanvas = document.createElement('canvas');
            return [plain.needsElement, phone.needsElement, turned.needsElement];
        });
        expect(needs).toEqual([true, false, true]);
    });

    test('a new codec while recording: the video is saved, a new one starts', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test stream');
        await page.locator('#startRecordingBtn').click();
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.videoRecorders.get(i).isRecording, id)).toBe(true);
        const start = await page.evaluate((i) => window.sportsDashcamApp.recordingStartTimes.get(i), id);
        await page.waitForTimeout(1100);
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#editCameraCodec').evaluate((el) => { el.value = 'vp8'; });
        await page.locator('#saveCameraSettings').click();
        expect(await page.evaluate((i) => window.sportsDashcamApp.cameraManager.getCamera(i).codec, id)).toBe('vp8');
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.recordingStartTimes.get(i), id)).toBeGreaterThan(start);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().filter(v => v.type !== 'in-progress').length)).toBe(1);
        await page.locator('#startRecordingBtn').click();
    });

    test('fullscreen draws only the video box: the rest of the app and hidden controls are not drawn', async ({ page }) => {
        await page.evaluate(() => { TimeshiftPlayer.HIDE_AFTER = 300; });
        await expect(page.locator('.app-header')).toBeVisible();
        await enter(page);
        // The rest of the app: hidden, not only covered
        const hidden = await page.evaluate((i) => ({
            header: getComputedStyle(document.querySelector('.app-header')).visibility,
            card: getComputedStyle(document.getElementById(`camera-${i}`)).visibility,
            box: getComputedStyle(document.getElementById(`video-container-${i}`)).visibility,
            video: getComputedStyle(document.getElementById(`video-${i}`)).visibility
        }), id);
        expect(hidden).toEqual({ header: 'hidden', card: 'hidden', box: 'visible', video: 'visible' });
        await expect(page.locator('.timeshift-bar')).toBeVisible();

        // Controls hide: not drawn at all once faded out
        const container = page.locator(`#video-container-${id}`);
        await expect(container).toHaveClass(/timeshift-controls-hidden/);
        await expect(page.locator('.timeshift-bar')).toBeHidden();
        await expect(page.locator('.timeshift-record')).toBeHidden();
        await expect(page.locator(`#fullscreen-${id}`)).toBeHidden();
        // The camera name stays
        await expect(page.locator('.timeshift-title')).toBeVisible();

        // Leave: the app is drawn again
        await page.locator('.timeshift-taps').click();
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator('.app-header')).toBeVisible();
        await expect(page.locator(`#fullscreen-${id}`)).toBeVisible();
    });

    test('Settings → Debug shows the measure boxes in live fullscreen; kept after a reload', async ({ page }) => {
        // Off by default
        await enter(page);
        await expect(page.locator('.live-stats')).toHaveCount(0);
        await page.locator(`#fullscreen-${id}`).click();

        const setDebug = async (on) => {
            await page.locator('#settingsBtn').click();
            await page.locator('#developerSettingsTab').click();
            const box = page.locator('#debugMode');
            await expect(box).toBeVisible();
            expect(await box.isChecked()).toBe(!on);
            await box.setChecked(on);
            await page.locator('#saveSettings').click();
        };
        await setDebug(true);
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_settings')).debug)).toBe(true);
        await enter(page);
        await expect(page.locator(`#video-container-${id} .live-stats-video`)).toBeVisible();
        await expect(page.locator(`#video-container-${id} .live-stats-device`)).toBeVisible();
        await page.locator('.timeshift-taps').click(); // controls back
        await page.locator(`#fullscreen-${id}`).click();
        await expect(page.locator('.live-stats')).toHaveCount(0);

        // Kept after a reload
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.debug)).toBe(true);

        // Off again
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
        await setDebug(false);
        await enter(page);
        await expect(page.locator('.live-stats')).toHaveCount(0);
    });

    test('Keep screen at 60 Hz: a tiny moving dot in live fullscreen, only when on', async ({ page }) => {
        // Without page fullscreen: its late exit event would close the next view
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.enterVideoFullscreen(i), id);
        await expect(page.locator('.timeshift-bar')).toBeVisible();
        await expect(page.locator('.screen-keeper')).toHaveCount(0);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen());

        await page.evaluate(() => { window.sportsDashcamApp.settings.keepScreenFast = true; });
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.enterVideoFullscreen(i), id);
        const dot = page.locator(`#video-container-${id} .screen-keeper`);
        await expect(dot).toHaveCount(1);
        expect(await page.evaluate(() => getComputedStyle(document.querySelector('.screen-keeper')).animationName)).toBe('screen-keeper');
        await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen());
        await expect(page.locator('.screen-keeper')).toHaveCount(0);
    });

    test('live without a recording: the bar over the video is not drawn again', async ({ page }) => {
        await page.evaluate(() => { TimeshiftPlayer.HIDE_AFTER = 60000; });
        await enter(page);
        // Count all changes in the player layer for a second (4 ticks)
        const changes = await page.evaluate(async () => {
            const layer = document.querySelector('.timeshift');
            let count = 0;
            const observer = new MutationObserver(list => { count += list.length; });
            observer.observe(layer, { subtree: true, childList: true, characterData: true, attributes: true });
            await new Promise(r => setTimeout(r, 1100));
            observer.disconnect();
            return count;
        });
        expect(changes).toBe(0);
        const bar = page.locator('.timeshift-progress');
        await expect(bar).toBeDisabled();
        expect(await bar.evaluate(el => [el.min, el.max, el.value])).toEqual(['0', '1', '1']); // at the end
    });

    test('live: the progress bar is always at its end', async ({ page }) => {
        await recordingSince(page, 5030);
        await enter(page);
        const gaps = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const list = [];
            for (let i = 0; i < 10; i++) {
                p.render();
                list.push(Number(p.progress.max) - Number(p.progress.value));
                await new Promise(r => setTimeout(r, 37)); // not a full step of 100 ms
            }
            return list;
        });
        expect(gaps).toEqual(Array(10).fill(0));
    });

    test('the pin keeps the controls; kept for the next time', async ({ page }) => {
        await enter(page);
        const container = page.locator(`#video-container-${id}`);
        const pin = page.locator('.timeshift-pin');
        // At the left, below the progress bar
        await expect(page.locator('.timeshift-bar .fsc-left > *').first()).toHaveClass(/timeshift-pin/);
        await page.evaluate(() => { TimeshiftPlayer.HIDE_AFTER = 300; });
        await pin.click();
        await expect(pin).toHaveClass(/active/);
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_timeshiftPinned'))).toBe('1');
        await page.waitForTimeout(600);
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);
        // A tap does not hide them either
        await tap(page, 'left', 1);
        await page.waitForTimeout(600);
        await expect(container).not.toHaveClass(/timeshift-controls-hidden/);

        // Next time: still pinned
        await page.locator(`#fullscreen-${id}`).click();
        await enter(page);
        await expect(pin).toHaveClass(/active/);
        // Unpinned: they hide again
        await pin.click();
        await expect(pin).not.toHaveClass(/active/);
        await expect(container).toHaveClass(/timeshift-controls-hidden/);

        // Storage broken: no error, not pinned
        const broken = await page.evaluate(() => {
            const get = Storage.prototype.getItem;
            const set = Storage.prototype.setItem;
            Storage.prototype.getItem = () => { throw new Error('no'); };
            Storage.prototype.setItem = () => { throw new Error('no'); };
            const stored = TimeshiftPlayer.storedPin();
            window.sportsDashcamApp.cameraController.timeshift.setPinned(true);
            Storage.prototype.getItem = get;
            Storage.prototype.setItem = set;
            return stored;
        });
        expect(broken).toBe(false);
    });

    test('Record in fullscreen: persistent storage is asked only after it (Firefox: its prompt ends fullscreen)', async ({ page }) => {
        await page.evaluate(() => {
            window.persistCalls = 0;
            window.sportsDashcamApp.cacheManager.persist = async () => { window.persistCalls++; return true; };
            // As in fullscreen (headless browsers may not allow a real one)
            Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => document.documentElement });
        });
        await enter(page);
        await page.locator('.timeshift-record').click();
        await expect(page.locator('.timeshift-record')).toContainText('Stop');
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => window.persistCalls)).toBe(0);
        // Fullscreen ends: now it asks, once
        await page.evaluate(() => {
            delete document.fullscreenElement;
            document.dispatchEvent(new Event('fullscreenchange'));
            document.dispatchEvent(new Event('fullscreenchange'));
        });
        await expect.poll(() => page.evaluate(() => window.persistCalls)).toBe(1);
        await page.locator('#startRecordingBtn').click();
    });

    test('top left: name and recording; top right: Record like the top bar', async ({ page, browserName }) => {
        await enter(page);
        const title = page.locator('.timeshift-title');
        const record = page.locator('.timeshift-record');
        await expect(title.locator('.timeshift-name')).toHaveText('Cam');
        await expect(title.locator('.timeshift-rec-text')).toBeHidden();
        await expect(record).toContainText('Record');
        await expect(record).toBeEnabled();

        // Record from the fullscreen: this camera records, the button says Stop
        await record.click();
        await expect(title.locator('.timeshift-rec-text')).toBeVisible();
        await expect(page.locator(`#recording-indicator-${id}`)).toBeHidden(); // the card's own dot: not twice
        await expect(record).toContainText('Stop');
        await expect(record).toHaveClass(/recording/);
        // Tag buttons at the top, while recording; a tag stays on the live picture
        const tags = page.locator('.timeshift-tag');
        await expect(tags).toHaveText(['A', 'B', 'C', 'D']);
        await tags.nth(1).click();
        await expect(page.locator('.timeshift-flash')).toHaveText('Tagged B');
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags().map(t => t.label))).toEqual(['B']);
        await expect(page.locator('#tagsTabContent')).toBeHidden();
        await expect(page.locator(`#video-container-${id}`)).toHaveClass(/camera-fullscreen/);
        await expect(page.locator(`#video-container-${id} .timeshift-tags`)).toBeVisible();

        // Rewound: a tag is for the moment shown, not the live one. Its marker
        // on the bar jumps to the start of the tag. Firefox records too few
        // frames of the test stream: not there.
        if (browserName !== 'firefox') {
            await page.waitForTimeout(3000); // some recording to go back in
            // Rewound 2.5 s (the player is paused there); tap C at once
            const at = await page.evaluate(() => {
                const player = window.sportsDashcamApp.cameraController.timeshift;
                player.position = Date.now() - 2500;
                player.playing = false;
                const position = player.position;
                player.tagsEl.querySelectorAll('.timeshift-tag')[2].click();
                return position;
            });
            await expect(page.locator('.timeshift-flash')).toHaveText(/^Tagged C at −0:0[2-3]$/);
            await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags().find(t => t.label === 'C')?.tagTimestamp)).toBe(at);
            // Its clip is made at once: the time after the tag is recorded already
            await expect.poll(() => page.evaluate(async () => {
                const tag = window.sportsDashcamApp.tagManager.getAllTags().find(t => t.label === 'C');
                return Boolean(await window.sportsDashcamApp.cacheManager.getClip(tag.clipId));
            }), { timeout: 3000 }).toBe(true);
            await page.evaluate(() => { window.sportsDashcamApp.cameraController.timeshift.position = null; });

            // A marker on the bar for each tag; a tap jumps to the start of the tag
            const markers = page.locator('.timeshift-marker');
            await expect(markers).toHaveCount(2);
            // The same mark as in the full video player: a round badge with the letter
            await expect(markers.filter({ hasText: 'C' })).toHaveClass(/player-tag-marker/);
            const jump = await page.evaluate(() => {
                const player = window.sportsDashcamApp.cameraController.timeshift;
                const tag = window.sportsDashcamApp.tagManager.getAllTags().find(t => t.label === 'C');
                const calls = [];
                player.seekTo = (time) => calls.push(time);
                player.markersEl.querySelector(`[data-time="${tag.tagTimestamp}"]`).click();
                delete player.seekTo;
                return { calls, start: tag.tagTimestamp - tag.preTagDuration * 1000 };
            });
            expect(jump.calls).toEqual([jump.start]);
            await expect(page.locator('.timeshift-flash')).toHaveText('Tag C');
        }

        // A long press on a tag: its details first (shown in the fullscreen), then the tag
        await page.evaluate(() => { window.sportsDashcamApp.cameraController.timeshift.position = null; });
        await tags.nth(3).dispatchEvent('contextmenu');
        await expect(page.locator('#tagDetailsDialog')).toHaveClass(/active/);
        await page.locator('#tagDetailsBody [data-type="goal"]').click();
        await page.locator('#tagDetailsOk').click();
        await expect(page.locator('.timeshift-flash')).toHaveText('Tagged D');
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags().find(t => t.label === 'D')?.details?.typeId)).toBe('goal');

        // The toast after a tag has a button: open the tag in the Editor
        await expect(page.locator('#toastAction')).toHaveText('Open in QuickDraw (Fullscreen)');

        await record.click();
        await expect(record).toContainText('Record');
        await expect(title.locator('.timeshift-rec-text')).toBeHidden();
        await expect(page.locator(`#video-container-${id} .timeshift-tags`)).toBeHidden();

        // Hidden with the controls; the name stays
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.toggleControls());
        await expect(record).toHaveCSS('opacity', '0');
        await expect(title).toHaveCSS('opacity', '1');
    });

    test('a tag right after the start: the length of the video there is, not 10 + 2 s', async ({ page }) => {
        await page.locator('#startRecordingBtn').click();
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.videoRecorders.get(i).isRecording, id)).toBe(true);
        await page.waitForTimeout(1000);
        await page.evaluate(() => window.sportsDashcamApp.recordingController.tagAllRecordingCameras('A'));
        const tag = await page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags()[0]);
        expect(tag.preTagDuration).toBeGreaterThanOrEqual(0.5);
        expect(tag.preTagDuration).toBeLessThan(2.5);
        expect(Math.abs(tag.duration - (tag.preTagDuration + 2))).toBeLessThan(0.2); // both rounded, a frame apart
        await page.locator('#startRecordingBtn').click();
    });

    test('MJPEG: a gap or a newer seek', async ({ page }) => {
        // Frames 100 s ago and 10 s ago, nothing in between
        const t0 = await addFrames(page, [100000, 10000]);
        await recordingSince(page, 100500);
        await enter(page);

        // In the gap: no frames, so live
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.seekTo(Date.now() - 55000));
        expect((await player(page)).live).toBe(true);

        // Two seeks at once: the newer one wins. At the frames' own times: a slow
        // machine may take more than 1 s, and then "10 s ago" is past the frame.
        // Counted from t0, not from now: the time since t0 differs on each machine.
        await page.evaluate((t0) => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const first = p.seekTo(t0 - 100000);
            return Promise.all([first, p.seekTo(t0 - 10000)]);
        }, t0);
        const state = await player(page);
        expect(state.position).toBeGreaterThan(t0 - 50000);

        // Just after the last frame (pause while live): its frame is shown
        await page.evaluate((t0) => window.sportsDashcamApp.cameraController.timeshift.seekTo(t0 - 9500), t0);
        const shown = await player(page);
        expect(shown.live).toBe(false);
        // At the frame (it may play on a little), not at the wanted time
        expect(shown.position).toBeGreaterThanOrEqual(t0 - 10000);
        expect(shown.position).toBeLessThan(t0 - 9500);

        // Playing on past the last frame (10 s ago): live
        await page.evaluate((t0) => window.sportsDashcamApp.cameraController.timeshift.seekTo(t0 - 11000), t0);
        expect((await player(page)).live).toBe(false);
        await expect.poll(async () => (await player(page)).live, { timeout: 8000 }).toBe(true);

        // A video time while live changes nothing
        await page.locator('.timeshift-live').click();
        await page.locator('.timeshift-video').evaluate((v) => v.dispatchEvent(new Event('timeupdate')));
        expect((await player(page)).live).toBe(true);
    });

    const video = (page, fn) => page.locator('.timeshift-video').evaluate(fn);

    test('a drag: only a little is loaded; another place goes into the same stream', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox plays one file instead (see VideoRecorder.canStream)');
        await recordingSince(page, 500);
        await recordWebm(page, 4000);
        await enter(page);
        const result = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            p.playing = false;
            const range = document.querySelector('.timeshift-progress');
            const drag = (time) => {
                range.value = String(time);
                range.dispatchEvent(new Event('input'));
                return p.seeking;
            };
            await drag(p.oldest + 300);
            const src = p.video.src;
            const first = p.loaded - p.oldest; // 1.5 s ahead, not 20 s
            await drag(p.oldest + 3600); // after what is loaded
            range.dispatchEvent(new Event('change'));
            return { kind: p.kind, same: p.video.src === src, first, at: p.position - p.oldest, scrubbing: p.scrubbing };
        });
        expect(result.kind).toBe('stream');
        expect(result.same).toBe(true);
        expect(result.first).toBeLessThan(3000);
        expect(result.at).toBeCloseTo(3600, -2);
        expect(result.scrubbing).toBe(false);
        await expect.poll(() => video(page, v => v.readyState)).toBeGreaterThanOrEqual(2);
    });

    test('jumping between tag dots: backward jump keeps its buffer and does not load everything in between', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox plays one file instead (see VideoRecorder.canStream)');
        await page.evaluate(async (camId) => {
            const app = window.sportsDashcamApp;
            const now = Date.now();
            const oldest = now - 95000;
            app.recordingStartTimes.set(camId, oldest);
            const type = 'video/mp4;codecs=avc1.42E01E';
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const x = c.getContext('2d');
            let i = 0;
            const timer = setInterval(() => { x.fillStyle = `hsl(${i++ * 9}, 80%, 50%)`; x.fillRect(0, 0, 160, 90); }, 33);
            const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoKeyFrameIntervalDuration: 1000 });
            const raw = [];
            rec.ondataavailable = e => raw.push(e.data);
            rec.start(1000);
            await new Promise(r => setTimeout(r, 3200));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            clearInterval(timer);
            // 90 s of streamable MP4 pieces with 3 tag dots far apart
            const joined = await Mp4Frag.join(Array(30).fill(new Blob(raw, { type })), type);
            const parsed = await Mp4Frag.read(joined);
            const header = new Blob([parsed.header], { type });
            for (const p of parsed.pieces) {
                await app.cacheManager.storeRecordingChunk(camId, new Blob([p.moof, p.mdat], { type }), Math.round(oldest + p.start), 'video-piece', {
                    stream: 's1', t0: oldest, mimeType: type, key: p.key, end: Math.round(oldest + p.end),
                    header: p.key ? header : undefined
                });
            }
            for (const [label, sec] of [['A', 15], ['B', 50], ['C', 80]]) {
                app.tagManager.addTag(camId, 'Cam', {
                    filename: `t_${label}`, clipId: `c_${label}`, label, preTagDuration: 2, tagTimestamp: oldest + sec * 1000
                });
            }
        }, id);
        await enter(page);
        const result = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            p.render();
            const byLabel = Object.fromEntries([...document.querySelectorAll('.timeshift-markers .player-tag-marker')].map(m => [m.textContent, m]));
            let appends = 0;
            const orig = p.appendData.bind(p);
            p.appendData = (...args) => {
                appends++;
                // Mid-restream tick / timeupdate must not overwrite position or load everything in between
                if (p.restreaming) { p.onVideoTime(); p.tick(); }
                return orig(...args);
            };

            // Jump to the late tag C (start ~78 s)
            byLabel.C.click();
            await p.seeking;
            await new Promise(r => setTimeout(r, 350));

            // Jump back > 40 s to early tag A (start ~13 s)
            appends = 0;
            byLabel.A.click();
            await p.seeking;
            const afterA = {
                ct: p.video.currentTime,
                inBuf: p.inBuffer(p.video.currentTime),
                appendsBeforeSeek: appends
            };
            await new Promise(r => setTimeout(r, 400));
            const settledA = {
                ct: p.video.currentTime,
                bufEnd: p.video.buffered.length ? p.video.buffered.end(p.video.buffered.length - 1) : 0
            };

            // Rapid jump to B while tail may still be appending: cancels old tail, lands at B (~48 s)
            byLabel.C.click();
            byLabel.B.click();
            await p.seeking;
            const afterB = { ct: p.video.currentTime, inBuf: p.inBuffer(p.video.currentTime) };
            return { afterA, settledA, afterB };
        });
        expect(result.afterA.ct).toBeCloseTo(13, 0);
        expect(result.afterA.inBuf).toBe(true);
        expect(result.afterA.appendsBeforeSeek).toBeLessThanOrEqual(8); // first fragment(s) before seek, not all 20 s
        expect(result.settledA.ct).toBeLessThan(16); // stays at tag A, does not skip 20 s ahead
        expect(result.settledA.bufEnd).toBeLessThan(45); // did not load all the way to tag C (80 s+)
        expect(result.afterB.ct).toBeCloseTo(48, 0);
        expect(result.afterB.inBuf).toBe(true);
    });

    test('WebM: streams the recording, then live', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox plays one file instead (see VideoRecorder.canStream)');
        await recordingSince(page, 500);
        await recordWebm(page, 4000);
        await enter(page);

        // Paused: the video stands still
        await page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            p.playing = false;
            return p.seekTo(p.oldest);
        });
        await expect(page.locator('.timeshift-video')).toBeVisible();
        expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.kind)).toBe('stream');
        expect(await video(page, v => v.autoplay)).toBe(false);
        expect(await video(page, v => v.src)).toMatch(/^blob:/);

        // Play: it plays, the position moves
        const before = (await player(page)).position;
        await page.locator('.timeshift-play').click();
        await expect.poll(async () => (await player(page)).position).toBeGreaterThan(before + 300);
        // Pause while playing back, and play on
        await page.locator('.timeshift-play').click();
        expect(await video(page, v => v.paused)).toBe(true);
        await page.locator('.timeshift-play').click();
        await expect.poll(() => video(page, v => v.paused)).toBe(false);

        // A seek inside what is loaded: no new load
        const jumped = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const session = p.session;
            await p.seekTo(p.oldest + 1500);
            return { same: p.session === session, position: p.position - p.oldest };
        });
        expect(jumped).toEqual({ same: true, position: 1500 });
        // Not loaded: no jump
        expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.inBuffer(-5))).toBe(false);
        // Before the first frame: on to it (Firefox would wait there)
        expect(await page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const real = p.video;
            const fake = { currentTime: 0, buffered: { length: 1, start: () => 2, end: () => 5 } };
            p.video = fake;
            p.skipGap();
            p.video = real;
            return fake.currentTime;
        })).toBe(2);

        // At the end of the recording: live
        await expect.poll(async () => (await player(page)).live, { timeout: 10000 }).toBe(true);
        await expect(page.locator('.timeshift-video')).toBeHidden();
        expect(await video(page, v => v.getAttribute('src'))).toBe(null);

        // A newer seek while loading: the old one is dropped
        const dropped = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const cache = window.sportsDashcamApp.cacheManager;
            const read = cache.getRecordingChunks;
            cache.getRecordingChunks = async (...args) => { p.goLive(); return read.apply(cache, args); };
            await p.seekTo(p.oldest + 1000);
            cache.getRecordingChunks = read;
            return { live: p.live, kind: p.kind };
        });
        expect(dropped).toEqual({ live: true, kind: null });
    });

    test('WebM: loads more while it plays, frees what was played, jumps over a gap', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox plays one file instead (see VideoRecorder.canStream)');
        await recordingSince(page, 500);
        // Two recordings with 1.5 s between them
        await recordWebm(page, 6000, 1500);
        await enter(page);
        await page.evaluate(() => {
            TimeshiftPlayer.AHEAD = 2000;
            TimeshiftPlayer.KEEP = 1000;
            TimeshiftPlayer.FREE_STEP = 0;
            window.__freed = 0;
            const remove = SourceBuffer.prototype.remove;
            SourceBuffer.prototype.remove = function (...args) { window.__freed++; return remove.apply(this, args); };
            const p = window.sportsDashcamApp.cameraController.timeshift;
            p.video.playbackRate = 2;
            p.video.defaultPlaybackRate = 2;
            return p.seekTo(p.oldest);
        });
        // The second recording: loaded later, after the gap, and played
        const second = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const pieces = await window.sportsDashcamApp.cacheManager.getRecordingChunks(p.cameraId, 0, Date.now());
            const last = pieces[pieces.length - 1];
            return { stream: last.stream, start: pieces.find(x => x.stream === last.stream).timestamp };
        });
        // Slow CI machines (Firefox): give it time
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.stream), { timeout: 20000 }).toBe(second.stream);
        await expect.poll(async () => (await player(page)).position ?? Infinity, { timeout: 20000 }).toBeGreaterThan(second.start);
        // Played parts are freed, up to a key frame (Firefox makes them rarely: only at a recording start)
        await expect.poll(() => page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            if (p.kind === 'stream') await p.trim(p.session);
            return window.__freed;
        }), { timeout: 10000 }).toBeGreaterThan(0);
        await expect.poll(async () => (await player(page)).live, { timeout: 15000 }).toBe(true);
    });

    test('WebM without MediaSource: plays one file, loads it again with newer pieces', async ({ page }) => {
        await recordingSince(page, 500);
        await recordWebm(page, 3000);
        await enter(page);
        const state = await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            VideoRecorder.canStream = () => false;
            await p.seekTo(p.oldest + 500);
            // Stays at its start until the test calls the end
            p.video.autoplay = false;
            p.video.pause();
            return { kind: p.kind, base: p.base - p.oldest, loaded: p.loaded };
        });
        expect(state.kind).toBe('file');
        await expect(page.locator('.timeshift-video')).toBeVisible();

        // Newer pieces came: the file is made again with them
        await page.evaluate(async () => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            const cache = window.sportsDashcamApp.cacheManager;
            const pieces = await cache.getRecordingChunks(p.cameraId, 0, Date.now());
            p.loaded = pieces[pieces.length - 2].timestamp; // one newer piece
            window.__session = p.session;
            p.playing = false; // the new file waits, so it cannot end before the check
            await p.onFileEnd();
        });
        // The new file is made in a worker: wait for it
        await expect.poll(() => page.evaluate(() => {
            const p = window.sportsDashcamApp.cameraController.timeshift;
            return { kind: p.kind, newSession: p.session !== window.__session };
        })).toEqual({ kind: 'file', newSession: true });
        // Play: at its end it goes live
        await page.locator('.timeshift-play').click();
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.onVideoTime());
        // At the end: live
        await expect.poll(async () => (await player(page)).live, { timeout: 10000 }).toBe(true);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.onFileEnd());
        expect((await player(page)).live).toBe(true);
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

test.describe('Open a new tag in the Editor from the toast', () => {
    test('the Editor opens the tag; closing it goes back to the camera fullscreen at the tag start', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test stream');
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.postTagDuration = 0; // the clip is cut at once
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.toggleVideoFullscreen(i), id);
        await page.locator('.timeshift-record').click();
        await page.waitForTimeout(2500);
        await page.locator('.timeshift-tag').first().click();

        const action = page.locator('#toastAction');
        await expect(action).toHaveText('Open in QuickDraw (Fullscreen)');
        await action.click();
        await expect(page.locator('#editorTabContent')).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.item?.clipId)).toMatch(/^clip_/);
        expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.videoFullscreenId)).toBe(null);

        // Close the Editor's fullscreen: back in the camera fullscreen, at the tag's start
        const back = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.getAllTags()[0];
            const done = new Promise(resolve => document.addEventListener('fullscreenchange', resolve, { once: true }));
            if (document.fullscreenElement) await document.exitFullscreen();
            else app.editorUI.updateFullscreenButton(); // no real fullscreen here: same path
            await done.catch(() => {});
            await new Promise(r => setTimeout(r, 300));
            const player = app.cameraController.timeshift;
            return { camera: app.cameraController.videoFullscreenId, position: player && player.position, start: tag.tagTimestamp - tag.preTagDuration * 1000 };
        });
        expect(back.camera).toBe(id);
        expect(Math.abs(back.position - back.start)).toBeLessThan(1500);
        await page.locator('.timeshift-record').click();
    });
});
