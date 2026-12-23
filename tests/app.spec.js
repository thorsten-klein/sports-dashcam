const { test, expect } = require('./test-config');

test.describe('Sports-Dashcam App - Basic UI', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Buttons work only after the app has started
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should load the application', async ({ page }) => {
    await expect(page).toHaveTitle('SportsCam');
    await expect(page.locator('.app-title')).toContainText('SportsCam');
  });

  test('should show empty state when no cameras added', async ({ page }) => {
    const emptyState = page.locator('#emptyState');
    await expect(emptyState).toBeVisible();
    await expect(emptyState).toContainText('No Cameras Added');
    await expect(emptyState).toContainText('Add a camera to record your game');
  });

  test('should have main navigation tabs', async ({ page }) => {
    await expect(page.locator('#camerasTab')).toBeVisible();
    await expect(page.locator('#scenesTab')).toBeVisible();
    await expect(page.locator('#fullVideosTab')).toBeVisible();
  });

  test('should switch between tabs', async ({ page }) => {
    // Cameras tab is active by default
    await expect(page.locator('#camerasTab')).toHaveClass(/active/);
    await expect(page.locator('#camerasTabContent')).not.toHaveClass(/hidden/);

    // Switch to Scenes tab
    await page.locator('#scenesTab').click();
    await expect(page.locator('#scenesTab')).toHaveClass(/active/);
    await expect(page.locator('#scenesTabContent')).not.toHaveClass(/hidden/);
    await expect(page.locator('#camerasTabContent')).toHaveClass(/hidden/);

    // Switch to Full Videos tab
    await page.locator('#fullVideosTab').click();
    await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
    await expect(page.locator('#fullVideosTabContent')).not.toHaveClass(/hidden/);
    await expect(page.locator('#scenesTabContent')).toHaveClass(/hidden/);
  });

  test('the Scenes tab opens again after a reload, also with its name from older versions', async ({ page }) => {
    for (const name of ['scenes', 'tags']) {
      await page.evaluate((n) => localStorage.setItem('sportsDashcam_activeTab', n), name);
      await page.reload();
      await expect(page.locator('#scenesTab')).toHaveClass(/active/);
    }
  });

  test('should have header action buttons', async ({ page }) => {
    await expect(page.locator('#startRecordingBtn')).toBeVisible();
    await expect(page.locator('#lockScreenBtn')).toHaveCount(0); // no lock anymore
    await expect(page.locator('#fullscreenBtn')).toBeVisible();
    await expect(page.locator('#settingsBtn')).toBeVisible();
  });

  test('should show scenes empty state', async ({ page }) => {
    await page.locator('#scenesTab').click();
    await expect(page.locator('#scenesEmpty')).toBeVisible();
    await expect(page.locator('#scenesEmpty')).toContainText('No saved clips yet');
  });

  test('should show full videos empty state', async ({ page }) => {
    await page.locator('#fullVideosTab').click();
    await expect(page.locator('#fullVideosEmpty')).toBeVisible();
    await expect(page.locator('#fullVideosEmpty')).toContainText('No full videos yet');
  });
});
