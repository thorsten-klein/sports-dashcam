const { test, expect } = require('./test-config');

// Space plays or pauses the open video: in the player, a camera in
// fullscreen, the QuickEdit and the Studio, also while a dialog is open.

test.describe('Space: play / pause', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    // An MJPEG full video of 40 s, open in the QuickEdit or the Studio (`tab`)
    const open = (page, tab) => page.evaluate(async (tab) => {
        const app = window.sportsDashcamApp;
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        canvas.getContext('2d').fillRect(0, 0, 160, 90);
        const frame = await new Promise(r => canvas.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('fv_space', 'cam1', Array(40).fill(frame), { type: 'mjpeg-sequence', frameCount: 40, duration: 40 });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_space', duration: 40, type: 'mjpeg-full-video', frameCount: 40, size: 1 }, Date.now());
        const item = app.fullVideoUI.playerItem(video);
        if (tab) await app.editorUI.open(item, { tab });
        else await app.openVideoPlayer(item);
    }, tab);
    const active = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active);
    const press = async (page, playing) => {
        await page.keyboard.press('Space');
        await expect.poll(() => active(page)).toBe(playing);
    };

    test('QuickEdit: plays and pauses, does not press the button with the focus; S is Select', async ({ page }) => {
        await open(page, 'editor');
        await page.keyboard.press('l');
        await page.locator('#editorUndo').evaluate(el => el.focus());
        await press(page, true);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.tool)).toBe('line');
        await press(page, false);
        await page.locator('#editorPlay').focus();
        await press(page, true);
        await press(page, false);
        await page.keyboard.press('s');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.tool)).toBe('select');

        // Held down: only once. With Ctrl: not at all.
        await page.keyboard.down('Space');
        await page.keyboard.down('Space');
        await page.keyboard.up('Space');
        expect(await active(page)).toBe(true);
        await page.evaluate(() => document.activeElement.blur()); // else the browser presses the button
        await page.keyboard.press('Control+Space');
        expect(await active(page)).toBe(true);
        await press(page, false);

        // Another tab: no video to play
        await page.locator('#tagsTab').click();
        await page.evaluate(() => document.activeElement.blur());
        await page.keyboard.press('Space');
        expect(await active(page)).toBe(false);
    });

    test('Studio: also in dialogs; a space in a text field stays a space', async ({ page }) => {
        await open(page, 'studio');
        await press(page, true);
        await press(page, false);

        // The filter dialog
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openFilter());
        await expect(page.locator('#analysisFilterDialog')).toHaveClass(/active/);
        await press(page, true);
        await press(page, false);
        await page.keyboard.press('Escape');

        // A field for a text
        await page.evaluate(() => { Modal.prompt('A note', { title: 'Note', value: '' }); });
        await page.locator('#modalInput').focus();
        await page.keyboard.type('a b');
        await expect(page.locator('#modalInput')).toHaveValue('a b');
        expect(await active(page)).toBe(false);
        await page.keyboard.press('Escape');
    });

    test('Studio, Adjust: no Play button, so Space does not play', async ({ page }) => {
        await open(page, 'studio');
        await page.evaluate(() => {
            const { analysis } = window.sportsDashcamApp.editorUI;
            analysis.change(a => a.addEvent('goal', 'team-a', 20));
            analysis.adjust.open({ eventId: analysis.analysis.events[0].id });
            document.activeElement.blur();
        });
        await page.keyboard.press('Space');
        expect(await active(page)).toBe(false);
        await page.locator('#analysisAdjustCancel').click();
        await press(page, true);
    });

    test('Studio: another key for play: Space is free', async ({ page }) => {
        await open(page, 'studio');
        await page.evaluate(() => localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify({ play: 'k' })));
        await page.keyboard.press('Space');
        expect(await active(page)).toBe(false);
        await page.keyboard.press('k');
        await expect.poll(() => active(page)).toBe(true);
    });

    test('video player: MJPEG', async ({ page }) => {
        await open(page, null);
        const button = page.locator('#mjpegPlayPause');
        const before = await button.getAttribute('title');
        await page.keyboard.press('Space');
        await expect(button).not.toHaveAttribute('title', before);
        await page.keyboard.press('Space');
        await expect(button).toHaveAttribute('title', before);
    });

    test('video player: video, and none while it loads', async ({ page }) => {
        const calls = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const space = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
            const content = document.querySelector('.video-player-content');
            content.innerHTML = '<video id="videoPlayer"></video>';
            app.videoPlayerDialog.classList.add('active');
            const video = document.getElementById('videoPlayer');
            const list = [];
            let paused = true;
            Object.defineProperty(video, 'paused', { get: () => paused });
            video.play = () => { list.push('play'); paused = false; return Promise.reject(new Error('stopped')); };
            video.pause = () => { list.push('pause'); paused = true; };
            space();
            space();
            content.innerHTML = '';
            list.push(space()); // not used: true
            return list;
        });
        expect(calls).toEqual(['play', 'pause', true]);
    });

    test('camera in fullscreen: not when Space is the key of a tag; not while locked or while a key is picked', async ({ page }) => {
        const result = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            let count = 0;
            app.cameraController.timeshift = { togglePlay: () => { count++; } };
            const space = () => {
                count = 0;
                document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
                return count;
            };
            const list = [space()];
            const { hotkeys } = app.settings;
            app.settings.hotkeys = [{ type: 'keyboard', key: ' ', tagLabel: 'A' }];
            app.tagWith = app.hotkeyController.tagWith = () => {};
            list.push(space());
            app.settings.hotkeys = hotkeys;
            app.isLocked = true;
            list.push(space());
            app.isLocked = false;
            const detector = document.getElementById('hotkeyDetector');
            detector.classList.remove('hidden');
            list.push(space());
            detector.classList.add('hidden');
            app.cameraController.timeshift = null;
            return list;
        });
        expect(result).toEqual([1, 0, 0, 0]);
    });
});
