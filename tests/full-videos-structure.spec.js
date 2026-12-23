const { test, expect } = require('./test-config');

test.describe('Full Videos Structure', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // Wait for app to be fully initialized
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('should have scene-content wrapper in full video items', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    // Start recording to create a full video entry
    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);

    // Go to Full Videos tab
    await page.locator('#fullVideosTab').click();
    await page.waitForTimeout(200);

    // Check that full video item has scene-content wrapper
    const hasSceneContent = await page.evaluate(() => {
      const fullVideoItem = document.querySelector('#fullVideosList .scene-item');
      if (!fullVideoItem) return false;
      const sceneContent = fullVideoItem.querySelector('.scene-content');
      return sceneContent !== null;
    });

    expect(hasSceneContent).toBe(true);
  });

  test('should have scene-delete button on the right in full video items', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    // Start recording
    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);

    // Go to Full Videos tab
    await page.locator('#fullVideosTab').click();
    await page.waitForTimeout(200);

    // Check scene-delete is inside scene-header
    const deleteButtonStructure = await page.evaluate(() => {
      const fullVideoItem = document.querySelector('#fullVideosList .scene-item');
      if (!fullVideoItem) return null;

      const sceneHeader = fullVideoItem.querySelector('.scene-content .scene-header');
      if (!sceneHeader) return null;

      const deleteButton = sceneHeader.querySelector('.scene-delete');
      return deleteButton !== null;
    });

    expect(deleteButtonStructure).toBe(true);
  });

  test('should not show scene-badge in full video items', async ({ page }) => {
    // Add a camera
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    // Start recording
    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);

    // Go to Full Videos tab
    await page.locator('#fullVideosTab').click();
    await page.waitForTimeout(200);

    // scene-badge should not exist in full video items
    const sceneBadge = page.locator('#fullVideosList .scene-item .scene-badge');
    await expect(sceneBadge).toHaveCount(0);
  });

  test('should match scene items structure (without category indicator)', async ({ page }) => {
    // Add camera and create both a scene and a full video
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').click();
    await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
    await page.locator('#confirmAddCamera').click();
    await page.locator('.camera-card[id^="camera-"]').waitFor({ state: 'visible', timeout: 5000 });

    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);

    // Create a scene
    await page.locator('#sceneButtonA').click();
    await page.waitForTimeout(300);

    // Compare structures
    const structures = await page.evaluate(() => {
      // Get scene item structure
      const savedSceneItem = document.querySelector('#scenesList .scene-item');
      const sceneHasContent = savedSceneItem ? savedSceneItem.querySelector('.scene-content') !== null : false;
      const sceneHasHeader = savedSceneItem ? savedSceneItem.querySelector('.scene-content .scene-header') !== null : false;
      const sceneHasInfo = savedSceneItem ? savedSceneItem.querySelector('.scene-content .scene-info') !== null : false;

      // Get full video item structure
      const fullVideoItem = document.querySelector('#fullVideosList .scene-item');
      const videoHasContent = fullVideoItem ? fullVideoItem.querySelector('.scene-content') !== null : false;
      const videoHasHeader = fullVideoItem ? fullVideoItem.querySelector('.scene-content .scene-header') !== null : false;
      const videoHasInfo = fullVideoItem ? fullVideoItem.querySelector('.scene-content .scene-info') !== null : false;

      return {
        scene: { hasContent: sceneHasContent, hasHeader: sceneHasHeader, hasInfo: sceneHasInfo },
        video: { hasContent: videoHasContent, hasHeader: videoHasHeader, hasInfo: videoHasInfo }
      };
    });

    // Both should have the same structure (scene-content, scene-header, scene-info)
    expect(structures.scene.hasContent).toBe(true);
    expect(structures.scene.hasHeader).toBe(true);
    expect(structures.scene.hasInfo).toBe(true);
    expect(structures.video.hasContent).toBe(true);
    expect(structures.video.hasHeader).toBe(true);
    expect(structures.video.hasInfo).toBe(true);
  });
});
