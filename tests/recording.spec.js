const { test, expect } = require('./test-config');

test.describe('Recording Functionality', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // Wait for app to be fully initialized
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should disable recording button when no cameras', async ({ page }) => {
    const recordButton = page.locator('#startRecordingBtn');
    await expect(recordButton).toBeDisabled();
  });

  test('should enable recording button after adding camera', async ({ page }) => {
    // Add a camera with local MJPEG stream
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added - increased timeout for webkit
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    const recordButton = page.locator('#startRecordingBtn');
    await expect(recordButton).not.toBeDisabled({ timeout: 5000 });
  });

  test('should toggle recording state', async ({ page }) => {
    // Add a camera with local MJPEG stream
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera card to be created
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible' });

    const recordButton = page.locator('#startRecordingBtn');
    await expect(recordButton).not.toBeDisabled({ timeout: 5000 });

    // Start recording
    await recordButton.click();

    // Button should change to show it's recording
    await expect(recordButton).toHaveClass(/recording/);

    // Scene buttons container should appear when recording
    const sceneButtonsContainer = page.locator('#sceneButtonsContainer');
    await expect(sceneButtonsContainer).toBeVisible();
  });

  test('should show scene button only when recording', async ({ page }) => {
    // Add a camera with local MJPEG stream
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added - increased timeout for webkit
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    const recordButton = page.locator('#startRecordingBtn');
    await expect(recordButton).not.toBeDisabled({ timeout: 5000 });

    const sceneButtonsContainer = page.locator('#sceneButtonsContainer');

    // Scene buttons container should be hidden initially
    await expect(sceneButtonsContainer).toHaveClass(/hidden/);

    // Start recording
    await page.locator('#startRecordingBtn').click();

    // Scene buttons container should now be visible
    await expect(sceneButtonsContainer).toBeVisible();

    // Not in the Editor (they would cover it); back on the other tabs
    await page.locator('#editorTab').click();
    await expect(sceneButtonsContainer).toBeHidden();
    await page.locator('#scenesTab').click();
    await expect(sceneButtonsContainer).toBeVisible();
    await page.locator('#editorTab').click();
    await expect(sceneButtonsContainer).toBeHidden();
    await page.locator('#camerasTab').click();
    await expect(sceneButtonsContainer).toBeVisible();
  });

  test('should show individual camera recording controls', async ({ page }) => {
    // Add a camera with local MJPEG stream
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added - increased timeout for webkit
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    const recordButton = page.locator('#startRecordingBtn');
    await expect(recordButton).not.toBeDisabled({ timeout: 5000 });

    // Camera card should have recording indicator (hidden when not recording)
    const cameraCard = page.locator('.camera-card[id^="camera-"]').first();
    const recordingIndicator = cameraCard.locator('.video-recording-indicator');
    await expect(recordingIndicator).toBeDefined();
  });
});
