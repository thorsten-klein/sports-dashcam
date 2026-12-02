const { test, expect } = require('./test-config');

// Editor fullscreen (the Editor, or only the video): the screen turns like
// the video, so it is shown as big as it can be. Back: free to turn again.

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
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe(element);
    };
    const leave = async (page) => {
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
    };

    test('wide video: landscape, for the Editor and for only the video; the picture fills the screen', async ({ page }) => {
        await openTag(page, 320, 180);
        await toggle(page, '#editorFullscreen', 'editorMain');
        await leave(page);
        await toggle(page, '#editorStageFullscreen', 'editorStage');
        // As big as it can be: the shown picture (also a small video) fills the width or
        // the height of the screen, right where the drawings expect it
        const fit = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            const img = ui.image.getBoundingClientRect();
            const r = ui.drawing.pictureRect();
            // The picture inside the element (object-fit: contain)
            const scale = Math.min(img.width / ui.image.naturalWidth, img.height / ui.image.naturalHeight);
            const shown = [ui.image.naturalWidth * scale, ui.image.naturalHeight * scale];
            return {
                fills: Math.abs(shown[0] - innerWidth) < 2 || Math.abs(shown[1] - innerHeight) < 2,
                sameAsDrawings: Math.abs(shown[0] - r.w) < 2 && Math.abs(shown[1] - r.h) < 2
            };
        });
        expect(fit).toEqual({ fills: true, sameAsDrawings: true });
        await leave(page);
        await expect.poll(() => locks(page)).toEqual(['landscape', 'unlock', 'landscape', 'unlock']);
    });

    test('tall video: portrait', async ({ page }) => {
        await openTag(page, 180, 320);
        await toggle(page, '#editorStageFullscreen', 'editorStage');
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
        await leave(page);
        expect(await locks(page)).toEqual([]);
    });

    test('video fullscreen: the freeze markers are on its progress bar too; a click jumps there', async ({ page }) => {
        await openTag(page, 320, 180);
        await page.evaluate(async () => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.drawing.addFreeze(ui.player.duration / 2);
            ui.renderMarkers();
            await ui.seek(0);
        });
        await toggle(page, '#editorStageFullscreen', 'editorStage');
        // The bar closes with an X, not at the very end of the screen (curved edges)
        await expect(page.locator('#editorStageExit .material-icons')).toHaveText('close');
        const x = await page.locator('#editorStageExit').boundingBox();
        expect(await page.evaluate(() => innerWidth) - (x.x + x.width)).toBeGreaterThanOrEqual(30);
        await expect(page.locator('#editorStageExit')).toHaveAttribute('title', 'Close fullscreen');
        const mark = page.locator('#editorStageMarkers .editor-marker');
        await expect(mark).toHaveCount(1);
        await expect(mark).toBeVisible();
        if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/editor-stage-markers.png` });

        // A bar from where the freeze starts (the bar counts the freeze time too), above it
        const bar = await page.locator('#editorStageSeek').boundingBox();
        const box = await mark.boundingBox();
        const middle = box.x + box.width / 2;
        const at = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            return ui.shownStart(ui.drawing.freezes[0]) / ui.totalTime();
        });
        expect(Math.abs(box.x - (bar.x + bar.width * at))).toBeLessThan(12);
        // Right on the track: 30 px of clear touch area above it
        expect(Math.abs(box.y + box.height - (bar.y + 30))).toBeLessThanOrEqual(1);

        await mark.click();
        await expect.poll(() => page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            return Math.abs(ui.player.time - ui.player.duration / 2) < 0.15;
        })).toBe(true);
        await leave(page);
    });
});
