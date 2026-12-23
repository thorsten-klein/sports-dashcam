const { test, expect, addScene } = require('./test-config');

test.describe('Filter Label', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Buttons work only after the app has started
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should display "Filter:" label before scene filters', async ({ page }) => {
    // Switch to scenes tab to see the filters
    await page.locator('#scenesTab').click();

    await addScene(page);
    // Check if the filter label exists
    const filterLabel = page.locator('.filter-label-text');
    await expect(filterLabel).toBeVisible();
    await expect(filterLabel).toContainText('Filter:');
  });

  test('filter label should have correct styling', async ({ page }) => {
    await page.locator('#scenesTab').click();

    const filterLabel = page.locator('.filter-label-text');

    const fontSize = await filterLabel.evaluate(el => window.getComputedStyle(el).fontSize);
    const fontWeight = await filterLabel.evaluate(el => window.getComputedStyle(el).fontWeight);

    expect(fontSize).toBe('14px');
    expect(fontWeight).toBe('500');
  });
});
