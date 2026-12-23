const { test, expect, setSceneCount } = require('./test-config');

test.describe('Scene Buttons', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // Buttons work only after the app has started
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    // Disable CSS transitions so dialog open is instant — prevents a WebKit race where
    // the dialog's scale animation shifts input positions while Playwright fills them,
    // causing keystrokes to land on the wrong input.
    await page.addStyleTag({ content: '*, *::before, *::after { transition-duration: 0ms !important; animation-duration: 0ms !important; }' });
  });

  test('should not show scene buttons when not recording', async ({ page }) => {
    const sceneButtonsContainer = page.locator('#sceneButtonsContainer');
    await expect(sceneButtonsContainer).toHaveClass(/hidden/);
  });

  test('should show scene buttons when recording', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // Scene buttons should appear
    const sceneButtonsContainer = page.locator('#sceneButtonsContainer');
    await expect(sceneButtonsContainer).not.toHaveClass(/hidden/);
  });

  test('should show all 4 scene buttons by default', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // All 4 scene buttons should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toBeVisible();
    await expect(page.locator('#sceneButtonC')).toBeVisible();
    await expect(page.locator('#sceneButtonD')).toBeVisible();
  });

  test('should have correct labels on scene buttons', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // Check button labels
    await expect(page.locator('#sceneButtonA')).toContainText('Scene A');
    await expect(page.locator('#sceneButtonB')).toContainText('Scene B');
    await expect(page.locator('#sceneButtonC')).toContainText('Scene C');
    await expect(page.locator('#sceneButtonD')).toContainText('Scene D');
  });

  test('should create scene with label when clicking scene button', async ({ page }) => {
    // Add a camera with local MJPEG stream
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });

    // Start recording
    await startRecordingBtn.click();

    // Wait a bit so there's video to save scenes
    await page.waitForTimeout(500);

    // Click Scene A button
    await page.locator('#sceneButtonA').click();

    // The live picture stays; the scene is in the Scenes tab
    await expect(page.locator('#camerasTab')).toHaveClass(/active/);
    await page.locator('#scenesTab').click();

    // Check that a scene was created
    const savedSceneItem = page.locator('.scene-item').first();
    await expect(savedSceneItem).toBeVisible();

    // Wait a bit for scene to be fully saved to localStorage
    await page.waitForTimeout(200);

    // Check that the scene has label A stored in localStorage
    const scenes = await page.evaluate(() => {
      const data = localStorage.getItem('sportsDashcam_tags');
      return data ? JSON.parse(data) : [];
    });

    expect(scenes.length).toBe(1);
    expect(scenes[0].label).toBe('A');
  });

  test('should create scenes with different labels', async ({ page }) => {
    // Add a camera with local MJPEG stream
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });

    // Start recording
    await startRecordingBtn.click();

    // Wait a bit so there's video to save scenes
    await page.waitForTimeout(500);

    // Click Scene A button
    await page.locator('#sceneButtonA').click();

    // Wait for scene to be created (longer wait to ensure different timestamps/filenames)
    await page.waitForTimeout(1500);

    // Click Scene B button
    await page.locator('#sceneButtonB').click();

    // Wait for scene to be fully created before checking localStorage
    await page.waitForTimeout(500);

    // Check that both scenes were created with different labels
    const scenes = await page.evaluate(() => {
      const data = localStorage.getItem('sportsDashcam_tags');
      return data ? JSON.parse(data) : [];
    });

    expect(scenes.length).toBe(2);
    expect(scenes[0].label).toBe('B'); // Newest scene first
    expect(scenes[1].label).toBe('A');
  });

  test('should hide scene buttons when stopping recording', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // Scene buttons should appear
    const sceneButtonsContainer = page.locator('#sceneButtonsContainer');
    await expect(sceneButtonsContainer).not.toHaveClass(/hidden/);

    // Stop recording
    await startRecordingBtn.click();

    // Scene buttons should be hidden
    await expect(sceneButtonsContainer).toHaveClass(/hidden/);
  });
});

test.describe('Scene Button Settings', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.addStyleTag({ content: '*, *::before, *::after { transition-duration: 0ms !important; animation-duration: 0ms !important; }' });
  });

  test('Settings show the letters A to J; A B C D are on by default', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    const toggles = page.locator('#sceneToggles .scene-toggle');
    await expect(toggles).toHaveText(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']);
    await expect(page.locator('#sceneToggles .scene-toggle.on')).toHaveText(['A', 'B', 'C', 'D']);
    await expect(page.locator('[data-scene="A"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-scene="E"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-default-for="enabledTags"]')).toHaveText('Default: A B C D');
  });

  test('on: with a white ring; off: grey', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    const look = (label) => page.locator(`[data-scene="${label}"]`).evaluate(el => {
      const style = getComputedStyle(el);
      return { ring: style.boxShadow.includes('255, 255, 255'), grey: style.filter.includes('grayscale') };
    });
    expect(await look('A')).toEqual({ ring: true, grey: false });
    expect(await look('E')).toEqual({ ring: false, grey: true });
  });

  test('any letters can be switched on and off; at least one stays on', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    const on = page.locator('#sceneToggles .scene-toggle.on');
    await page.locator('[data-scene="G"]').click();
    await page.locator('[data-scene="B"]').click();
    await expect(on).toHaveText(['A', 'C', 'D', 'G']);
    for (const label of ['A', 'C', 'D']) await page.locator(`[data-scene="${label}"]`).click();
    await expect(on).toHaveText(['G']);
    // The last one stays on
    await page.locator('[data-scene="G"]').click();
    await expect(on).toHaveText(['G']);
    await expect(page.locator('#toastMessage')).toContainText('At least one scene button stays on');
  });

  test('should save the chosen letters', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    await page.locator('[data-scene="B"]').click();
    await page.locator('[data-scene="J"]').click();
    await page.locator('#closeSettings').click();
    const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_settings')));
    expect(settings.enabledTags).toEqual(['A', 'C', 'D', 'J']);
    expect(settings.tagLabelCount).toBeUndefined();
  });

  test('a changed letter is saved at once, without a Save button', async ({ page }) => {
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    await page.locator('[data-scene="E"]').click();
    await page.locator('#closeSettings').click();
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    await expect(page.locator('#sceneToggles .scene-toggle.on')).toHaveText(['A', 'B', 'C', 'D', 'E']);
  });

  test('should persist scene label count after page reload', async ({ page }) => {
    // Set scene label count to 2
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 2);
    await page.locator('#closeSettings').click();

    // Reload page
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);

    // Open settings again
    await page.locator('#settingsBtn').click();

    // Still A and B
    await expect(page.locator('#sceneToggles .scene-toggle.on')).toHaveText(['A', 'B']);
  });

  test('should show only configured number of scene buttons', async ({ page }) => {
    // Set scene label count to 2
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 2);
    await page.locator('#closeSettings').click();

    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // Only Scene A and Scene B should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toBeVisible();
    await expect(page.locator('#sceneButtonC')).toHaveClass(/hidden/);
    await expect(page.locator('#sceneButtonD')).toHaveClass(/hidden/);
  });

  test('should show only 1 scene button when configured', async ({ page }) => {
    // Set scene label count to 1
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 1);
    await page.locator('#closeSettings').click();

    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // Only Scene A should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toHaveClass(/hidden/);
    await expect(page.locator('#sceneButtonC')).toHaveClass(/hidden/);
    await expect(page.locator('#sceneButtonD')).toHaveClass(/hidden/);
  });

  test('should show all 4 scene buttons when configured', async ({ page }) => {
    // Set scene label count to 4
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 4);
    await page.locator('#closeSettings').click();

    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // All 4 scene buttons should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toBeVisible();
    await expect(page.locator('#sceneButtonC')).toBeVisible();
    await expect(page.locator('#sceneButtonD')).toBeVisible();
  });

  test('should update visible scene buttons when changing setting while recording', async ({ page }) => {
    // Add a camera and start recording with 4 buttons
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    // Start recording
    const startRecordingBtn = page.locator('#startRecordingBtn');
    await expect(startRecordingBtn).not.toBeDisabled({ timeout: 10000 });
    await startRecordingBtn.click();

    // All 4 should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toBeVisible();
    await expect(page.locator('#sceneButtonC')).toBeVisible();
    await expect(page.locator('#sceneButtonD')).toBeVisible();

    // Change setting to 2
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 2);
    await page.locator('#closeSettings').click();

    // Wait for settings to be applied
    await page.waitForTimeout(300);

    // Now only 2 should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toBeVisible();
    await expect(page.locator('#sceneButtonC')).toHaveClass(/hidden/);
    await expect(page.locator('#sceneButtonD')).toHaveClass(/hidden/);
  });
});
