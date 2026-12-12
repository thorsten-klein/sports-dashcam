const { test, expect } = require('./test-config');

// The "Add camera" card has the size of the first camera card. Watching that
// size must not go on forever: the error log was full of
// "ResizeObserver loop completed with undelivered notifications".

test('a camera card: no endless size check, no errors in the log', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const id = await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        const camera = app.cameraManager.addCamera('Demo', DemoCamera.URL, { type: 'demo' });
        app.cameraController.renderCamera(camera);
        app.cameraController.updateEmptyState();
        return camera.id;
    });
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 10000 }).toBe(true);
    await page.waitForTimeout(500); // the card has its final size

    const result = await page.evaluate(async () => {
        const controller = window.sportsDashcamApp.cameraController;
        const match = controller.matchAddCardSize;
        let checks = 0;
        controller.matchAddCardSize = function () {
            checks++;
            return match.call(this);
        };
        DevLog.clear();
        await new Promise(r => setTimeout(r, 1000));
        delete controller.matchAddCardSize;
        return { checks, errors: DevLog.lines.filter(line => line.includes('ResizeObserver')) };
    });
    expect(result).toEqual({ checks: 0, errors: [] });

    // A new size of the card: the "Add camera" card still follows
    const sizes = () => page.evaluate((i) => {
        const card = document.getElementById(`camera-${i}`);
        const add = window.sportsDashcamApp.addCameraCard;
        return [card.offsetHeight, parseInt(add.style.height, 10)];
    }, id);
    const before = (await sizes())[0];
    await page.evaluate((i) => { document.getElementById(`camera-${i}`).style.paddingBottom = '60px'; }, id);
    await expect.poll(async () => {
        const [card, add] = await sizes();
        return card > before && card === add;
    }).toBe(true);
});
