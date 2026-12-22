const { test, expect } = require('./test-config');

// A phone held across: the picture, the player buttons and the progress bar of
// QuickDraw and Studio are in view together, and a finger scrolls to the rest.

async function openVideo(page, size, tab) {
    await page.setViewportSize(size);
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async (tab) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        c.getContext('2d').fillRect(0, 0, 640, 360);
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('lp', 'cam1', Array(30).fill(frame), { type: 'mjpeg-sequence', frameCount: 30, duration: 2 });
        await app.editorUI.open({ clipId: 'lp', filename: 'Match', cameraName: 'Cam', timestamp: Date.now() }, { tab });
    }, tab);
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.media().naturalWidth)).toBe(640);
}

test.describe('Phone in landscape', () => {
    for (const size of [{ width: 844, height: 390 }, { width: 740, height: 340 }, { width: 667, height: 320 }]) {
        for (const tab of ['editor', 'studio']) {
            test(`${tab} at ${size.width} × ${size.height}: picture, buttons and progress bar are in view`, async ({ page }) => {
                await openVideo(page, size, tab);
                const bottoms = () => page.evaluate(() => Math.max(...['editorStage', 'editorPlay', 'editorSeek']
                    .map(id => document.getElementById(id).getBoundingClientRect().bottom)));
                await expect.poll(bottoms).toBeLessThanOrEqual(size.height);
                expect((await page.locator('#editorStage').boundingBox()).height).toBeGreaterThanOrEqual(90);
            });
        }
    }

    test('a finger on the picture scrolls the page; on a shape it drags the shape', async ({ browser, browserName }) => {
        test.skip(browserName !== 'chromium', 'Real touch input needs CDP');
        const context = await browser.newContext({ hasTouch: true, isMobile: true });
        const page = await context.newPage();
        await openVideo(page, { width: 844, height: 390 }, 'studio');
        await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.addShape({ id: 'a', tool: 'line', time: 0, color: '#FFEB3B', width: 4, points: [[0.1, 0.2], [0.4, 0.2]] });
            window.sportsDashcamApp.editorUI.analysis.openTab('draw', true); // shapes are picked only there
            document.getElementById('studioHost').scrollTop = 0; // the video in view again
        });
        const cdp = await context.newCDPSession(page);
        const swipe = async (fx, fy, dy) => {
            const box = await page.locator('#editorCanvas').boundingBox();
            const [x, y] = [box.x + box.width * fx, box.y + box.height * fy];
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 8 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        };
        const scrolled = () => page.locator('#studioHost').evaluate(el => el.scrollTop);
        const lineY = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[0].points[0][1]);
        // On the line: it moves, the page does not
        await swipe(0.25, 0.2, 60);
        await expect.poll(lineY).toBeGreaterThan(0.3);
        expect(await scrolled()).toBe(0);
        // Beside it: the page scrolls, the line stays
        const before = await lineY();
        await swipe(0.8, 0.8, -100);
        await expect.poll(scrolled).toBeGreaterThan(40);
        expect(await lineY()).toBe(before);
        await context.close();
    });
});
