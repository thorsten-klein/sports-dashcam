const { test, expect } = require('./test-config');

test.describe('Comprehensive 100% Code Coverage Suite', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp && window.sportsDashcamApp.ready);
    await page.evaluate(() => window.sportsDashcamApp.ready);
  });

  test('CacheManager: error handling in init and getRecordingChunks', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const results = {};
      const cm = new CacheManager();

      // 1. init() onerror
      const origOpen = indexedDB.open.bind(indexedDB);
      indexedDB.open = function () {
        const req = { addEventListener: () => {} };
        setTimeout(() => {
          req.error = new Error('Simulated DB error');
          if (req.onerror) req.onerror();
        }, 0);
        return req;
      };

      try {
        await cm.init();
        results.initError = false;
      } catch (err) {
        results.initError = true;
      } finally {
        indexedDB.open = origOpen;
      }

      // 2. getRecordingChunks() onerror
      const cmReal = new CacheManager();
      await cmReal.init();
      const origTx = cmReal.db.transaction.bind(cmReal.db);
      cmReal.db.transaction = function (...args) {
        const tx = origTx(...args);
        const origStore = tx.objectStore.bind(tx);
        tx.objectStore = function (storeName) {
          const store = origStore(storeName);
          const origIdx = store.index.bind(store);
          store.index = function (idxName) {
            const idx = origIdx(idxName);
            idx.openCursor = function () {
              const req = {};
              setTimeout(() => {
                req.error = new Error('Cursor failed');
                if (req.onerror) req.onerror();
              }, 0);
              return req;
            };
            return idx;
          };
          return store;
        };
        return tx;
      };

      try {
        await cmReal.getRecordingChunks('cam1', 0, 1000);
        results.chunksError = false;
      } catch (err) {
        results.chunksError = true;
      }

      return results;
    });

    expect(res.initError).toBe(true);
    expect(res.chunksError).toBe(true);
  });

  test('EditorDrawing, EditorExport, and EditorField: edge cases', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const results = {};

      // 1. EditorDrawing.save and readAll error handling
      const container = document.createElement('div');
      const canvas = document.createElement('canvas');
      const mockDrawing = new EditorDrawing(container, canvas, 'video1', () => {});
      const origSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = (k, v) => {
        if (k === EditorDrawing.STORAGE_KEY) throw new Error('QuotaExceeded');
        return origSetItem(k, v);
      };
      mockDrawing.save(); // triggers catch (error) { console.warn(...) }
      localStorage.setItem = origSetItem;
      results.drawingSaveDone = true;

      localStorage.setItem(EditorDrawing.STORAGE_KEY, '{invalid json');
      const corruptData = mockDrawing.readAll(); // triggers catch in readAll
      results.corruptReadAllEmpty = (Object.keys(corruptData).length === 0);

      // 2. EditorDrawing.commitText unchanged text & empty text
      const drawing = app.editorUI.drawing;
      const existingText = { id: 1, type: 'text', time: 5, text: 'hello', point: [0.5, 0.5] };
      drawing.drawings = [existingText];
      let rendered = false;
      drawing.render = () => { rendered = true; };
      // editing text with unchanged text -> triggers else { this.render(); }
      drawing.textAt = { point: [0.5, 0.5], time: 5, edit: existingText };
      drawing.textInput.value = 'hello';
      drawing.commitText();
      results.sameTextRendered = rendered;

      // new text with empty string -> triggers if (!text) return;
      drawing.textAt = { point: [0.5, 0.5], time: 5, edit: null };
      drawing.textInput.value = '';
      const beforeCount = drawing.drawings.length;
      drawing.commitText();
      results.emptyTextIgnored = (drawing.drawings.length === beforeCount);

      // 3. EditorExport: ready() media
      const ee = new EditorExport(app.editorUI, () => {});
      await ee.ready({ naturalWidth: 640 });
      await ee.ready({ videoWidth: 640 });

      const dummyImg = document.createElement('img');
      const readyImgPromise = ee.ready(dummyImg);
      dummyImg.dispatchEvent(new Event('load'));
      await readyImgPromise;

      const dummyVid = document.createElement('video');
      const readyVidPromise = ee.ready(dummyVid);
      dummyVid.dispatchEvent(new Event('loadeddata'));
      await readyVidPromise;
      results.readyResolved = true;

      // 4. EditorField: calibration with invalid field corners
      const efc = app.editorUI.fieldDialog;
      efc.corners = [[0, 0], [0, 0], [0, 0], [0, 0]];
      const straightMid = efc.straightMiddle(0); // triggers fallback straightMiddle
      efc.render(); // triggers else { this.corners.map(...) } in drawField
      efc.showInfo(); // triggers else { this.info.textContent = 'The corners or the size do not make a field.' }
      results.straightMid = straightMid;
      results.fieldWarning = efc.info.textContent;

      return results;
    });

    expect(res.drawingSaveDone).toBe(true);
    expect(res.corruptReadAllEmpty).toBe(true);
    expect(res.sameTextRendered).toBe(true);
    expect(res.emptyTextIgnored).toBe(true);
    expect(res.readyResolved).toBe(true);
    expect(res.straightMid).toEqual([0, 0]);
    expect(res.fieldWarning).toBe('The corners or the size do not make a field.');
  });

  test('EditorUI: VideoEditorPlayer step, non-finite duration, and fullscreen error', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const video = document.createElement('video');
      document.body.appendChild(video);
      let updated = false;
      const player = new VideoEditorPlayer(video, new Blob(['dummy'], { type: 'video/webm' }), () => { updated = true; });

      // Step forward and backward
      player.step(1);
      const steppedForward = player.time >= 0;
      player.step(-1);
      const steppedBackward = player.time >= 0;

      // Loadedmetadata with non-finite duration
      Object.defineProperty(video, 'duration', { value: Infinity, configurable: true });
      const origVideoDuration = Utils.videoDuration;
      Utils.videoDuration = async () => 12.5;
      await player.onMeta();
      const known = player.knownDuration;
      Utils.videoDuration = origVideoDuration;

      player.destroy();
      video.remove();

      // Fullscreen rejection catch in EditorUI
      const origReq = document.body.requestFullscreen;
      document.body.requestFullscreen = async () => { throw new Error('Blocked fullscreen'); };
      await app.editorUI.toggleFullscreen(document.body);
      document.body.requestFullscreen = origReq;

      return { steppedForward, steppedBackward, known, updated };
    });

    expect(res.steppedForward).toBe(true);
    expect(res.steppedBackward).toBe(true);
    expect(res.known).toBe(12.5);
    expect(res.updated).toBe(true);
  });

  test('FullVideoUI and TagUI: error handling on clip deletion and duration updates', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const origDelete = app.cacheManager.deleteClip.bind(app.cacheManager);
      app.cacheManager.deleteClip = async () => { throw new Error('Delete cache error'); };

      // FullVideoUI.removeFullVideo error catch
      const vid = app.fullVideoManager.addFullVideo('cam1', 'Cam 1', { sessionId: 's1', duration: 1 }, Date.now());
      app.fullVideoUI.renderFullVideo(vid);
      await app.fullVideoUI.removeFullVideo(vid.id);

      // FullVideoUI.clearAllFullVideos error catch
      const vid2 = app.fullVideoManager.addFullVideo('cam1', 'Cam 1', { sessionId: 's2', duration: 1 }, Date.now());
      app.fullVideoUI.renderFullVideo(vid2);
      const origConfirm = Modal.confirm;
      Modal.confirm = async () => true;
      await app.fullVideoUI.clearAllFullVideos();

      // TagUI.removeTag error catch
      const tag1 = app.tagManager.addTag('cam1', 'Cam 1', { clipId: 'c1', filename: 'tag1', duration: 1 });
      app.tagUI.renderTag(tag1);
      await app.tagUI.removeTag(tag1.id);

      // TagUI.clearAllTags error catch
      const tag2 = app.tagManager.addTag('cam1', 'Cam 1', { clipId: 'c2', filename: 'tag2', duration: 1 });
      app.tagUI.renderTag(tag2);
      await app.tagUI.clearAllTags();

      Modal.confirm = origConfirm;
      app.cacheManager.deleteClip = origDelete;

      // TagUI duration difference update in renderTag
      await app.cacheManager.storeClip('clip_diff', 'cam1', new Blob(['test']), { duration: 15.0 });
      const tagDiff = app.tagManager.addTag('cam1', 'Cam 1', { clipId: 'clip_diff', filename: 'tag_diff', duration: 5.0 });
      const renderedItem = app.tagUI.renderTag(tagDiff);
      // Wait for async getClip promise to settle
      await new Promise(r => setTimeout(r, 100));

      // TagUI error fetching clip metadata in renderTag
      await app.cacheManager.storeClip('clip_err', 'cam1', new Blob(['test']), {});
      const tagErr = app.tagManager.addTag('cam1', 'Cam 1', { clipId: 'clip_err', filename: 'tag_err', duration: 5.0 });
      const origGetClip = app.cacheManager.getClip.bind(app.cacheManager);
      app.cacheManager.getClip = async (id) => {
        if (id === 'clip_err') throw new Error('Failed clip');
        return origGetClip(id);
      };
      app.tagUI.renderTag(tagErr);
      await new Promise(r => setTimeout(r, 100));
      app.cacheManager.getClip = origGetClip;

      return {
        fullVideosCount: app.fullVideoManager.getCount(),
        tagsCount: app.tagManager.getCount()
      };
    });

    expect(res.fullVideosCount).toBe(0);
    expect(res.tagsCount).toBe(2);
  });

  test('Mp4Cut: 64-bit box size and mediaTime empty edits', async ({ page }) => {
    const res = await page.evaluate(() => {
      // 1. 64-bit box (size === 1)
      const buf = new Uint8Array(24);
      const view = new DataView(buf.buffer);
      view.setUint32(0, 1); // 1 signals 64-bit size
      buf.set([0x74, 0x65, 0x73, 0x74], 4); // 'test'
      view.setBigUint64(8, 24n);
      const boxes = Mp4Cut.boxes(view, 0, 24);

      // 2. mediaTime with count > 0 but time < 0 (-1 empty edit), returns 0
      const elstBuf = new Uint8Array(24);
      const elstView = new DataView(elstBuf.buffer);
      elstView.setUint8(0, 0); // v0
      elstView.setUint32(4, 1); // count = 1
      elstView.setInt32(8 + 4, -1); // time = -1
      const time = Mp4Cut.mediaTime(elstView, { data: 0 });

      return {
        boxType: boxes[0]?.type,
        boxEnd: boxes[0]?.end,
        mediaTime: time
      };
    });

    expect(res.boxType).toBe('test');
    expect(res.boxEnd).toBe(24);
    expect(res.mediaTime).toBe(0);
  });

  test('SceneRecorder: audioContext fallback and once error', async ({ page }) => {
    const res = await page.evaluate(async () => {
      // 1. audioContext() when suspended / timeout
      const origAudioContext = window.AudioContext;
      window.AudioContext = class MockAudioContext {
        constructor() { this.state = 'suspended'; }
        resume() { return new Promise(() => {}); }
        close() { this.isClosed = true; }
      };

      const ctx = await SceneRecorder.audioContext();
      window.AudioContext = origAudioContext;

      // 2. once() rejection on error event
      const dummyEl = document.createElement('video');
      let rejected = false;
      const oncePromise = SceneRecorder.once(dummyEl, 'loadedmetadata').catch(() => { rejected = true; });
      dummyEl.dispatchEvent(new Event('error'));
      await oncePromise;

      return {
        audioContextResult: ctx,
        onceRejected: rejected
      };
    });

    expect(res.audioContextResult).toBe(null);
    expect(res.onceRejected).toBe(true);
  });

  test('Utils: cleanupEmptyDateSeparator with sibling items and insertSeparatedItem in empty list', async ({ page }) => {
    const res = await page.evaluate(() => {
      const listEl = document.createElement('div');

      // Date separator followed by tag item
      const sep = document.createElement('div');
      sep.className = 'date-separator';
      sep.setAttribute('data-date', '2026-11-29');
      const tagItem = document.createElement('div');
      tagItem.className = 'tag-item';
      listEl.appendChild(sep);
      listEl.appendChild(tagItem);

      // Sibling tag item present -> separator should NOT be removed
      Utils.cleanupEmptyDateSeparator(listEl, '2026-11-29');
      const sepKept = Boolean(listEl.querySelector('.date-separator'));

      // Date separator followed by fullvideo item
      const sep2 = document.createElement('div');
      sep2.className = 'date-separator';
      sep2.setAttribute('data-date', '2026-11-28');
      const fvItem = document.createElement('div');
      fvItem.id = 'fullvideo-test-123';
      listEl.appendChild(sep2);
      listEl.appendChild(fvItem);
      Utils.cleanupEmptyDateSeparator(listEl, '2026-11-28');
      const sep2Kept = Boolean(listEl.querySelector('[data-date="2026-11-28"]'));

      // renderItemIntoDateList into empty list (firstChild is null)
      const emptyList = document.createElement('div');
      const newItem = document.createElement('div');
      newItem.className = 'tag-item';
      Utils.renderItemIntoDateList(emptyList, '2026-11-30', newItem);

      return {
        sepKept,
        sep2Kept,
        emptyListChildrenCount: emptyList.children.length
      };
    });

    expect(res.sepKept).toBe(true);
    expect(res.sep2Kept).toBe(true);
    expect(res.emptyListChildrenCount).toBe(2);
  });

  test('SettingsController, CameraController, and RecordingController edge cases', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;

      // 1. SettingsController.load without enabledTags
      localStorage.setItem('sportsDashcam_settings', JSON.stringify({ tagLabelCount: 3, enabledTags: null }));
      const loaded = app.settingsController.load();
      const enabledTags = loaded.enabledTags;

      // 2. CameraController.reloadVideoStream and reconnectCamera for non-MJPEG and MJPEG video
      const cam = app.cameraManager.addCamera('Regular Video', 'http://localhost/video.mp4');
      app.cameraController.renderCamera(cam);
      app.cameraController.reloadVideoStream(cam.id);
      app.videoRecorders.set(cam.id, { isRecording: false });
      app.cameraController.reconnectCamera(cam.id);
      const vidEl = document.getElementById(`video-${cam.id}`);
      const vidSrc = vidEl ? vidEl.src : '';

      // MJPEG reconnect img.onerror branch
      const camMj = app.cameraManager.addCamera('MJ Error', 'http://localhost/error.mjpeg');
      app.cameraController.renderCamera(camMj);
      app.videoRecorders.set(camMj.id, { isRecording: false, isMjpeg: true });
      app.cameraController.reconnectCamera(camMj.id);
      const imgEl = document.getElementById(`video-${camMj.id}`);
      if (imgEl && imgEl.onerror) imgEl.onerror();

      // 3. RecordingController.saveVideoClip error path
      const rc = app.recordingController;
      const cam2 = app.cameraManager.addCamera('Fail Cam', 'http://localhost/c2');
      app.videoRecorders.set(cam2.id, {
        isRecording: true,
        segments: [],
        createClipFromCache: async () => ({ success: true })
      });
      const origAddTag = app.tagManager.addTag.bind(app.tagManager);
      let addTagCalled = false;
      app.tagManager.addTag = (...args) => {
        if (!addTagCalled) {
          addTagCalled = true;
          throw new Error('Tag save failed');
        }
        return origAddTag(...args);
      };
      const saveRes = await rc.saveVideoClip(cam2.id, 'B');
      app.tagManager.addTag = origAddTag;

      // 4. RecordingController.startRecordingAllCameras with notReady cameras
      // Case A: all not ready
      app.cameraReady.set(cam2.id, false);
      app.videoRecorders.set(cam2.id, { isRecording: false });
      await rc.startRecordingAllCameras();

      // Case B: one ready, one not ready
      const cam3 = app.cameraManager.addCamera('Ready Cam', 'http://localhost/c3');
      app.cameraReady.set(cam3.id, true);
      app.videoRecorders.set(cam3.id, { isRecording: false, start: async () => {} });
      await rc.startRecordingAllCameras();

      // 5. RecordingController delayed clip with regular video (isMjpeg: false) and thumbnail update
      const camDelayed = app.cameraManager.addCamera('Delayed Cam', 'http://localhost/delayed.mp4');
      const recDelayed = {
        isRecording: true,
        isMjpeg: false,
        segments: [1],
        createClipFromCache: async () => ({
          success: true,
          duration: 4.5,
          thumbnail: 'data:image/jpeg;base64,thumb'
        })
      };
      app.videoRecorders.set(camDelayed.id, recDelayed);
      const origTimeout = window.setTimeout;
      // Execute the delayed callback immediately
      window.setTimeout = (fn, delay) => {
        if (delay === app.settings.postTagDuration * 1000) {
          fn();
          return 0;
        }
        return origTimeout(fn, delay);
      };
      await rc.saveVideoClip(camDelayed.id, 'A');

      // Delayed clip throwing catch branch
      recDelayed.createClipFromCache = async () => { throw new Error('Delayed fail'); };
      await rc.saveVideoClip(camDelayed.id, 'A');
      window.setTimeout = origTimeout;

      return {
        enabledTags,
        vidSrc,
        saveResError: saveRes.error,
        tagsCount: app.tagManager.getCount()
      };
    });

    expect(res.enabledTags).toEqual(['A', 'B', 'C']);
    expect(res.vidSrc).toContain('video.mp4');
    expect(res.saveResError).toBe('Tag save failed');
  });

  test('VideoRecorder and MjpegRecorder: _storeFullVideo, _storeClip, getClipBlob, _joinSegments fallback, _processSegment, CORS catch', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;
      const dummyVideo = document.createElement('video');
      const rec = new VideoRecorder(dummyVideo, 'cam-full-test', { preTagDuration: 10, postTagDuration: 2 }, app.cacheManager);
      rec.generateThumbnail = async () => 'data:image/jpeg;base64,dummy';

      // 1. _storeFullVideo and _storeClip with dummy chunks
      const chunkData = new Blob(['sample data'], { type: 'video/webm' });
      const chunks = [{ data: chunkData, timestamp: Date.now() }];
      const now = Date.now();
      const fullRes = await rec._storeFullVideo(chunks, 'session_test_1', now - 2000, now);
      const clipRes = await rec._storeClip(chunks, 'clip_test_1', now - 2000, now);

      // 2. getClipBlob with segments
      rec.mediaRecorder = { mimeType: 'video/webm' };
      rec.segments = [{ blob: chunkData, timestamp: now, duration: 2 }];
      const clipBlobRes = await rec.getClipBlob();

      // 3. _joinSegments when WebmJoin.join throws
      const origJoin = WebmJoin.join;
      WebmJoin.join = async () => { throw new Error('Webm join failed'); };
      const fallbackBlob = await rec._joinSegments([chunkData]);
      WebmJoin.join = origJoin;

      // 4. _processSegment with recordedChunks
      rec.recordedChunks = [chunkData];
      await rec._processSegment();

      // 5. MjpegRecorder _storeFullVideo and CORS error catch in _captureFrame
      const dummyImg = document.createElement('img');
      const mjRec = new MjpegRecorder(dummyImg, 'cam-mj-test', {}, app.cacheManager);
      const mjStoreRes = await mjRec._storeFullVideo(chunks, 'session_mj_1', now - 2000, now);

      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function () {
        return {
          save: () => {},
          restore: () => {},
          drawImage: () => { throw new Error('SecurityError: tainted canvas'); }
        };
      };
      const corsFrame = await mjRec._captureFrame();
      HTMLCanvasElement.prototype.getContext = origGetContext;

      return {
        fullSuccess: fullRes.success,
        clipSuccess: clipRes.success,
        clipBlobSuccess: clipBlobRes.success,
        fallbackBlobType: fallbackBlob.type,
        segmentsLength: rec.segments.length,
        mjStoreSuccess: mjStoreRes.success,
        corsFrame
      };
    });

    expect(res.fullSuccess).toBe(true);
    expect(res.clipSuccess).toBe(true);
    expect(res.clipBlobSuccess).toBe(true);
    expect(res.fallbackBlobType).toBe('video/webm');
    expect(res.segmentsLength).toBeGreaterThan(1);
    expect(res.mjStoreSuccess).toBe(true);
    expect(res.corsFrame).toBe(null);
  });

  test('SportsDashcamApp: tabs switching, storage errors, and download errors', async ({ page }) => {
    const res = await page.evaluate(async () => {
      const app = window.sportsDashcamApp;

      // 1. Tab switching
      app.switchTab('cameras');
      const camActive = app.activeTab === 'cameras';
      app.switchTab('tags');
      const tagsActive = app.activeTab === 'tags';
      app.switchTab('fullVideos');
      const fvActive = app.activeTab === 'fullVideos';
      app.switchTab('editor');
      const edActive = app.activeTab === 'editor';

      // 2. restoreTab with corrupted/throwing localStorage
      const origGetItem = localStorage.getItem.bind(localStorage);
      localStorage.getItem = (k) => {
        if (k === SportsDashcamApp.TAB_KEY) throw new Error('Storage error');
        return origGetItem(k);
      };
      app.restoreTab();
      localStorage.getItem = origGetItem;

      // 3. switchTab with throwing localStorage
      const origSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = (k, v) => {
        if (k === SportsDashcamApp.TAB_KEY) throw new Error('Set error');
        return origSetItem(k, v);
      };
      app.switchTab('tags');
      localStorage.setItem = origSetItem;

      // 4. loadImage error
      let loadImgFailed = false;
      try {
        await app.loadImage(new Blob(['not an image'], { type: 'image/jpeg' }));
      } catch (e) {
        loadImgFailed = true;
      }

      // 5. downloadCurrentVideo when clip not in cache
      app.currentVideoBlob = { clipId: 'non_existent_clip' };
      await app.downloadCurrentVideo();

      // 6. downloadCurrentMjpeg when clip not in cache
      await app.downloadCurrentMjpeg();

      return {
        camActive,
        tagsActive,
        fvActive,
        edActive,
        loadImgFailed
      };
    });

    expect(res.camActive).toBe(true);
    expect(res.tagsActive).toBe(true);
    expect(res.fvActive).toBe(true);
    expect(res.edActive).toBe(true);
    expect(res.loadImgFailed).toBe(true);
  });
});
