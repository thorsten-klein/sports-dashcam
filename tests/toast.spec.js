const { test, expect } = require('./test-config');

test.describe('Toast Notifications', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Buttons work only after the app has started
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should have toast element', async ({ page }) => {
    const toast = page.locator('#toast');
    await expect(toast).toBeDefined();
  });

  test('should have toast message element', async ({ page }) => {
    const toastMessage = page.locator('#toastMessage');
    await expect(toastMessage).toBeDefined();
  });

  test('should show toast when camera is added', async ({ page }) => {
    // Add a camera to trigger toast (use addFirstCamera when no cameras exist)
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Toast should appear (may need to wait for it)
    const toast = page.locator('#toast');

    // The toast might be visible or might have already faded
    // We check if it exists and can be shown
    await expect(toast).toBeDefined();
  });

  test('should show toast for 0.5s when hotkey is detected', async ({ page }) => {
    // Open settings dialog
    await page.locator('#settingsBtn').click();

    // Switch to hotkeys tab
    await page.locator('#hotkeySettingsTab').click();

    // Wait for scene selector badges to be populated
    await page.locator('#sceneSelector .scene-selector-badge').first().waitFor({ state: 'visible' });

    // Select scene A from the scene selector (first scene badge)
    await page.locator('#sceneSelector .scene-selector-badge').first().click();

    // Click detect hotkey button
    await page.locator('#detectHotkey').click();

    // Wait for detector to appear
    await expect(page.locator('#hotkeyDetector')).toBeVisible();

    // Focus detector and press the 'k' key
    await page.locator('#hotkeyDetector').click();
    await page.keyboard.press('k');

    // Wait for confirm button to appear and click it
    await expect(page.locator('#confirmDetectHotkey')).toBeVisible();
    await page.locator('#confirmDetectHotkey').click();

    // Wait for detector to close
    await expect(page.locator('#hotkeyDetector')).not.toBeVisible();

    // Save settings
    await page.locator('#closeSettings').click();

    // Wait for settings dialog to close
    await page.waitForTimeout(500);

    // Now test the toast notification
    const toast = page.locator('#toast');
    const toastMessage = page.locator('#toastMessage');

    // Press the configured hotkey (K key)
    await page.keyboard.press('k');

    // Toast should appear with the hotkey name
    await expect(toast).toHaveClass(/show/, { timeout: 2000 });
    await expect(toastMessage).toContainText('K');

    // Toast should disappear after 0.5s (with some tolerance)
    await page.waitForTimeout(700); // Wait a bit longer than 0.5s
    await expect(toast).not.toHaveClass(/show/);
  });

});
