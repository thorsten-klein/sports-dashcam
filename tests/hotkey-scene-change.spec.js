const { test, expect } = require('./test-config');

test.describe('Hotkey Scene Change', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should show scene selector on click', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Click on the scene badge
    await page.locator('.hotkey-item').first().locator('.scene-badge').click();

    // Scene change menu should appear
    const sceneChangeMenu = page.locator('#sceneChangeMenu');
    await expect(sceneChangeMenu).toBeVisible();
  });

  test('should show all available scenes in the menu', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    await page.locator('.hotkey-item').first().locator('.scene-badge').click();

    // Should show all 4 scene badges
    const sceneBadges = page.locator('#sceneChangeMenu .scene-change-badge');
    await expect(sceneBadges).toHaveCount(4);

    // Check labels
    await expect(sceneBadges.nth(0)).toHaveText('A');
    await expect(sceneBadges.nth(1)).toHaveText('B');
    await expect(sceneBadges.nth(2)).toHaveText('C');
    await expect(sceneBadges.nth(3)).toHaveText('D');
  });

  test('should change scene when clicking a badge', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Verify initial scene is A
    const initialBadge = page.locator('.hotkey-item').first().locator('.scene-badge');
    await expect(initialBadge).toHaveText('A');

    // Right-click and change to save scenes B
    await page.locator('.hotkey-item').first().locator('.scene-badge').click();
    await page.locator('#sceneChangeMenu .scene-change-badge').nth(1).click();

    // Scene should now be B
    const updatedBadge = page.locator('.hotkey-item').first().locator('.scene-badge');
    await expect(updatedBadge).toHaveText('B');
  });

  test('should close menu when clicking outside', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Open menu
    await page.locator('.hotkey-item').first().locator('.scene-badge').click();
    await expect(page.locator('#sceneChangeMenu')).toBeVisible();

    // Wait for click handler to be registered (100ms delay in code)
    await page.waitForTimeout(150);

    // Click outside (on the tab header)
    await page.locator('#hotkeySettingsTab').click();

    // Menu should be hidden
    await expect(page.locator('#sceneChangeMenu')).not.toBeVisible();
  });

  test('should close menu when scrolling', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Open menu
    await page.locator('.hotkey-item').first().locator('.scene-badge').click();
    await expect(page.locator('#sceneChangeMenu')).toBeVisible();

    // Wait for click handler to be registered
    await page.waitForTimeout(150);

    // Scroll the hotkey list container
    await page.locator('.scene-hotkeys-list').evaluate(el => {
      el.scrollTop += 10;
      el.dispatchEvent(new Event('scroll', { bubbles: true }));
    });

    // Wait a bit for the scroll event to be processed
    await page.waitForTimeout(50);

    // Menu should be hidden after scroll
    await expect(page.locator('#sceneChangeMenu')).not.toBeVisible();
  });

  test('should preserve hotkey data when changing scene', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+Shift+X', tagLabel: 'A', key: 'x', ctrlKey: true, shiftKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Verify initial state
    const hotkeyLabel = page.locator('.hotkey-item').first().locator('.hotkey-label-text');
    await expect(hotkeyLabel).toHaveText('Ctrl+Shift+X');

    // Change scene
    await page.locator('.hotkey-item').first().locator('.scene-badge').click();
    await page.locator('#sceneChangeMenu .scene-change-badge').nth(2).click(); // Change to C

    // Hotkey label should remain the same
    await expect(hotkeyLabel).toHaveText('Ctrl+Shift+X');

    // But scene should change to C
    const updatedBadge = page.locator('.hotkey-item').first().locator('.scene-badge');
    await expect(updatedBadge).toHaveText('C');
  });
});
