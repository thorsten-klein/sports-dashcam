const { test, expect } = require('./test-config');
const fs = require('fs');
const path = require('path');

/**
 * Click Restore and pick `file`. Firefox sometimes opens no file chooser
 * for a click right after the dialog opened: then click again.
 */
async function chooseBackup(page, file) {
    for (let i = 0; ; i++) {
        const chooser = page.waitForEvent('filechooser', { timeout: 3000 });
        await page.locator('#projectSettingsTab').click();
        await page.locator('#restoreSettings').click();
        try {
            await (await chooser).setFiles(file);
            return;
        } catch (e) {
            if (i === 3) throw e;
        }
    }
}

test.describe('Backup and Restore Settings', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
  });

  test('should have backup and restore buttons in settings dialog', async ({ page }) => {
    // Open settings dialog
    await page.locator('#settingsBtn').click();

    // Wait for dialog to be visible
    const settingsDialog = page.locator('#settingsDialog');
    await expect(settingsDialog).toHaveClass(/active/);

    // Check for backup button
    await page.locator('#projectSettingsTab').click();
    const backupBtn = page.locator('#backupSettings');
    await expect(backupBtn).toBeVisible();
    await expect(backupBtn).toContainText('Back up settings');

    // Check for restore button
    const restoreBtn = page.locator('#restoreSettings');
    await expect(restoreBtn).toBeVisible();
    await expect(restoreBtn).toContainText('Restore settings');
  });

  test('should backup settings to JSON file', async ({ page }) => {
    // Add a camera first
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').fill('Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').fill('http://localhost:9999/stream');
    await page.locator('#confirmAddCamera').click();

    // Wait for camera to be added
    await page.waitForTimeout(500);

    // Open settings and change some values
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab
    await page.locator('#preTagDuration').fill('15');
    await page.locator('#postTagDuration').fill('5');
    await page.locator('#closeSettings').click();

    // Wait for dialog to close
    await page.waitForTimeout(300);

    // Open settings again
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    // Set up download listener
    const downloadPromise = page.waitForEvent('download');

    // Click backup button
    await page.locator('#projectSettingsTab').click();
    await page.locator('#backupSettings').click();

    // Wait for download
    const download = await downloadPromise;

    // Verify filename pattern
    const filename = download.suggestedFilename();
    expect(filename).toMatch(/^sports-dashcam-backup-\d{8}-\d{4}\.json$/);

    // Save and read the file
    const tempPath = path.join(__dirname, '../test-results', 'backup-test.json');
    await download.saveAs(tempPath);

    // Verify file contents
    const backupData = JSON.parse(fs.readFileSync(tempPath, 'utf-8'));

    expect(backupData).toHaveProperty('version', '1.0');
    expect(backupData).toHaveProperty('timestamp');
    expect(backupData).toHaveProperty('cameras');
    expect(backupData).toHaveProperty('settings');
    expect(backupData).not.toHaveProperty('tags');
    expect(backupData).not.toHaveProperty('fullVideos');

    // Verify camera was backed up
    expect(backupData.cameras).toHaveLength(1);
    expect(backupData.cameras[0].name).toBe('Test Camera');
    expect(backupData.cameras[0].url).toBe('http://localhost:9999/stream');

    // Verify settings were backed up
    expect(backupData.settings.preTagDuration).toBe(15);
    expect(backupData.settings.postTagDuration).toBe(5);

    // Clean up
    fs.unlinkSync(tempPath);
  });

  test('should restore settings from JSON file', async ({ page }) => {
    // Create a backup file
    const backup = {
      version: '1.0',
      timestamp: new Date().toISOString(),
      cameras: [
        {
          id: 'camera_test_123',
          name: 'Restored Camera',
          url: 'http://localhost:9999/restored',
          rotation: 90,
          mirrored: true,
          isConnected: true,
          isRecording: false,
          createdAt: new Date().toISOString()
        }
      ],
      settings: {
        preTagDuration: 20,
        postTagDuration: 8,
        tagLabelCount: 6,
        hotkeys: []
      },
      tags: [],
      fullVideos: []
    };

    const tempPath = path.join(__dirname, '../test-results', 'restore-test.json');
    fs.mkdirSync(path.dirname(tempPath), { recursive: true });
    fs.writeFileSync(tempPath, JSON.stringify(backup, null, 2));

    // Open settings dialog
    await page.locator('#settingsBtn').click();

    // Register the reload wait before triggering the restore, since the app
    // reloads asynchronously (after a delay) once the dialog is accepted.
    // waitForLoadState('load') would resolve immediately against the
    // already-loaded pre-reload page instead of waiting for the real reload.
    const loadPromise = page.waitForEvent('load');
    await chooseBackup(page, tempPath);

    // Confirm in our dialog
    await expect(page.locator('#modalMessage')).toContainText('overwrite all settings');
    await page.locator('#modalOk').click();

    // Wait for page reload
    await loadPromise;
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);

    // Verify camera was restored
    const cameraCard = page.locator('.camera-card').first();
    await expect(cameraCard).toBeVisible();
    await expect(cameraCard.locator('.camera-info h3')).toContainText('Restored Camera');

    // Verify settings were restored
    await page.locator('#settingsBtn').click();
    const preSceneInput = page.locator('#preTagDuration');
    const postSceneInput = page.locator('#postTagDuration');

    await expect(preSceneInput).toHaveValue('20');
    await expect(postSceneInput).toHaveValue('8');
    // An older backup: 6 scene buttons are the letters A to F
    await expect(page.locator('#sceneToggles .scene-toggle.on')).toHaveText(['A', 'B', 'C', 'D', 'E', 'F']);

    // Clean up
    fs.unlinkSync(tempPath);
  });

  test('should show error for invalid backup file', async ({ page }) => {
    // Create an invalid backup file
    const invalidBackup = {
      invalid: 'data'
    };

    const tempPath = path.join(__dirname, '../test-results', 'invalid-backup.json');
    fs.mkdirSync(path.dirname(tempPath), { recursive: true });
    fs.writeFileSync(tempPath, JSON.stringify(invalidBackup));

    // Open settings dialog
    await page.locator('#settingsBtn').click();

    await chooseBackup(page, tempPath);

    // Wait for error toast
    await page.waitForTimeout(500);
    const toast = page.locator('#toast');
    await expect(toast).toBeVisible();
    await expect(toast.locator('#toastMessage')).toContainText('Failed to restore');

    // Clean up
    fs.unlinkSync(tempPath);
  });

  test('should cancel restore when user declines confirmation', async ({ page }) => {
    // Create a valid backup file
    const backup = {
      version: '1.0',
      timestamp: new Date().toISOString(),
      cameras: [],
      settings: {
        preTagDuration: 99,
        postTagDuration: 99,
        tagLabelCount: 10,
        hotkeys: []
      },
      tags: [],
      fullVideos: []
    };

    const tempPath = path.join(__dirname, '../test-results', 'cancel-restore.json');
    // Ensure directory exists
    const dir = path.dirname(tempPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(tempPath, JSON.stringify(backup));

    // Open settings dialog
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    // Set preScene to a known value
    await page.locator('#preTagDuration').fill('10');
    await page.locator('#closeSettings').click();
    await page.waitForTimeout(300);

    // Open settings again
    await page.locator('#settingsBtn').click();
    await page.locator('#generalSettingsTab').click(); // Dashcam: not the first tab

    await chooseBackup(page, tempPath);

    // Decline in our dialog
    await page.locator('#modalCancel').click();

    // Wait a bit
    await page.waitForTimeout(500);

    // Verify settings were NOT restored (still 10, not 99)
    const preSceneInput = page.locator('#preTagDuration');
    await expect(preSceneInput).toHaveValue('10');

    // Clean up
    fs.unlinkSync(tempPath);
  });

  test('should not include scenes in backup', async ({ page }) => {
    // Mock the MJPEG stream for scene creation
    const streamUrl = 'http://localhost:9999/test-stream';
    const minimalJpeg = Buffer.from([
      0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xFF, 0xDB, 0x00, 0x43,
      0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x00, 0x01,
      0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xFF, 0xC4, 0x00, 0x14, 0x00, 0x01,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0xFF, 0xC4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00,
      0x7F, 0xFF, 0xD9
    ]);

    await page.route(streamUrl, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: route.request().resourceType() === 'image' ? 'image/jpeg' : 'multipart/x-mixed-replace; boundary=frame',
        headers: { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' },
        body: minimalJpeg
      });
    });

    // Add camera and start recording
    await page.locator('#addFirstCamera').click();
    await page.locator('#cameraName').fill('Scene Test Camera');
    await page.locator('#sourceUrlBtn').click();
    await page.locator('#cameraUrl').fill(streamUrl);
    await page.locator('#confirmAddCamera').click();
    await page.waitForTimeout(1000);

    // Start recording
    await page.locator('#startRecordingBtn').click();
    await page.waitForTimeout(500);

    // Create a scene
    await page.locator('#sceneButtonA').click();
    await page.waitForTimeout(3000); // Wait for clip creation

    // Backup
    await page.locator('#settingsBtn').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#projectSettingsTab').click();
    await page.locator('#backupSettings').click();
    const download = await downloadPromise;

    const tempPath = path.join(__dirname, '../test-results', 'backup-without-scenes.json');
    await download.saveAs(tempPath);

    // Read backup and verify scenes are NOT included
    const backupData = JSON.parse(fs.readFileSync(tempPath, 'utf-8'));
    expect(backupData).not.toHaveProperty('tags');

    // Clean up
    fs.unlinkSync(tempPath);
  });

  // On another device, the restored settings shall give the same Studio:
  // opener layouts, panels, hotkeys, teams, ... Videos and their data stay out.
  test('the backup has all settings, not the videos; restored the same way', async ({ page }, testInfo) => {
    await page.evaluate(() => {
      localStorage.setItem('sportsDashcam_panelLayout', '{"tag":["a","b"]}');
      localStorage.setItem('sportsDashcam_panelFloats', '{"tag":{"x":1}}');
      localStorage.setItem('sportsDashcam_teams', '[{"id":"t1","name":"Eagles","squad":[]}]');
      localStorage.setItem('sportsDashcam_analysis', '{"clip":{}}');
      localStorage.setItem('sportsDashcam_remote', '{"phone":"me"}');
    });
    await page.locator('#settingsBtn').click();
    await page.locator('#projectSettingsTab').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#backupSettings').click()]);
    const file = testInfo.outputPath('backup.json');
    await download.saveAs(file);
    const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(backup.storage['sportsDashcam_panelLayout']).toBe('{"tag":["a","b"]}');
    expect(backup.storage['sportsDashcam_teams']).toContain('Eagles');
    for (const key of ['sportsDashcam_analysis', 'sportsDashcam_remote', 'sportsDashcam_settings', 'sportsDashcam_cameras']) {
      expect(backup.storage[key]).toBeUndefined();
    }

    // Another device: other layouts; only real settings come in
    backup.storage['sportsDashcam_analysis'] = '{"x":1}';
    backup.storage['other_key'] = 'no';
    backup.storage['sportsDashcam_panelFloats'] = 5;
    fs.writeFileSync(file, JSON.stringify(backup));
    await page.evaluate(() => {
      localStorage.setItem('sportsDashcam_panelLayout', '{}');
      localStorage.removeItem('sportsDashcam_analysis');
      window.sportsDashcamApp.reloadPage = () => {};
    });
    await chooseBackup(page, file);
    await expect(page.locator('#modalMessage')).toContainText('opener layouts');
    await page.locator('#modalOk').click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('sportsDashcam_panelLayout'))).toBe('{"tag":["a","b"]}');
    expect(await page.evaluate(() => [localStorage.getItem('sportsDashcam_analysis'), localStorage.getItem('other_key'), localStorage.getItem('sportsDashcam_panelFloats')]))
      .toEqual([null, null, '{"tag":{"x":1}}']);
  });
});
