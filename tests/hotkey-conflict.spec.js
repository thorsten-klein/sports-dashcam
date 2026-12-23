const { test, expect } = require('./test-config');

test.describe('Hotkey Conflict Detection', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
  });

  test('should detect keyboard hotkey conflict and allow reassignment', async ({ page }) => {
    // Open settings and switch to hotkeys tab
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Wait for hotkeys list to render - ensure at least one hotkey item exists
    await page.locator('.hotkey-item').first().waitFor({ state: 'visible', timeout: 2000 });

    // Verify Scene A has KeyA by checking for hotkey-item containing scene badge "A" and label "a"
    const sceneAWithA = page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("A")') })
      .filter({ has: page.locator('.hotkey-label-text:text-is("Shift+A")') });
    await expect(sceneAWithA.first()).toBeVisible();

    // Select Scene B by scrolling into view first
    const sceneBBadge = page.locator('.scene-selector-badge:has-text("B")');
    await sceneBBadge.scrollIntoViewIfNeeded();
    await sceneBBadge.click();

    // Click detect hotkey button
    await page.locator('#detectHotkey').click();

    // Wait for detector to appear
    await expect(page.locator('#hotkeyDetector')).toBeVisible();

    // Focus the detector to ensure it receives keyboard events
    await page.locator('#hotkeyDetector').click();

    // Press 'a' key
    await page.keyboard.press('Shift+A');

    // Wait for confirm button to appear and click it
    await expect(page.locator('#confirmDetectHotkey')).toBeVisible();
    await page.locator('#confirmDetectHotkey').click();

    // Wait for conflict dialog to appear
    await expect(page.locator('#hotkeyConflictDialog.active')).toBeVisible({ timeout: 5000 });

    // Verify conflict message
    const message = page.locator('#hotkeyConflictMessage');
    await expect(message).toContainText('already assigned to Scene A');
    await expect(message).toContainText('reassign it to Scene B');

    // Click Reassign button
    await page.locator('#confirmHotkeyConflict').click();

    // Wait for dialog to close
    await expect(page.locator('#hotkeyConflictDialog.active')).not.toBeVisible();
    await page.waitForTimeout(500);

    // Verify Scene B now has KeyA (note: manually added hotkeys have uppercase single letter labels)
    const sceneBWithA = page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("B")') })
      .filter({ has: page.locator('.hotkey-label-text:text-is("Shift+A")') }); // uppercase because manually added
    await expect(sceneBWithA.first()).toBeVisible();

    // Verify Scene A no longer has KeyA
    const sceneAWithAAfter = page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("A")') })
      .filter({ has: page.locator('.hotkey-label-text:text-is("Shift+A")') });
    const countAfter = await sceneAWithAAfter.count();
    expect(countAfter).toBe(0);
  });

  test('should cancel hotkey reassignment when user declines', async ({ page }) => {
    // Open settings and switch to hotkeys tab
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Wait for hotkeys list to render
    await page.locator('.hotkey-item').first().waitFor({ state: 'visible', timeout: 2000 });

    // Verify Scene A has KeyA before
    const sceneAWithABefore = page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("A")') })
      .filter({ has: page.locator('.hotkey-label-text:text-is("Shift+A")') });
    await expect(sceneAWithABefore.first()).toBeVisible();

    // Select Scene B
    const sceneBBadge = page.locator('.scene-selector-badge:has-text("B")');
    await sceneBBadge.scrollIntoViewIfNeeded();
    await sceneBBadge.click();

    // Click detect hotkey button
    await page.locator('#detectHotkey').click();
    await expect(page.locator('#hotkeyDetector')).toBeVisible();

    // Focus the detector to ensure it receives keyboard events
    await page.locator('#hotkeyDetector').click();

    // Press 'a' key
    await page.keyboard.press('Shift+A');

    // Wait for confirm button to appear and click it
    await expect(page.locator('#confirmDetectHotkey')).toBeVisible();
    await page.locator('#confirmDetectHotkey').click();

    // Wait for conflict dialog to appear
    await expect(page.locator('#hotkeyConflictDialog.active')).toBeVisible({ timeout: 5000 });

    // Verify conflict message
    await expect(page.locator('#hotkeyConflictMessage')).toContainText('already assigned to Scene A');

    // Click Cancel button
    await page.locator('#cancelHotkeyConflict').click();

    // Wait for dialog to close
    await expect(page.locator('#hotkeyConflictDialog.active')).not.toBeVisible();
    await page.waitForTimeout(500);

    // Verify Scene A still has KeyA
    const sceneAWithAAfter = page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("A")') })
      .filter({ has: page.locator('.hotkey-label-text:text-is("Shift+A")') });
    await expect(sceneAWithAAfter.first()).toBeVisible();

    // Verify Scene B does NOT have KeyA
    const sceneBWithA = page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("B")') })
      .filter({ has: page.locator('.hotkey-label-text:text-is("Shift+A")') });
    const countB = await sceneBWithA.count();
    expect(countB).toBe(0);
  });

  test('should allow same hotkey for same scene without conflict', async ({ page }) => {
    // Open settings and switch to hotkeys tab
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Wait for hotkeys list to render
    await page.locator('.hotkey-item').first().waitFor({ state: 'visible', timeout: 2000 });

    // Count all Scene A hotkeys before (not just lowercase 'a')
    const countBefore = await page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("A")') })
      .count();

    // Select Scene A (same scene)
    const sceneABadge = page.locator('.scene-selector-badge:has-text("A")');
    await sceneABadge.scrollIntoViewIfNeeded();
    await sceneABadge.click();

    // Click detect hotkey button
    await page.locator('#detectHotkey').click();
    await expect(page.locator('#hotkeyDetector')).toBeVisible();

    // Focus the detector to ensure it receives keyboard events
    await page.locator('#hotkeyDetector').click();

    // Press 'a' key (already assigned to Scene A)
    await page.keyboard.press('a');

    // Wait for confirm button to appear and click it
    await expect(page.locator('#confirmDetectHotkey')).toBeVisible();
    await page.locator('#confirmDetectHotkey').click();

    // Wait for detection to complete
    await page.waitForTimeout(500);

    // Verify no conflict dialog appeared (since it's the same scene)
    await expect(page.locator('#hotkeyConflictDialog.active')).not.toBeVisible();

    // Verify Scene A total hotkeys increased by 1 (duplicate allowed for same scene)
    const countAfter = await page.locator('.hotkey-item')
      .filter({ has: page.locator('.scene-badge:has-text("A")') })
      .count();
    expect(countAfter).toBe(countBefore + 1);
  });

  test('should detect modifier key conflicts', async ({ page }) => {
    // Open settings and switch to hotkeys tab
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    // Wait for hotkeys list to render
    await page.locator('.hotkey-item').first().waitFor({ state: 'visible', timeout: 2000 });

    // Select Scene A and add Ctrl+A
    const sceneABadge = page.locator('.scene-selector-badge:has-text("A")');
    await sceneABadge.scrollIntoViewIfNeeded();
    await sceneABadge.click();
    await page.locator('#detectHotkey').click();
    await expect(page.locator('#hotkeyDetector')).toBeVisible();

    // Focus the detector to ensure it receives keyboard events
    await page.locator('#hotkeyDetector').click();

    // Press Ctrl+A
    await page.keyboard.press('Control+a');

    // Wait for confirm button to appear and click it
    await expect(page.locator('#confirmDetectHotkey')).toBeVisible();
    await page.locator('#confirmDetectHotkey').click();

    // Wait for hotkey to be added
    await page.waitForTimeout(500);

    // Verify Scene A now has Ctrl+A
    const sceneACtrlA = page.locator('.hotkey-item').filter({
      has: page.locator('.scene-badge:has-text("A")'),
      hasText: 'Ctrl+a'
    });
    await expect(sceneACtrlA.first()).toBeVisible();

    // Now try to assign Ctrl+A to Scene B
    const sceneBBadge = page.locator('.scene-selector-badge:has-text("B")');
    await sceneBBadge.scrollIntoViewIfNeeded();
    await sceneBBadge.click();
    await page.locator('#detectHotkey').click();
    await expect(page.locator('#hotkeyDetector')).toBeVisible();

    // Focus the detector to ensure it receives keyboard events
    await page.locator('#hotkeyDetector').click();

    // Press Ctrl+A again
    await page.keyboard.press('Control+a');

    // Wait for confirm button to appear and click it
    await expect(page.locator('#confirmDetectHotkey')).toBeVisible();
    await page.locator('#confirmDetectHotkey').click();

    // Wait for conflict dialog to appear
    await expect(page.locator('#hotkeyConflictDialog.active')).toBeVisible({ timeout: 5000 });

    // Verify conflict message
    const message = page.locator('#hotkeyConflictMessage');
    await expect(message).toContainText('already assigned to Scene A');
    await expect(message).toContainText('Ctrl+A'); // uppercase A in the label

    // Click Reassign button
    await page.locator('#confirmHotkeyConflict').click();

    // Wait for dialog to close
    await expect(page.locator('#hotkeyConflictDialog.active')).not.toBeVisible();
    await page.waitForTimeout(500);

    // Verify Scene B has Ctrl+A
    const sceneBCtrlA = page.locator('.hotkey-item').filter({
      has: page.locator('.scene-badge:has-text("B")'),
      hasText: 'Ctrl+a'
    });
    await expect(sceneBCtrlA.first()).toBeVisible();
  });
});
