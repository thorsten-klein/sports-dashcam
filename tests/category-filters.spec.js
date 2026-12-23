const { test, expect, setSceneCount, addScene } = require('./test-config');

test.describe('Scene Category Filters', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // Wait for app to be fully initialized
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should show category filters in Video Scenes tab', async ({ page }) => {
    await page.locator('#scenesTab').click();

    // Should have scene filters
    const sceneFilters = page.locator('.scene-filter');
    await expect(sceneFilters).toHaveCount(10);
  });

  test('should show only configured number of category filters', async ({ page }) => {
    // Set scene label count to 5
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 5);
    await page.locator('#closeSettings').click();

    // Open Video Scenes tab
    await addScene(page);
    await page.locator('#scenesTab').click();

    // Only 5 filters should be visible
    const visibleFilters = page.locator('.scene-filter:visible');
    await expect(visibleFilters).toHaveCount(5);
  });

  test('should have all filters enabled by default', async ({ page }) => {
    await page.locator('#scenesTab').click();

    const activeFilters = page.locator('.scene-filter.active');
    await expect(activeFilters).toHaveCount(10);
  });

  test('should toggle filter when clicked', async ({ page }) => {
    await addScene(page);
    await page.locator('#scenesTab').click();

    const filterA = page.locator('.scene-filter[data-category="A"]');
    await expect(filterA).toHaveClass(/active/);

    // Click to disable
    await filterA.click();
    await expect(filterA).not.toHaveClass(/active/);

    // Click to enable again
    await filterA.click();
    await expect(filterA).toHaveClass(/active/);
  });

  test('should filter scenes based on enabled categories', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording
    await expect(page.locator('#startRecordingBtn')).not.toBeDisabled({ timeout: 5000 });
    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);

    // Create a scene with label A
    await page.locator('#sceneButtonA').click();
    await page.waitForTimeout(300);

    // Go to scenes tab
    await page.locator('#scenesTab').click();
    await page.waitForTimeout(200);

    // Scene with category A should be visible
    const sceneWithCategoryA = page.locator('.scene-item[data-category="A"]');
    await expect(sceneWithCategoryA).toBeVisible();

    // Disable category A filter
    await page.locator('.scene-filter[data-category="A"]').click();
    await page.waitForTimeout(100);

    // Scene with category A should now be hidden
    const isHidden = await page.evaluate(() => {
      const scene = document.querySelector('.scene-item[data-category="A"]');
      return scene && scene.style.display === 'none';
    });
    expect(isHidden).toBe(true);

    // Re-enable category A filter
    await page.locator('.scene-filter[data-category="A"]').click();
    await page.waitForTimeout(100);

    // Scene should be visible again
    const isVisible = await page.evaluate(() => {
      const scene = document.querySelector('.scene-item[data-category="A"]');
      return scene && scene.style.display !== 'none';
    });
    expect(isVisible).toBe(true);
  });

  test('should show category indicator on scene items', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();

    // Start recording and create a scene
    await expect(page.locator('#startRecordingBtn')).not.toBeDisabled({ timeout: 5000 });
    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);
    await page.locator('#sceneButtonA').click();

    // Go to scenes tab
    await page.locator('#scenesTab').click();

    // Should have category indicator
    const categoryIndicator = page.locator('.scene-category-indicator').first();
    await expect(categoryIndicator).toBeVisible();
    await expect(categoryIndicator).toContainText('A');
  });
});

test.describe('Scene Button Colors', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // The app is ready (slow machines: else a click can come too early)
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should show up to 10 scene buttons', async ({ page }) => {
    // Set scene label count to 10
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 10);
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
    await expect(page.locator('#startRecordingBtn')).not.toBeDisabled({ timeout: 5000 });
    await page.locator('#startRecordingBtn').click();

    // All 10 scene buttons should be visible
    await expect(page.locator('#sceneButtonA')).toBeVisible();
    await expect(page.locator('#sceneButtonB')).toBeVisible();
    await expect(page.locator('#sceneButtonC')).toBeVisible();
    await expect(page.locator('#sceneButtonD')).toBeVisible();
    await expect(page.locator('#sceneButtonE')).toBeVisible();
    await expect(page.locator('#sceneButtonF')).toBeVisible();
    await expect(page.locator('#sceneButtonG')).toBeVisible();
    await expect(page.locator('#sceneButtonH')).toBeVisible();
    await expect(page.locator('#sceneButtonI')).toBeVisible();
    await expect(page.locator('#sceneButtonJ')).toBeVisible();
  });

  test('should have correct labels on all scene buttons', async ({ page }) => {
    // Set scene label count to 10
    await page.locator('#settingsBtn').click();
    await setSceneCount(page, 10);
    await page.locator('#closeSettings').click();

    // Add a camera and start recording
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    await expect(page.locator('#startRecordingBtn')).not.toBeDisabled({ timeout: 5000 });
    await page.locator('#startRecordingBtn').click();

    // Check all button labels
    await expect(page.locator('#sceneButtonA')).toContainText('Scene A');
    await expect(page.locator('#sceneButtonB')).toContainText('Scene B');
    await expect(page.locator('#sceneButtonC')).toContainText('Scene C');
    await expect(page.locator('#sceneButtonD')).toContainText('Scene D');
    await expect(page.locator('#sceneButtonE')).toContainText('Scene E');
    await expect(page.locator('#sceneButtonF')).toContainText('Scene F');
    await expect(page.locator('#sceneButtonG')).toContainText('Scene G');
    await expect(page.locator('#sceneButtonH')).toContainText('Scene H');
    await expect(page.locator('#sceneButtonI')).toContainText('Scene I');
    await expect(page.locator('#sceneButtonJ')).toContainText('Scene J');
  });
});
