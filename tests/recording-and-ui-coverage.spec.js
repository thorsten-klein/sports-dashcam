const { test, expect } = require('./test-config');

test.describe('Recording, FullVideoUI, and TagUI Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('Clear all tags dialog: cancel keeps tags, confirm clears tags and cache', async ({ page }) => {
    await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      await app.cacheManager.storeClip('clip_tag_1', 'cam1', new Blob(['tagdata']), {});
      const tag = app.tagManager.addTag('cam1', 'Cam 1', {
        filename: 'tag_to_clear',
        duration: 5,
        clipId: 'clip_tag_1'
      });
      app.tagUI.renderTag(tag);
      app.tagUI.updateTagsEmptyState();
      app.switchTab('tags');
    });

    const tagsList = page.locator('#tagsList');
    await expect(tagsList.locator('.tag-item')).toHaveCount(1);

    // Dispatch click on Clear all tags -> modal opens -> click Cancel
    await page.locator('#clearAllTags').dispatchEvent('click');
    await expect(page.locator('#modalDialog')).toHaveClass(/active/);
    await page.locator('#modalCancel').click();
    await expect(tagsList.locator('.tag-item')).toHaveCount(1);

    // Dispatch click on Clear all tags -> modal opens -> click Confirm
    await page.locator('#clearAllTags').dispatchEvent('click');
    await expect(page.locator('#modalDialog')).toHaveClass(/active/);
    await page.locator('#modalOk').click();
    await expect(tagsList.locator('.tag-item')).toHaveCount(0);

    const clipInCache = await page.evaluate(async () => {
      return Boolean(await window.sportsDashcamApp.cacheManager.getClip('clip_tag_1'));
    });
    expect(clipInCache).toBe(false);
  });

  test('Clear all full videos dialog: cancel keeps videos, confirm clears videos and cache', async ({ page }) => {
    await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      await app.cacheManager.storeClip('fullvideo_1', 'cam1', new Blob(['viddata']), {});
      const vid = app.fullVideoManager.addFullVideo('cam1', 'Cam 1', {
        sessionId: 'fullvideo_1',
        duration: 10,
        type: 'full-video',
        size: 500
      }, Date.now());
      app.fullVideoUI.renderFullVideo(vid);
      app.fullVideoUI.updateFullVideosEmptyState();
      app.switchTab('fullVideos');
    });

    const videosList = page.locator('#fullVideosList');
    await expect(videosList.locator('.tag-item')).toHaveCount(1);

    // Dispatch click on Clear all full videos -> modal opens -> click Cancel
    await page.locator('#clearAllFullVideos').dispatchEvent('click');
    await expect(page.locator('#modalDialog')).toHaveClass(/active/);
    await page.locator('#modalCancel').click();
    await expect(videosList.locator('.tag-item')).toHaveCount(1);

    // Dispatch click on Clear all full videos -> modal opens -> click Confirm
    await page.locator('#clearAllFullVideos').dispatchEvent('click');
    await expect(page.locator('#modalDialog')).toHaveClass(/active/);
    await page.locator('#modalOk').click();
    await expect(videosList.locator('.tag-item')).toHaveCount(0);

    const clipInCache = await page.evaluate(async () => {
      return Boolean(await window.sportsDashcamApp.cacheManager.getClip('fullvideo_1'));
    });
    expect(clipInCache).toBe(false);
  });

  test('FullVideoUI: updateFullVideoItem and importVideos', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const startTime = Date.now();
      const inProgress = app.fullVideoManager.addInProgressRecording('cam1', 'Cam 1', startTime);
      app.fullVideoUI.renderFullVideo(inProgress, true);

      // Verify item rendered with in-progress styling
      const itemEl = document.getElementById(`fullvideo-${inProgress.id}`);
      const beforeUpdateBorder = itemEl.style.borderLeft;

      // Update in progress to completed
      const completed = app.fullVideoManager.updateInProgressToCompleted(inProgress.id, {
        duration: 25,
        type: 'full-video',
        frameCount: 250,
        size: 5000,
        mimeType: 'video/webm'
      });
      app.fullVideoUI.updateFullVideoItem(completed);

      const afterUpdateEl = document.getElementById(`fullvideo-${inProgress.id}`);
      const afterUpdateDuration = afterUpdateEl.textContent.includes('25.0s') || afterUpdateEl.textContent.includes('25s');

      // Test importVideos with dummy files
      const file1 = new File(['dummy video content 1'], 'match-camera-1.mp4', { type: 'video/mp4' });
      await app.fullVideoUI.importVideos([file1]);
      const fullVideosCount = app.fullVideoManager.getCount();

      return {
        beforeUpdateBorder,
        afterUpdateDuration,
        fullVideosCount
      };
    });

    expect(res.beforeUpdateBorder).toContain('rgb(244, 67, 54)');
    expect(res.afterUpdateDuration).toBe(true);
    expect(res.fullVideosCount).toBe(2);
  });

  test('BaseRecorder and VideoRecorder edge cases: empty chunks, error handling, thumbnail', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const dummyVideo = document.createElement('video');
      const rec = new VideoRecorder(dummyVideo, 'cam-dummy', { preTagDuration: 10, postTagDuration: 2 }, app.cacheManager);

      // createFullVideo with no chunks in cache -> error
      const fullRes = await rec.createFullVideo('fake_session', Date.now());

      // createClipFromCache with no chunks in cache -> error
      const clipRes = await rec.createClipFromCache(Date.now(), 'fake_clip');

      // getClipBlob with empty segments -> error
      const blobRes = await rec.getClipBlob();

      // MjpegRecorder empty thumbnail
      const mjRec = new MjpegRecorder(dummyVideo, 'cam-mj', {}, app.cacheManager);
      const emptyThumb = await mjRec.generateThumbnail([]);
      const nonArrayThumb = await mjRec.generateThumbnail(null);

      // Canvas rotation transform
      rec.updateRotation(90, true);
      const canvas = document.createElement('canvas');
      canvas.width = 100;
      canvas.height = 100;
      const ctx = canvas.getContext('2d');
      rec.applyCanvasTransform(ctx, 100, 100);

      return {
        fullRes,
        clipRes,
        blobRes,
        emptyThumb,
        nonArrayThumb,
        recRotation: rec.rotation,
        recMirrored: rec.mirrored
      };
    });

    expect(res.fullRes.success).toBe(false);
    expect(res.fullRes.error).toContain('No recording data available');
    expect(res.clipRes.success).toBe(false);
    expect(res.clipRes.error).toContain('No recording data available');
    expect(res.blobRes.success).toBe(false);
    expect(res.emptyThumb).toBe(null);
    expect(res.nonArrayThumb).toBe(null);
    expect(res.recRotation).toBe(90);
    expect(res.recMirrored).toBe(true);
  });

  test('RecordingController: toggleRecordingAll, startRecordingAllCameras, stopRecordingAllCameras, tagAllRecordingCameras', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const rc = app.recordingController;

      const cam1 = app.cameraManager.addCamera('Camera 1', 'http://localhost/c1');
      const cam2 = app.cameraManager.addCamera('Camera 2', 'http://localhost/c2');
      const c1 = cam1.id;
      const c2 = cam2.id;

      // Add two dummy recorders to app.videoRecorders
      const rec1 = { isRecording: false, isMjpeg: false, start: async () => { rec1.isRecording = true; }, stop: () => { rec1.isRecording = false; } };
      const rec2 = { isRecording: false, isMjpeg: false, start: async () => { rec2.isRecording = true; }, stop: () => { rec2.isRecording = false; } };

      app.videoRecorders.set(c1, rec1);
      app.videoRecorders.set(c2, rec2);
      app.cameraConnections.set(c1, true);
      app.cameraConnections.set(c2, true);
      app.cameraReady.set(c1, true);
      app.cameraReady.set(c2, true);

      // Create dummy elements for stream status and recording indicator
      const makeEl = (id) => {
        const d = document.createElement('div');
        d.id = id;
        document.body.appendChild(d);
        return d;
      };
      makeEl(`recording-indicator-${c1}`);
      makeEl(`recording-indicator-${c2}`);
      makeEl(`stream-status-${c1}`);
      makeEl(`stream-status-${c2}`);

      // Toggle recording all -> should start all cameras
      await rc.toggleRecordingAll();
      const rec1Started = rec1.isRecording;
      const rec2Started = rec2.isRecording;

      // Tag all recording cameras
      let taggedCount = 0;
      rc.saveVideoClip = async (cameraId, label) => {
        taggedCount++;
        return { success: true };
      };
      await rc.tagAllRecordingCameras('B');

      // Toggle recording all again -> should stop all cameras
      await rc.toggleRecordingAll();
      const rec1Stopped = !rec1.isRecording;
      const rec2Stopped = !rec2.isRecording;

      // Tag all cameras when none are recording -> early return
      await rc.tagAllRecordingCameras('C');

      return {
        rec1Started,
        rec2Started,
        taggedCount,
        rec1Stopped,
        rec2Stopped
      };
    });

    expect(res.rec1Started).toBe(true);
    expect(res.rec2Started).toBe(true);
    expect(res.taggedCount).toBe(2);
    expect(res.rec1Stopped).toBe(true);
    expect(res.rec2Stopped).toBe(true);
  });
});
