const { test, expect } = require('./test-config');

// Fake PeerJS and QR code libraries: tests/fake-peerjs.js
const { mockLibraries } = require('./fake-peerjs');

// A live video stream from a canvas
async function addCamera(page) {
    await page.addInitScript(() => {
        window.__makeStream = () => {
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => {
                ctx.fillStyle = n++ % 2 ? '#0af' : '#fa0';
                ctx.fillRect(0, 0, 160, 90);
            }, 50);
            return canvas.captureStream(20);
        };
        window.__gumCalls = 0;
        navigator.mediaDevices.getUserMedia = async () => {
            window.__gumCalls++;
            const stream = window.__makeStream();
            stream.getVideoTracks()[0].getSettings = () => ({ deviceId: 'cam-back' });
            return stream;
        };
        navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'cam-back', label: 'Back' }];
    });
}

test.describe('Phone: a copy on the phone', () => {
    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
        await addCamera(page);
        await page.goto('/?send=pc-peer');
        await page.waitForFunction(() => window.phoneSenderPage);
        await page.evaluate(() => indexedDB.deleteDatabase(PhoneStore.DB_NAME));
    });

    test('off by default; on: it records what is sent; the PC can list and download it', { tag: '@records' }, async ({ page }) => {
        await page.locator('#settingsBtn').click();
        // Opens on General; Streaming has the camera
        await expect(page.locator('#phoneGeneralTab')).toBeVisible();
        await expect(page.locator('#phoneStreamingTab')).toBeHidden();
        await page.locator('.phone-tab[data-tab="phoneStreamingTab"]').click();
        await expect(page.locator('.phone-tab[data-tab="phoneStreamingTab"]')).toHaveClass(/active/);
        await expect(page.locator('#phoneGeneralTab')).toBeHidden();
        await page.locator('.phone-tab[data-tab="phoneGeneralTab"]').click();
        await expect(page.locator('#phoneKeepCopy')).not.toBeChecked();
        await expect(page.locator('#phoneStoreInfo')).toHaveText(/^No copies on this phone · Recorded as (H\.264|VP8|VP9)$/);
        await expect(page.locator('#phoneStoreClear')).toBeDisabled();
        await page.locator('#phoneKeepCopy').check();
        await page.locator('#savePhoneSettings').click();
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem(PhoneSenderPage.SETTINGS_KEY)).keepCopy)).toBe(true);

        await page.locator('#phoneSenderStart').click();
        await expect.poll(() => page.evaluate(() => window.phoneSenderPage.store.recording)).toBe(true);
        await page.waitForTimeout(2500); // two pieces of 1 s
        await page.locator('#phoneSenderStop').click();
        await expect.poll(() => page.evaluate(() => window.phoneSenderPage.store.recording)).toBe(false);

        // The PC asks: the list, then the video in pieces
        const answers = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            const sent = [];
            sender.control = { open: true, send: m => sent.push(m), close() {} };
            const ask = async (m) => {
                await sender._onControl(m);
                return sent.pop();
            };
            const list = await ask({ type: 'videos', req: 1 });
            const id = list.videos[0].id;
            const first = await ask({ type: 'piece', req: 2, id, offset: 0, size: 100 });
            const gone = await ask({ type: 'piece', req: 3, id: 'nope', offset: 0, size: 100 });
            return { count: list.videos.length, size: list.videos[0].size, req: first.req, bytes: first.data.byteLength, total: first.size, gone: gone.error };
        });
        expect(answers.count).toBe(1);
        expect(answers.req).toBe(2);
        expect(answers.bytes).toBe(100);
        expect(answers.total).toBe(answers.size);
        expect(answers.gone).toBe('This video is not on the phone any more.');

        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneGeneralTab"]').click();
        await expect(page.locator('#phoneStoreInfo')).toContainText('1 copy on this phone');
        await page.locator('#phoneStoreClear').click();
        await expect(page.locator('#phoneStoreInfo')).toHaveText(/^No copies on this phone · /);
    });

    test('Settings → Reload app: the page loads again', async ({ page }) => {
        await page.evaluate(() => { PhoneSenderPage.reload = () => { window.__reloaded = true; }; });
        await page.locator('#settingsBtn').click();
        await page.locator('.phone-tab[data-tab="phoneGeneralTab"]').click();
        await page.locator('#phoneReload').click();
        expect(await page.evaluate(() => window.__reloaded)).toBe(true);
    });

    test('Show videos: each copy with thumbnail; tap plays it; download and share', async ({ page }) => {
        await page.evaluate(() => {
            const page = window.phoneSenderPage;
            const start = Date.UTC(2026, 11, 22, 14, 0, 0);
            const videos = [
                { id: 'a', name: 'Phone camera', start, end: start + 75000, type: 'video/webm', size: 2048 },
                { id: 'b', name: 'Left/goal', start, end: start + 5000, type: 'video/mp4', size: 1024 },
                { id: 'gone', name: 'Gone', start, end: start, type: 'video/webm', size: 0 }
            ];
            page.store.list = async () => videos;
            page.store.file = async (id) => (id === 'gone' ? null : new Blob(['x'], { type: 'video/webm' }));
            page.store.video = { id: 'b' }; // still being recorded: no Delete
            window.__removed = [];
            page.store.remove = async (id) => { window.__removed.push(id); };
            page.store.usage = async () => ({ count: 1, bytes: 1024 });
            Utils.thumbnailFromVideoBlob = async () => (window.__thumbs = (window.__thumbs || 0) + 1) === 1 ? 'data:image/png;base64,AA' : null;
            window.__shared = [];
            navigator.canShare = ({ files }) => files[0].name.endsWith('.webm');
            navigator.share = async ({ files }) => {
                window.__shared.push(files[0].name);
                if (window.__shareError) throw Object.assign(new Error(window.__shareError), { name: window.__shareError });
            };
        });
        await page.locator('#settingsBtn').click();
        await page.locator('#phoneShowVideos').click();
        const rows = page.locator('#phoneVideoList .phone-video-row');
        await expect(rows).toHaveCount(2); // the gone one is left out
        await expect(rows.nth(0).locator('.phone-video-meta')).toContainText('1:15 · 2 KB');
        await expect(rows.nth(0).locator('.phone-video-download')).toHaveAttribute('download', /^Phone camera \d{8}-\d{6}\.webm$/);
        await expect(rows.nth(1).locator('.phone-video-download')).toHaveAttribute('download', /^Left-goal \d{8}-\d{6}\.mp4$/);
        await expect(rows.nth(0).locator('.phone-video-download')).toHaveAttribute('href', /^blob:/);
        await expect.poll(() => rows.nth(0).locator('.phone-video-thumb').evaluate(e => e.style.backgroundImage)).toContain('data:image/png');
        // Share: only where the phone can share this file
        await expect(rows.nth(1).locator('.phone-video-share')).toBeHidden();
        await rows.nth(0).locator('.phone-video-share').click();
        await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
        await page.evaluate(() => { window.__shareError = 'AbortError'; });
        await rows.nth(0).locator('.phone-video-share').click();
        await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(2);
        await expect(page.locator('#phoneVideosStatus')).toBeEmpty();
        await page.evaluate(() => { window.__shareError = 'NotAllowedError'; });
        await rows.nth(0).locator('.phone-video-share').click();
        await expect(page.locator('#phoneVideosStatus')).toHaveText('Could not share: NotAllowedError This phone does not share this video: use Download.');
        await page.evaluate(() => { window.__shareError = 'DataError'; });
        await rows.nth(0).locator('.phone-video-share').click();
        await expect(page.locator('#phoneVideosStatus')).toHaveText('Could not share: DataError');
        // Shared as WebM or MP4: Chrome refuses "video/x-matroska"
        expect(await page.evaluate(() => ['video/x-matroska', 'video/webm', 'video/mp4', ''].map(PhoneSenderPage.shareType)))
            .toEqual(['video/webm', 'video/webm', 'video/mp4', 'video/webm']);
        // A tap on the picture or the name plays it over the whole page; X closes
        for (const part of ['.phone-video-thumb', '.phone-video-info']) {
            await rows.nth(0).locator(part).click();
            await expect(page.locator('#phonePlayer')).toBeVisible();
            await expect(page.locator('#phonePlayerVideo')).toHaveAttribute('src', /^blob:/);
            await page.locator('#phonePlayerClose').click();
            await expect(page.locator('#phonePlayer')).toBeHidden();
        }
        // Delete: asks first; Cancel keeps it, OK deletes it. Not the one being recorded.
        await expect(rows.nth(1).locator('.phone-video-delete')).toHaveCount(0);
        // The app's own dialog, not the browser's: it fails the test if one comes
        page.on('dialog', d => { throw new Error(`a browser dialog: ${d.message()}`); });
        await rows.nth(0).locator('.phone-video-delete').click();
        await expect(page.locator('#modalDialog')).toHaveClass(/active/);
        await expect(page.locator('#modalMessage')).toContainText('Delete "Phone camera" from');
        await page.locator('#modalCancel').click();
        await expect(rows).toHaveCount(2);
        await rows.nth(0).locator('.phone-video-delete').click();
        await page.locator('#modalOk').click();
        await expect(rows).toHaveCount(1);
        expect(await page.evaluate(() => window.__removed)).toEqual(['a']);
        await expect(page.locator('#phoneStoreInfo')).toHaveText(/^1 copy on this phone/);
        // The last one goes too: the list says so
        await page.evaluate(() => { window.phoneSenderPage.store.video = null; });
        await page.evaluate(() => {
            const page = window.phoneSenderPage;
            const row = document.querySelector('#phoneVideoList .phone-video-row');
            Modal.confirm = async () => true;
            return page.deleteVideo({ id: 'b', name: 'Left/goal', start: 0 }, row);
        });
        await expect(page.locator('#phoneVideoList')).toHaveText('No copies on this phone');
        // All deleted while the list shows: the list says so; X closes it, back to the settings
        await page.evaluate(() => {
            window.phoneSenderPage.store.list = async () => [];
            window.phoneSenderPage.store.clear = async () => {};
            document.getElementById('phoneStoreClear').disabled = false;
            document.getElementById('phoneStoreClear').click();
        });
        await expect(page.locator('#phoneVideoList')).toHaveText('No copies on this phone');
        await page.locator('#closePhoneVideos').click();
        await expect(page.locator('#phoneVideosDialog')).not.toHaveClass(/active/);
        await expect(page.locator('#phoneSettingsDialog')).toHaveClass(/active/);
        // Closing the settings closes the list too
        await page.locator('#phoneShowVideos').click();
        await expect(page.locator('#phoneVideosDialog')).toHaveClass(/active/);
        await page.evaluate(() => window.phoneSenderPage.closeSettings());
        await expect(page.locator('#phoneVideosDialog')).not.toHaveClass(/active/);
    });

    test('another codec than chosen: the phone says why', async ({ page }) => {
        const reasons = await page.evaluate(() => {
            window.__oldChrome = PhoneCamera.oldChrome;
            PhoneCamera.oldChrome = () => 0; // not the test browser's own version
            const sender = window.phoneSenderPage.sender;
            const sdp = (codecs) => ({ sdp: codecs.map((c, i) => `a=rtpmap:${96 + i} ${c}/90000`).join('\r\n') });
            const pc = (local, remote) => ({ localDescription: sdp(local), remoteDescription: remote && sdp(remote) });
            return [
                sender.codecReason(pc(['VP8', 'H264'], ['VP8']), 'VP8'),
                sender.codecReason(pc(['VP8'], ['VP8']), 'VP8'),
                sender.codecReason(pc(['VP8', 'H264'], ['VP8', 'H264']), 'VP8'),
                sender.codecReason(pc(['H264'], ['H264']), 'H.264'),
                sender.codecReason({ localDescription: null, remoteDescription: null }, 'VP8')
            ];
        });
        expect(reasons).toEqual(['the PC cannot take H.264', 'this phone cannot send H.264', 'the H.264 encoder of this phone failed; an update of the browser may help', '', 'this phone cannot send H.264']);
        // An old Chrome: it says so and how to update
        const old = await page.evaluate(() => {
            const day = Date.UTC(2026, 11, 22);
            const ua = (v, extra = '') => `Mozilla/5.0 (Linux; Android 12) Chrome/${v}.0.0.0 Mobile Safari/537.36${extra}`;
            const real = window.__oldChrome;
            const versions = [ua(120), ua(155), ua(120, ' SamsungBrowser/20.0'), 'Mozilla/5.0 Firefox/130.0'].map(u => real(u, day));
            PhoneCamera.oldChrome = () => 120;
            const sender = window.phoneSenderPage.sender;
            const sdp = { sdp: 'a=rtpmap:96 VP8/90000\r\na=rtpmap:97 H264/90000' };
            const reason = sender.codecReason({ localDescription: sdp, remoteDescription: sdp }, 'VP8');
            PhoneCamera.oldChrome = real;
            return { versions, reason, now: typeof real() };
        });
        expect(old.versions).toEqual([120, 0, 0, 0]);
        expect(old.reason).toBe('the H.264 encoder of this phone failed; Chrome 120 is old: update it in the Play Store');
        expect(old.now).toBe('number');
    });

    test('the database fails: an error, not a hang', async ({ page }) => {
        const errors = await page.evaluate(async () => {
            const store = new PhoneStore();
            const out = [];
            // A record twice with "add": the second fails
            await store._run('videos', 'readwrite', s => s.add({ id: 'x' }));
            out.push(await store._run('videos', 'readwrite', s => s.add({ id: 'x' })).then(() => 'ok', e => e.name));
            // A newer database than this app knows: it does not open
            store.db.close();
            await new Promise(r => { const q = indexedDB.open(PhoneStore.DB_NAME, 5); q.onsuccess = () => { q.result.close(); r(); }; });
            out.push(await new PhoneStore().open().then(() => 'ok', e => e.name));
            return out;
        });
        expect(errors).toEqual(['ConstraintError', 'VersionError']);
    });

    test('off: nothing is recorded; the PC is told there are no copies', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => window.phoneSenderPage.store.recording)).toBe(false);
        const answer = await page.evaluate(async () => {
            const sender = window.phoneSenderPage.sender;
            sender.store = null;
            let reply = null;
            sender.control = { open: true, send: m => { reply = m; }, close() {} };
            await sender._onControl({ type: 'videos', req: 9 });
            return reply;
        });
        expect(answer).toEqual({ type: 'videos', req: 9, error: 'This phone keeps no copies.' });
    });

    test('the PC says "restart": the camera opens again and it calls again', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect.poll(() => page.evaluate(() => window.__gumCalls)).toBe(1);
        await page.waitForFunction(() => window.__peers && window.__peers.length > 0); // PeerJS is loaded
        const peers = await page.evaluate(() => window.__peers.length);
        await page.evaluate(() => window.phoneSenderPage.sender._onControl({ type: 'restart' }));
        await expect.poll(() => page.evaluate(() => window.__gumCalls)).toBe(2);
        await expect.poll(() => page.evaluate(() => window.__peers.length)).toBe(peers + 1);
        expect(await page.evaluate(() => window.phoneSenderPage.preview.srcObject === window.phoneSenderPage.sender.stream)).toBe(true);

        // The camera does not open again: it says so
        await page.evaluate(() => {
            navigator.mediaDevices.getUserMedia = async () => { throw new Error('busy'); };
            window.phoneSenderPage.sender._onControl({ type: 'restart' });
        });
        await expect(page.locator('#phoneSenderStatus')).toHaveText('No camera access: busy');
    });
});

test.describe('Tablet: the phone camera', () => {
    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
        await addCamera(page);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    // A phone camera; its data connection goes to a PhoneSender in this page, with a recorded copy.
    async function linkedPhone(page) {
        await page.locator('#addFirstCamera').click();
        await page.locator('#confirmAddCamera').click();
        return page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.getAllCameras()[0];
            const receiver = () => app.cameraController.phoneReceivers.get(camera.id);
            while (!receiver()?.peer) await new Promise(r => setTimeout(r, 20));
            const store = new PhoneStore();
            await store.start(window.__makeStream(), 'Back');
            await new Promise(r => setTimeout(r, 1500));
            await store.stop();
            const sender = new PhoneSender(camera.peerId, { onStatus() {} });
            sender.store = store;
            window.__toPhone = [];
            const conn = new window.__FakeConn(camera.peerId);
            conn.open = true;
            conn.send = (m) => {
                window.__toPhone.push(m);
                setTimeout(() => sender._onControl(m), 0);
            };
            sender.control = { open: true, send: m => setTimeout(() => conn.emit('data', m), 0), close() {} };
            receiver().peer.emit('connection', conn);
            return camera;
        });
    }

    async function openFromCamera(page) {
        await page.locator('#fullVideosTab').click();
        await page.locator('#importFullVideosBtn').click();
        await page.locator('.context-menu-item', { hasText: 'Recordings from Phone Camera' }).click();
        await expect(page.locator('#phoneImportDialog')).toHaveClass(/active/);
    }

    test('no phone connected: the entry is grey; the connection lost before the click: it says so', async ({ page }) => {
        await page.locator('#fullVideosTab').click();
        await page.locator('#importFullVideosBtn').click();
        await expect(page.locator('.context-menu-item', { hasText: 'Recordings from Phone Camera' })).toBeDisabled();
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.sportsDashcamApp.phoneImport.open());
        await expect(page.locator('#phoneImportPick')).toBeHidden();
        await expect(page.locator('#phoneImportList')).toContainText('No phone camera is connected');
        await page.locator('#cancelPhoneImport').click();
        await expect(page.locator('#phoneImportDialog')).not.toHaveClass(/active/);
        // Only the full videos have it
        await page.locator('#scenesTab').click();
        await page.locator('#importScenesBtn').click();
        await expect(page.locator('.context-menu-item', { hasText: 'From file (link)' })).toBeVisible();
        await expect(page.locator('.context-menu-item', { hasText: 'Recordings from Phone Camera' })).toHaveCount(0);
    });

    test('a copy on the phone: listed, downloaded, then a full video here', { tag: '@records' }, async ({ page }) => {
        await linkedPhone(page);
        await page.evaluate(() => { PhoneReceiver.PIECE_BYTES = 256; }); // many pieces
        await openFromCamera(page);
        const row = page.locator('.phone-import-row');
        await expect(row).toHaveCount(1);
        await expect(row).toContainText('Cam1 · ');
        await row.locator('button').click();
        await expect(row.locator('button')).toHaveText(/Done/, { timeout: 20000 });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().length)).toBe(1);
        const pieces = await page.evaluate(() => window.__toPhone.filter(m => m.type === 'piece').length);
        expect(pieces).toBeGreaterThan(1);
        await page.locator('#closePhoneImport').click();
    });

    test('two phones: a dropdown picks the camera', async ({ page }) => {
        await page.evaluate(() => {
            const { phoneImport } = window.sportsDashcamApp;
            const video = (n) => ({ id: n, start: Date.now() - 65000, end: Date.now(), type: 'video/webm', size: 2048 });
            window.__phones = [
                { camera: { id: 'a', name: 'Left' }, receiver: { phoneVideos: async () => [video(1)] } },
                { camera: { id: 'b', name: 'Right' }, receiver: { phoneVideos: () => new Promise(r => { window.__answer = () => r([video(2), video(3)]); }) } }
            ];
            phoneImport.phones = () => window.__phones;
            phoneImport.open();
        });
        const pick = page.locator('#phoneImportCamera');
        const rows = page.locator('#phoneImportList .phone-import-row');
        await expect(pick.locator('option')).toHaveText(['Left', 'Right']);
        await expect(rows).toContainText(['Left · ']);
        await pick.selectOption({ label: 'Right' });
        await expect(page.locator('#phoneImportList')).toHaveText('Asking the phone ...');
        await page.evaluate(() => window.__answer());
        await expect(rows).toHaveCount(2);
        // A late answer does not show under the other camera
        await page.evaluate(() => { window.sportsDashcamApp.phoneImport.showVideos(); });
        await pick.selectOption({ label: 'Left' });
        await page.evaluate(() => window.__answer());
        await expect(rows).toHaveCount(1);
        await page.evaluate(() => { window.__phones.pop(); });
        await pick.selectOption({ label: 'Right' });
        await expect(page.locator('#phoneImportList')).toHaveText('This phone camera is not connected any more.');
    });

    test('the phone fails or has none: told per camera; a failed download can be tried again', async ({ page }) => {
        await linkedPhone(page);
        await page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.phoneVideos = async () => { throw new Error('The phone did not answer.'); };
        });
        await openFromCamera(page);
        await expect(page.locator('#phoneImportList')).toContainText('The phone did not answer.');
        await page.locator('#cancelPhoneImport').click();

        await page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.phoneVideos = async () => [];
        });
        await openFromCamera(page);
        await expect(page.locator('#phoneImportList')).toContainText('no copies');
        await page.locator('#cancelPhoneImport').click();

        await page.evaluate(() => {
            const receiver = [...window.sportsDashcamApp.cameraController.phoneReceivers.values()][0];
            receiver.phoneVideos = async () => [{ id: 'x', start: Date.now() - 65000, end: Date.now(), type: 'video/webm', size: 2048 }];
            receiver.download = async () => { throw new Error('lost'); };
        });
        await openFromCamera(page);
        await expect(page.locator('.phone-import-row')).toContainText('1 min 5 s');
        await page.locator('.phone-import-row button').click();
        await expect(page.locator('#toast')).toContainText('Download failed: lost');
        await expect(page.locator('.phone-import-row button')).toBeEnabled();
    });

    test('reload of a connected phone: the phone starts its camera again', async ({ page }) => {
        const camera = await linkedPhone(page);
        await page.locator(`#reload-${camera.id}`).click({ force: true });
        await expect.poll(() => page.evaluate(() => window.__toPhone.some(m => m.type === 'restart'))).toBe(true);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Starting the phone camera again...');
    });

    test('without the new callbacks: they do nothing', async ({ page }) => {
        const result = await page.evaluate(() => {
            const receiver = new PhoneReceiver('x', { onStream() {}, onEnd() {}, onStatus() {} });
            const sender = new PhoneSender('x', { onStatus() {} });
            return [receiver.onOfflineCode('code'), sender.onServer(false), sender.onRestart(null), sender.onLinked(null)].map(v => v === undefined);
        });
        expect(result).toEqual([true, true, true, true]);
        // Without sound: never an audio codec; the names of the codecs; the bitrate by size
        const types = await page.evaluate(() => {
            const track = (w, h) => ({ getVideoTracks: () => [{ getSettings: () => ({ width: w, height: h }) }] });
            return {
                sound: typeof PhoneStore.mimeType(true),
                silent: PhoneStore.mimeType(false),
                names: ['video/mp4;codecs=avc1', 'video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', ''].map(PhoneStore.codecName),
                bitrates: [PhoneStore.bitrate(track(1920, 1080)), PhoneStore.bitrate(track(1280, 720)), PhoneStore.bitrate({ getVideoTracks: () => [] })]
            };
        });
        expect(types.sound).toBe('string');
        expect(types.silent).not.toMatch(/opus|mp4a/);
        expect(types.names).toEqual(['H.264', 'H.264', 'VP9', 'VP8', 'VP8', "the browser's own"]);
        expect(types.bitrates).toEqual([6000000, 3000000, 3000000]);
    });

    test('asking a phone that is gone or silent: an error', async ({ page }) => {
        const errors = await page.evaluate(async () => {
            const receiver = new PhoneReceiver('x', { onStream() {}, onEnd() {}, onStatus() {} });
            const out = [receiver.restartPhone()];
            out.push(await receiver.ask({ type: 'videos' }).catch(e => e.message));
            receiver.control = { open: true, send() {} };
            out.push(await receiver.ask({ type: 'videos' }, 10).catch(e => e.message));
            return out;
        });
        expect(errors).toEqual([false, 'The phone is not connected.', 'The phone did not answer.']);
    });
});
