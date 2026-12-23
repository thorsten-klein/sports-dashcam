const { test, expect, setSceneCount } = require('./test-config');

test.describe('Scene Count Change', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should show correct enabled/disabled badges when changing scene count before saving', async ({ page }) => {
    // Start with default 4 scenes
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'a', tagLabel: 'A', key: 'a', ctrlKey: false },
          { type: 'keyboard', label: 'b', tagLabel: 'B', key: 'b', ctrlKey: false },
          { type: 'keyboard', label: 'e', tagLabel: 'E', key: 'e', ctrlKey: false },
          { type: 'keyboard', label: 'f', tagLabel: 'F', key: 'f', ctrlKey: false }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });
    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();

    // Change scene count to 8 in General Settings
    await page.locator('#generalSettingsTab').click();
    await setSceneCount(page, 8);

    // Switch to Hotkeys tab
    await page.locator('#hotkeySettingsTab').click();

    // Scene selector should show 8 badges
    const sceneSelectorBadges = page.locator('#sceneSelector .scene-selector-badge');
    await expect(sceneSelectorBadges).toHaveCount(8);

    // Check hotkey list - find items by scene badge
    const hotkeyItems = page.locator('.hotkey-item');
    const itemCount = await hotkeyItems.count();

    for (let i = 0; i < itemCount; i++) {
      const item = hotkeyItems.nth(i);
      const sceneBadgeText = await item.locator('.scene-badge').textContent();

      // A, B, E, F should all be enabled (within count of 8)
      if (['A', 'B', 'E', 'F'].includes(sceneBadgeText)) {
        const disabledBadge = item.locator('.disabled-badge');
        const isVisible = await disabledBadge.isVisible().catch(() => false);
        expect(isVisible).toBe(false);
      }
    }
  });

  test('should show disabled badges for scenes beyond the current count', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 8,
        enabledTags: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
        hotkeys: [
          { type: 'keyboard', label: 'a', tagLabel: 'A', key: 'a', ctrlKey: false },
          { type: 'keyboard', label: 'g', tagLabel: 'G', key: 'g', ctrlKey: false },
          { type: 'keyboard', label: 'h', tagLabel: 'H', key: 'h', ctrlKey: false }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });
    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();

    // Change scene count to 4 in General Settings
    await page.locator('#generalSettingsTab').click();
    await setSceneCount(page, 4);

    // Switch to Hotkeys tab
    await page.locator('#hotkeySettingsTab').click();

    // Scene selector should show only 4 badges
    const sceneSelectorBadges = page.locator('#sceneSelector .scene-selector-badge');
    await expect(sceneSelectorBadges).toHaveCount(4);

    // Scene A should be enabled (within count)
    const hotkeyItemA = page.locator('.hotkey-item').filter({ hasText: /^a$/ });
    await expect(hotkeyItemA.locator('.disabled-badge')).not.toBeVisible();

    // Scenes G and H should show DISABLED badge (beyond count)
    // Find items by their scene badge content
    const hotkeyItems = page.locator('.hotkey-item');
    const itemCount = await hotkeyItems.count();

    let foundG = false;
    let foundH = false;

    for (let i = 0; i < itemCount; i++) {
      const item = hotkeyItems.nth(i);
      const sceneBadgeText = await item.locator('.scene-badge').textContent();

      if (sceneBadgeText === 'G') {
        foundG = true;
        await expect(item.locator('.disabled-badge')).toBeVisible();
        await expect(item.locator('.disabled-badge')).toHaveText('DISABLED');
      }

      if (sceneBadgeText === 'H') {
        foundH = true;
        await expect(item.locator('.disabled-badge')).toBeVisible();
        await expect(item.locator('.disabled-badge')).toHaveText('DISABLED');
      }
    }

    expect(foundG).toBe(true);
    expect(foundH).toBe(true);
  });
});
