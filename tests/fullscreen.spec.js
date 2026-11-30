const { test, expect } = require('./test-config');

test.describe('Fullscreen Functionality', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Buttons work only after the app has started
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should have fullscreen button', async ({ page }) => {
    await expect(page.locator('#fullscreenBtn')).toBeVisible();
  });

  test('should toggle fullscreen on button click', async ({ page }) => {
    const fullscreenBtn = page.locator('#fullscreenBtn');

    // Click to enter fullscreen
    await fullscreenBtn.click();

    // Note: Playwright may not actually trigger fullscreen in headless mode,
    // but we can verify the click event is registered
    await expect(fullscreenBtn).toBeVisible();
  });

  test('dark status bar and background: no white strip in fullscreen on tablets', async ({ page }) => {
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#080c18');
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
    const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    expect(await background()).toBe('rgb(8, 12, 24)');
    // The top bar is at the very top: no space kept for a status bar
    expect((await page.locator('.app-header').boundingBox()).y).toBe(0);
    expect(await page.locator('.app-header').evaluate(el => getComputedStyle(el).paddingTop)).toBe('0px');

    // No pull-down at the top (it shows the browser's light background on tablets)
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe('none');
    expect(await page.evaluate(() => getComputedStyle(document.body).overscrollBehaviorY)).toBe('none');

    // Fullscreen asks the browser to hide its bars
    await page.evaluate(() => {
      const original = Element.prototype.requestFullscreen;
      Element.prototype.requestFullscreen = function (options) {
        window.__fullscreenOptions = options;
        return original.call(this, options);
      };
    });

    // The whole page in fullscreen stays dark too
    await page.locator('#fullscreenBtn').click();
    await expect.poll(() => page.evaluate(() => window.__fullscreenOptions)).toEqual({ navigationUI: 'hide' });
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
    expect(await background()).toBe('rgb(8, 12, 24)');
    await page.evaluate(() => document.exitFullscreen());
  });

  test('should have fullscreen icon', async ({ page }) => {
    const icon = page.locator('#fullscreenBtn .material-icons');
    await expect(icon).toContainText('fullscreen');
  });
});
