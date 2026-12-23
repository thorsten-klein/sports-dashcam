const { test, expect } = require('./test-config');

test.describe('Settings Management', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Buttons work only after the app has started
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should open settings dialog', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    const dialog = page.locator('#settingsDialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Settings');
  });

  test('the dialog keeps its size in each tab', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    const box = page.locator('#settingsDialog .dialog-settings');
    await expect(box).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)'); // grown in
    const size = async () => { const b = await box.boundingBox(); return [Math.round(b.width), Math.round(b.height)]; };
    const first = await size();
    for (const id of ['teamsSettingsTab', 'presetsSettingsTab', 'hotkeySettingsTab', 'remoteSettingsTab', 'devicesSettingsTab', 'editorSettingsTab', 'studioSettingsTab', 'projectSettingsTab', 'appSettingsTab']) {
      await page.locator(`#${id}`).click();
      await expect(page.locator(`#${id.replace('Tab', 'Content')}`)).toBeVisible();
      expect(await size(), id).toEqual(first);
    }
  });

  test('should close settings dialog', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#closeSettings').click();
    const dialog = page.locator('#settingsDialog');
    await expect(dialog).not.toHaveClass(/active/);
  });

  test('should have settings tabs', async ({ page }) => {
    await page.locator('#settingsBtn').click();

    await expect(page.locator('#generalSettingsTab')).toBeVisible();
    await expect(page.locator('#hotkeySettingsTab')).toBeVisible();
  });

  test('should switch between settings tabs', async ({ page }) => {
    await page.locator('#settingsBtn').click();

    // General (language) is the first tab, active by default
    await expect(page.locator('.settings-tab').first()).toHaveAttribute('id', 'appSettingsTab');
    await expect(page.locator('#appSettingsTab')).toHaveClass(/active/);
    await expect(page.locator('#appSettingsContent')).not.toHaveClass(/hidden/);
    await expect(page.locator('#generalSettingsContent')).toHaveClass(/hidden/);

    // Dashcam
    await page.locator('#generalSettingsTab').click();
    await expect(page.locator('#generalSettingsContent')).not.toHaveClass(/hidden/);
    await expect(page.locator('#appSettingsContent')).toHaveClass(/hidden/);

    // Switch to hotkey tab
    await page.locator('#hotkeySettingsTab').click();
    await expect(page.locator('#hotkeySettingsTab')).toHaveClass(/active/);
    await expect(page.locator('#hotkeySettingsContent')).not.toHaveClass(/hidden/);
    await expect(page.locator('#generalSettingsContent')).toHaveClass(/hidden/);
  });

  test('should show pre-scene and post-scene duration settings', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    await expect(page.locator('#preTagDuration')).toBeVisible();
    await expect(page.locator('#postTagDuration')).toBeVisible();
    await expect(page.locator('label[for="preTagDuration"]')).toContainText('Time Before Scene');
    await expect(page.locator('label[for="postTagDuration"]')).toContainText('Time After Scene');
  });

  test('- and + of the scene times: 1 goes to 0, not 9; grey at 0 and at 120', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    for (const [name, id] of [['preScene', 'preTagDuration'], ['postScene', 'postTagDuration']]) {
      const input = page.locator(`#${id}`);
      const less = page.locator(`#${name}Decrease`);
      const more = page.locator(`#${name}Increase`);
      await input.fill('1');
      await expect(less).toBeEnabled();
      await less.click();
      await expect(input).toHaveValue('0');
      await expect(less).toBeDisabled();
      await more.click();
      await expect(input).toHaveValue('1');
      await expect(less).toBeEnabled();
      await input.fill('120');
      await expect(more).toBeDisabled();
    }
  });

  test('the mouse wheel on a number: up is +, down is -, within the limits', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    const input = page.locator('#postTagDuration');
    await input.fill('1');
    await input.hover();
    await page.mouse.wheel(0, -100);
    await expect(input).toHaveValue('2');
    await page.mouse.wheel(0, 100);
    await page.mouse.wheel(0, 100);
    await page.mouse.wheel(0, 100); // not below 0
    await expect(input).toHaveValue('0');
    await expect(page.locator('#postSceneDecrease')).toBeDisabled();
  });

  test('each number shows its default value', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    const text = (id) => page.locator(`[data-default-for="${id}"]`);
    await expect(text('preTagDuration')).toHaveText('Default: 10 s');
    await expect(text('postTagDuration')).toHaveText('Default: 2 s');
    await expect(text('fullVideoMinutes')).toHaveText('Default: 60 min');
    await expect(text('timeshiftMinutes')).toHaveText('Default: 15 min');
    await expect(text('enabledTags')).toHaveText('Default: A B C D');
    await expect(text('editorFreezeSeconds')).toHaveText('Default: 2 s');
    await expect(text('editorLineWidth')).toHaveText('Default: 4');
  });

  test('a saved 0 shows - grey when the dialog opens', async ({ page }) => {
    await page.evaluate(() => { window.sportsDashcamApp.settings.postTagDuration = 0; });
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#postTagDuration')).toHaveValue('0');
    await expect(page.locator('#postSceneDecrease')).toBeDisabled();
    await expect(page.locator('#preSceneDecrease')).toBeEnabled();
  });

  test('should increment pre-scene duration', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    const preSceneInput = page.locator('#preTagDuration');
    const initialValue = await preSceneInput.inputValue();

    await page.locator('#preSceneIncrease').click();

    const newValue = await preSceneInput.inputValue();
    expect(parseInt(newValue)).toBeGreaterThan(parseInt(initialValue));
  });

  test('should decrement pre-scene duration', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    const preSceneInput = page.locator('#preTagDuration');
    const initialValue = await preSceneInput.inputValue();

    await page.locator('#preSceneDecrease').click();

    const newValue = await preSceneInput.inputValue();
    expect(parseInt(newValue)).toBeLessThan(parseInt(initialValue));
  });

  test('should save settings', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    // Change pre-scene duration
    await page.locator('#preTagDuration').fill('15');
    await page.locator('#postTagDuration').fill('5');

    // Save settings
    await page.locator('#closeSettings').click();

    // Dialog should close
    await expect(page.locator('#settingsDialog')).not.toHaveClass(/active/);

    // Reopen and verify settings persisted
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    await expect(page.locator('#preTagDuration')).toHaveValue('15');
    await expect(page.locator('#postTagDuration')).toHaveValue('5');
  });

  test('should show hotkey controls', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    await expect(page.locator('#detectHotkey')).toBeVisible();
    await expect(page.locator('#sceneSelector')).toBeVisible();
  });

  test('should open hotkey detector', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    await page.locator('#detectHotkey').click();

    const detector = page.locator('#hotkeyDetector');
    await expect(detector).not.toHaveClass(/hidden/);
    await expect(detector).toContainText('Press any key combination');
  });

  test('should cancel hotkey detection', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();

    await page.locator('#detectHotkey').click();
    await page.locator('#cancelDetectHotkey').click();

    const detector = page.locator('#hotkeyDetector');
    await expect(detector).toHaveClass(/hidden/);
  });

});
