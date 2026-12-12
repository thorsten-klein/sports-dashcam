const { test, expect } = require('./test-config');

test('footer: the author and a link to the project; not in the Editor and the Studio', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const footer = page.locator('#appFooter');
    const link = footer.locator('a');
    await expect(footer).toContainText('© by Thorsten Klein · Open Source Project, see');
    await expect(link).toHaveAttribute('href', 'https://github.com/thorsten-klein/sports-dashcam');
    await expect(link).toHaveAttribute('target', '_blank');

    for (const tab of ['#camerasTab', '#tagsTab', '#fullVideosTab']) {
        await page.locator(tab).click();
        await expect(footer).toBeInViewport({ ratio: 1 });
    }
    for (const tab of ['#editorTab', '#studioTab']) {
        await page.locator(tab).click();
        await expect(footer).toBeHidden();
    }
});
