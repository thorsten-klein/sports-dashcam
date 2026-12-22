const { test, expect } = require('./test-config');

// The Editor over the whole window: the screen turns like the video, so it
// is shown as big as it can be. Back: free to turn again.

async function openTag(page, width, height) {
    await page.evaluate(async ({ width, height }) => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width, height });
        const x = c.getContext('2d');
        const frames = [];
        for (let i = 0; i < 4; i++) {
            x.fillStyle = `hsl(${i * 60}, 80%, 50%)`;
            x.fillRect(0, 0, width, height);
            frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        }
        await app.cacheManager.storeClip('clip_or', 'cam1', frames, { type: 'mjpeg-sequence', frameCount: 4, duration: 1 });
        const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Or', clipId: 'clip_or', label: 'A', isMjpeg: true, frameCount: 4, duration: 1 });
        await app.editorUI.open(tag);
    }, { width, height });
    await expect.poll(() => page.evaluate(() => document.getElementById('editorImage').naturalWidth)).toBe(width);
}

test.describe('Editor fullscreen turns the screen', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => {
            window.__locks = [];
            screen.orientation.lock = (o) => { window.__locks.push(o); return Promise.reject(new Error('not on desktop')); };
            screen.orientation.unlock = () => window.__locks.push('unlock');
        });
        await page.locator('#editorTab').click();
    });

    const locks = (page) => page.evaluate(() => window.__locks);
    const toggle = async (page, button, element) => {
        await page.locator(button).click();
        await expect(page.locator(`#${element}`)).toHaveClass(/maximized/);
    };
    const leave = async (page) => {
        await page.keyboard.press('Escape');
        await expect(page.locator('#editorMain')).not.toHaveClass(/maximized/);
    };

    test('wide video: landscape', async ({ page }) => {
        await openTag(page, 320, 180);
        await toggle(page, '#editorFullscreen', 'editorMain');
        await leave(page);
        await expect.poll(() => locks(page)).toEqual(['landscape', 'unlock']);
    });

    test('tall video: portrait', async ({ page }) => {
        await openTag(page, 180, 320);
        await toggle(page, '#editorFullscreen', 'editorMain');
        await leave(page);
        await expect.poll(() => locks(page)).toEqual(['portrait', 'unlock']);
    });

    test('size known only later: landscape first, then like the video; other fullscreens are left alone', async ({ page }) => {
        await openTag(page, 180, 320);
        const result = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            const player = ui.player;
            ui.player = null; // nothing loaded yet
            ui.turnScreen(true);
            ui.player = player;
            ui.image.dispatchEvent(new Event('load')); // now the size is known
            ui.turnScreen(true); // already locked: nothing new
            ui.turnScreen(false);
            ui.image.dispatchEvent(new Event('load')); // not in fullscreen: nothing
            ui.video.dispatchEvent(new Event('loadedmetadata'));
            return window.__locks;
        });
        expect(result).toEqual(['landscape', 'portrait', 'unlock']);

        // A video element: its size counts too
        const video = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            window.__locks = [];
            const media = ui.media;
            ui.media = () => ({ videoWidth: 1920, videoHeight: 1080 });
            ui.turnScreen(true);
            ui.video.dispatchEvent(new Event('loadedmetadata'));
            ui.turnScreen(false);
            ui.media = media;
            return window.__locks;
        });
        expect(video).toEqual(['landscape', 'landscape', 'unlock']);

        // The app's own fullscreen: the Editor does not lock
        await page.evaluate(() => { window.__locks = []; });
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
        expect(await locks(page)).toEqual([]);
    });

});
