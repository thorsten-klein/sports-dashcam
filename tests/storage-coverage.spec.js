const { test, expect } = require('./test-config');

test.describe('Storage and Manager Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('CacheManager: chunks storage, range query, cleanup, and error guards', async ({ page }) => {
    const results = await page.evaluate(async () => {
      const cm = window.sportsDashcamApp.cacheManager;
      const camId = 'test-cam-1';
      const now = Date.now();

      // Store 3 chunks at different timestamps
      await cm.storeRecordingChunk(camId, new Blob(['chunk1']), now - 5000, 'video-chunk');
      await cm.storeRecordingChunk(camId, new Blob(['chunk2']), now - 3000, 'video-chunk');
      await cm.storeRecordingChunk(camId, new Blob(['chunk3']), now - 1000, 'video-chunk');

      // Query chunks in range [now - 4000, now - 2000] -> should return only chunk2
      const inRange = await cm.getRecordingChunks(camId, now - 4000, now - 2000);

      // Delete the pieces up to 2.5 s ago -> deletes chunk1 and chunk2, keeps chunk3
      await cm.deleteRecordings(camId, now - 2500);
      const afterClean = await cm.getRecordingChunks(camId, now - 6000, now);

      // Clear all recordings
      await cm.clearRecordings();
      const afterClear = await cm.getRecordingChunks(camId, now - 6000, now);

      // Test guards when db is null
      const originalDb = cm.db;
      cm.db = null;

      const noDbStore = await cm.storeRecordingChunk(camId, new Blob(['x']), now);
      const noDbGetChunks = await cm.getRecordingChunks(camId, 0, now);
      const noDbGetClip = await cm.getClip('clip1');
      const noDbClean = await cm.deleteRecordings(camId, now);

      let noDbStoreClipError = null;
      try {
        await cm.storeClip('c1', camId, new Blob(['x']), {});
      } catch (err) {
        noDbStoreClipError = err.message;
      }

      let noDbDeleteClipError = null;
      try {
        await cm.deleteClip('c1');
      } catch (err) {
        noDbDeleteClipError = err.message;
      }

      // Restore db
      cm.db = originalDb;

      return {
        inRangeCount: inRange.length,
        afterCleanCount: afterClean.length,
        afterClearCount: afterClear.length,
        noDbStore,
        noDbGetChunks,
        noDbGetClip,
        noDbClean,
        noDbStoreClipError,
        noDbDeleteClipError
      };
    });

    expect(results.inRangeCount).toBe(1);
    expect(results.afterCleanCount).toBe(1);
    expect(results.afterClearCount).toBe(0);
    expect(results.noDbGetChunks).toEqual([]);
    expect(results.noDbGetClip).toBe(null);
    expect(results.noDbStoreClipError).toContain('Database not initialized');
    expect(results.noDbDeleteClipError).toContain('Database not initialized');
  });

  test('LocalStorageRepository: corrupted JSON in load and error in save', async ({ page }) => {
    const res = await page.evaluate(() => {
      const repo = new LocalStorageRepository('test_corrupt_repo');
      localStorage.setItem('test_corrupt_repo', '{not-valid-json');
      const loaded = repo.loadFromStorage();

      // Test save error when JSON.stringify throws (e.g. circular structure)
      let errorLogged = false;
      const originalError = console.error;
      console.error = () => { errorLogged = true; };

      const circular = {};
      circular.self = circular;
      repo._getItems = () => circular;
      repo.saveToStorage();

      console.error = originalError;

      return { loaded, errorLogged };
    });

    expect(res.loaded).toEqual([]);
    expect(res.errorLogged).toBe(true);
  });

  test('CameraManager: update missing camera returns null, clearAll empties cameras', async ({ page }) => {
    const res = await page.evaluate(() => {
      const cm = window.sportsDashcamApp.cameraManager;
      const missing = cm.updateCamera('non-existent-id', { name: 'New' });
      cm.addCamera('Temp', 'http://localhost/temp');
      const countBefore = cm.getAllCameras().length;
      cm.clearAll();
      const countAfter = cm.getAllCameras().length;
      return { missing, countBefore, countAfter };
    });

    expect(res.missing).toBe(null);
    expect(res.countBefore).toBeGreaterThan(0);
    expect(res.countAfter).toBe(0);
  });

  test('SceneManager: trimming when >100 scenes, update missing scene returns null, clearAll', async ({ page }) => {
    const res = await page.evaluate(() => {
      const tm = window.sportsDashcamApp.sceneManager;
      tm.clearAll();

      // Add 105 scenes to trigger 100-scene limit
      for (let i = 0; i < 105; i++) {
        tm.addScene('cam1', 'Cam 1', {
          filename: `tag_${i}`,
          duration: 5,
          segments: 1,
          size: 100
        });
      }
      const count105 = tm.getCount();

      const updateMissing = tm.updateScene('missing-id', { note: 'test' });
      tm.clearAll();
      const countAfterClear = tm.getCount();

      return { count105, updateMissing, countAfterClear };
    });

    expect(res.count105).toBe(100);
    expect(res.updateMissing).toBe(null);
    expect(res.countAfterClear).toBe(0);
  });

  test('FullVideoManager: duplicate in-progress, update completed, mark interrupted, clearAll', async ({ page }) => {
    const res = await page.evaluate(() => {
      const fvm = window.sportsDashcamApp.fullVideoManager;
      fvm.clearAll();

      const startTime = Date.now();
      const first = fvm.addInProgressRecording('cam1', 'Cam 1', startTime);
      const duplicate = fvm.addInProgressRecording('cam1', 'Cam 1', startTime); // duplicate should return existing

      // Update in progress with non-existent session
      const updateMissing = fvm.updateInProgressToCompleted('fake-session', { duration: 10, type: 'full-video' });

      // Update valid session
      const updated = fvm.updateInProgressToCompleted(first.id, {
        duration: 12,
        type: 'full-video',
        frameCount: 120,
        size: 1024,
        mimeType: 'video/webm'
      });

      // An interrupted recording stays, as lost
      fvm.addInProgressRecording('cam2', 'Cam 2', startTime + 1000);
      const cut = fvm.getInterrupted();
      const removedCount = cut.length;
      const lost = fvm.markLost(cut[0].id);
      const again = fvm.getInterrupted().length; // nothing left
      const missing = fvm.markLost('no-such-video');
      const count = fvm.getCount();

      const clearResult1 = fvm.clearAll();
      const clearResult2 = fvm.clearAll(); // already empty

      return {
        isSameId: first.id === duplicate.id,
        updateMissing,
        updatedDuration: updated.duration,
        removedCount,
        again,
        missing,
        lostType: lost.type,
        lostRecording: lost.isRecording,
        count,
        clearResult1,
        clearResult2
      };
    });

    expect(res.isSameId).toBe(true);
    expect(res.updateMissing).toBe(null);
    expect(res.updatedDuration).toBe(12);
    expect(res.removedCount).toBe(1);
    expect(res.again).toBe(0);
    expect(res.missing).toBe(null);
    expect(res.lostType).toBe('lost');
    expect(res.lostRecording).toBe(false);
    expect(res.count).toBe(2);
    expect(res.clearResult1).toBe(true);
    expect(res.clearResult2).toBe(false);
  });

  test('ProjectFile.reset: clears all data and storage keys', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      await app.cacheManager.storeClip('clip_reset', 'cam1', new Blob(['test']), {});
      await app.cacheManager.storeRecordingChunk('cam1', new Blob(['test']), Date.now());
      localStorage.setItem('sportsDashcam_tags', JSON.stringify([{ id: 't1' }]));

      await ProjectFile.reset(app.cacheManager);

      const clips = await app.cacheManager.getAllClips();
      const chunks = await app.cacheManager.getRecordingChunks('cam1', 0, Date.now() + 1000);
      const scenesKey = localStorage.getItem('sportsDashcam_tags');

      return {
        clipsCount: clips.length,
        chunksCount: chunks.length,
        scenesKey
      };
    });

    expect(res.clipsCount).toBe(0);
    expect(res.chunksCount).toBe(0);
    expect(res.scenesKey).toBe(null);
  });
});
