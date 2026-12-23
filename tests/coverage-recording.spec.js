const { test, expect } = require('./test-config');

// Rare paths of saving recordings, the save folder, the phone link and the
// error log: errors and cases the other tests do not reach.

test.describe('Recording: rare paths', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    test('a clip that cannot be written: the promise fails (error and abort)', async ({ page }) => {
        const errors = await page.evaluate(async () => {
            const cache = window.sportsDashcamApp.cacheManager;
            const db = cache.db;
            const fail = (kind) => {
                const transaction = { objectStore: () => ({ put() {} }), error: kind === 'error' ? new Error('disk full') : null };
                cache.db = { transaction: () => transaction };
                const done = cache._putSafely({ id: 'x' }).catch(e => e.message);
                transaction[kind === 'error' ? 'onerror' : 'onabort']();
                return done;
            };
            const result = [await fail('error'), await fail('abort')];
            cache.db = db;
            return result;
        });
        expect(errors).toEqual(['disk full', 'Storing the video was aborted']);
    });

    test('a broken saved error log: starts empty', async ({ page }) => {
        const lines = await page.evaluate(() => {
            localStorage.setItem(DevLog.KEY, '{broken');
            DevLog.load();
            return DevLog.lines.length;
        });
        expect(lines).toBe(0);
    });

    test('lost videos: a failed check is skipped; without a size row the note goes first', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const ui = app.fullVideoUI;
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_gone', type: 'full-video', duration: 5 }, Date.now());
            ui.renderFullVideo(video);
            const item = document.getElementById(`fullvideo-${video.id}`);
            // The check fails: not marked
            const getAllClipKeys = app.cacheManager.getAllClipKeys;
            app.cacheManager.getAllClipKeys = async () => { throw new Error('no db'); };
            await ui.markLostVideos([video]);
            app.cacheManager.getAllClipKeys = getAllClipKeys;
            const skipped = !item.classList.contains('video-lost');
            // No row with the length: the note is put first
            item.querySelectorAll('.scene-info-row').forEach(row => { if (row.textContent.includes('timer')) row.remove(); });
            FullVideoUI.showLost(item);
            return { skipped, first: item.querySelector('.scene-info').firstElementChild.classList.contains('video-lost-note') };
        });
        expect(result).toEqual({ skipped: true, first: true });
    });

    test('a full video that cannot be made: the pieces are kept for the next start', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const controller = app.recordingController;
            const video = app.fullVideoManager.addInProgressRecording('cam1', 'Cam', Date.now() - 5000);
            const build = controller.buildFullVideo;
            controller.buildFullVideo = async () => { throw new Error('broken pieces'); };
            await controller.finishFullVideo(video, Date.now());
            controller.buildFullVideo = build;
            const cache = app.cacheManager;
            const pieces = async () => (await cache.getRecordingChunks('cam1', 0, Date.now() + 9e6)).length;
            await cache.storeRecordingChunk('cam1', new Blob(['x']), Date.now() - 4000, 'video-piece');
            await controller.dropPieces('cam1', Date.now() - 1000); // older than what is kept: nothing to do
            await controller.dropPieces('cam1', Date.now() + 1000);
            await controller.recoverInterrupted(0); // another page start finds no pieces before 0: lost
            return { type: app.fullVideoManager.getAllFullVideos().find(v => v.id === video.id).type, pieces: await pieces() };
        });
        expect(result).toEqual({ type: 'lost', pieces: 1 });
    });

    test('a full video from WebM pieces (not MJPEG)', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const start = Date.now() - 5000;
            const video = { id: 'fullvideo_camW_1', cameraId: 'camW', timestamp: start };
            const cache = app.cacheManager;
            const get = cache.getRecordingChunks;
            const build = VideoRecorder.buildVideo;
            const thumb = Utils.thumbnailFromVideoBlob;
            cache.getRecordingChunks = async () => [{ type: 'video', timestamp: start, end: start + 3000, data: new Blob(['x']) }];
            VideoRecorder.buildVideo = async () => new Blob(['video'], { type: 'video/webm' });
            Utils.thumbnailFromVideoBlob = async () => 'thumb';
            const made = await app.recordingController.buildFullVideo(video, Date.now());
            cache.getRecordingChunks = get;
            VideoRecorder.buildVideo = build;
            Utils.thumbnailFromVideoBlob = thumb;
            const clip = await cache.getClip('fullvideo_camW_1');
            return { made, type: clip.metadata.type };
        });
        expect(result.made).toEqual({ type: 'full-video', duration: 3, size: 5, mimeType: 'video/webm', thumbnail: 'thumb' });
        expect(result.type).toBe('full-video');
    });

    test('saving into the folder fails: only an error in the log', async ({ page }) => {
        const logged = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const errors = [];
            const error = console.error;
            console.error = (...args) => errors.push(String(args[0]));
            app.saveFolder.handle = { name: 'videos' };
            app.cacheManager.getClip = async () => { throw new Error('no db'); };
            await app.recordingController.saveToFolder({ id: 'v', type: 'full-video', filename: 'Cam' });
            console.error = error;
            return errors;
        });
        expect(logged).toEqual(['Could not save the video in the folder:']);
    });

    test('a folder without access: not saved, with a warning', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const folder = window.sportsDashcamApp.saveFolder;
            const warnings = [];
            const warn = console.warn;
            console.warn = (...args) => warnings.push(String(args[0]));
            folder.handle = { name: 'videos', queryPermission: async () => 'prompt' };
            const saved = await folder.save('a.webm', new Blob(['x']));
            console.warn = warn;
            folder.handle = null;
            return { saved, warnings };
        });
        expect(result).toEqual({ saved: false, warnings: ['No access to the save folder. Start a recording to allow it.'] });
    });

    test('choosing the folder: cancel says nothing, another error shows a toast', async ({ page }) => {
        const toasts = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const shown = [];
            app.showToast = (text) => shown.push(text);
            app.saveFolder.choose = async () => { throw new DOMException('cancelled', 'AbortError'); };
            await app.settingsController.chooseSaveFolder();
            app.saveFolder.choose = async () => { throw new Error('no access'); };
            const error = console.error;
            console.error = () => {};
            await app.settingsController.chooseSaveFolder();
            console.error = error;
            return shown;
        });
        expect(toasts).toEqual(['Could not use this folder']);
    });

    test('a scene clip of a video camera: its length without frames', async ({ page }) => {
        const text = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            app.settings.postTagDuration = 0;
            const camera = app.cameraManager.addCamera('Video cam', 'http://localhost:8900/stream');
            app.videoRecorders.set(camera.id, {
                isMjpeg: false, startedAt: Date.now() - 5000, segments: [],
                createClipFromCache: async () => ({ success: true, duration: 1.5 })
            });
            const result = await app.recordingController.saveVideoClip(camera.id, 'A');
            await result.made;
            app.videoRecorders.delete(camera.id);
            return document.querySelector(`#scene-${result.scene.id} .scene-info-row:nth-child(3) span:nth-child(2)`).textContent;
        });
        expect(text).toBe('1.5s');
    });

    test('phone link: no stop callback is fine; growing video bytes mean a working link', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const receiver = new PhoneReceiver('x', { onStream() {}, onEnd() {}, onStatus() {} });
            receiver.onStopped();
            const sender = new PhoneSender('pc', { onStatus() {} });
            let sent = 100;
            const call = { peerConnection: { getStats: async () => new Map([['v', { type: 'outbound-rtp', kind: 'video', bytesSent: sent }]]) } };
            sender.peer = { disconnected: false, destroyed: false };
            sender.call = call;
            sender.linkedCall = call;
            const first = await sender._linkOk();
            const same = await sender._linkOk();
            sent = 200;
            const more = await sender._linkOk();
            return [first, same, more];
        });
        expect(result).toEqual([true, false, true]);
    });
});
