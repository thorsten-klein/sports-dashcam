const { test, expect } = require('./test-config');

// A click on a tag plays it once in fullscreen, then closes. No dialog. Details: the dialog.

test.describe('Play a tag in fullscreen', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        // The player's controls stay (a slow machine could hide them before a click)
        await page.evaluate(() => { FullscreenControls.HIDE_AFTER = 60000; });
    });

    // A tag of 1 s: MJPEG frames, or a WebM without sound
    // (headless Firefox stalls videos with sound after the first one)
    const addTag = (page, kind) => page.evaluate(async (kind) => {
        const app = window.sportsDashcamApp;
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        const ctx = canvas.getContext('2d');
        let data;
        let metadata;
        if (kind === 'mjpeg') {
            data = [];
            for (let i = 0; i < 10; i++) {
                ctx.fillStyle = `hsl(${i * 30}, 80%, 50%)`;
                ctx.fillRect(0, 0, 160, 90);
                data.push(await new Promise(r => canvas.toBlob(r, 'image/jpeg')));
            }
            metadata = { type: 'mjpeg-sequence', frameCount: 10, duration: 1 };
        } else {
            let n = 0;
            const timer = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
            const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
            const chunks = [];
            recorder.ondataavailable = e => chunks.push(e.data);
            recorder.start();
            await new Promise(r => setTimeout(r, 1000));
            await new Promise(r => { recorder.onstop = r; recorder.stop(); });
            clearInterval(timer);
            data = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
            metadata = { type: 'video' };
        }
        await app.cacheManager.storeClip('clip_fs', 'cam1', data, metadata);
        const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Scene', clipId: 'clip_fs', label: 'A', isMjpeg: kind === 'mjpeg', frameCount: 10, duration: 1 });
        app.tagUI.renderTag(tag);
        app.tagUI.updateTagsEmptyState();
    }, kind);

    const hiddenDialog = (page) => page.evaluate(() => {
        const d = document.getElementById('videoPlayerDialog');
        return d.classList.contains('active') && getComputedStyle(d).opacity === '0';
    });
    const fullscreenId = (page) => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id);

    for (const [kind, element] of [['mjpeg', 'mjpegPlayerContainer'], ['webm', 'videoPlayerFullscreen']]) {
        test(`${kind}: plays once in fullscreen with the player controls, then closes; no dialog`, async ({ page }) => {
            await addTag(page, kind);
            await page.locator('#tagsTab').click();
            // A click on the item (not on its buttons)
            await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
            // The player's video is fullscreen; the dialog itself is not seen
            await expect.poll(() => fullscreenId(page)).toBe(element);
            expect(await hiddenDialog(page)).toBe(true);
            // A video: our own bar (pin, stay open), not the browser's
            if (kind === 'webm') await expect(page.locator('.fsc-bar')).toBeVisible();
            else await expect(page.locator('#mjpegPlayPause')).toHaveAttribute('title', 'Pause'); // playing

            // At the end: out of fullscreen, dialog closed
            await expect.poll(() => fullscreenId(page), { timeout: 5000 }).toBeNull();
            await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
            await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/fullscreen-only/);
        });
    }

    // The app is fullscreen already: playing a tag must not end it
    const appFullscreen = async (page) => {
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
    };
    const isAppFullscreen = (page) => page.evaluate(() => document.fullscreenElement === document.documentElement);

    for (const [kind, element] of [['mjpeg', 'mjpegPlayerContainer'], ['webm', 'videoPlayerFullscreen']]) {
        test(`${kind}: app in fullscreen: the player's exit button keeps the app fullscreen`, async ({ page }) => {
            await addTag(page, kind);
            await page.locator('#tagsTab').click();
            await appFullscreen(page);
            await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
            await expect.poll(() => fullscreenId(page)).toBe(element);
            if (kind === 'mjpeg') await page.locator('#mjpegPlayer').click(); // pause: it does not end by itself

            // The player's exit button (the video's own controls call exitFullscreen)
            if (kind === 'mjpeg') await page.locator('#mjpegFullscreenBtn').click();
            else await page.evaluate(() => document.exitFullscreen());

            await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
            await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/fullscreen-only/);
            expect(await isAppFullscreen(page)).toBe(true);
        });

        test(`${kind}: app in fullscreen: at the end the app stays fullscreen`, async ({ page }) => {
            await addTag(page, kind);
            await page.locator('#tagsTab').click();
            await appFullscreen(page);
            await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
            await expect.poll(() => fullscreenId(page)).toBe(element);
            await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/, { timeout: 5000 });
            expect(await isAppFullscreen(page)).toBe(true);
        });
    }

    test('our bar in fullscreen: pin, repeat, taps jump, a swipe moves, ✕ closes', async ({ page }) => {
        await addTag(page, 'webm');
        await page.locator('#tagsTab').click();
        await page.evaluate(() => { FullscreenControls.HIDE_AFTER = 300; FullscreenControls.TAP_WINDOW = 150; });
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
        const wrapper = page.locator('#videoPlayerFullscreen');
        const time = () => page.locator('#videoPlayer').evaluate(v => v.currentTime);
        const paused = () => page.locator('#videoPlayer').evaluate(v => v.paused);

        // The video fills the screen
        const size = await page.locator('#videoPlayer').evaluate(v => [v.offsetWidth, v.offsetHeight, innerWidth, innerHeight]);
        expect([size[0], size[1]]).toEqual([size[2], size[3]]);

        // Repeat, and pin: the bar stays while it plays. (The bar may already
        // be hidden after 300 ms on a slow machine: press Pin directly.)
        await page.locator('.fsc-pin').evaluate(button => button.click());
        await page.locator('.fsc-repeat').click();
        await expect(page.locator('.fsc-pin')).toHaveClass(/active/);
        await expect(page.locator('.fsc-repeat')).toHaveClass(/active/);
        expect(await page.evaluate(() => [localStorage.getItem('sportsDashcam_playerPinned'), localStorage.getItem('sportsDashcam_playerRepeat')])).toEqual(['1', '1']);
        // A touch on the bar keeps it (also when not pinned)
        await page.evaluate(() => {
            const c = document.querySelector('#videoPlayerFullscreen');
            c.classList.add('fsc-hidden');
            c.querySelector('.fsc-time').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        });
        await expect(wrapper).not.toHaveClass(/fsc-hidden/);

        // Past the end it plays again from the start, still in fullscreen
        expect(await page.locator('#videoPlayer').evaluate(v => v.loop)).toBe(true);
        await page.waitForTimeout(1600);
        expect(await fullscreenId(page)).toBe('videoPlayerFullscreen');
        expect(await paused()).toBe(false);
        await page.locator('.fsc-play').click();
        await expect.poll(paused).toBe(true);

        // Taps on the picture: triple left: back 15 s (to the start); single: play
        const box = await wrapper.boundingBox();
        const at = (side) => [box.x + (side === 'left' ? 40 : box.width - 40), box.y + box.height / 2];
        await page.mouse.click(...at('left'), { clickCount: 3 });
        await expect(page.locator('.fsc-flash')).toHaveText('−15 s');
        expect(await time()).toBe(0);
        await page.mouse.click(...at('right'), { clickCount: 2 });
        await expect(page.locator('.fsc-flash')).toHaveText('+5 s');
        await page.locator('#videoPlayer').evaluate(v => { v.currentTime = 0; });
        await page.mouse.click(...at('left'));
        await expect.poll(paused).toBe(false);
        // Pinned: it stays while playing
        await page.waitForTimeout(500);
        await expect(wrapper).not.toHaveClass(/fsc-hidden/);
        await page.locator('.fsc-play').click();
        await expect.poll(paused).toBe(true);

        // Swipe right over half the width: half the video forward
        await page.locator('#videoPlayer').evaluate(v => { v.currentTime = 0; });
        await page.mouse.move(box.x + 100, box.y + 100);
        await page.mouse.down();
        await page.mouse.move(box.x + 100 + box.width / 4, box.y + 100);
        await page.mouse.move(box.x + 100 + box.width / 2, box.y + 100);
        await page.mouse.up();
        await expect(page.locator('.fsc-flash')).toHaveText(/^\+\d+\.\d s$/);
        const duration = await page.locator('#videoPlayer').evaluate(v => v.duration);
        expect(await time()).toBeCloseTo(duration / 2, 0);
        // The progress bar moves it too
        await page.locator('.fsc-progress').evaluate((el) => { el.value = '0'; el.dispatchEvent(new Event('input')); });
        expect(await time()).toBe(0);

        // Unpinned: it hides by itself, while playing and while paused; a tap on a button is no gesture
        await page.locator('.fsc-pin').click();
        await expect(wrapper).toHaveClass(/fsc-hidden/);
        await page.locator('.fsc-play').click({ force: true });
        await expect(wrapper).not.toHaveClass(/fsc-hidden/);
        await expect(wrapper).toHaveClass(/fsc-hidden/);
        await page.locator('.fsc-play').evaluate(b => b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));

        // ✕ closes the player, also with repeat
        await page.mouse.click(...at('left'));
        await page.locator('.fsc-close').click();
        await expect.poll(() => fullscreenId(page)).toBeNull();
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        // Back in the normal player the browser's bar is used again, no loop
        await page.locator('#tagsList .tag-item .tag-details').click();
        await expect(page.locator('#videoPlayer')).toHaveAttribute('controls', '');
        expect(await page.locator('#videoPlayer').evaluate(v => v.loop)).toBe(false);
    });

    test('repeat: kept, also with broken storage; the MJPEG player repeats in fullscreen', async ({ page }) => {
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item .tag-details').click();
        const repeat = page.locator('#mjpegRepeatBtn');
        await expect(repeat).not.toHaveClass(/active/);
        await repeat.click();
        await expect(repeat).toHaveClass(/active/);
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_playerRepeat'))).toBe('1');
        await page.locator('#closeVideoPlayer').click();
        // In fullscreen: past the end (1 s) it plays again, the player stays
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('mjpegPlayerContainer');
        await page.waitForTimeout(1800);
        expect(await fullscreenId(page)).toBe('mjpegPlayerContainer');
        await page.locator('#mjpegFullscreenBtn').click();
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        await page.locator('#tagsList .tag-item .tag-details').click();
        await repeat.click();
        await expect(repeat).not.toHaveClass(/active/);
        const broken = await page.evaluate(() => {
            const get = Storage.prototype.getItem;
            const set = Storage.prototype.setItem;
            Storage.prototype.getItem = () => { throw new Error('no'); };
            Storage.prototype.setItem = () => { throw new Error('no'); };
            const stored = FullscreenControls.stored('x');
            FullscreenControls.store('x', true);
            Storage.prototype.getItem = get;
            Storage.prototype.setItem = set;
            return stored;
        });
        expect(broken).toBe(false);
    });

    test('top left in the fullscreen player: open the video in the Editor, or in the Editor in fullscreen', async ({ page }) => {
        await addTag(page, 'webm');
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
        await page.locator('.fsc-editor').click();
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player !== null)).toBe(true);
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        expect(await fullscreenId(page)).toBeNull();
        // The other button: the Editor in fullscreen
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
        await page.locator('.fsc-editor-full').click();
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.item && window.sportsDashcamApp.editorUI.item.clipId)).toBe('clip_fs');
        await expect.poll(() => fullscreenId(page)).toBe('editorMain');
    });

    test('a full video has the Editor and Play-in-fullscreen buttons too', async ({ page }) => {
        await addTag(page, 'webm');
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const clip = await app.cacheManager.getClip('clip_fs');
            await app.cacheManager.storeClip('fullvideo_fs', 'cam1', clip.data, { type: 'full-video', duration: 1 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fullvideo_fs', type: 'full-video', duration: 1, size: clip.data.size }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        await page.locator('#fullVideosTab').click();
        const item = page.locator('#fullVideosList .tag-item');
        await item.click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
        await page.locator('.fsc-close').click();
        await expect.poll(() => fullscreenId(page)).toBeNull();
        await page.locator('#fullVideosTab').click();
        await item.locator('.tag-open-editor').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.item && window.sportsDashcamApp.editorUI.item.clipId)).toBe('fullvideo_fs');
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        expect(await fullscreenId(page)).toBeNull();
        await page.locator('#fullVideosTab').click();
        await item.locator('.tag-open-editor-full').click();
        await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
        await page.evaluate(() => document.exitFullscreen());
        await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
        // Details opens the dialog
        await item.locator('.tag-details').click();
        await expect(page.locator('#videoPlayerDialog')).toHaveClass(/active/);
    });

    test('app in fullscreen: the browser leaves all fullscreen (Back): the app goes fullscreen again', async ({ page }) => {
        await addTag(page, 'webm');
        await page.locator('#tagsTab').click();
        await appFullscreen(page);
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
        await page.locator('#videoPlayer').evaluate(v => v.pause());
        // Back on Android (and Escape) leave all fullscreen levels at once
        await page.evaluate(() => {
            window.__requests = [];
            const request = Element.prototype.requestFullscreen;
            Element.prototype.requestFullscreen = function (options) {
                window.__requests.push(this === document.documentElement);
                Object.defineProperty(document, 'fullscreenElement', { get: () => document.documentElement, configurable: true });
                return Promise.resolve();
            };
            window.__restoreRequest = () => { Element.prototype.requestFullscreen = request; };
            Object.defineProperty(document, 'fullscreenElement', { get: () => null, configurable: true });
            document.dispatchEvent(new Event('fullscreenchange'));
        });
        // The app asks for its fullscreen again
        expect(await page.evaluate(() => window.__requests)).toEqual([true]);
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        await expect.poll(() => isAppFullscreen(page)).toBe(true);
        await page.evaluate(() => { delete document.fullscreenElement; window.__restoreRequest(); });
    });

    test('MJPEG: a click on the video pauses it, like in the player; leaving fullscreen closes', async ({ page }) => {
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect.poll(() => fullscreenId(page)).toBe('mjpegPlayerContainer');
        await page.locator('#mjpegPlayer').click();
        await expect(page.locator('#mjpegPlayPause')).toHaveAttribute('title', 'Play'); // paused
        await page.waitForTimeout(1500); // paused: it does not end and close
        expect(await fullscreenId(page)).toBe('mjpegPlayerContainer');

        // Leave fullscreen (like Escape): the dialog closes, it never shows
        await page.evaluate(() => document.exitFullscreen());
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
    });

    test('Open in Editor, bottom right: not in fullscreen; Fullscreen Editor: closing it goes back to the list', async ({ page }) => {
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        const editorButton = page.locator('#tagsList .tag-item .tag-open-editor');
        // The icon of the Editor tab, and text
        await expect(editorButton.locator('.material-icons')).toHaveText('video_settings');
        await expect(page.locator('#editorTab .material-icons')).toHaveText('video_settings');
        await expect(editorButton).toContainText('Open in Editor (Fullscreen)');
        const item = await page.locator('#tagsList .tag-item').boundingBox();
        const fullButton = page.locator('#tagsList .tag-item .tag-open-editor-full');
        const box = await fullButton.boundingBox(); // the last one
        expect(box.x + box.width).toBeGreaterThan(item.x + item.width - 20);
        expect(box.height).toBeGreaterThanOrEqual(40); // big enough for a finger

        await editorButton.click();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Scene');
        expect(await fullscreenId(page)).toBeNull();

        await page.locator('#tagsTab').click();
        await fullButton.click();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Scene');
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorMain');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false); // not playing yet
        // Closing the Editor's fullscreen: back at the tag list
        await page.locator('#editorFullscreen').click();
        await expect(page.locator('#tagsTab')).toHaveClass(/active/);
        // Fullscreen refused: no going back later
        await page.evaluate(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('no')); });
        await fullButton.click();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.returnTab)).toBe(null);
    });

    test('Details, left of the settings: opens the player dialog', async ({ page }) => {
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        const details = page.locator('#tagsList .tag-item .tag-details');
        await expect(details).toContainText('Details');
        const box = await details.boundingBox();
        const settings = await page.locator('#tagsList .tag-item .tag-settings').boundingBox();
        expect(box.x + box.width).toBeLessThanOrEqual(settings.x + 1);
        await details.click();
        await expect(page.locator('#videoPlayerDialog')).toHaveClass(/active/);
        await expect.poll(() => hiddenDialog(page)).toBe(false); // it fades in
        expect(await fullscreenId(page)).toBeNull();
    });
});
