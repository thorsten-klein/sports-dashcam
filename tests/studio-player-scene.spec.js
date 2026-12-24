const { test, expect } = require('./test-config');

// Bugs found while building the Studio's fullscreen player:
// - at the end it closed by itself (it shall stay open);
// - a click on the video with the scene opener open played the video
//   (it shall only close the opener), also with a tap on a tablet;
// - maximize icons made the browser fullscreen (they shall only fill the window).

const setup = async (page) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fullvideo_cam1_s', 'cam1', Array(40).fill(frame),
            { type: 'mjpeg-full-video', frameCount: 40, duration: 4, startTime: start, endTime: start + 4000 });
        window.__video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
            { sessionId: 'fullvideo_cam1_s', type: 'mjpeg-full-video', duration: 4, frameCount: 40 }, start);
    });
};

const openStudioPlayer = (page) => page.evaluate(async () => {
    const app = window.sportsDashcamApp;
    await app.editorUI.open(app.fullVideoUI.playerItem(window.__video), { tab: 'studio' });
    app.editorUI.openPlayer();
});

const player = (page) => page.evaluate(() => {
    const controls = window.sportsDashcamApp.playerControls;
    return controls ? { playing: controls.player.playing, time: controls.player.time } : null;
});

test.describe('Studio: the fullscreen player', () => {
    test.beforeEach(async ({ page }) => setup(page));

    test('at the end it stays open', async ({ page }) => {
        await openStudioPlayer(page);
        await expect.poll(() => player(page)).not.toBeNull();
        await page.evaluate(() => {
            const { player } = window.sportsDashcamApp.playerControls;
            player.seek(3.5);
            player.play();
        });
        await expect.poll(() => player(page).then(p => p?.playing)).toBe(false);
        await page.waitForTimeout(500);
        expect(await player(page)).not.toBeNull();
        await expect(page.locator('#videoPlayerFullscreen')).not.toHaveClass(/hidden/);
    });

    test('the scene button opens the opener and pauses; a click on the video only closes it', async ({ page }) => {
        await openStudioPlayer(page);
        await expect(page.locator('#playerStudioEvents')).toBeVisible();
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.play());
        await page.locator('#playerStudioEvents').click();
        await expect(page.locator('.player-event-sheet')).toHaveCount(1);
        expect((await player(page)).playing).toBe(false);
        await page.mouse.click(300, 300);
        await expect(page.locator('.player-event-sheet')).toHaveCount(0);
        await page.waitForTimeout(300);
        expect((await player(page)).playing).toBe(false);
        // The next click is the video's again
        await page.waitForTimeout(400);
        await page.mouse.click(300, 300);
        await expect.poll(() => player(page).then(p => p.playing)).toBe(true);
    });

    test('a scene in the opener closes it and plays on', async ({ page }) => {
        await openStudioPlayer(page);
        await page.locator('#playerStudioEvents').click();
        await expect(page.locator('.player-event-sheet')).toHaveCount(1);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.playerSheet.done());
        await expect(page.locator('.player-event-sheet')).toHaveCount(0);
        await expect.poll(() => player(page).then(p => p.playing)).toBe(true);
    });

    test('Jump to: the dialog over the video; a row moves the player, it plays on; closed without a jump it stays there', async ({ page }) => {
        await openStudioPlayer(page);
        await expect(page.locator('#playerStudioJump')).toBeVisible();
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.editorUI.analysis.change(a => a.addEvent('goal', 'team-a', 2));
            app.playerControls.player.pause();
            app.playerControls.player.seek(1);
        });
        await page.locator('#playerStudioJump').click();
        await expect(page.locator('#editorJumpDialog')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        expect(await player(page)).toEqual({ playing: false, time: 1 });
        await page.locator('#playerStudioJump').click();
        await page.locator('#analysisJump .analysis-result', { hasText: 'Goal' }).click();
        await expect.poll(() => player(page)).toEqual({ playing: false, time: 2 });
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.play());
        await page.locator('#playerStudioJump').click();
        expect((await player(page)).playing).toBe(false);
        await page.locator('#editorJumpClose').click();
        await expect.poll(() => player(page).then(p => p.playing)).toBe(true);
    });

    test('from QuickDraw: Jump to with the drawings, no Events button', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.open(app.fullVideoUI.playerItem(window.__video), { tab: 'editor' });
            app.editorUI.board.addDrawing(2);
            app.editorUI.openPlayer();
        });
        await expect(page.locator('#playerStudioJump')).toBeVisible();
        await expect(page.locator('#playerStudioEvents')).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.pause());
        await page.locator('#playerStudioJump').click();
        await page.locator('#editorDrawingList .editor-drawing-time').click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        await expect.poll(() => player(page).then(p => p.time)).toBe(2);
    });

    test('no player uses browser fullscreen', async ({ page }) => {
        await openStudioPlayer(page);
        await expect.poll(() => player(page)).not.toBeNull();
        expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
    });

    test('maximize fills the window below the top bar (it stays), without browser fullscreen', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.open(app.fullVideoUI.playerItem(window.__video), { tab: 'studio' });
        });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.toggleFullscreen());
        await expect(page.locator('#editorMain')).toHaveClass(/maximized/);
        expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
        const box = await page.locator('#editorMain').boundingBox();
        const size = page.viewportSize();
        const bar = await page.locator('.app-header').boundingBox();
        expect(Math.round(box.width)).toBe(size.width);
        expect(Math.round(box.y)).toBe(Math.round(bar.y + bar.height));
        expect(Math.round(box.y + box.height)).toBe(size.height);
        await expect(page.locator('.app-header .header-content')).toBeVisible();
        await expect(page.locator('#settingsBtn')).toBeVisible();
        // The screen turns: still right below it
        await page.setViewportSize({ width: size.height, height: size.width });
        const gap = () => page.evaluate(() => Math.round(document.getElementById('editorMain').getBoundingClientRect().top - document.querySelector('.app-header').getBoundingClientRect().bottom));
        await expect.poll(gap).toBe(0);
        await page.setViewportSize(size);
        await page.keyboard.press('Escape');
        await expect(page.locator('#editorMain')).not.toHaveClass(/maximized/);
    });
});

test.describe('Studio: the fullscreen player on a tablet', () => {
    test.use({ hasTouch: true });

    test('a tap on the video closes the scene opener, and does not play', async ({ page }) => {
        await setup(page);
        await openStudioPlayer(page);
        await page.locator('#playerStudioEvents').tap();
        await expect(page.locator('.player-event-sheet')).toHaveCount(1);
        await page.touchscreen.tap(300, 300);
        await expect(page.locator('.player-event-sheet')).toHaveCount(0);
        await page.waitForTimeout(300);
        expect((await player(page)).playing).toBe(false);
    });
});
