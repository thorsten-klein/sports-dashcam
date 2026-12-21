const { test, expect } = require('./test-config');

test('footer: the author and a link to the project, on all tabs', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const footer = page.locator('#appFooter');
    const link = footer.locator('a[href^="https://github.com"]');
    await expect(footer.locator('#footerReport')).toHaveAttribute('href', /^mailto:thorsten\.klein\.git@gmail\.com/);
    await expect(footer).toContainText('© by Thorsten Klein');
    await expect(link).toHaveAttribute('href', 'https://github.com/thorsten-klein/sports-dashcam');
    await expect(link).toHaveAttribute('target', '_blank');

    for (const tab of ['#camerasTab', '#tagsTab', '#fullVideosTab']) {
        await page.locator(tab).click();
        await expect(footer).toBeInViewport({ ratio: 1 });
    }
});

test('footer: not in QuickEdit and not in the Studio; back on the other tabs', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const footer = page.locator('#appFooter');
    for (const tab of ['#editorTab', '#studioTab']) {
        await page.locator(tab).click();
        await expect(footer).toBeHidden();
    }
    await page.locator('#tagsTab').click();
    await expect(footer).toBeInViewport({ ratio: 1 });
});

test('footer: also in the fullscreen video player, below the video; back in the page after it', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 64;
        c.height = 36;
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('fp', 'cam1', Array(10).fill(frame), { type: 'mjpeg-sequence', frameCount: 10, duration: 1 });
        await app.openVideoPlayer({ clipId: 'fp', filename: 'x' }, { playing: false });
    });
    const footer = page.locator('#videoPlayerFullscreen #appFooter');
    await expect(footer).toBeInViewport({ ratio: 1 });
    const height = await page.evaluate(() => innerHeight);
    expect((await footer.boundingBox()).y + (await footer.boundingBox()).height).toBeCloseTo(height, 0);
    // The buttons end above it
    const bar = await page.locator('.fsc-bar').boundingBox();
    expect(bar.y + bar.height).toBeLessThanOrEqual((await footer.boundingBox()).y + 0.5);
    await page.locator('#closeVideoPlayer').click();
    await expect(page.locator('.app > #appFooter')).toBeInViewport({ ratio: 1 });
});
