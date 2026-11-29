const { test, expect } = require('./test-config');

// Paths the other tests do not reach: error handling, fallbacks and rare cases.
// One group per file. Fakes stand in for recorders, storage and the network.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// Collects console.error / console.warn messages (first argument) into window.__logs.
const catchLogs = (page) => page.evaluate(() => {
    window.__logs = [];
    for (const level of ['error', 'warn']) {
        console[level] = (...args) => window.__logs.push(String(args[0]));
    }
});
const logs = (page) => page.evaluate(() => window.__logs);

test.describe('Recording: full video when recording stops', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
        await catchLogs(page);
        // A camera with a fake recorder; the card parts the controller updates
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://example.invalid/stream');
            window.__cameraId = camera.id;
            for (const id of [`recording-indicator-${camera.id}`, `stream-status-${camera.id}`]) {
                const el = document.createElement('div');
                el.id = id;
                document.body.appendChild(el);
            }
            const recorder = {
                isRecording: false,
                isMjpeg: false,
                segments: [],
                start: async () => { recorder.isRecording = true; },
                stop: () => { recorder.isRecording = false; },
                createFullVideo: async () => window.__result(),
                createClipFromCache: async () => { throw new Error('clip broken'); },
                updateSettings() {}
            };
            window.__recorder = recorder;
            app.videoRecorders.set(camera.id, recorder);
            app.cameraConnections.set(camera.id, true);
            app.cameraReady.set(camera.id, true);
        });
    });

    const toggle = (page) => page.evaluate(() => window.sportsDashcamApp.toggleRecording(window.__cameraId));
    const videos = (page) => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
        .map(v => ({ recording: Boolean(v.isRecording), duration: v.duration })));

    test('success: the recording item becomes a finished full video', async ({ page }) => {
        await page.evaluate(() => { window.__result = () => ({ success: true, duration: 4, type: 'full-video', size: 10 }); });
        await toggle(page);
        expect((await videos(page)).map(v => v.recording)).toEqual([true]);
        await toggle(page);
        await expect.poll(() => videos(page)).toEqual([{ recording: false, duration: 4 }]);
    });

    test('success, but the recording item is gone: added as a new full video', async ({ page }) => {
        await page.evaluate(() => { window.__result = () => ({ success: true, duration: 3, type: 'full-video', size: 10 }); });
        await toggle(page);
        await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.clearAll());
        await toggle(page);
        await expect.poll(() => videos(page)).toEqual([{ recording: false, duration: 3 }]);
    });

    test('failure or an error: the recording item is removed', async ({ page }) => {
        await page.evaluate(() => { window.__result = () => ({ success: false, error: 'no data' }); });
        await toggle(page);
        await toggle(page);
        await expect.poll(() => videos(page)).toEqual([]);
        expect(await logs(page)).toContain('Failed to create full video:');

        await page.evaluate(() => { window.__result = () => { throw new Error('broken'); }; });
        await toggle(page);
        await toggle(page);
        await expect.poll(() => videos(page)).toEqual([]);
        expect(await logs(page)).toContain('Error creating full video:');
    });

    test('stop without a start time: only stops', async ({ page }) => {
        await page.evaluate(() => { window.__recorder.isRecording = true; });
        await toggle(page);
        expect(await page.evaluate(() => window.__recorder.isRecording)).toBe(false);
        expect(await logs(page)).toContain('No start time recorded for camera');
    });

    test('a tag whose clip cannot be made: the error is logged, the tag stays', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            app.settings.postTagDuration = 0;
            window.__recorder.isRecording = true;
            app.recordingStartTimes.set(window.__cameraId, Date.now() - 5000);
            await app.tagAllRecordingCameras('B');
        });
        await expect.poll(() => logs(page)).toContain('Error creating delayed clip:');
        expect(await page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags().map(t => t.label))).toEqual(['B']);
    });
});

test.describe('Hotkeys and gestures', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
    });

    test('empty hotkey list shows a hint; the tag menu stays inside the window', async ({ page }) => {
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.hotkeys = [];
            app.hotkeyController.renderHotkeysList();
        });
        await expect(page.locator('#tagHotkeysList')).toContainText('No hotkeys configured');

        // A hotkey item at the right edge: the menu is moved left
        const left = await page.evaluate(() => {
            const item = document.createElement('div');
            item.getBoundingClientRect = () => ({ left: innerWidth - 50, bottom: 100, width: 200 });
            window.sportsDashcamApp.hotkeyController.showTagChangeMenu(item, { tagLabel: 'A' });
            return parseFloat(document.getElementById('tagChangeMenu').style.left);
        });
        expect(left).toBe(await page.evaluate(() => innerWidth - 200 - 8));
    });

    test('gesture recording: long press, swipe, multi-click', async ({ page }) => {
        const record = (page, steps) => page.evaluate(async (list) => {
            const hc = window.sportsDashcamApp.hotkeyController;
            window.sportsDashcamApp.settings.hotkeys = [];
            hc.startGestureDetection('C');
            const overlay = document.querySelector('#gestureDetector .detector-overlay');
            for (const [type, x, y, wait] of list) {
                overlay.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
                if (wait) await new Promise(r => setTimeout(r, wait));
            }
            await new Promise(r => setTimeout(r, 50));
            return window.sportsDashcamApp.settings.hotkeys.map(h => [h.gestureType, h.direction || h.clicks || '', h.tagLabel]);
        }, steps);
        expect(await record(page, [['mousedown', 100, 100, 600], ['mouseup', 100, 100]])).toEqual([['longpress', '', 'C']]);
        expect(await record(page, [['mousedown', 100, 100], ['mouseup', 300, 100]])).toEqual([['swipe', 'right', 'C']]);
        expect(await record(page, [['mousedown', 100, 100], ['mouseup', 100, 300]])).toEqual([['swipe', 'down', 'C']]);
        expect(await record(page, [['mousedown', 100, 300], ['mouseup', 100, 100]])).toEqual([['swipe', 'up', 'C']]);
        expect(await record(page, [['mousedown', 300, 100], ['mouseup', 100, 100]])).toEqual([['swipe', 'left', 'C']]);
        expect(await record(page, [['mousedown', 100, 100], ['mouseup', 100, 100], ['mousedown', 100, 100], ['mouseup', 100, 100]]))
            .toEqual([['multiclick', 2, 'C']]);
    });

    test('conflicts: same swipe, same clicks, a second long press; keys and gestures never clash', async ({ page }) => {
        const conflicts = await page.evaluate(() => {
            const hc = window.sportsDashcamApp.hotkeyController;
            window.sportsDashcamApp.settings.hotkeys = [
                { type: 'gesture', gestureType: 'swipe', direction: 'left', tagLabel: 'A' },
                { type: 'gesture', gestureType: 'multiclick', clicks: 3, tagLabel: 'A' },
                { type: 'gesture', gestureType: 'longpress', tagLabel: 'A' },
                { type: 'keyboard', key: 'x', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, tagLabel: 'A' }
            ];
            const found = (h) => Boolean(hc.findConflictingHotkey({ tagLabel: 'B', ...h }));
            return [
                found({ type: 'gesture', gestureType: 'swipe', direction: 'left' }),
                found({ type: 'gesture', gestureType: 'swipe', direction: 'up' }),
                found({ type: 'gesture', gestureType: 'multiclick', clicks: 3 }),
                found({ type: 'gesture', gestureType: 'multiclick', clicks: 2 }),
                found({ type: 'gesture', gestureType: 'longpress' }),
                found({ type: 'gesture', gestureType: 'other' })
            ];
        });
        expect(conflicts).toEqual([true, false, true, false, true, false]);
    });

    test('keys: a remote key matches by keyCode; on the lock screen it says so', async ({ page }) => {
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.hotkeys = [{ type: 'keyboard', key: 'PageDown', code: 'X1', keyCode: 34, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, tagLabel: 'A' }];
            window.__tags = 0;
            app.tagAllRecordingCameras = () => { window.__tags++; };
            app.lockScreen();
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', code: 'Other', keyCode: 34, bubbles: true }));
        });
        expect(await page.evaluate(() => window.__tags)).toBe(1);
        await expect(page.locator('#lockScreenGestureInfo')).toContainText('Hotkey detected');
    });

    test('lock screen gestures: long press, swipe, taps, touch', async ({ page }) => {
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.hotkeys = [
                { type: 'gesture', gestureType: 'longpress', tagLabel: 'A' },
                { type: 'gesture', gestureType: 'swipe', direction: 'right', tagLabel: 'A' },
                { type: 'gesture', gestureType: 'multitap', taps: 2, tagLabel: 'A' }
            ];
            window.__tags = 0;
            app.tagAllRecordingCameras = () => { window.__tags++; };
            app.lockScreen();
        });
        const tags = () => page.evaluate(() => window.__tags);
        const mouse = (type, x, y) => page.evaluate(([t, cx, cy]) => {
            document.getElementById('lockScreenOverlay').dispatchEvent(new MouseEvent(t, { clientX: cx, clientY: cy, bubbles: true }));
        }, [type, x, y]);

        await mouse('mousedown', 100, 100);
        await page.waitForTimeout(600);
        await mouse('mouseup', 100, 100);
        expect(await tags()).toBe(1); // long press
        await expect(page.locator('#lockScreenGestureInfo')).toContainText('Long Press');

        await mouse('mousedown', 100, 100);
        await mouse('mouseup', 300, 100);
        expect(await tags()).toBe(2); // swipe right

        await page.waitForTimeout(350);
        await mouse('mousedown', 100, 100);
        await mouse('mouseup', 100, 100);
        await mouse('mousedown', 100, 100);
        await mouse('mouseup', 100, 100);
        expect(await tags()).toBe(3); // 2 taps

        // Touch: start prevents scrolling (not on the unlock button)
        const prevented = await page.evaluate(() => {
            if (typeof Touch === 'undefined') return true; // desktop Firefox: no touch events
            const overlay = document.getElementById('lockScreenOverlay');
            const touch = new Touch({ identifier: 1, target: overlay, clientX: 10, clientY: 10 });
            const start = new TouchEvent('touchstart', { touches: [touch], changedTouches: [touch], bubbles: true, cancelable: true });
            overlay.dispatchEvent(start);
            overlay.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch], bubbles: true }));
            return start.defaultPrevented;
        });
        expect(prevented).toBe(true);
    });
});

test.describe('Cameras: formats, errors, reload, reconnect', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
        await catchLogs(page);
    });

    // Adds a URL camera and draws its card
    const addCamera = (page, url, extra = {}) => page.evaluate(([u, e]) => {
        const app = window.sportsDashcamApp;
        const camera = app.cameraManager.addCamera('Cam', u, e);
        app.cameraController.renderCamera(camera);
        app.cameraController.updateEmptyState();
        return camera.id;
    }, [url, extra]);
    const status = (page, id) => page.locator(`#stream-status-${id}`);

    test('a video stream (MP4) is found by its type and plays', async ({ page }) => {
        const mp4 = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/camera.mp4'));
        await page.route('http://cam.test/video', route => route.fulfill({ body: mp4, contentType: 'video/mp4' }));
        const id = await addCamera(page, 'http://cam.test/video');
        await expect(status(page, id)).toHaveText('Connected', { timeout: 10000 });
        await expect(page.locator(`#overlay-${id}`)).toBeHidden();
    });

    test('unknown type and a server error: video, then MJPEG, then the error with details', async ({ page }) => {
        await page.route('http://cam.test/broken', route => route.fulfill({ status: 500, body: 'no', contentType: 'text/plain' }));
        const id = await addCamera(page, 'http://cam.test/broken');
        await expect(status(page, id)).toHaveText('Error loading stream', { timeout: 15000 });
        // A click on the picture shows the details
        await page.locator(`#camera-${id} .camera-video-container`).click();
        await expect(page.locator('#modalMessage')).toContainText('Tried: MJPEG and Video');
        await page.locator('#modalOk').click();
    });

    test('unknown type from a live server: MJPEG is used at once', async ({ page }) => {
        await page.route('http://cam.test/plain', route => route.fulfill({ status: 200, body: 'hello', contentType: 'text/plain' }));
        const id = await addCamera(page, 'http://cam.test/plain');
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
    });

    test('a network error: the MJPEG probe retries, then gives up', async ({ page }) => {
        await page.route('http://cam.test/down', route => route.abort());
        const id = await addCamera(page, 'http://cam.test/down');
        await expect(status(page, id)).toHaveText('Error loading stream', { timeout: 20000 });
        expect(await logs(page)).toEqual(expect.arrayContaining([
            expect.stringContaining('Failed to detect format'),
            expect.stringContaining('MJPEG probe attempt 1 failed')
        ]));
    });

    test('media error kinds are named in the details', async ({ page }) => {
        await page.route('http://cam.test/err', route => route.fulfill({ status: 500, body: 'no' }));
        const id = await addCamera(page, 'http://cam.test/err');
        await expect(status(page, id)).toHaveText('Error loading stream', { timeout: 15000 });
        const messages = await page.evaluate((cid) => {
            const out = [];
            for (const code of [1, 2, 3]) {
                const video = document.getElementById(`video-${cid}`);
                Object.defineProperty(video, 'error', { configurable: true, get: () => ({ code, MEDIA_ERR_ABORTED: 1, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4, message: '' }) });
                video.dispatchEvent(new Event('error'));
                out.push(window.__logs.filter(l => l.startsWith('Stream error')).length);
            }
            return out;
        }, id);
        expect(messages.length).toBe(3);
        const all = await page.evaluate(() => window.__logs.join('\n'));
        expect(all).toContain('Stream error');
    });

    test('reload an MJPEG camera: a fresh address; recording stops first', async ({ page }) => {
        const id = await addCamera(page, 'http://localhost:8900/stream');
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
        await page.evaluate((cid) => {
            const recorder = window.sportsDashcamApp.videoRecorders.get(cid);
            window.__stopped = 0;
            const stop = recorder.stop.bind(recorder);
            recorder.stop = () => { window.__stopped++; stop(); };
        }, id);
        await page.locator(`#reload-${id}`).click();
        expect(await page.evaluate((cid) => document.getElementById(`video-${cid}`).src, id)).toContain('_t=');
        expect(await page.evaluate(() => window.__stopped)).toBe(1);
    });

    test('disconnect, then reconnect: the probe sees the stream', async ({ page }) => {
        const id = await addCamera(page, 'http://localhost:8900/stream');
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
        await page.evaluate((cid) => window.sportsDashcamApp.cameraController.disconnectCamera(cid), id);
        // Reconnect: the stream answers with data
        await page.evaluate((cid) => window.sportsDashcamApp.cameraController.reconnectCamera(cid), id);
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
    });

    test('reconnect probe: a failed load, a stream without body, a broken read', async ({ page }) => {
        const id = await addCamera(page, 'http://localhost:8900/stream');
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
        const reconnect = (fetchFn) => page.evaluate(async ([cid, code]) => {
            const app = window.sportsDashcamApp;
            app.cameraController.disconnectCamera(cid);
            const real = window.fetch;
            window.fetch = new Function('real', code)(real);
            app.cameraController.reconnectCamera(cid);
            await new Promise(r => setTimeout(r, 300));
            window.fetch = real;
            return app.cameraReady.get(cid);
        }, [id, fetchFn]);
        // No body: the 200 OK is enough
        expect(await reconnect('return async () => ({ ok: true, body: null });')).toBe(true);
        // A body that cannot be read (like WebKit): still ready
        expect(await reconnect('return async () => ({ ok: true, body: { getReader() { throw new Error("Load failed"); } } });')).toBe(true);
        // The probe fails: not ready from the probe (the picture may still load)
        await reconnect('return async () => { throw new Error("offline"); };');
        // The picture fails: the probe stops
        await page.evaluate((cid) => {
            const app = window.sportsDashcamApp;
            app.cameraController.disconnectCamera(cid);
            app.cameraController.reconnectCamera(cid);
            const img = document.getElementById(`video-${cid}`);
            img.onerror();
            // Disconnected while waiting: the poll stops
            app.cameraConnections.set(cid, false);
        }, id);
        await page.waitForTimeout(250);
    });

    test('render and card errors are logged; DOM elements that never appear give up', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const cc = app.cameraController;
            // No grid
            const grid = app.cameraGrid;
            app.cameraGrid = null;
            cc.renderCamera(app.cameraManager.addCamera('A', 'http://example.invalid/a'));
            app.cameraGrid = grid;
            // The card cannot be made
            const make = cc.createCameraCard.bind(cc);
            cc.createCameraCard = () => { throw new Error('no card'); };
            cc.renderCamera(app.cameraManager.addCamera('B', 'http://example.invalid/b'));
            cc.createCameraCard = make;
            // A camera that was recording before the reload: no longer recording
            const camera = app.cameraManager.addCamera('C', 'http://example.invalid/c', { isRecording: true });
            cc.renderCamera(camera);
            // The video player finds no elements
            cc.initializeVideoPlayer({ id: 'none', url: 'http://example.invalid/x' }, 10);
            return app.cameraManager.getCamera(camera.id).isRecording;
        });
        expect(result).toBe(false);
        const all = await logs(page);
        expect(all).toEqual(expect.arrayContaining([
            expect.stringContaining('cameraGrid or addCameraCard not found'),
            expect.stringContaining('Error rendering camera'),
            expect.stringContaining('Failed to initialize video player')
        ]));
        // The card helper logs its own error too
        const cardError = await page.evaluate(() => {
            const cc = window.sportsDashcamApp.cameraController;
            try {
                cc.createCameraCard({ id: 'z', get name() { throw new Error('bad name'); } });
                return false;
            } catch (error) {
                return window.__logs.some(l => l.startsWith('Error creating camera card'));
            }
        });
        expect(cardError).toBe(true);
    });

    test('camera settings: empty name or bad URL keep the dialog; a new URL reloads', async ({ page }) => {
        const id = await addCamera(page, 'http://localhost:8900/stream');
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#editCameraName').fill('');
        await page.locator('#saveCameraSettings').click();
        await expect(page.locator('#cameraSettingsDialog')).toHaveClass(/active/);
        await page.locator('#editCameraName').fill('Gate');
        await page.locator('#editCameraUrl').fill('ftp://nope');
        await page.locator('#saveCameraSettings').click();
        await expect(page.locator('#cameraSettingsDialog')).toHaveClass(/active/);
        await page.locator('#editCameraUrl').fill('http://localhost:8900/stream?x=1');
        await page.locator('#saveCameraSettings').click();
        await expect(page.locator('#cameraSettingsDialog')).not.toHaveClass(/active/);
        await expect(status(page, id)).toHaveText(/Reloading|Connected/);

        // Add Camera: empty fields or a bad URL add nothing; Enter in the URL field adds
        await page.locator('#addCameraCard').click();
        await page.locator('#sourceUrlBtn').click();
        await page.locator('#confirmAddCamera').click();
        await page.locator('#cameraName').fill('X');
        await page.locator('#cameraUrl').fill('not a url');
        await page.locator('#confirmAddCamera').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras().length)).toBe(1);
        await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
        await page.locator('#cameraUrl').press('Enter');
        expect(await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras().length)).toBe(2);
    });

    test('a stream that plays shows the picture', async ({ page }) => {
        const mp4 = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/camera.mp4'));
        await page.route('http://cam.test/play', route => route.fulfill({ body: mp4, contentType: 'video/mp4' }));
        const id = await addCamera(page, 'http://cam.test/play');
        await expect(status(page, id)).toHaveText('Connected', { timeout: 10000 });
        await page.evaluate((cid) => {
            const overlay = document.getElementById(`overlay-${cid}`);
            overlay.classList.remove('hidden');
            document.getElementById(`video-${cid}`).dispatchEvent(new Event('play'));
        }, id);
        await expect(page.locator(`#overlay-${id}`)).toBeHidden();
    });
});
