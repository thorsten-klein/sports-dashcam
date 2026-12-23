const { test, expect } = require('./test-config');

test.describe('Hotkey List Display', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
  });

  test('should display hotkeys in a two-column list sorted by scene label', async ({ page }) => {
    // Open settings
    await page.locator('#settingsBtn').click();

    // Switch to hotkey settings tab
    await page.locator('#hotkeySettingsTab').click();

    // Add some hotkeys via localStorage
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+D', tagLabel: 'D', key: 'd', ctrlKey: true },
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true },
          { type: 'keyboard', label: 'Ctrl+C', tagLabel: 'C', key: 'c', ctrlKey: true },
          { type: 'keyboard', label: 'Ctrl+B', tagLabel: 'B', key: 'b', ctrlKey: true }
        ]
      };
      localStorage.setItem('sportsDashcam_settings', JSON.stringify(settings));
    });

    // Reload from Playwright: it waits for the new page (in-page reload raced)
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);

    // Open settings again
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Check that hotkeys are displayed in sorted order (A, B, C, D)
    const hotkeyItems = page.locator('.hotkey-item');
    await expect(hotkeyItems).toHaveCount(4);

    // First item should be scene A
    const firstItem = hotkeyItems.nth(0);
    await expect(firstItem.locator('.scene-badge')).toHaveText('A');
    await expect(firstItem.locator('.hotkey-label-text')).toHaveText('Ctrl+A');

    // Second item should be scene B
    const secondItem = hotkeyItems.nth(1);
    await expect(secondItem.locator('.scene-badge')).toHaveText('B');
    await expect(secondItem.locator('.hotkey-label-text')).toHaveText('Ctrl+B');

    // Third item should be scene C
    const thirdItem = hotkeyItems.nth(2);
    await expect(thirdItem.locator('.scene-badge')).toHaveText('C');
    await expect(thirdItem.locator('.hotkey-label-text')).toHaveText('Ctrl+C');

    // Fourth item should be scene D
    const fourthItem = hotkeyItems.nth(3);
    await expect(fourthItem.locator('.scene-badge')).toHaveText('D');
    await expect(fourthItem.locator('.hotkey-label-text')).toHaveText('Ctrl+D');
  });

  test('should display scene badges with correct colors', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true },
          { type: 'keyboard', label: 'Ctrl+B', tagLabel: 'B', key: 'b', ctrlKey: true }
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

    // Check scene A color (red)
    const sceneABadge = page.locator('.hotkey-item').nth(0).locator('.scene-badge');
    const sceneAColor = await sceneABadge.evaluate(el => window.getComputedStyle(el).backgroundColor);
    expect(sceneAColor).toBe('rgb(244, 67, 54)'); // #F44336

    // Check scene B color (blue)
    const sceneBBadge = page.locator('.hotkey-item').nth(1).locator('.scene-badge');
    const sceneBColor = await sceneBBadge.evaluate(el => window.getComputedStyle(el).backgroundColor);
    expect(sceneBColor).toBe('rgb(33, 150, 243)'); // #2196F3
  });

  test('each hotkey item should have a delete button', async ({ page }) => {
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

    const hotkeyItem = page.locator('.hotkey-item').first();
    const deleteBtn = hotkeyItem.locator('.hotkey-delete');

    await expect(deleteBtn).toBeVisible();
    await expect(deleteBtn.locator('.material-icons')).toHaveText('delete');
  });

  test('should not display duplicate hotkeys', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true },
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true }, // duplicate
          { type: 'keyboard', label: 'Ctrl+B', tagLabel: 'B', key: 'b', ctrlKey: true }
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

    // Should only show 2 hotkeys (duplicate removed)
    const hotkeyItems = page.locator('.hotkey-item');
    await expect(hotkeyItems).toHaveCount(2);
  });

  test('old gesture hotkeys are dropped; keys show the keyboard icon', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true },
          { type: 'gesture', label: 'Swipe Right', tagLabel: 'B', gestureType: 'swipe', direction: 'right' }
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

    // Only the key is left: gestures came from the old lock screen
    await expect(page.locator('.hotkey-item')).toHaveCount(1);
    await expect(page.locator('.hotkey-item .hotkey-type-icon')).toHaveText('keyboard');
    expect(await page.evaluate(() => window.sportsDashcamApp.settings.hotkeys.map(h => h.type))).toEqual(['keyboard']);
  });

  test('deleting a hotkey should remove it from the list', async ({ page }) => {
    await page.evaluate(() => {
      const settings = {
        preTagDuration: 10,
        postTagDuration: 2,
        tagLabelCount: 4,
        enabledTags: ['A', 'B', 'C', 'D'],
        hotkeys: [
          { type: 'keyboard', label: 'Ctrl+A', tagLabel: 'A', key: 'a', ctrlKey: true },
          { type: 'keyboard', label: 'Ctrl+B', tagLabel: 'B', key: 'b', ctrlKey: true }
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

    // Initially 2 hotkeys
    await expect(page.locator('.hotkey-item')).toHaveCount(2);

    // Delete the first hotkey
    await page.locator('.hotkey-item').first().locator('.hotkey-delete').click();

    // Should now have 1 hotkey
    await expect(page.locator('.hotkey-item')).toHaveCount(1);

    // Remaining hotkey should be scene B
    await expect(page.locator('.hotkey-item').first().locator('.scene-badge')).toHaveText('B');
  });
});
