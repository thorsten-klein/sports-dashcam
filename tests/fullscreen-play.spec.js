const { test, expect } = require('./test-config');

// Play button on a tag: plays the video once in fullscreen, then closes. No dialog.

test.describe('Play a tag in fullscreen', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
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

    for (const [kind, element] of [['mjpeg', 'mjpegPlayerContainer'], ['webm', 'videoPlayer']]) {
        test(`${kind}: plays once in fullscreen with the player controls, then closes; no dialog`, async ({ page }) => {
            await addTag(page, kind);
            await page.locator('#tagsTab').click();
            const button = page.locator('#tagsList .tag-item .tag-play-fullscreen');
            await expect(button).toBeVisible();

            // Bottom right of the item
            const item = await page.locator('#tagsList .tag-item').boundingBox();
            const box = await button.boundingBox();
            expect(box.x + box.width).toBeGreaterThan(item.x + item.width - 20);
            expect(box.y + box.height).toBeGreaterThan(item.y + item.height - 20);

            await button.click();
            // The player's video is fullscreen; the dialog itself is not seen
            await expect.poll(() => fullscreenId(page)).toBe(element);
            expect(await hiddenDialog(page)).toBe(true);
            if (kind === 'webm') expect(await page.locator('#videoPlayer').getAttribute('controls')).not.toBeNull();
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

    for (const [kind, element] of [['mjpeg', 'mjpegPlayerContainer'], ['webm', 'videoPlayer']]) {
        test(`${kind}: app in fullscreen: the player's exit button keeps the app fullscreen`, async ({ page }) => {
            await addTag(page, kind);
            await page.locator('#tagsTab').click();
            await appFullscreen(page);
            await page.locator('.tag-play-fullscreen').click();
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
            await page.locator('.tag-play-fullscreen').click();
            await expect.poll(() => fullscreenId(page)).toBe(element);
            await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/, { timeout: 5000 });
            expect(await isAppFullscreen(page)).toBe(true);
        });
    }

    test('app in fullscreen: the browser leaves all fullscreen (Back): the app goes fullscreen again', async ({ page }) => {
        await addTag(page, 'webm');
        await page.locator('#tagsTab').click();
        await appFullscreen(page);
        await page.locator('.tag-play-fullscreen').click();
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayer');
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
        await page.locator('.tag-play-fullscreen').click();
        await expect.poll(() => fullscreenId(page)).toBe('mjpegPlayerContainer');
        await page.locator('#mjpegPlayer').click();
        await expect(page.locator('#mjpegPlayPause')).toHaveAttribute('title', 'Play'); // paused
        await page.waitForTimeout(1500); // paused: it does not end and close
        expect(await fullscreenId(page)).toBe('mjpegPlayerContainer');

        // Leave fullscreen (like Escape): the dialog closes, it never shows
        await page.evaluate(() => document.exitFullscreen());
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
    });

    test('the Editor button left of it opens the tag in the Editor, in fullscreen', async ({ page }) => {
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        const editorButton = page.locator('#tagsList .tag-item .tag-open-editor');
        // The icon of the Editor tab, in a fullscreen frame (drawn with CSS)
        await expect(editorButton.locator('.material-icons')).toHaveText('video_settings');
        expect(await editorButton.evaluate(el => getComputedStyle(el, '::before').backgroundImage)).toContain('linear-gradient');
        await expect(page.locator('#editorTab .material-icons')).toHaveText('video_settings');
        const left = await editorButton.boundingBox();
        const right = await page.locator('#tagsList .tag-item .tag-play-fullscreen').boundingBox();
        expect(left.x + left.width).toBeLessThanOrEqual(right.x);
        expect(Math.abs(left.y - right.y)).toBeLessThan(2);
        expect(left.width).toBeGreaterThanOrEqual(44); // big enough for a finger
        expect(right.width).toBeGreaterThanOrEqual(44);

        await editorButton.click();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Scene');
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorMain');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false); // not playing yet
    });

    test('a normal click on the tag still opens the player dialog', async ({ page }) => {
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item').click({ position: { x: 300, y: 20 } });
        await expect(page.locator('#videoPlayerDialog')).toHaveClass(/active/);
        await expect.poll(() => hiddenDialog(page)).toBe(false); // it fades in
        expect(await fullscreenId(page)).toBeNull();
    });
});
