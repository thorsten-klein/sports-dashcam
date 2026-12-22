const { test, expect } = require('./test-config');

// Studio: taps and swipes on the video, as in the player. Not in the Draw
// sidebar: there a press draws.

test.describe('Studio: taps on the video', () => {
    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frames = [];
            for (let i = 0; i < 200; i++) frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_g', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 200, duration: 20, startTime: start, endTime: start + 20000 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
                { sessionId: 'fullvideo_cam1_g', type: 'mjpeg-full-video', duration: 20, frameCount: 200 }, start);
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
            app.editorUI.seek(10);
            app.editorUI.analysis.openTab('tag', true);
        });
    });

    const state = (page) => page.evaluate(() => {
        const editor = window.sportsDashcamApp.editorUI;
        return { playing: editor.runner.active, time: editor.player.time };
    });
    // A tap at a part of the width (0..1) of the video
    const tap = async (page, x) => {
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * x, box.y + box.height / 2);
    };

    test('tap: play and pause; more taps at a side: jumps; a swipe moves', async ({ page }) => {
        await tap(page, 0.5);
        await expect.poll(async () => (await state(page)).playing).toBe(true);
        await tap(page, 0.5);
        await expect.poll(async () => (await state(page)).playing).toBe(false);

        // Two taps at the right: +1 s; three at the left: −5 s (still paused).
        // A longer tap window: a slow machine may take more than 300 ms between clicks.
        await page.evaluate(() => { VideoGestures.TAP_WINDOW = 1000; });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(10));
        await tap(page, 0.9);
        await tap(page, 0.9);
        await expect.poll(async () => (await state(page)).time).toBeCloseTo(11, 0);
        await expect(page.locator('#editorStage .fsc-flash')).toHaveText('+1 s');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.gestures.endTaps());
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(10));
        for (let i = 0; i < 3; i++) await tap(page, 0.1);
        await expect.poll(async () => (await state(page)).time).toBeCloseTo(5, 0);
        expect((await state(page)).playing).toBe(false);

        // Swipe to the right over half the width: half the video later
        await page.waitForTimeout(1100); // the taps are over
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(4));
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.55, box.y + box.height / 2, { steps: 5 });
        await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 5 });
        await page.mouse.up();
        await expect.poll(async () => (await state(page)).time).toBeCloseTo(14, 0);
    });

    test('in the Draw sidebar a tap draws, it does not play', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('draw', true));
        await tap(page, 0.5);
        await page.waitForTimeout(300);
        expect((await state(page)).playing).toBe(false);
        // The sidebar closed: taps play again
        await page.evaluate(() => window.sportsDashcamApp.editorUI.main.classList.add('panel-closed'));
        await tap(page, 0.5);
        await expect.poll(async () => (await state(page)).playing).toBe(true);
    });

    test('a press on a shape is for the drawing only in the Draw tab; elsewhere it plays', async ({ page }) => {
        await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.addShape({ id: 'a', tool: 'line', time: 10, color: '#FFEB3B', width: 4, points: [[0.3, 0.5], [0.7, 0.5]] });
        });
        // The Tag tab: a tap on the line plays, the line is not picked
        await tap(page, 0.5);
        await expect.poll(async () => (await state(page)).playing).toBe(true);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.selected)).toBe(null);
        await page.evaluate(() => { const ed = window.sportsDashcamApp.editorUI; ed.pause(); ed.seek(10); });
        // The Draw tab: it picks the line, no play; no taps at all there
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('draw', true));
        await page.waitForTimeout(350); // not a double tap with the last one
        await tap(page, 0.5);
        await page.waitForTimeout(300);
        expect((await state(page)).playing).toBe(false);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.selected?.id)).toBe('a');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.gesturesOn(new PointerEvent('pointerdown')))).toBe(false);
    });

    test('a page scroll (cancel) ends a swipe; QuickDraw: no taps', async ({ page }) => {
        const result = await page.evaluate(() => {
            const editor = window.sportsDashcamApp.editorUI;
            const g = editor.gestures;
            g.start = { x: 0, time: 3, swiping: true };
            g.scrub = { playing: false, time: 3 };
            editor.board.canvas.dispatchEvent(new PointerEvent('pointercancel'));
            const cancelled = g.start === null && g.scrub === null;
            editor.main.classList.remove('studio');
            const quick = editor.gesturesOn();
            return { cancelled, quick };
        });
        expect(result).toEqual({ cancelled: true, quick: false });
    });
});
