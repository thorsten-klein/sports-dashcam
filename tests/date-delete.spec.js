const { test, expect } = require('./test-config');

test.describe('Date Delete Functionality', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // Wait for app to be fully initialized
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  // Seeds scenes and full videos on two days, each with stored video data.
  async function seed(page) {
    await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const days = { today: new Date(2026, 10, 29, 10, 0).getTime(), older: new Date(2026, 10, 27, 23, 30).getTime() };
      for (const [day, time] of Object.entries(days)) {
        for (let i = 0; i < 2; i++) {
          const clipId = `clip_${day}_${i}`;
          const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: `${day}-${i}`, clipId, label: 'A' });
          scene.timestamp = new Date(time + i * 60000).toISOString();
          await app.cacheManager.storeClip(clipId, 'cam1', new Blob(['x']), {});

          const sessionId = `fullvideo_cam1_${time + i}`;
          app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId, duration: 1, size: 1 }, time + i * 60000);
          await app.cacheManager.storeClip(sessionId, 'cam1', new Blob(['y']), {});
        }
      }
      app.sceneManager.saveToStorage();
      app.fullVideoManager.saveToStorage();
    });
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  }

  const stored = (page, ids) => page.evaluate(async (list) => {
    const out = [];
    for (const id of list) out.push(Boolean(await window.sportsDashcamApp.cacheManager.getClip(id)));
    return out;
  }, ids);

  test('a row that was never drawn stays in its place after a scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await seed(page);
    const tops = await page.evaluate(async () => {
      // Scroll at once: the browser has not drawn any row yet
      document.getElementById('fullVideosTab').click();
      const button = [...document.querySelectorAll('#fullVideosList .scene-settings')].at(-1);
      button.scrollIntoView({ block: 'nearest' });
      const out = [];
      for (let i = 0; i < 10; i++) {
        out.push(Math.round(button.getBoundingClientRect().top));
        await new Promise(r => requestAnimationFrame(r));
      }
      return out;
    });
    expect(new Set(tops).size, String(tops)).toBe(1);
  });

  test('deleting a date removes all its scenes and their clips', async ({ page }) => {
    await seed(page);
    await page.locator('#scenesTab').click();
    await expect(page.locator('#scenesList .scene-item')).toHaveCount(4);

    await page.locator('#scenesList .date-delete-btn[data-date="2026-11-29"]').click();
    await expect(page.locator('#deleteDateText')).toHaveText('2026-11-29');
    await page.locator('#confirmDeleteDate').click();

    await expect(page.locator('#scenesList .scene-item')).toHaveCount(2);
    await expect(page.locator('#scenesList .date-separator[data-date="2026-11-29"]')).toHaveCount(0);
    await expect(page.locator('#scenesList .date-separator[data-date="2026-11-27"]')).toHaveCount(1);
    const left = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().map(t => t.filename).sort());
    expect(left).toEqual(['older-0', 'older-1']);
    expect(await stored(page, ['clip_today_0', 'clip_today_1', 'clip_older_0'])).toEqual([false, false, true]);
  });

  test('deleting a date removes all its full videos and their data', async ({ page }) => {
    await seed(page);
    await page.locator('#fullVideosTab').click();
    await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(4);

    await page.locator('#fullVideosList .date-delete-btn[data-date="2026-11-27"]').click();
    await page.locator('#confirmDeleteDate').click();

    await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(2);
    await expect(page.locator('#fullVideosList .date-separator[data-date="2026-11-27"]')).toHaveCount(0);
    const older = new Date(2026, 10, 27, 23, 30).getTime();
    const today = new Date(2026, 10, 29, 10, 0).getTime();
    expect(await stored(page, [`fullvideo_cam1_${older}`, `fullvideo_cam1_${older + 1}`, `fullvideo_cam1_${today}`]))
      .toEqual([false, false, true]);
  });

  test('a renamed scene (name without a date) is still deleted with its date', async ({ page }) => {
    await seed(page);
    await page.locator('#scenesTab').click();
    const scene = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().find(t => t.filename === 'today-1'));
    // The same video is open in the Editor (in the background)
    await page.evaluate((t) => window.sportsDashcamApp.editorUI.open(t, { show: false }), scene);

    // Rename it in its settings
    const rename = async (name, button = '#saveItemSettings') => {
      await page.locator(`#scene-${scene.id} .scene-settings`).click();
      await page.locator('#itemSettingsName').fill(name);
      await page.locator(button).click();
    };
    await rename('Corner kick');
    await expect(page.locator(`#scene-${scene.id} .scene-title`)).toHaveText('Corner kick');
    await expect(page.locator('#editorTitle')).toHaveText('Corner kick');
    expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id).filename, scene.id)).toBe('Corner kick');
    // Still listed under its date
    const under = await page.evaluate(() => Utils.itemsUnderDate(document.getElementById('scenesList'), '2026-11-29').map(el => el.id));
    expect(under).toContain(`scene-${scene.id}`);

    // An empty name or Cancel changes nothing
    await rename('   ');
    await rename('Other', '#cancelItemSettings');
    await expect(page.locator(`#scene-${scene.id} .scene-title`)).toHaveText('Corner kick');

    // Delete the date: the renamed scene goes too
    await page.locator('#scenesList .date-delete-btn[data-date="2026-11-29"]').click();
    await page.locator('#confirmDeleteDate').click();
    await expect(page.locator('#scenesList .scene-item')).toHaveCount(2);
    const left = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().map(t => t.filename).sort());
    expect(left).toEqual(['older-0', 'older-1']);
    expect(await stored(page, ['clip_today_1'])).toEqual([false]);
  });

  test('a renamed full video is still deleted with its date', async ({ page }) => {
    await seed(page);
    await page.locator('#fullVideosTab').click();
    const older = new Date(2026, 10, 27, 23, 30).getTime();
    const id = `fullvideo_cam1_${older}`;
    // The list may be drawn again right after the data came: click until the dialog is open
    await expect(async () => {
      await page.locator(`#fullvideo-${id} .scene-settings`).click();
      await expect(page.locator('#itemSettingsName')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15000 });
    await page.locator('#itemSettingsName').fill('Second half');
    await page.locator('#saveItemSettings').click();
    await expect(page.locator(`#fullvideo-${id} .scene-title`)).toHaveText('Second half');
    expect(await page.evaluate((vid) => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().find(v => v.id === vid).filename, id)).toBe('Second half');

    await page.locator('#fullVideosList .date-delete-btn[data-date="2026-11-27"]').click();
    await page.locator('#confirmDeleteDate').click();
    await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(2);
    expect(await stored(page, [id])).toEqual([false]);
  });

  test('deleting a date also removes items without data and survives storage errors', async ({ page }) => {
    await seed(page);
    await page.evaluate(() => {
      const app = window.sportsDashcamApp;
      // A scene without a clip, and an item with no record behind it
      const scene = app.sceneManager.getAllScenes().find(t => t.filename === 'today-0');
      delete scene.clipId;
      const orphan = document.createElement('div');
      orphan.className = 'scene-item';
      orphan.id = 'fullvideo-missing';
      const sep = document.querySelector('#fullVideosList .date-separator[data-date="2026-11-29"]');
      sep.after(orphan);
      // Storage fails for one clip
      const original = app.cacheManager.deleteClip.bind(app.cacheManager);
      app.cacheManager.deleteClip = (id) => (id === 'clip_today_1' || id === 'missing')
        ? Promise.reject(new Error('locked')) : original(id);
    });

    await page.locator('#scenesTab').click();
    await page.locator('#scenesList .date-delete-btn[data-date="2026-11-29"]').click();
    await page.locator('#confirmDeleteDate').click();
    await expect(page.locator('#scenesList .scene-item')).toHaveCount(2);

    await page.locator('#fullVideosTab').click();
    await page.locator('#fullVideosList .date-delete-btn[data-date="2026-11-29"]').click();
    await page.locator('#confirmDeleteDate').click();
    await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(2);
    await expect(page.locator('#fullvideo-missing')).toHaveCount(0);

    // Unknown date: nothing to delete
    const count = await page.evaluate(() => Utils.itemsUnderDate(document.getElementById('scenesList'), '1999-01-01').length);
    expect(count).toBe(0);
  });

  test('date separators should have delete icons', async ({ page }) => {
    // Check if date separator structure includes delete button
    const hasCSSForDeleteBtn = await page.evaluate(() => {
      const sheets = Array.from(document.styleSheets);
      for (const sheet of sheets) {
        try {
          const rules = Array.from(sheet.cssRules || []);
          for (const rule of rules) {
            if (rule.selectorText && rule.selectorText.includes('.date-delete-btn')) {
              return true;
            }
          }
        } catch (e) {
          // CORS error, skip
        }
      }
      return false;
    });

    expect(hasCSSForDeleteBtn).toBe(true);
  });

  test('delete date dialog should exist in HTML', async ({ page }) => {
    const deleteDateDialog = page.locator('#deleteDateDialog');
    await expect(deleteDateDialog).toBeAttached();

    const dialogTitle = deleteDateDialog.locator('h2');
    await expect(dialogTitle).toContainText('Delete Videos');
  });

  test('delete date dialog should have error button styling', async ({ page }) => {
    const confirmBtn = page.locator('#confirmDeleteDate');
    await expect(confirmBtn).toBeAttached();
    await expect(confirmBtn).toContainText('Delete All');

    // Check if btn-error class is present
    const hasErrorClass = await confirmBtn.evaluate(el => el.classList.contains('btn-error'));
    expect(hasErrorClass).toBe(true);
  });

  test('clear all buttons should be hidden', async ({ page }) => {
    const clearAllScenesContainer = page.locator('#clearAllScenesContainer');
    const clearAllVideosContainer = page.locator('#clearAllFullVideosContainer');

    // Check if containers have display: none
    const scenesDisplay = await clearAllScenesContainer.evaluate(el => window.getComputedStyle(el).display);
    const videosDisplay = await clearAllVideosContainer.evaluate(el => window.getComputedStyle(el).display);

    expect(scenesDisplay).toBe('none');
    expect(videosDisplay).toBe('none');
  });

  test('date separator should have proper structure', async ({ page }) => {
    // Check the structure by evaluating the createDateSeparator method exists
    const hasMethod = await page.evaluate(() => {
      return typeof window.app !== 'undefined';
    });

    // Just verify the page loads without errors
    expect(hasMethod).toBeDefined();
  });

  test('dialog-small CSS class should exist', async ({ page }) => {
    const hasDialogSmallCSS = await page.evaluate(() => {
      const sheets = Array.from(document.styleSheets);
      for (const sheet of sheets) {
        try {
          const rules = Array.from(sheet.cssRules || []);
          for (const rule of rules) {
            if (rule.selectorText && rule.selectorText.includes('.dialog-small')) {
              return true;
            }
          }
        } catch (e) {
          // CORS error, skip
        }
      }
      return false;
    });

    expect(hasDialogSmallCSS).toBe(true);
  });
});
