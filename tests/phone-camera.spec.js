const { test, expect } = require('./test-config');

// Fake PeerJS and QR code libraries: tests/fake-peerjs.js
const { PEERJS_URL, QRCODE_URL, FAKE_PEERJS, mockLibraries } = require('./fake-peerjs');

// Adds a helper that makes a live video + audio stream. `sound` false: video only.
async function addStreamHelper(page) {
    await page.addInitScript(() => {
        window.__makeStream = (width = 320, height = 180, sound = true) => {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            window.__lastCanvas = canvas;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => {
                ctx.fillStyle = n++ % 2 ? '#0af' : '#fa0';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            }, 50);
            const stream = canvas.captureStream(20);
            if (!sound) return stream;
            const audioCtx = new AudioContext();
            const osc = audioCtx.createOscillator();
            const dest = audioCtx.createMediaStreamDestination();
            osc.connect(dest);
            osc.start();
            dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
            return stream;
        };
    });
}

test.describe('Phone camera (PC side)', () => {
    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
        await addStreamHelper(page);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => { PhoneCamera.RETRY_MS = 20; });
    });

    async function addPhoneCamera(page) {
        await page.locator('#addFirstCamera').click();
        await page.locator('#confirmAddCamera').click();
        const camera = await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
        return camera;
    }

    // Sends a fake incoming call with a live stream to the receiver of this peer ID.
    async function phoneCalls(page, peerId, size = [320, 180], sound = true) {
        await page.waitForFunction((id) => window.__peers && window.__peers.some(p => p.id === id && !p.destroyed), peerId);
        return page.evaluate(([id, [w, h], sound]) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const call = new window.__FakeCall(id, null, {});
            peer.emit('call', call);
            call.emit('stream', window.__makeStream(w, h, sound));
            return call;
        }, [peerId, size, sound]);
    }

    const pendingPeerId = (page) => page.evaluate(() => window.sportsDashcamApp.cameraController.pendingPeerId);

    test('the default name counts up: Cam1, Cam2, ... the first free one', async ({ page }) => {
        const names = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const out = [app.cameraController.defaultPhoneName()];
            app.cameraManager.addCamera('Cam1', 'http://a');
            out.push(app.cameraController.defaultPhoneName());
            app.cameraManager.addCamera('Cam3', 'http://b');
            out.push(app.cameraController.defaultPhoneName());
            app.cameraManager.addCamera('Cam2', 'http://c');
            out.push(app.cameraController.defaultPhoneName());
            return out;
        });
        expect(names).toEqual(['Cam1', 'Cam2', 'Cam2', 'Cam4']);
    });

    test('a turn goes to the phone; the PC turns only what the phone does not', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const conn = new window.__FakeConn(id);
            window.__phoneConn = conn;
            peer.emit('connection', conn);
            conn.open = true;
            conn.emit('open');
        }, camera.peerId);
        const video = page.locator(`#video-${camera.id}`);
        const tell = (rotation, mirrored) => page.evaluate(([r, m]) => window.__phoneConn.emit('data', { type: 'turned', rotation: r, mirrored: m }), [rotation, mirrored]);
        const local = () => page.evaluate((id) => window.sportsDashcamApp.cameraController.localTurn(id), camera.id);

        // Turned in Camera Settings: sent to the phone. Until it answers, the PC turns.
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await page.locator('#rotateRight').click();
        await page.locator('#mirrorButton').click();
        expect(await page.evaluate(() => window.__phoneConn.sent.slice(-1)[0])).toEqual(
            { type: 'settings', height: null, frameRate: null, rotation: 90, mirrored: true, codec: 'auto' });
        await expect(video).toHaveClass(/turned/);
        expect(await local()).toEqual({ rotation: 90, mirrored: true });

        // The phone turns it: nothing left to turn here
        await tell(90, true);
        await expect(video).not.toHaveClass(/turned/);
        expect(await local()).toEqual({ rotation: 0, mirrored: false });
        // Only part of it (it turns, but does not mirror): the PC does the rest.
        // Mirroring turns the other way, so the PC mirrors and turns by 180°.
        await tell(90, false);
        expect(await local()).toEqual({ rotation: 180, mirrored: true });
        await tell(0, true);
        expect(await local()).toEqual({ rotation: 90, mirrored: false });
        await page.locator('#cancelCameraSettings').click();

        // While recording, the phone turns in another way: the video is saved, a new one starts
        await page.locator('#startRecordingBtn').click();
        const label = page.locator('#startRecordingBtn .record-btn-label');
        await expect(label).toHaveText('Stop');
        const startOf = () => page.evaluate((id) => window.sportsDashcamApp.recordingStartTimes.get(id) || null, camera.id);
        const start = await startOf();
        await page.waitForTimeout(1200);
        await tell(0, true); // the same again: goes on
        expect(await startOf()).toBe(start);
        await tell(90, true);
        await page.evaluate((id) => document.getElementById(`video-${id}`).dispatchEvent(new Event('resize')), camera.id);
        await expect.poll(startOf).toBeGreaterThan(start);
        await expect(label).toHaveText('Stop');
        await page.locator('#startRecordingBtn').click();

        // A new connection: not known what the phone does until it says so
        await page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            peer.emit('connection', new window.__FakeConn(id));
        }, camera.peerId);
        expect(await local()).toEqual({ rotation: 90, mirrored: true });
    });

    test('the incoming video is shown directly: not turned, not drawn again, also in fullscreen', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        // The call's own stream, to compare with what the video shows
        await page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const call = new window.__FakeCall(id, null, {});
            peer.emit('call', call);
            window.__inStream = window.__makeStream(320, 180);
            call.emit('stream', window.__inStream);
            const conn = new window.__FakeConn(id);
            window.__phoneConn = conn;
            peer.emit('connection', conn);
            conn.open = true;
            conn.emit('open');
        }, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');

        const direct = () => page.evaluate((id) => {
            const video = document.getElementById(`video-${id}`);
            const container = document.getElementById(`video-container-${id}`);
            const style = getComputedStyle(video);
            const shown = (el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none';
            return {
                sameStream: video.srcObject === window.__inStream,
                transform: video.style.transform,
                computed: style.transform,
                turned: video.classList.contains('turned'),
                position: video.style.position,
                // Nothing else shows the live picture: no canvas, no player video
                canvases: [...container.querySelectorAll('canvas')].filter(shown).length,
                otherVideos: [...container.querySelectorAll('video')].filter(v => v !== video && shown(v)).length,
                playing: !video.paused
            };
        }, camera.id);
        const expected = { sameStream: true, transform: '', computed: 'none', turned: false, position: '', canvases: 0, otherVideos: 0, playing: true };

        // Not turned (the video may need a moment to start playing)
        await expect.poll(direct).toEqual(expected);

        // Every turn the phone does itself: the PC shows it as it comes
        for (const [rotation, mirrored] of [[90, false], [180, true], [270, false], [0, true], [0, false]]) {
            await page.evaluate(([id, r, m]) => {
                const app = window.sportsDashcamApp;
                Object.assign(app.cameraManager.getCamera(id), { rotation: r, mirrored: m });
                window.__phoneConn.emit('data', { type: 'turned', rotation: r, mirrored: m });
            }, [camera.id, rotation, mirrored]);
            await expect.poll(direct, `turned ${rotation}° mirrored ${mirrored}`).toEqual(expected);
        }

        // Live fullscreen: still the same, the player shows nothing of its own
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.enterVideoFullscreen(id), camera.id);
        await expect(page.locator('.timeshift-bar')).toBeVisible();
        await expect.poll(direct).toEqual(expected);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen());
        await expect.poll(direct).toEqual(expected);
    });

    test('settings changed on the phone are kept on the PC; the codec goes to the phone', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const conn = new window.__FakeConn(id);
            window.__phoneConn = conn;
            peer.emit('connection', conn);
            conn.open = true;
            conn.emit('open');
        }, camera.peerId);
        const saved = () => page.evaluate((id) => {
            const c = window.sportsDashcamApp.cameraManager.getCamera(id);
            return [c.resolution, c.frameRate, c.rotation, c.mirrored, c.codec, window.sportsDashcamApp.videoRecorders.get(id).codec];
        }, camera.id);

        // Camera Settings open: they show the phone's change at once
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await page.evaluate(() => window.__phoneConn.emit('data', { type: 'phoneSettings', height: 720, frameRate: 25, rotation: 90, mirrored: true, codec: 'vp8' }));
        expect(await saved()).toEqual([720, 25, 90, true, 'vp8', 'vp8']);
        await expect(page.locator('#editCameraResolution')).toHaveValue('720');
        await expect(page.locator('#editCameraCodec')).toHaveValue('vp8');
        await expect(page.locator('#currentRotation')).toHaveText('Current rotation: 90°');
        // Not sent back to the phone
        expect(await page.evaluate(() => window.__phoneConn.sent.filter(m => m.type === 'settings').length)).toBe(0);
        // Defaults when the phone leaves out the turn and codec
        await page.evaluate(() => window.__phoneConn.emit('data', { type: 'phoneSettings', height: 720, frameRate: 25 }));
        expect(await saved()).toEqual([720, 25, 0, false, 'auto', 'auto']);

        // The codec chosen here goes to the phone
        await page.locator('.advanced-settings summary').click();
        await page.locator('#editCameraCodec').selectOption('vp9');
        await page.locator('#saveCameraSettings').click();
        expect(await page.evaluate(() => window.__phoneConn.sent.slice(-1)[0])).toEqual(
            { type: 'settings', height: 720, frameRate: 25, rotation: 0, mirrored: false, codec: 'vp9' });

        // While recording: a change on the phone saves the video, a new one starts
        await page.locator('#startRecordingBtn').click();
        const label = page.locator('#startRecordingBtn .record-btn-label');
        await expect(label).toHaveText('Stop');
        const startOf = () => page.evaluate((id) => window.sportsDashcamApp.recordingStartTimes.get(id) || null, camera.id);
        const start = await startOf();
        await page.waitForTimeout(1200);
        await page.evaluate(() => window.__phoneConn.emit('data', { type: 'phoneSettings', height: 720, frameRate: 25, codec: 'vp9' })); // nothing new
        expect(await startOf()).toBe(start);
        await page.evaluate(() => window.__phoneConn.emit('data', { type: 'phoneSettings', height: 480, frameRate: 25, codec: 'vp9' }));
        await page.evaluate((id) => document.getElementById(`video-${id}`).dispatchEvent(new Event('resize')), camera.id);
        await expect.poll(startOf).toBeGreaterThan(start);
        await page.locator('#startRecordingBtn').click();
    });

    test('Camera Settings show what the phone really sends', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        const box = page.locator('#cameraPhoneSends');
        await expect(box).toHaveText('Phone sends: not connected');
        await page.locator('#cancelCameraSettings').click();
        // A call with WebRTC numbers
        await page.evaluate((id) => {
            const receiver = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            const report = (o) => o;
            receiver.call = {
                peerConnection: {
                    getStats: async () => new Map([
                        ['v', report({ type: 'inbound-rtp', kind: 'video', frameWidth: 1280, frameHeight: 720, framesPerSecond: 29.6, codecId: 'c' })],
                        ['a', report({ type: 'inbound-rtp', kind: 'audio' })],
                        ['c', report({ mimeType: 'video/H264' })]
                    ])
                }
            };
        }, camera.id);
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(box).toHaveText('Phone sends: 1280×720 · 30 fps · H.264 · not turned by the phone');
        await page.evaluate((id) => {
            const receiver = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            receiver.turned = { rotation: 90, mirrored: true };
            receiver.call.peerConnection.getStats = async () => new Map();
        }, camera.id);
        await expect(box).toHaveText('Phone sends: turned 90°, mirrored by the phone', { timeout: 3000 });
        await page.locator('#cancelCameraSettings').click();
        // Closed: no more updates
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.showPhoneSends(id), camera.id);
    });

    test('an answered call is tapped from the start, to record the phone frames', { tag: '@records' }, async ({ page }) => {
        const tapped = await page.evaluate(async () => {
            const receiver = new PhoneReceiver('tap-peer', { onStream() {}, onEnd() {}, onStatus() {} });
            const pc = new RTCPeerConnection();
            const call = { on() {}, answer() {}, peerConnection: pc };
            receiver._answer(call);
            const transceiver = pc.addTransceiver('video');
            const event = new Event('track');
            event.receiver = transceiver.receiver;
            pc.dispatchEvent(event);
            const result = { tap: Boolean(call.tap), transform: Boolean(transceiver.receiver.transform) };
            call.tap.add(transceiver.receiver); // twice: once only
            call.tap.close();
            PhoneTap.taps.get('nothing'); // unknown: nothing
            return result;
        });
        expect(tapped).toEqual({ tap: true, transform: true });
    });

    // Firefox has no sound device here: its AudioContext never runs. A recording
    // with that dead sound track gets only 0-byte pieces, and the saved video
    // can stay missing (flaky on CI). These tests save one: video only there.
    test('new resolution or frame rate while recording: the video is saved, a new recording starts', { tag: '@records' }, async ({ page, browserName }) => {
        const sound = browserName !== 'firefox';
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId, undefined, sound);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.locator('#startRecordingBtn').click();
        const label = page.locator('#startRecordingBtn .record-btn-label');
        await expect(label).toHaveText('Stop');
        const startOf = () => page.evaluate((id) => window.sportsDashcamApp.recordingStartTimes.get(id) || null, camera.id);
        const saved = () => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
            .filter(v => v.type !== 'in-progress').length);
        const settings = async (resolution, frameRate) => {
            await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
            await page.locator('#editCameraResolution').selectOption(resolution);
            await page.locator('#editCameraFrameRate').selectOption(frameRate);
            await page.locator('#saveCameraSettings').click();
        };
        let start = await startOf();
        await page.waitForTimeout(1200);

        // Same values: the recording goes on
        await settings('1080', '30');
        await page.waitForTimeout(300);
        expect(await startOf()).toBe(start);

        // New size: saved, and a new recording starts when the picture has the new size
        await settings('720', '30');
        await expect.poll(saved, { timeout: 10000 }).toBe(1);
        await page.evaluate((id) => document.getElementById(`video-${id}`).dispatchEvent(new Event('resize')), camera.id);
        await expect.poll(startOf).toBeGreaterThan(start);
        await expect(label).toHaveText('Stop');
        start = await startOf();
        // Until the new recording has data (else nothing is saved): slow CI machines need longer
        await expect.poll(() => page.evaluate(async ({ id, start }) => {
            const app = window.sportsDashcamApp;
            await app.videoRecorders.get(id)?.flush();
            return (await app.cacheManager.getRecordingChunks(id, start, Date.now())).length;
        }, { id: camera.id, start }), { timeout: 15000 }).toBeGreaterThanOrEqual(2);

        // New frame rate only: no new size, the new recording starts after 2 s
        await settings('720', '60');
        await expect.poll(saved, { timeout: 10000 }).toBe(2);
        await expect.poll(startOf, { timeout: 5000 }).toBeGreaterThan(start);
        await expect(label).toHaveText('Stop');
        await page.waitForTimeout(1200);

        // Stopped by hand before the new recording starts: none starts
        await settings('480', '60');
        await page.locator('#startRecordingBtn').click(); // Record: starts by hand
        await expect(label).toHaveText('Stop');
        start = await startOf();
        await page.waitForTimeout(2500); // the 2 s wait is over: no second restart
        expect(await startOf()).toBe(start);
        await page.locator('#startRecordingBtn').click();
        await expect(label).toHaveText('Rec');
    });

    test('reload while recording: the video is saved, and recording starts again when the phone is back', { tag: '@records' }, async ({ page, browserName }) => {
        const sound = browserName !== 'firefox'; // see above
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId, undefined, sound);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.locator('#startRecordingBtn').click();
        const label = page.locator('#startRecordingBtn .record-btn-label');
        await expect(label).toHaveText('Stop');
        const first = await page.evaluate((id) => window.sportsDashcamApp.recordingStartTimes.get(id), camera.id);
        await page.waitForTimeout(1500);

        await page.locator(`#reload-${camera.id}`).click();
        await phoneCalls(page, camera.peerId, undefined, sound);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
            .filter(v => v.type !== 'in-progress').length), { timeout: 20000 }).toBe(1);
        await expect.poll(() => page.evaluate((id) => window.sportsDashcamApp.videoRecorders.get(id).isRecording, camera.id), { timeout: 15000 }).toBe(true);
        expect(await page.evaluate((id) => window.sportsDashcamApp.recordingStartTimes.get(id), camera.id)).toBeGreaterThan(first);
        await expect(label).toHaveText('Stop');

        await page.locator('#startRecordingBtn').click();
        await expect(label).toHaveText('Rec');
    });

    test('dialog shows a QR code with the current page address', async ({ page }) => {
        // Phone is the default
        await page.locator('#addFirstCamera').click();
        await expect(page.locator('#phoneSourceGroup')).toBeVisible();
        await expect(page.locator('#urlSourceGroup')).toBeHidden();
        await expect(page.locator('#cameraName')).toHaveValue('Cam1');
        await expect(page.locator('#addCameraDialog')).toContainText('later in its Camera Settings');
        await expect(page.locator('#phoneStatus')).toHaveText('Waiting for phone...');

        // Clicking "Phone" again keeps the same code
        const firstLink = await page.locator('#phoneLink').textContent();
        await page.locator('#sourcePhoneBtn').click();
        await expect(page.locator('#phoneLink')).toHaveText(firstLink);

        const link = await page.locator('#phoneLink').textContent();
        expect(link).toMatch(/^http:\/\/localhost:8000\/\?send=sdc-[0-9a-f]{16}$/);
        // The QR code: the link, and the offer for pairing without internet
        const escaped = link.replace(/[.?/]/g, '\\$&');
        await expect(page.locator('#phoneQr svg.fake-qr')).toHaveAttribute('data-text', new RegExp(`^${escaped}#o=[\\w-]+$`));
        // localhost cannot be opened by the phone
        await expect(page.locator('#phoneHint')).toContainText('localhost');

        // The default name is cleared for URL cameras. A typed name is kept.
        await page.locator('#sourceUrlBtn').click();
        await expect(page.locator('#cameraName')).toHaveValue('');
        await page.locator('#cameraName').fill('Goal cam');
        await page.locator('#sourcePhoneBtn').click();
        await expect(page.locator('#cameraName')).toHaveValue('Goal cam');

        await page.locator('#sourceUrlBtn').click();
        await expect(page.locator('#urlSourceGroup')).toBeVisible();
        await expect(page.locator('#cameraName')).toHaveValue('Goal cam');
    });

    test('dialog shows a live preview instead of the QR code and hands it to the card', async ({ page }) => {
        await page.locator('#addFirstCamera').click();
        const peerId = await pendingPeerId(page);
        await phoneCalls(page, peerId, [180, 320]);

        await expect(page.locator('#phonePreview')).toBeVisible();
        await expect(page.locator('#phoneQr')).toBeHidden();
        await expect(page.locator('#phoneLink')).toBeHidden();
        await expect(page.locator('#phoneStatus')).toHaveText('Phone connected. Click "Add Camera" to keep it.');
        await page.waitForFunction(() => document.getElementById('phonePreview').videoWidth === 180);

        // Status from the peer does not replace "connected"
        await page.evaluate((id) => window.__peers.find(p => p.id === id).emit('open'), peerId);
        await expect(page.locator('#phoneStatus')).toHaveText('Phone connected. Click "Add Camera" to keep it.');

        // Phone drops: QR code comes back. Phone returns: preview again.
        await page.evaluate(() => window.sportsDashcamApp.cameraController.pendingReceiver.call.emit('close'));
        await expect(page.locator('#phoneQr')).toBeVisible();
        await expect(page.locator('#phonePreview')).toBeHidden();
        await expect(page.locator('#phoneStatus')).toHaveText('Phone disconnected. Waiting...');
        await phoneCalls(page, peerId);
        await expect(page.locator('#phonePreview')).toBeVisible();

        // Add: the card uses the same connection, no new peer
        await page.locator('#confirmAddCamera').click();
        const camera = await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
        expect(camera.peerId).toBe(peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        const peers = await page.evaluate(() => window.__peers.map(p => ({ id: p.id, destroyed: p.destroyed })));
        expect(peers).toEqual([{ id: peerId, destroyed: false }]);
        expect(await page.locator('#phonePreview').evaluate(v => v.srcObject)).toBeNull();
    });

    test('closing the dialog or picking Stream URL stops listening', async ({ page }) => {
        await page.locator('#addFirstCamera').click();
        await page.waitForFunction(() => window.__peers && window.__peers.length === 1);
        await page.locator('#cancelAddCamera').click();
        expect(await page.evaluate(() => window.__peers[0].destroyed)).toBe(true);

        await page.locator('#addFirstCamera').click();
        await page.waitForFunction(() => window.__peers.length === 2);
        await page.locator('#sourceUrlBtn').click();
        expect(await page.evaluate(() => window.__peers[1].destroyed)).toBe(true);
    });

    test('hint explains HTTPS and is empty on HTTPS', async ({ page }) => {
        const hints = await page.evaluate(() => [
            { hostname: '192.168.1.5', protocol: 'http:' },
            { hostname: 'example.github.io', protocol: 'https:' },
            { hostname: '127.0.0.1', protocol: 'http:' },
            { hostname: '[::1]', protocol: 'http:' }
        ].map(loc => PhoneCamera.senderUrlHint(loc)));
        expect(hints[0]).toContain('HTTPS');
        expect(hints[1]).toBe('');
        expect(hints[2]).toContain('localhost');
        expect(hints[3]).toContain('localhost');
    });

    test('dialog shows a message when the QR library cannot load', async ({ page }) => {
        await page.unroute(QRCODE_URL);
        await page.route(QRCODE_URL, route => route.abort());
        await page.locator('#addFirstCamera').click();
        await expect(page.locator('#phoneQr')).toContainText('Could not load the QR code');
    });

    test('phone stream is shown, can be unmuted and recorded with audio', { tag: '@records' }, async ({ page }) => {
        // Empty name falls back to the default
        await page.locator('#addFirstCamera').click();
        await page.locator('#cameraName').fill('');
        await page.locator('#confirmAddCamera').click();
        const camera = await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
        expect(camera.name).toBe('Cam1');
        expect(camera.type).toBe('phone');
        expect(camera.url).toContain(`?send=${camera.peerId}`);

        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
        await expect(page.locator(`#overlay-${camera.id} svg.fake-qr`)).toBeVisible();

        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await expect(page.locator(`#overlay-${camera.id}`)).toBeHidden();

        // Late status from the peer does not overwrite "Connected"
        await page.evaluate((id) => window.__peers.find(p => p.id === id).emit('open'), camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');

        // Mute toggle
        const muteBtn = page.locator(`#mute-btn-${camera.id}`);
        await expect(muteBtn).toHaveAttribute('title', 'Unmute');
        await muteBtn.click();
        await expect(muteBtn).toHaveAttribute('title', 'Mute');
        await expect(muteBtn.locator('.material-icons')).toHaveText('volume_up');
        expect(await page.locator(`#video-${camera.id}`).evaluate(v => v.muted)).toBe(false);
        await muteBtn.click();
        await expect(muteBtn.locator('.material-icons')).toHaveText('volume_off');

        // Record: the recorder uses the phone stream, so it has audio
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
        const info = await page.evaluate(async (id) => {
            const recorder = window.sportsDashcamApp.videoRecorders.get(id);
            await new Promise(r => setTimeout(r, 300));
            return {
                audioTracks: recorder.mediaRecorder.stream.getAudioTracks().length,
                mimeType: recorder.mediaRecorder.mimeType
            };
        }, camera.id);
        expect(info.audioTracks).toBe(1);
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
    });

    test('rotated phone camera records canvas video plus phone audio', { tag: '@records' }, async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await page.evaluate((id) => window.sportsDashcamApp.cameraManager.updateCamera(id, { rotation: 90 }), camera.id);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');

        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
        const audioTracks = await page.evaluate((id) => {
            const recorder = window.sportsDashcamApp.videoRecorders.get(id);
            return recorder.mediaRecorder.stream.getAudioTracks().length;
        }, camera.id);
        expect(audioTracks).toBe(1);
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
    });

    test('rotated portrait video fills a landscape box without cropping', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const box = () => page.evaluate((id) => {
            const container = document.getElementById(`video-container-${id}`);
            const video = document.getElementById(`video-${id}`);
            const c = container.getBoundingClientRect();
            const v = video.getBoundingClientRect(); // after the transform
            return { aspect: c.width / c.height, fits: Math.abs(v.width - c.width) < 2 && Math.abs(v.height - c.height) < 2 };
        }, camera.id);

        // Rotate while waiting: size unknown, so assume 16:9 -> portrait box
        await page.evaluate((id) => {
            window.sportsDashcamApp.cameraManager.updateCamera(id, { rotation: 90 });
            window.sportsDashcamApp.cameraController.applyRotation(id, 90);
        }, camera.id);
        expect((await box()).aspect).toBeCloseTo(9 / 16, 1);

        // Portrait phone video (180x320) turned by 90°: landscape box, filled exactly
        await phoneCalls(page, camera.peerId, [180, 320]);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        let result = await box();
        expect(result.aspect).toBeCloseTo(320 / 180, 1);
        expect(result.fits).toBe(true);

        // Phone turned: video becomes landscape. The box follows.
        await page.evaluate(() => { window.__lastCanvas.width = 320; window.__lastCanvas.height = 180; });
        await expect.poll(async () => (await box()).aspect, { timeout: 5000 }).toBeCloseTo(180 / 320, 1);
        expect((await box()).fits).toBe(true);

        // Back to 0°: normal 16:9 box
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.applyRotation(id, 0), camera.id);
        result = await box();
        expect(result.aspect).toBeCloseTo(16 / 9, 1);
    });

    test('rotated recording draws frames', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await page.evaluate((id) => window.sportsDashcamApp.cameraManager.updateCamera(id, { rotation: 90 }), camera.id);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
        await page.waitForTimeout(300);
        const painted = await page.evaluate((id) => {
            const canvas = window.sportsDashcamApp.videoRecorders.get(id).rotationCanvas;
            const pixel = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
            return pixel[3] > 0;
        }, camera.id);
        expect(painted).toBe(true);
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
    });

    test('waits again when the phone drops and resumes recording on return', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        const status = page.locator(`#stream-status-${camera.id}`);
        await expect(status).toHaveText('Connected');

        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
        await expect(status).toHaveText('Recording');

        // ICE fails: the camera waits for the phone again
        await page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.call.emit('iceStateChanged', 'checking'); // ignored
            receiver.call.emit('iceStateChanged', 'connected');
            receiver.call.emit('iceStateChanged', 'failed');
        });
        await expect(status).toHaveText('Phone disconnected. Waiting...');
        await expect(page.locator(`#overlay-${camera.id}`)).toBeVisible();

        // The phone calls again: recording continues on the new stream
        await phoneCalls(page, camera.peerId);
        await expect(status).toHaveText('Recording');
        const isRecording = await page.evaluate((id) => window.sportsDashcamApp.videoRecorders.get(id).isRecording, camera.id);
        expect(isRecording).toBe(true);
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
    });

    test('Stop on the phone: the recording stops when it is the only camera recording', { tag: '@records' }, async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        const status = page.locator(`#stream-status-${camera.id}`);
        await expect(status).toHaveText('Connected');
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
        await expect(status).toHaveText('Recording');
        // Some video to save: a stored piece, not a fixed time (a busy Firefox stores late)
        await expect.poll(() => page.evaluate(async (id) =>
            (await window.sportsDashcamApp.cacheManager.getRecordingChunks(id, 0, Date.now())).length, camera.id), { timeout: 15000 }).toBeGreaterThan(0);

        // The phone says "stopped" on its data connection
        await page.evaluate((peerId) => {
            const peer = window.__peers.filter(p => p.id === peerId && !p.destroyed).pop();
            const conn = new window.__FakeConn(peerId);
            peer.emit('connection', conn);
            conn.emit('data', { type: 'stopped' });
        }, camera.peerId);

        await expect.poll(() => page.evaluate((id) => window.sportsDashcamApp.videoRecorders.get(id).isRecording, camera.id)).toBe(false);
        await expect(page.locator('#startRecordingBtn .record-btn-label')).toHaveText('Rec');
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()
            .filter(v => !v.isRecording).length), { timeout: 20000 }).toBe(1); // Firefox on a busy CI machine saves slowly
    });

    test('Stop on the phone: other cameras still recording, the recording goes on', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
        const result = await page.evaluate((id) => {
            const app = window.sportsDashcamApp;
            app.videoRecorders.set('other', { isRecording: true });
            app.cameraController.onPhoneStopped(id);
            const recording = app.videoRecorders.get(id).isRecording;
            app.videoRecorders.delete('other');
            return recording;
        }, camera.id);
        expect(result).toBe(true);
        await page.evaluate((id) => window.sportsDashcamApp.toggleRecording(id), camera.id);
    });

    test('self-healing on the PC: a lost handshake server gets a new peer', async ({ page }) => {
        await page.evaluate(() => { PhoneCamera.RECONNECT_MS = 100; });
        const camera = await addPhoneCamera(page);
        await page.evaluate((peerId) => {
            window.__peers.filter(p => p.id === peerId).pop().disconnected = true;
        }, camera.peerId);
        // Two checks later: a new peer with the same ID; the old one is gone
        await expect.poll(() => page.evaluate((peerId) => window.__peers.filter(p => p.id === peerId && !p.destroyed && !p.disconnected).length, camera.peerId)).toBe(1);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
    });

    test('self-healing on the PC: a call without new video is dropped, the camera waits again', async ({ page }) => {
        await page.evaluate(() => { PhoneCamera.RECONNECT_MS = 100; });
        const camera = await addPhoneCamera(page);
        await page.waitForFunction((id) => window.__peers.some(p => p.id === id && !p.destroyed), camera.peerId);
        await page.evaluate((peerId) => {
            const peer = window.__peers.filter(p => p.id === peerId && !p.destroyed).pop();
            const call = new window.__FakeCall(peerId, null, {});
            // The numbers say: no new video bytes
            call.peerConnection = { getStats: async () => new Map([['v', { type: 'inbound-rtp', kind: 'video', bytesReceived: 500 }]]), addEventListener() {}, getReceivers: () => [] };
            peer.emit('call', call);
            call.emit('stream', window.__makeStream(320, 180));
            window.__stuckCall = call;
        }, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Phone disconnected. Waiting...', { timeout: 5000 });
        expect(await page.evaluate(() => window.__stuckCall.closed)).toBe(true);

        // The video of the dropped call loads late: the camera still waits
        await page.locator(`#video-${camera.id}`).evaluate(v => v.dispatchEvent(new Event('loadedmetadata')));
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Phone disconnected. Waiting...');
        expect(await page.evaluate((id) => window.sportsDashcamApp.cameraReady.get(id), camera.id)).toBe(false);
    });

    test('no link to the phone at all: the card says it is not in the local network', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const status = page.locator(`#stream-status-${camera.id}`);
        const waiting = page.locator(`#overlay-${camera.id} .phone-waiting`);
        const fail = () => page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.call.emit('iceStateChanged', 'checking');
            receiver.call.emit('iceStateChanged', 'failed');
        });

        // Fake frames arrive; real ones would not. Let them settle first.
        await phoneCalls(page, camera.peerId);
        await expect(status).toHaveText('Connected');
        await fail();
        await expect(status).toHaveText('Not in local network');
        await expect(waiting).toHaveText(await page.evaluate(() => PhoneCamera.NETWORK_ERROR));
        await expect(page.locator(`#overlay-${camera.id}`)).toBeVisible();

        // The link comes up: the error goes away
        await phoneCalls(page, camera.peerId);
        await expect(status).toHaveText('Connected');
        expect(await page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.call.emit('iceStateChanged', 'connected');
            return receiver.networkError;
        })).toBe(false);
    });

    test('no link to the phone at all: the dialog says it is not in the local network', async ({ page }) => {
        await page.locator('#addFirstCamera').click();
        const peerId = await pendingPeerId(page);
        const error = await page.evaluate(() => PhoneCamera.NETWORK_ERROR);
        const fail = () => page.evaluate(() => window.sportsDashcamApp.cameraController.pendingReceiver.call.emit('iceStateChanged', 'failed'));

        await phoneCalls(page, peerId);
        await fail();
        await expect(page.locator('#phoneStatus')).toHaveText(error);
        await expect(page.locator('#phoneQr')).toBeVisible();

        // The phone tries again: the error stays until the link is up
        await phoneCalls(page, peerId);
        await expect(page.locator('#phoneStatus')).toHaveText(error);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.pendingReceiver.call.emit('iceStateChanged', 'connected'));
        await page.evaluate(() => window.sportsDashcamApp.cameraController.pendingReceiver.call.emit('close'));
        await expect(page.locator('#phoneStatus')).toHaveText('Phone disconnected. Waiting...');
    });

    test('measure mode in live fullscreen: only with ?debug=1, shows stalls and what the phone sends', async ({ page }) => {
        // Off without ?debug=1
        let camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        // Not turned: no transform, so the browser can show the video directly
        expect(await page.locator(`#video-${camera.id}`).evaluate(v => v.style.transform)).toBe('');
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.enterVideoFullscreen(id), camera.id);
        await expect(page.locator('.live-stats')).toHaveCount(0);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen());

        await page.goto('/?debug=1');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        camera = await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');

        // Fake WebRTC stats: each read, one key frame more; then the size changes
        await page.evaluate((id) => {
            let n = 0;
            const receiver = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            receiver.call.peerConnection = {
                getStats: async () => {
                    n++;
                    const wide = n >= 3;
                    return new Map([['in', {
                        type: 'inbound-rtp', kind: 'video', framesPerSecond: 30,
                        frameWidth: wide ? 1280 : 640, frameHeight: wide ? 720 : 360,
                        decoderImplementation: 'FakeDecoder', keyFramesDecoded: n, packetsLost: n * 2,
                        freezeCount: 0, framesDropped: 0, bytesReceived: n * 500000,
                        jitterBufferDelay: n * 3, jitterBufferEmittedCount: n * 30
                    }]]);
                }
            };
        }, camera.id);
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.enterVideoFullscreen(id), camera.id);
        const box = page.locator(`#video-container-${camera.id} .live-stats-video`);
        await expect(box).toBeVisible();
        await expect(box).toContainText('decoder FakeDecoder', { timeout: 5000 });
        await expect(box).toContainText('buffer 100 ms');
        await expect(box).toContainText('4.0 Mbit/s');
        await expect(box).toContainText(/KEY \+1/);
        await expect(box).toContainText(/LOST \+2/);
        await expect(box).toContainText('SIZE 640x360 → 1280x720', { timeout: 5000 });
        await expect(box).toContainText(/shown \d+ fps/);

        // The device box on the left: CPU, GPU and RAM
        const device = page.locator(`#video-container-${camera.id} .live-stats-device`);
        await expect(device).toBeVisible();
        await expect(device).toContainText(/screen redraws \d+ \/s/, { timeout: 5000 });
        await expect(device).toContainText(/cores \d+/);
        await expect(device).toContainText(/page busy \d+ %/);
        await expect(device).toContainText('RAM');
        const [left, right] = await Promise.all([device.boundingBox(), box.boundingBox()]);
        expect(left.x + left.width).toBeLessThan(right.x);

        // The page blocked: the timer runs late, the page was busy
        await page.evaluate(() => { const end = performance.now() + 300; while (performance.now() < end) {} });
        await expect(box).toContainText(/TIMER LATE \d+ ms/);
        await expect.poll(() => device.textContent().then(t => Number(t.match(/page busy (\d+) %/)[1])), { timeout: 5000 }).toBeGreaterThan(0);

        // Leaving fullscreen removes it
        await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen());
        await expect(page.locator('.live-stats')).toHaveCount(0);
    });

    test('measure mode without a phone connection says so', async ({ page }) => {
        const box = await page.evaluate(async () => {
            const container = document.createElement('div');
            document.body.appendChild(container);
            const stats = new LiveStats(null, () => null, container);
            stats.start();
            await stats.readStats();
            for (let i = 0; i < 15; i++) stats.log(`E${i}`);
            const text = stats.box.textContent;
            const device = stats.deviceBox.textContent;
            stats.stop();
            return { text, device, gone: !container.querySelector('.live-stats'), on: LiveStats.enabled('?debug=1'), off: LiveStats.enabled('?debug=0') };
        });
        expect(box.text).toContain('no phone connection');
        expect(box.text).toContain('no frame info in this browser');
        expect(box.device).toContain('player dropped ? /s'); // no video

        expect(box.text).toContain('E14');
        expect(box.text).not.toContain('E2\n');
        expect(box.gone).toBe(true);
        expect(box.on).toBe(true);
        expect(box.off).toBe(false);
    });

    test('a second call replaces the first one', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const result = await page.evaluate((id) => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            const peer = receiver.peer;
            const first = new window.__FakeCall(id, null, {});
            peer.emit('call', first);
            const second = new window.__FakeCall(id, null, {});
            peer.emit('call', second);
            // Old call events are ignored
            first.emit('stream', window.__makeStream());
            first.emit('error');
            return {
                firstClosed: first.closed,
                current: receiver.call === second,
                h264: typeof second.answerOptions.sdpTransform === 'function'
            };
        }, camera.peerId);
        expect(result).toEqual({ firstClosed: true, current: true, h264: true });
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');

        // Error on the current call ends it
        await page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.call.emit('error');
        });
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Phone disconnected. Waiting...');
    });

    test('receiver reopens the peer after an error and reconnects to the server', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const result = await page.evaluate(async (id) => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            const first = receiver.peer;
            first.emit('disconnected');
            const reconnects = first.reconnects;
            first.emit('error', { type: 'unavailable-id' });
            const statusAfterError = document.querySelector('.camera-stream-status').textContent;
            // Errors from the old peer are ignored
            first.emit('error', { type: 'network' });
            await new Promise(r => setTimeout(r, 100));
            return {
                reconnects,
                firstDestroyed: first.destroyed,
                firstReconnectsAfterDestroy: first.reconnects,
                statusAfterError,
                newPeer: receiver.peer !== first && receiver.peer.id === id
            };
        }, camera.peerId);
        expect(result).toEqual({
            reconnects: 1,
            firstDestroyed: true,
            firstReconnectsAfterDestroy: 1,
            statusAfterError: 'Connecting to handshake server...',
            newPeer: true
        });
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
    });

    test('disconnect, reconnect, reload and remove manage the receiver', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');

        const peersBefore = await page.evaluate(() => window.__peers.length);
        await page.locator(`#disconnect-btn-${camera.id}`).click();
        const afterDisconnect = await page.evaluate((id) => ({
            destroyed: window.__peers.every(p => p.destroyed),
            srcObject: document.getElementById(`video-${id}`).srcObject,
            receivers: window.sportsDashcamApp.cameraController.phoneReceivers.size
        }), camera.id);
        expect(afterDisconnect).toEqual({ destroyed: true, srcObject: null, receivers: 0 });

        await page.locator(`#disconnect-btn-${camera.id}`).click();
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
        expect(await page.evaluate(() => window.__peers.length)).toBe(peersBefore + 1);

        await page.locator(`#reload-${camera.id}`).click();
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
        expect(await page.evaluate(() => window.__peers.length)).toBe(peersBefore + 2);

        await page.locator(`#camera-${camera.id} [data-action="remove"]`).click();
        await page.locator('#modalOk').click();
        await expect(page.locator(`#camera-${camera.id}`)).toHaveCount(0);
        expect(await page.evaluate(() => window.__peers.every(p => p.destroyed))).toBe(true);
    });

    test('phone camera survives a page reload and keeps its peer ID', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Waiting for phone...');
        const ids = await page.evaluate(() => window.__peers.map(p => p.id));
        expect(ids).toContain(camera.peerId);
    });

    test('all card buttons fit inside the card despite the long link', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const card = await page.locator(`#camera-${camera.id}`).boundingBox();
        for (const action of ['mute', 'disconnect', 'settings', 'remove']) {
            const button = await page.locator(`#camera-${camera.id} [data-action="${action}"]`).boundingBox();
            expect(button.x + button.width).toBeLessThanOrEqual(card.x + card.width);
        }
    });

    test('camera settings show a small live preview with rotation and mirror', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const canvas = page.locator('#cameraSettingsPreview');
        const empty = page.locator('#cameraSettingsPreviewEmpty');
        const size = () => canvas.evaluate(c => [c.width, c.height]);

        // Waiting for the phone: no picture yet
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(empty).toBeVisible();
        await expect(canvas).toBeHidden();
        await page.locator('#cancelCameraSettings').click();

        // Portrait phone video
        await phoneCalls(page, camera.peerId, [180, 320]);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(canvas).toBeVisible();
        await expect(empty).toBeHidden();
        await expect.poll(size).toEqual([180, 320]);

        // Rotate: preview turns at once
        await page.locator('#rotateRight').click();
        await expect.poll(size).toEqual([320, 180]);

        // Mirror: the left edge pixel moves to the right
        await page.evaluate(() => {
            const c = window.__lastCanvas.getContext('2d');
            window.__paintLeft = setInterval(() => { c.fillStyle = '#f00'; c.fillRect(0, 0, 20, 320); }, 10);
        });
        await page.locator('#rotateLeft').click();
        // Looks at every frame: the test picture also has frames without red. Orange is not red.
        const redAt = (x) => page.waitForFunction((px) => {
            const [r, g] = document.getElementById('cameraSettingsPreview').getContext('2d').getImageData(px, 160, 1, 1).data;
            return r > 200 && g < 100;
        }, x, { timeout: 10000 });
        await redAt(5);
        await page.locator('#mirrorButton').click();
        await redAt(175);

        // Closing stops the drawing
        await page.locator('#closeCameraSettingsDialog').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.previewFrame)).toBeNull();
    });

    test('camera settings preview scales large video down', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await phoneCalls(page, camera.peerId, [960, 540]);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect.poll(() => page.locator('#cameraSettingsPreview').evaluate(c => [c.width, c.height])).toEqual([480, 270]);
    });

    test('settings dialog shows the full phone link below the name and saves the name', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(page.locator('#editCameraUrlLabel')).toHaveText('Phone link');
        await expect(page.locator('#editCameraLink')).toHaveText(camera.url);
        await expect(page.locator('#editCameraUrl')).toBeHidden();
        await expect(page.locator('#editCameraUrlHint')).toBeHidden();
        // The whole link fits: it wraps instead of being cut off
        const box = await page.locator('#editCameraLink').evaluate(el => [el.scrollWidth, el.clientWidth]);
        expect(box[0]).toBeLessThanOrEqual(box[1]);
        await page.locator('#editCameraName').fill('Corner');
        await page.locator('#saveCameraSettings').click();
        const saved = await page.evaluate((id) => window.sportsDashcamApp.cameraManager.getCamera(id), camera.id);
        expect(saved.name).toBe('Corner');
        expect(saved.url).toBe(camera.url);
    });

    test('Camera Settings offer only the sizes and frame rates the phone can do', async ({ page }) => {
        const camera = await addPhoneCamera(page);
        const conn = () => page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const c = new window.__FakeConn(id);
            window.__phoneConn = c;
            peer.emit('connection', c);
        }, camera.peerId);
        const tell = (message) => page.evaluate((m) => window.__phoneConn.emit('data', m), message);
        const offered = (id) => page.locator(`#${id}`).evaluate(el => [...el.options].filter(o => !o.disabled).map(o => o.value));

        await conn();
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        // Not known yet: all
        expect(await offered('editCameraResolution')).toEqual(['480', '720', '1080', '1440', '2160']);

        // The phone tells: the list changes at once; the choice moves to the best it can do
        await tell({ type: 'capabilities', height: 720, frameRate: 30 });
        expect(await offered('editCameraResolution')).toEqual(['480', '720']);
        expect(await offered('editCameraFrameRate')).toEqual(['10', '15', '20', '24', '25', '30']);
        await expect(page.locator('#editCameraResolution')).toHaveValue('720');
        await expect(page.locator('#editCameraFrameRate')).toHaveValue('30');
        // Smaller than all: the smallest stays
        await tell({ type: 'capabilities', height: 240, frameRate: 5 });
        expect(await offered('editCameraResolution')).toEqual(['480']);
        expect(await offered('editCameraFrameRate')).toEqual(['10']);
        // Other messages are ignored
        await tell({ type: 'other', height: 2160 });
        await tell(null);
        expect(await offered('editCameraResolution')).toEqual(['480']);
        await page.locator('#cancelCameraSettings').click();

        // After a switch of the phone's camera: a new connection, new values; kept with the camera
        await conn();
        await tell({ type: 'capabilities' });
        expect(await page.evaluate((id) => window.sportsDashcamApp.cameraManager.getCamera(id).capabilities, camera.id))
            .toEqual({ height: null, frameRate: null });
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        expect(await offered('editCameraFrameRate')).toEqual(['10', '15', '20', '24', '25', '30', '50', '60']);
    });

    test('what the phone can do is known already in the Add Camera dialog', async ({ page }) => {
        await page.locator('#addFirstCamera').click();
        const peerId = await pendingPeerId(page);
        await page.waitForFunction((id) => window.__peers && window.__peers.some(p => p.id === id && !p.destroyed), peerId);
        await page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const c = new window.__FakeConn(id);
            peer.emit('connection', c);
            c.emit('data', { type: 'capabilities', height: 1080, frameRate: 30 });
            c.emit('data', { type: 'turned', rotation: 0, mirrored: false });
            c.emit('data', { type: 'phoneSettings', height: 720, frameRate: 30 }); // no camera yet: ignored
        }, peerId);
        await page.locator('#confirmAddCamera').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0].capabilities))
            .toEqual({ height: 1080, frameRate: 30 });
    });

    test('Resolution and frame rate in the camera settings are sent to the phone', async ({ page }) => {
        const camera = await addPhoneCamera(page);

        // The phone opens its data connection: nothing set yet, nothing sent
        const sent = () => page.evaluate(() => window.__phoneConn.sent);
        await page.evaluate((id) => {
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const conn = new window.__FakeConn(id);
            window.__phoneConn = conn;
            peer.emit('connection', conn);
            conn.open = true;
            conn.emit('open');
        }, camera.peerId);
        expect(await sent()).toEqual([]);

        // Default: what the phone sends without a setting
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(page.locator('#editCameraResolutionGroup')).toBeVisible();
        await expect(page.locator('#editCameraResolution')).toHaveValue('1080');
        await expect(page.locator('#editCameraFrameRate')).toHaveValue('30');
        await expect(page.locator('#editCameraFrameRate option')).toHaveText(['10 fps', '15 fps', '20 fps', '24 fps', '25 fps', '30 fps', '50 fps', '60 fps']);
        await page.locator('#editCameraResolution').selectOption('720');
        await page.locator('#editCameraFrameRate').selectOption('25');
        await page.locator('#saveCameraSettings').click();
        const saved = await page.evaluate((id) => window.sportsDashcamApp.cameraManager.getCamera(id), camera.id);
        expect([saved.resolution, saved.frameRate]).toEqual([720, 25]);
        // Sent at once
        expect(await sent()).toEqual([{ type: 'settings', height: 720, frameRate: 25, rotation: 0, mirrored: false, codec: 'auto' }]);

        // The dialog shows the saved values; a change is sent again
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(page.locator('#editCameraResolution')).toHaveValue('720');
        await expect(page.locator('#editCameraFrameRate')).toHaveValue('25');
        await page.locator('#editCameraResolution').selectOption('1080');
        await page.locator('#editCameraFrameRate').selectOption('60');
        await page.locator('#saveCameraSettings').click();
        expect(await sent()).toEqual([
            { type: 'settings', height: 720, frameRate: 25, rotation: 0, mirrored: false, codec: 'auto' },
            { type: 'settings', height: 1080, frameRate: 60, rotation: 0, mirrored: false, codec: 'auto' }
        ]);

        // A new connection replaces the old one; stopping closes it
        const states = await page.evaluate((id) => {
            const receiver = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            const old = window.__phoneConn;
            const next = new window.__FakeConn(id);
            receiver.peer.emit('connection', next);
            const result = { oldClosed: old.closed, current: receiver.control === next };
            receiver.stop();
            result.nextClosed = next.closed;
            return result;
        }, camera.id);
        expect(states).toEqual({ oldClosed: true, current: true, nextClosed: true });
    });

    test('URL cameras have no Resolution or Frame rate option; their URL can be edited', async ({ page }) => {
        await page.locator('#addFirstCamera').click();
        await page.locator('#cameraName').fill('Ip');
        await page.locator('#sourceUrlBtn').click();
        await page.locator('#cameraUrl').fill('http://localhost:8900/stream');
        await page.locator('#confirmAddCamera').click();
        const camera = await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(page.locator('#editCameraResolutionGroup')).toBeHidden();
        await expect(page.locator('#editCameraUrlLabel')).toHaveText('Stream URL');
        await expect(page.locator('#editCameraUrl')).toHaveValue('http://localhost:8900/stream');
        await expect(page.locator('#editCameraUrlHint')).toBeVisible();
        await expect(page.locator('#editCameraLink')).toBeHidden();
    });

    test('shows a message when PeerJS cannot load', async ({ page }) => {
        await page.unroute(PEERJS_URL);
        await page.route(PEERJS_URL, route => route.abort());
        await page.locator('#addFirstCamera').click();
        await expect(page.locator('#phoneStatus')).toHaveText('Could not load PeerJS. Check the internet connection.');
        await page.locator('#confirmAddCamera').click();
        await expect(page.locator('.camera-stream-status')).toHaveText('Could not load PeerJS. Check the internet connection.');
    });

    test('removing the camera before PeerJS loads opens no peer', async ({ page }) => {
        await page.unroute(PEERJS_URL);
        await page.route(PEERJS_URL, async route => {
            await new Promise(r => setTimeout(r, 800));
            route.fulfill({ contentType: 'application/javascript', body: FAKE_PEERJS });
        });
        await page.locator('#addFirstCamera').click();
        // Add and remove at once: before the card takes over the dialog's connection
        await page.evaluate(() => {
            const controller = window.sportsDashcamApp.cameraController;
            controller.addCamera();
            controller.removeCamera(window.sportsDashcamApp.cameraManager.getAllCameras()[0].id);
            Modal.close(true); // OK in the dialog, at once
        });
        await expect(page.locator('.camera-card')).toHaveCount(0);
        await page.waitForFunction(() => window.Peer);
        await page.waitForTimeout(100);
        expect(await page.evaluate(() => window.__peers.length)).toBe(0);
    });
});

test.describe('Phone camera (phone side)', () => {
    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
        await addStreamHelper(page);
        await page.addInitScript(() => {
            window.__gumCalls = [];
            window.__gumFail = false;
            navigator.mediaDevices.getUserMedia = async (constraints) => {
                window.__gumCalls.push(constraints);
                if (window.__gumFail) throw new Error('denied');
                const stream = window.__makeStream();
                const deviceId = constraints.video.deviceId ? constraints.video.deviceId.exact : 'cam-back';
                const track = stream.getVideoTracks()[0];
                track.getSettings = () => ({ deviceId });
                return stream;
            };
            navigator.mediaDevices.enumerateDevices = async () => [
                { kind: 'audioinput', deviceId: 'mic', label: 'Mic' },
                { kind: 'videoinput', deviceId: 'cam-back', label: 'camera2 0, facing back' },
                { kind: 'videoinput', deviceId: 'cam-front', label: 'camera2 1, facing front' },
                { kind: 'videoinput', deviceId: 'cam-wide', label: '' }
            ];
            window.__wakeLocks = 0;
            window.__wakeReleases = 0;
            Object.defineProperty(navigator, 'wakeLock', {
                configurable: true,
                value: { request: async () => { window.__wakeLocks++; return { release: () => { window.__wakeReleases++; } }; } }
            });
        });
        await page.goto('/?send=pc-peer');
        await page.waitForFunction(() => window.phoneSenderPage);
        await page.evaluate(() => { PhoneCamera.RETRY_MS = 20; });
    });

    const status = (page) => page.locator('#phoneSenderStatus');

    test('shows the top bar and the sender page only', async ({ page }) => {
        await expect(page.locator('#phoneSender')).toBeVisible();
        await expect(page.locator('#phoneSenderHint')).toBeVisible();
        await expect(page.locator('#phoneSenderHint')).toContainText('Click Start button below');
        await expect(page.locator('.app-header')).toBeVisible();
        await expect(page.locator('.app-title')).toBeVisible();
        await expect(page.locator('#blackScreenBtn')).toBeVisible();
        await expect(page.locator('#fullscreenBtn')).toBeVisible();
        await expect(page.locator('#settingsBtn')).toBeVisible();
        await expect(page.locator('#startRecordingBtn')).toBeHidden();
        await expect(page.locator('.content-wrapper')).toBeHidden();
        expect(await page.evaluate(() => window.sportsDashcamApp)).toBeUndefined();
    });

    test('start sends camera and audio to the PC and raises the bitrate', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');
        await expect(page.locator('#phoneSenderStart')).toBeHidden();
        await expect(page.locator('#phoneSenderSwitch')).toBeVisible();

        const info = await page.evaluate(() => {
            const call = window.__calls[0];
            return {
                target: call.target,
                audio: call.stream.getAudioTracks().length,
                video: call.stream.getVideoTracks().length,
                h264: typeof call.options.sdpTransform === 'function',
                facingMode: window.__gumCalls[0].video.facingMode,
                wakeLocks: window.__wakeLocks,
                preview: document.getElementById('phoneSenderPreview').srcObject === call.stream
            };
        });
        expect(info).toEqual({ target: 'pc-peer', audio: 1, video: 1, h264: true, facingMode: 'environment', wakeLocks: 1, preview: true });

        const params = await page.evaluate(async () => {
            const call = window.__calls[0];
            const video1 = { track: { kind: 'video' }, getParameters: () => ({}), setParameters(p) { this.saved = p; return Promise.resolve(); } };
            const video2 = { track: { kind: 'video' }, getParameters: () => ({ encodings: [{ active: true }] }), setParameters(p) { this.saved = p; return Promise.resolve(); } };
            const video3 = { track: { kind: 'video' }, getParameters: () => ({ encodings: [] }), setParameters: () => Promise.reject(new Error('nope')) };
            const audio = { track: { kind: 'audio' } };
            const empty = { track: null };
            call.peerConnection = { getSenders: () => [video1, video2, video3, audio, empty], getStats: async () => new Map() };
            call.emit('iceStateChanged', 'connected');
            await new Promise(r => setTimeout(r, 20));
            return [video1.saved, video2.saved];
        });
        expect(params[0].encodings[0].maxBitrate).toBe(8000000);
        expect(params[1].encodings[0]).toEqual({ active: true, maxBitrate: 8000000 });
        await expect(status(page)).toHaveText('Streaming to the PC');

        // No peer connection: nothing to raise
        await page.evaluate(() => {
            const call = window.__calls[0];
            call.peerConnection = null;
            call.emit('iceStateChanged', 'completed');
            call.emit('iceStateChanged', 'new'); // ignored
        });
        await expect(status(page)).toHaveText('Streaming to the PC');
    });

    test('calls again after the link drops or the PC is not there yet', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');

        // ICE drops
        await page.evaluate(() => window.__calls[0].emit('iceStateChanged', 'disconnected'));
        await page.waitForFunction(() => window.__calls && window.__calls.length === 2);
        expect(await page.evaluate(() => window.__calls[0].closed)).toBe(true);

        // Call closes / errors
        await page.evaluate(() => window.__calls[1].emit('close'));
        await page.waitForFunction(() => window.__calls && window.__calls.length === 3);
        await page.evaluate(() => window.__calls[2].emit('error'));
        await page.waitForFunction(() => window.__calls && window.__calls.length === 4);
        // Events from old calls are ignored
        await page.evaluate(() => window.__calls[0].emit('error'));

        // PC not listening
        await page.evaluate(() => window.__peers[0].emit('error', { type: 'peer-unavailable' }));
        await expect(status(page)).toHaveText(/Waiting for the PC...|Calling the PC.../);
        await page.waitForFunction(() => window.__calls && window.__calls.length === 5);
        await expect(status(page)).toHaveText('Calling the PC...');
    });

    test('no link to the PC at all: says it is not in the local network', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');
        const error = await page.evaluate(() => PhoneCamera.PHONE_NETWORK_ERROR);

        await page.evaluate(() => window.__calls[0].emit('iceStateChanged', 'failed'));
        await expect(status(page)).toHaveText(error);
        // It calls again; the error stays meanwhile
        await page.waitForFunction(() => window.__calls && window.__calls.length === 2);
        await expect(status(page)).toHaveText(error);

        // The link comes up: streaming
        await page.evaluate(() => window.__calls[1].emit('iceStateChanged', 'connected'));
        await expect(status(page)).toHaveText(/^Streaming/);

        // A drop after a working link is no network error
        await page.evaluate(() => window.__calls[1].emit('iceStateChanged', 'failed'));
        await expect(status(page)).toHaveText(/Connection lost. Retrying...|Calling the PC.../);
    });

    test('reopens the peer after a server error', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');

        await page.evaluate(() => {
            const peer = window.__peers[0];
            peer.emit('disconnected');
            peer.emit('error', { type: 'network' });
        });
        await expect(status(page)).toHaveText(/Connection error. Retrying...|Connecting to handshake server...|Calling the PC.../);
        await page.waitForFunction(() => window.__peers.length === 2 && window.__calls.length === 2);

        const result = await page.evaluate(() => {
            const old = window.__peers[0];
            old.emit('error', { type: 'network' }); // ignored
            old.emit('disconnected'); // ignored
            return { reconnects: old.reconnects, destroyed: old.destroyed, firstCallClosed: window.__calls[0].closed };
        });
        expect(result).toEqual({ reconnects: 1, destroyed: true, firstCallClosed: true });
    });

    test('switch camera goes through all cameras, also the wide angle one', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');
        expect(await page.evaluate(() => window.__gumCalls[0].video.facingMode)).toBe('environment');

        const info = page.locator('#phoneSenderCamera');
        await page.locator('#phoneSenderSwitch').click();
        await expect(info).toContainText('Camera 2 of 3: camera2 1, facing front');
        await page.waitForFunction(() => window.__calls && window.__calls.length === 2);
        const switched = await page.evaluate(() => ({
            deviceId: window.__gumCalls[1].video.deviceId.exact,
            preview: document.getElementById('phoneSenderPreview').srcObject === window.__calls[1].stream,
            oldTracksStopped: window.__calls[0].stream.getTracks().every(t => t.readyState === 'ended')
        }));
        expect(switched).toEqual({ deviceId: 'cam-front', preview: true, oldTracksStopped: true });

        await page.locator('#phoneSenderSwitch').click();
        await expect(info).toContainText('Camera 3 of 3: unnamed');
        await page.locator('#phoneSenderSwitch').click();
        await expect(info).toContainText('Camera 1 of 3: camera2 0, facing back');
        await page.waitForFunction(() => window.__calls && window.__calls.length === 4);

        // Switching while the peer reopens: no call until "open"
        await page.evaluate(() => {
            PhoneCamera.RETRY_MS = 60000; // keep the peer down during the switch
            window.__peers[0].emit('error', { type: 'server-error' });
        });
        await page.locator('#phoneSenderSwitch').click();
        await page.waitForFunction(() => window.__gumCalls.length === 5);
        await page.waitForTimeout(100);
        expect(await page.evaluate(() => window.__calls.length)).toBe(4);

        // Failure
        await page.evaluate(() => { window.__gumFail = true; });
        await page.locator('#phoneSenderSwitch').click();
        await expect(status(page)).toHaveText('Could not switch camera: denied');
    });

    test('stop ends streaming and start uses the same camera again', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');
        await page.locator('#phoneSenderSwitch').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 2);

        // A retry is pending when we stop: it must not fire.
        // Stop in the same step: a slow browser could call again before a later click.
        await expect(page.locator('#phoneSenderHint')).toBeHidden();
        await expect(page.locator('#phoneSenderStop')).toBeVisible();
        await page.evaluate(() => {
            PhoneCamera.RETRY_MS = 500;
            window.__peers[0].emit('error', { type: 'peer-unavailable' });
            document.getElementById('phoneSenderStop').click();
            PhoneCamera.RETRY_MS = 20;
        });
        await expect(status(page)).toHaveText('Stopped. Tap Start to stream again.');
        await expect(page.locator('#phoneSenderHint')).toBeVisible();
        await expect(page.locator('#phoneSenderStart')).toBeVisible();
        await expect(page.locator('#phoneSenderStop')).toBeHidden();
        await expect(page.locator('#phoneSenderSwitch')).toBeHidden();
        await page.waitForTimeout(700); // longer than the retry delay
        const stopped = await page.evaluate(() => ({
            peerDestroyed: window.__peers[0].destroyed,
            calls: window.__calls.length,
            tracksEnded: window.__calls[1].stream.getTracks().every(t => t.readyState === 'ended'),
            preview: document.getElementById('phoneSenderPreview').srcObject,
            releases: window.__wakeReleases
        }));
        expect(stopped).toEqual({ peerDestroyed: true, calls: 2, tracksEnded: true, preview: null, releases: 1 });

        // Events of the old peer are ignored
        await page.evaluate(() => window.__peers[0].emit('error', { type: 'network' }));
        await expect(status(page)).toHaveText('Stopped. Tap Start to stream again.');

        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 3);
        expect(await page.evaluate(() => window.__gumCalls[2].video.deviceId.exact)).toBe('cam-front');

        // Stop without a wake lock
        await page.evaluate(() => { window.phoneSenderPage.wakeLock = null; });
        await page.locator('#phoneSenderStop').click();
        await expect(page.locator('#phoneSenderStart')).toBeVisible();
    });

    test('stop tells the PC first, then hangs up', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const before = await page.evaluate(() => {
            const sender = window.phoneSenderPage.sender;
            sender.control = null;
            sender._openControl();
            const conn = window.__conns[window.__conns.length - 1];
            conn.open = true;
            window.phoneSenderPage.stop();
            return { sent: conn.sent.at(-1), callClosed: window.__calls[0].closed, connClosed: conn.closed };
        });
        expect(before).toEqual({ sent: { type: 'stopped' }, callClosed: false, connClosed: false });
        await expect.poll(() => page.evaluate(() => ({
            call: window.__calls[0].closed, conn: window.__conns.at(-1).closed, peer: window.__peers[0].destroyed
        }))).toEqual({ call: true, conn: true, peer: true });
    });

    test('self-healing on the phone: no link for a while, it starts sending again', async ({ page }) => {
        await page.evaluate(() => { PhoneCamera.HEAL_MS = 300; });
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        // The call never connects: a new peer and a new call
        await page.waitForFunction(() => window.__peers.length >= 2 && window.__peers[0].destroyed, null, { timeout: 5000 });
        await page.waitForFunction(() => window.__calls.length >= 2);
        // Connected: no more restarts
        const peers = await page.evaluate(() => {
            const sender = window.phoneSenderPage.sender;
            sender.call.emit('iceStateChanged', 'connected');
            return window.__peers.length;
        });
        await page.waitForTimeout(800);
        expect(await page.evaluate(() => window.__peers.length)).toBe(peers);
        // The handshake server is lost: it starts again
        await page.evaluate(() => { window.phoneSenderPage.sender.peer.disconnected = true; });
        await page.waitForFunction((n) => window.__peers.length > n, peers, { timeout: 5000 });
        await page.locator('#phoneSenderStop').click();
    });

    test('shows the IP address of the PC when known', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');

        const results = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            const make = (reports) => ({
                peerConnection: {
                    getSenders: () => [],
                    getStats: async () => new Map(reports.map(r => [r.id, r]))
                }
            });
            const pair = { id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded', remoteCandidateId: 'r' };
            return Promise.all([
                sender._remoteAddress(make([pair, { id: 'r', address: '192.168.1.20' }])),
                sender._remoteAddress(make([pair, { id: 'r', ip: '10.0.0.7' }])),
                sender._remoteAddress(make([pair, { id: 'r', address: 'abcd.local' }])),
                sender._remoteAddress(make([pair, { id: 'r' }])),
                sender._remoteAddress(make([pair])),
                sender._remoteAddress(make([{ id: 'x', type: 'candidate-pair', nominated: false, state: 'succeeded' }, { id: 'y', type: 'candidate-pair', nominated: true, state: 'in-progress' }, { id: 'z', type: 'transport' }]))
            ]);
        });
        expect(results).toEqual(['192.168.1.20', '10.0.0.7', '', '', '', '']);

        await page.evaluate(() => {
            const call = window.__calls[0];
            call.peerConnection = {
                getSenders: () => [],
                getStats: async () => new Map([
                    ['p', { id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded', remoteCandidateId: 'r' }],
                    ['r', { id: 'r', address: '192.168.178.69' }]
                ])
            };
            call.emit('iceStateChanged', 'connected');
        });
        await expect(status(page)).toHaveText('Streaming to 192.168.178.69');

        // Call dropped before the stats arrive: keep the newer status
        await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            let resolveStats;
            const call = window.__calls[0];
            call.peerConnection = { getSenders: () => [], getStats: () => new Promise(r => { resolveStats = r; }) };
            call.emit('iceStateChanged', 'connected');
            call.emit('iceStateChanged', 'failed');
            resolveStats(new Map());
            await new Promise(r => setTimeout(r, 10));
        });
        await expect(status(page)).not.toHaveText(/Streaming to/);
    });

    test('fullscreen button toggles fullscreen', async ({ page }) => {
        const icon = page.locator('#fullscreenBtn .material-icons');
        await page.locator('#fullscreenBtn').click();
        await expect(icon).toHaveText('fullscreen_exit');
        await page.locator('#fullscreenBtn').click();
        await expect(icon).toHaveText('fullscreen');

        // Browser refuses: no crash
        await page.evaluate(async () => {
            document.documentElement.requestFullscreen = () => Promise.reject(new Error('no'));
            await window.phoneSenderPage.toggleFullscreen();
        });
        await expect(icon).toHaveText('fullscreen');
    });

    test('settings change audio and are remembered', async ({ page }) => {
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await expect(page.locator('#phoneSettingsDialog')).toHaveClass(/active/);
        await expect(page.locator('#phoneSendsInfo')).toHaveText('Not sending yet');
        await expect(page.locator('#phoneAudio')).toBeChecked();
        await page.locator('#cancelPhoneSettings').click();
        await expect(page.locator('#phoneSettingsDialog')).not.toHaveClass(/active/);

        // Save before streaming: used on Start
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await page.locator('#phoneAudio').uncheck();
        await page.locator('#savePhoneSettings').click();
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const first = await page.evaluate(() => {
            const c = window.__gumCalls[0];
            return { w: c.video.width.ideal, h: c.video.height.ideal, fps: c.video.frameRate.ideal, audio: c.audio };
        });
        expect(first).toEqual({ w: 1920, h: 1080, fps: 30, audio: false });

        // Change while streaming: camera reopens and calls again
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await page.locator('#phoneAudio').check();
        await page.locator('#savePhoneSettings').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 2);
        expect(await page.evaluate(() => window.__gumCalls[1].audio)).toBe(true);
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_phoneSettings'))))
            .toEqual({ height: 1080, frameRate: 30, audio: true, codec: 'auto', keepCopy: false });
    });

    test('the phone tells the PC what its camera can do, on each new connection', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const sent = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            const track = sender.stream.getVideoTracks()[0];
            const out = [];
            const connect = async (caps) => {
                track.getCapabilities = caps;
                sender.control = null;
                sender._openControl();
                const conn = window.__conns[window.__conns.length - 1];
                conn.emit('open');
                out.push(conn.sent[0]);
            };
            await connect(() => ({ width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 59.9 } }));
            // Turned: the short side counts
            await connect(() => ({ width: { max: 720 }, height: { max: 1280 } }));
            // Only the height; nothing; no such function
            await connect(() => ({ height: { max: 480 } }));
            await connect(() => ({}));
            await connect(undefined);
            return out;
        });
        expect(sent).toEqual([
            { type: 'capabilities', height: 1080, frameRate: 60 },
            { type: 'capabilities', height: 720, frameRate: null },
            { type: 'capabilities', height: 480, frameRate: null },
            { type: 'capabilities', height: null, frameRate: null },
            { type: 'capabilities', height: null, frameRate: null }
        ]);
    });

    test('the PC wants the picture turned: the phone turns it before sending, and says so', async ({ page, browserName }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const result = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            const wait = (ms) => new Promise(r => setTimeout(r, ms));
            // Not started yet: only kept
            const idle = new PhoneSender('x', { onStatus() {} });
            await idle.setTurn({ rotation: 90, mirrored: false });
            idle.sendTurned(); // no connection: nothing
            window.__calls[0].emit('iceStateChanged', 'connected');
            await wait(20);
            const conn = window.__conns[window.__conns.length - 1];
            conn.open = true;
            conn.emit('open');
            const replaced = [];
            sender.call.peerConnection = {
                getSenders: () => [{ track: null }, { track: { kind: 'audio' } }, { track: { kind: 'video' }, replaceTrack: async (t) => replaced.push(t.kind) }]
            };
            conn.emit('data', { type: 'settings', height: 1080, frameRate: 30, rotation: 90, mirrored: true });
            await wait(400);
            const track = sender.stream.getVideoTracks()[0];
            let size = null;
            if (typeof MediaStreamTrackProcessor !== 'undefined') {
                const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
                const { value } = await reader.read();
                size = [value.displayWidth, value.displayHeight];
                value.close();
                reader.releaseLock();
            }
            const preview = window.phoneSenderPage.preview.srcObject === sender.stream;
            conn.emit('data', { type: 'settings', height: 1080, frameRate: 30, rotation: 90, mirrored: true }); // the same: nothing
            conn.emit('data', { type: 'settings', height: 1080, frameRate: 30 }); // straight again
            await wait(50);
            const straight = sender.stream === sender.camera;
            const turned = conn.sent.filter(m => m.type === 'turned');
            sender.stop();
            return { size, preview, replaced, straight, turned, idle: idle.turn, camera: sender.camera };
        });
        const canTurn = browserName === 'chromium';
        if (canTurn) expect(result.size).toEqual([180, 320]); // the 320×180 camera, turned
        expect(result.preview).toBe(true);
        expect(result.replaced).toEqual(['video', 'video']);
        expect(result.straight).toBe(true);
        expect(result.turned).toEqual([
            { type: 'turned', rotation: 0, mirrored: false }, // on connect
            { type: 'turned', rotation: canTurn ? 90 : 0, mirrored: canTurn }, // Firefox cannot: the PC turns
            { type: 'turned', rotation: 0, mirrored: false }
        ]);
        expect(result.idle).toEqual({ rotation: 90, mirrored: false });
        expect(result.camera).toBe(null);
    });

    test('Landscape: fullscreen, the screen stays wide; kept for the next start', async ({ page }) => {
        await page.evaluate(() => {
            window.__locks = [];
            window.__lockFails = false;
            screen.orientation.lock = async (o) => {
                if (window.__lockFails) throw new Error('not allowed');
                window.__locks.push(o);
            };
            screen.orientation.unlock = () => window.__locks.push('unlock');
        });
        const button = page.locator('#landscapeBtn');
        await expect(button).toBeVisible();
        const stored = () => page.evaluate(() => localStorage.getItem('sportsDashcam_phoneLandscape'));

        await button.click();
        await expect(button).toHaveClass(/active/);
        expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
        expect(await stored()).toBe('1');
        // Off: the screen turns freely again
        await button.click();
        await expect(button).not.toHaveClass(/active/);
        expect(await stored()).toBe('');
        // On again; leaving fullscreen ends it
        await button.click();
        await expect(button).toHaveClass(/active/);
        await page.evaluate(() => document.exitFullscreen());
        await expect(button).not.toHaveClass(/active/);
        expect(await page.evaluate(() => window.__locks)).toEqual(['landscape', 'unlock', 'landscape']);

        // The browser cannot: a hint
        await page.evaluate(() => { window.__lockFails = true; });
        await button.click();
        await expect(page.locator('#phoneSenderStatus')).toContainText('cannot keep the screen wide');
        await expect(button).not.toHaveClass(/active/);

        // Stored from the last visit: on again with Start
        await page.evaluate(() => {
            window.__lockFails = false;
            localStorage.setItem('sportsDashcam_phoneLandscape', '1');
        });
        await page.locator('#phoneSenderStart').click();
        await expect(button).toHaveClass(/active/);

        // Storage broken: not stored, no error
        await page.evaluate(() => {
            const page = window.phoneSenderPage;
            const get = Storage.prototype.getItem;
            const set = Storage.prototype.setItem;
            Storage.prototype.getItem = () => { throw new Error('no'); };
            Storage.prototype.setItem = () => { throw new Error('no'); };
            window.__storedWhenBroken = page.storedLandscape();
            page.setLandscape(false);
            Storage.prototype.getItem = get;
            Storage.prototype.setItem = set;
        });
        expect(await page.evaluate(() => window.__storedWhenBroken)).toBe(false);
    });

    test('phone settings: each change is used at once and goes to the PC; Cancel goes back', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        await page.evaluate(async () => {
            window.__calls[0].emit('iceStateChanged', 'connected');
            await new Promise(r => setTimeout(r, 20));
            const conn = window.__conns[window.__conns.length - 1];
            conn.open = true;
            conn.emit('open');
            window.__conn = conn;
        });
        const sent = () => page.evaluate(() => window.__conn.sent.filter(m => m.type === 'phoneSettings'));
        const state = () => page.evaluate(() => {
            const s = window.phoneSenderPage.sender;
            return [s.settings.height, s.settings.frameRate, s.turn.rotation, s.turn.mirrored, s.settings.codec, s.settings.audio];
        });
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await expect(page.locator('#phoneResolution')).toHaveValue('1080');
        await expect(page.locator('#phoneSendsInfo')).not.toBeEmpty();

        await page.locator('#phoneRotation').selectOption('90');
        await expect.poll(state).toEqual([1080, 30, 90, false, 'auto', true]);
        expect((await sent()).slice(-1)[0]).toEqual({ type: 'phoneSettings', height: 1080, frameRate: 30, rotation: 90, mirrored: false, codec: 'auto' });
        await page.locator('#phoneResolution').selectOption('720');
        await page.locator('#phoneMirrored').check();
        await expect.poll(state).toEqual([720, 30, 90, true, 'auto', true]);

        // Cancel: back to the start
        await page.locator('#cancelPhoneSettings').click();
        await expect.poll(state).toEqual([1080, 30, 0, false, 'auto', true]);
        // Open and close without a change: nothing sent
        const count = (await sent()).length;
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await page.locator('#closePhoneSettings').click();
        expect((await sent()).length).toBe(count);

        // Save keeps a change; a new codec calls again; sound off opens the camera again
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await page.locator('#phoneCodec').selectOption('vp8');
        await page.locator('#phoneAudio').uncheck();
        await page.locator('#savePhoneSettings').click();
        await expect.poll(state).toEqual([1080, 30, 0, false, 'vp8', false]);
        await expect.poll(() => page.evaluate(() => window.__calls.length)).toBeGreaterThan(1);
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_phoneSettings')).codec)).toBe('vp8');

        // A setting that cannot be used: a message
        await page.evaluate(() => { window.phoneSenderPage.sender.applyLocal = async () => { throw new Error('busy'); }; });
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await page.locator('#phoneFrameRate').selectOption('25');
        await expect(page.locator('#phoneSenderStatus')).toContainText('Could not apply settings: busy');
        await page.locator('#savePhoneSettings').click();
    });

    test('below the preview: size as shown (also when the phone turns) and the codec of the call', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const info = await page.evaluate(async () => {
            const page = window.phoneSenderPage;
            const sender = page.sender;
            // No call yet: no codec; the line shows the chosen one
            const none = await sender.usedCodec();
            page.updateCameraInfo();
            const chosen = page.cameraInfo.textContent;
            sender.settings.codec = 'vp8';
            page.updateCameraInfo();
            const vp8 = page.cameraInfo.textContent;
            // VP9 this browser cannot send: the next one it can
            const caps = RTCRtpSender.getCapabilities;
            RTCRtpSender.getCapabilities = () => ({ codecs: [{ mimeType: 'video/VP8' }, { mimeType: 'video/rtx' }] });
            sender.settings.codec = 'vp9';
            page.updateCameraInfo();
            const other = page.cameraInfo.textContent;
            // Nothing known: the chosen one
            RTCRtpSender.getCapabilities = () => null;
            const guess = PhoneCamera.expectedCodec('vp9');
            RTCRtpSender.getCapabilities = caps;
            sender.settings.codec = 'auto';
            sender.call.peerConnection = {
                getStats: async () => new Map([
                    ['o', { type: 'outbound-rtp', kind: 'video', codecId: 'c', powerEfficientEncoder: true }],
                    ['x', { type: 'outbound-rtp', kind: 'video', codecId: 'missing' }],
                    ['c', { mimeType: 'video/H264' }]
                ])
            };
            await page.refreshCodec();
            const line = page.cameraInfo.textContent;
            // Older browsers: "mediaType"; no codec in the numbers: the sender's first codec, or none
            sender.call.peerConnection.getStats = async () => new Map([
                ['o', { type: 'outbound-rtp', mediaType: 'video', codecId: 'c', powerEfficientEncoder: false }], ['c', { mimeType: 'video/VP9' }]]);
            const older = await sender.usedCodec();
            sender.call.peerConnection.getStats = async () => new Map();
            sender.call.peerConnection.getSenders = () => [{ track: { kind: 'video' }, getParameters: () => ({ codecs: [{ mimeType: 'video/VP8' }] }) }];
            const fromSender = await sender.usedCodec();
            sender.call.peerConnection.getSenders = () => [{ track: { kind: 'video' }, getParameters: () => ({}) }];
            const unknown = await sender.usedCodec();
            sender.call.peerConnection.getSenders = () => [];
            const noSender = await sender.usedCodec();
            // The preview turns: the line follows
            Object.defineProperty(page.preview, 'videoWidth', { configurable: true, get: () => 180 });
            Object.defineProperty(page.preview, 'videoHeight', { configurable: true, get: () => 320 });
            page.preview.dispatchEvent(new Event('resize'));
            const turned = page.cameraInfo.textContent;
            page.stop();
            return { none, line, turned, older, fromSender, unknown, noSender, chosen, vp8, other, guess };
        });
        expect(info.none).toBe('');
        // Before the call: the codec it will use (Auto: H.264 if this browser can send it)
        expect(info.chosen).toMatch(/Codec: (H\.264|VP8)$/);
        expect(info.vp8).toMatch(/Codec: VP8$/);
        expect(info.other).toMatch(/Codec: VP8$/);
        expect(info.guess).toBe('VP9');
        expect(info.line).toMatch(/Codec: H\.264 \(video chip\)$/);
        expect(info.turned).toContain('180×320');
        // Not the chosen one (Auto: H.264), and this phone did not offer it: it says so
        expect([info.older, info.fromSender, info.unknown, info.noSender]).toEqual(['VP9 (processor; this phone cannot send H.264)', 'VP8 (this phone cannot send H.264)', '', '']);
    });

    test('saved settings are loaded on the next visit', async ({ page }) => {
        await page.evaluate(() => localStorage.setItem('sportsDashcam_phoneSettings',
            JSON.stringify({ height: 2160, frameRate: 60, audio: false })));
        await page.reload();
        await page.waitForFunction(() => window.phoneSenderPage);
        expect(await page.evaluate(() => window.phoneSenderPage.sender.settings))
            .toEqual({ height: 2160, frameRate: 60, audio: false, codec: 'auto' });
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await expect(page.locator('#phoneAudio')).not.toBeChecked();
        await page.locator('#closePhoneSettings').click();
        await expect(page.locator('#phoneSettingsDialog')).not.toHaveClass(/active/);
    });

    test('the PC sets resolution and frame rate: the running camera changes, no new call', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const result = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            const track = window.__track = sender.stream.getVideoTracks()[0]; // held: WebKit drops it else, with the fake below
            window.__constraints = [];
            track.applyConstraints = async (c) => { window.__constraints.push(c); };
            // Connected: the phone opens its data connection to the PC
            window.__calls[0].emit('iceStateChanged', 'connected');
            await new Promise(r => setTimeout(r, 20));
            const conn = window.__conns[window.__conns.length - 1];
            const wait = () => new Promise(r => setTimeout(r, 20));
            conn.emit('data', { type: 'settings', height: 720, frameRate: 25 });
            await wait();
            conn.emit('data', { type: 'settings', height: 720, frameRate: 25 }); // same: nothing to do
            conn.emit('data', { type: 'other' }); // unknown: ignored
            conn.emit('data', null); // empty: ignored
            await wait();
            conn.emit('data', { type: 'settings', frameRate: 60 }); // only the frame rate
            await wait();
            conn.emit('data', { type: 'settings', height: 480 }); // only the size
            await wait();
            return {
                target: conn.target,
                constraints: window.__constraints,
                settings: sender.settings,
                calls: window.__calls.length,
                saved: JSON.parse(localStorage.getItem('sportsDashcam_phoneSettings'))
            };
        });
        expect(result.target).toBe('pc-peer');
        expect(result.constraints).toEqual([
            { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 25 } },
            { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
            { width: { ideal: 853 }, height: { ideal: 480 }, frameRate: { ideal: 60 } }
        ]);
        expect(result.settings).toEqual({ height: 480, frameRate: 60, audio: true, codec: 'auto' });
        expect(result.calls).toBe(1); // no new call
        expect(result.saved).toEqual({ height: 480, frameRate: 60, audio: true, codec: 'auto' });

        // Values the camera cannot do: still saved, no crash
        const failed = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            sender.stream.getVideoTracks()[0].applyConstraints = async () => { throw new Error('over'); };
            await sender.setVideo({ height: 2160 });
            return sender.settings.height;
        });
        expect(failed).toBe(2160);

        // Without a stream it is only remembered; a dropped call closes the data connection
        const dropped = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            const conn = sender.control;
            sender._dropCall();
            const stream = sender.stream;
            sender.stream = null;
            await sender.setVideo({ frameRate: 15 });
            sender.stream = stream;
            return { closed: conn.closed, control: sender.control, frameRate: sender.settings.frameRate };
        });
        expect(dropped).toEqual({ closed: true, control: null, frameRate: 15 });

        // A sender without a settings callback: changing the size still works
        const plain = await page.evaluate(async () => {
            const sender = new PhoneSender('pc-peer', { onStatus: () => {} });
            await sender.setVideo({ height: 720, frameRate: 25 });
            return [sender.settings.height, sender.settings.frameRate];
        });
        expect(plain).toEqual([720, 25]);
    });

    test('settings survive broken storage and show apply errors', async ({ page }) => {
        // Broken saved value: nothing is loaded
        const loaded = await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_phoneSettings', '{broken');
            return window.phoneSenderPage.loadSettings();
        });
        expect(loaded).toEqual({});

        // Storage full: still applies
        await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        await page.evaluate(() => { window.__gumFail = true; });
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        // Sound off: the camera opens again, and fails
        await page.locator('#phoneAudio').uncheck();
        await expect(status(page)).toHaveText('Could not apply settings: denied');
        await page.locator('#savePhoneSettings').click();
    });

    test('Black screen in the top bar: all black; streaming goes on; Show ends it', async ({ page }) => {
        const black = page.locator('#blackScreenBtn');
        const screen = page.locator('#blackScreen');
        // In the top bar, left of Fullscreen
        await expect(black).toBeVisible();
        await expect(black.locator('.material-icons')).toHaveText('dark_mode');
        const blackBox = await black.boundingBox();
        const fullBox = await page.locator('#fullscreenBtn').boundingBox();
        expect(blackBox.x + blackBox.width).toBeLessThanOrEqual(fullBox.x);
        expect(Math.abs(blackBox.y - fullBox.y)).toBeLessThan(2);
        await expect(screen).toBeHidden();

        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        await black.click();
        // All black, covering everything; only a dim Show button is left
        await expect(screen).toBeVisible();
        await expect.poll(() => screen.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(0, 0, 0)');
        expect(await page.evaluate(() => document.elementFromPoint(5, 5).closest('#blackScreen') !== null)).toBe(true);
        await expect(page.locator('#blackScreenEnd')).toBeVisible();
        // The preview pauses; the stream to the PC goes on
        const paused = () => page.evaluate(() => document.getElementById('phoneSenderPreview').paused);
        await expect.poll(paused).toBe(true);
        // Also when it starts by itself, e.g. with a new stream
        await page.evaluate(() => { document.getElementById('phoneSenderPreview').play().catch(() => {}); });
        await expect.poll(paused).toBe(true);
        expect(await page.evaluate(() => window.phoneSenderPage.sender.stream.getVideoTracks()[0].readyState)).toBe('live');
        expect(await page.evaluate(() => window.__calls[0].closed)).toBe(false);

        await page.locator('#blackScreenEnd').click();
        await expect(screen).toBeHidden();
        await expect.poll(() => page.evaluate(() => document.getElementById('phoneSenderPreview').paused)).toBe(false);

        // Not streaming: black and back, the preview stays empty
        await page.locator('#phoneSenderStop').click();
        await black.click();
        await expect(screen).toBeVisible();
        await page.locator('#blackScreenEnd').click();
        await expect(screen).toBeHidden();
    });

    test('shows the real video size of the camera', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForFunction(() => window.__calls && window.__calls.length === 1);
        const infos = await page.evaluate(() => {
            const sender = window.phoneSenderPage.sender;
            const track = sender.stream.getVideoTracks()[0];
            const out = [];
            for (const settings of [{ width: 1920, height: 1080, frameRate: 29.97 }, { width: 1280, height: 720 }, {}]) {
                track.getSettings = () => settings;
                out.push(sender.videoInfo());
            }
            track.getSettings = () => ({ width: 1920, height: 1080, frameRate: 30 });
            window.phoneSenderPage.updateCameraInfo();
            return out;
        });
        expect(infos).toEqual(['1920×1080 @ 30 fps', '1280×720', '']);
        // The line: the size of the shown picture, the frame rate, the codec
        await expect(page.locator('#phoneSenderCamera')).toHaveText(/^\d+×\d+ @ 30 fps · Codec: (H\.264|VP8)( \(.+\))?$/);
    });

    test('shows an error without camera access', async ({ page }) => {
        await page.evaluate(() => { window.__gumFail = true; });
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('No camera access: denied');
        await expect(page.locator('#phoneSenderStart')).toBeVisible();
    });

    test('keeps the screen on again when the page is visible', async ({ page }) => {
        // Before start: no wake lock on visibility change
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        expect(await page.evaluate(() => window.__wakeLocks)).toBe(0);

        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Calling the PC...');
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await page.waitForFunction(() => window.__wakeLocks === 2);

        // Wake lock fails or is missing: no crash
        await page.evaluate(async () => {
            navigator.wakeLock.request = async () => { throw new Error('busy'); };
            await window.phoneSenderPage.keepScreenOn();
            delete navigator.wakeLock;
            await window.phoneSenderPage.keepScreenOn();
        });
        await expect(status(page)).toHaveText('Calling the PC...');
    });

    test('shows a message when PeerJS cannot load', async ({ page }) => {
        await page.unroute(PEERJS_URL);
        await page.route(PEERJS_URL, route => route.abort());
        await page.locator('#phoneSenderStart').click();
        await expect(status(page)).toHaveText('Could not load PeerJS. Check the internet connection.');
    });
});

test.describe('Phone camera helpers', () => {
    test('an iPhone turns the picture itself: no turn beside it', async ({ page }) => {
        await page.goto('/');
        const r = await page.evaluate(() => {
            const turn = 'a=extmap:3 urn:3gpp:video-orientation\r\n';
            const sdp = `m=video 9 X 96\r\na=extmap:2 other\r\n${turn}a=rtpmap:96 H264/90000\r\n`;
            const has = (ua) => PhoneCamera.senderTransform('auto', ua)(sdp).includes(turn);
            return {
                iphone: has('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'),
                iphoneChrome: has('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1'),
                android: has('Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'),
                firefox: has('Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0'),
                rest: PhoneCamera.turnedPixels(sdp) === sdp.replace(turn, '')
            };
        });
        expect(r).toEqual({ iphone: false, iphoneChrome: false, android: true, firefox: true, rest: true });
    });

    test('preferH264 moves H.264 first and leaves other SDP alone', async ({ page }) => {
        await page.goto('/');
        const result = await page.evaluate(() => {
            const sdp = [
                'v=0',
                'm=audio 9 UDP/TLS/RTP/SAVPF 111',
                'm=video 9 UDP/TLS/RTP/SAVPF 96 97 102 103',
                'a=rtpmap:96 VP8/90000',
                'a=rtpmap:102 H264/90000',
                'a=rtpmap:103 h264/90000'
            ].join('\r\n');
            return {
                h264: PhoneCamera.preferH264(sdp).split('\r\n')[2],
                noVideo: PhoneCamera.preferH264('v=0\r\nm=audio 9 X 111'),
                noH264: PhoneCamera.preferH264('m=video 9 X 96\r\na=rtpmap:96 VP8/90000')
            };
        });
        expect(result.h264).toBe('m=video 9 UDP/TLS/RTP/SAVPF 102 103 96 97');
        expect(result.noVideo).toBe('v=0\r\nm=audio 9 X 111');
        expect(result.noH264).toBe('m=video 9 X 96\r\na=rtpmap:96 VP8/90000');
    });

    test('the codec of Camera Settings goes first; Auto and unknown: H.264', async ({ page }) => {
        await page.goto('/');
        const lines = await page.evaluate(() => {
            const sdp = 'v=0\r\nm=video 9 X 96 97 98\r\na=rtpmap:96 VP8/90000\r\na=rtpmap:97 H264/90000\r\na=rtpmap:98 VP9/90000';
            return ['vp9', 'vp8', 'auto', 'other'].map(c => PhoneCamera.codecTransform(c)(sdp).split('\r\n')[1]);
        });
        expect(lines).toEqual(['m=video 9 X 98 96 97', 'm=video 9 X 96 97 98', 'm=video 9 X 97 96 98', 'm=video 9 X 97 96 98']);
    });

    test('H.264 only (experiment): the other video codecs are gone, its rtx stays', async ({ page }) => {
        await page.goto('/');
        const result = await page.evaluate(() => {
            const sdp = ['v=0', 'm=video 9 X 96 97 98 99 100', 'a=rtpmap:96 VP8/90000', 'a=rtcp-fb:96 nack',
                'a=rtpmap:97 rtx/90000', 'a=fmtp:97 apt=96', 'a=rtpmap:98 H264/90000', 'a=fmtp:98 profile-level-id=42e01f',
                'a=rtcp-fb:98 nack', 'a=rtpmap:99 rtx/90000', 'a=fmtp:99 apt=98', 'a=rtpmap:100 VP9/90000', 'a=mid:1',
                'm=audio 9 X 111', 'a=rtpmap:111 opus/48000/2'].join('\r\n');
            return {
                only: PhoneCamera.codecTransform('h264only')(sdp).split('\r\n'),
                noH264: PhoneCamera.onlyCodec('m=video 9 X 96\r\na=rtpmap:96 VP8/90000', 'H264'),
                noVideo: PhoneCamera.onlyCodec('v=0\r\nm=audio 9 X 111', 'H264'),
                last: PhoneCamera.onlyCodec('m=video 9 X 96 98\r\na=rtpmap:96 VP8/90000\r\na=rtpmap:98 H264/90000', 'H264'),
                expected: PhoneCamera.expectedCodec('h264only')
            };
        });
        expect(result.only).toEqual(['v=0', 'm=video 9 X 98 99', 'a=rtpmap:98 H264/90000', 'a=fmtp:98 profile-level-id=42e01f',
            'a=rtcp-fb:98 nack', 'a=rtpmap:99 rtx/90000', 'a=fmtp:99 apt=98', 'a=mid:1', 'm=audio 9 X 111', 'a=rtpmap:111 opus/48000/2']);
        expect(result.noH264).toBe('m=video 9 X 96\r\na=rtpmap:96 VP8/90000');
        expect(result.noVideo).toBe('v=0\r\nm=audio 9 X 111');
        expect(result.last).toBe('m=video 9 X 98\r\na=rtpmap:98 H264/90000');
        expect(result.expected).toMatch(/^(H\.264|VP8)$/);
    });
});
