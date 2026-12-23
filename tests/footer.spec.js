const { test, expect } = require('./test-config');

test('footer: the author and a link to the project, on the Cameras tab', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#camerasTab').click();
    const footer = page.locator('#appFooter');
    const link = footer.locator('a[href^="https://github.com"]');
    await expect(footer.locator('#footerReport')).toHaveAttribute('href', /^mailto:thorsten\.klein\.git@gmail\.com/);
    await expect(footer).toContainText('© by Thorsten Klein');
    await expect(link).toHaveAttribute('href', 'https://github.com/thorsten-klein/sports-dashcam');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(footer).toBeInViewport({ ratio: 1 });
    // At the left: a tablet's own bar may lie over the middle
    expect((await footer.locator('span').first().boundingBox()).x).toBeLessThan(30);
});

test('footer: not on the other tabs; back on the Cameras tab', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const footer = page.locator('#appFooter');
    for (const tab of ['#scenesTab', '#fullVideosTab', '#editorTab', '#studioTab']) {
        await page.locator(tab).click();
        await expect(footer).toBeHidden();
    }
    await page.locator('#camerasTab').click();
    await expect(footer).toBeInViewport({ ratio: 1 });
});

test('footer: in portrait on all tabs', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 800 });
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const footer = page.locator('#appFooter');
    for (const tab of ['#camerasTab', '#scenesTab', '#fullVideosTab', '#editorTab', '#studioTab']) {
        await page.locator(tab).click();
        await expect(footer).toBeInViewport({ ratio: 1 });
    }
    // Turned wide: gone on the Studio, back when turned tall
    await page.setViewportSize({ width: 800, height: 400 });
    await expect(footer).toBeHidden();
    await page.setViewportSize({ width: 400, height: 800 });
    await expect(footer).toBeInViewport({ ratio: 1 });
});

test('footer: not in the fullscreen video player; the buttons reach the bottom', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#camerasTab').click();
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 36;
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('fp', 'cam1', Array(10).fill(frame), { type: 'mjpeg-sequence', frameCount: 10, duration: 1 });
        await app.openVideoPlayer({ clipId: 'fp', filename: 'x' }, { playing: false });
    });
    await expect(page.locator('#videoPlayerFullscreen #appFooter')).toHaveCount(0);
    const height = await page.evaluate(() => innerHeight);
    const bar = await page.locator('.fsc-bar').boundingBox();
    expect(bar.y + bar.height).toBeCloseTo(height, 0);
    await page.locator('#closeVideoPlayer').click();
    await expect(page.locator('.app > #appFooter')).toBeInViewport({ ratio: 1 });
});
