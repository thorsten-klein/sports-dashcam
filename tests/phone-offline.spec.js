const { test, expect } = require('./test-config');

// Fake PeerJS and QR code libraries: tests/fake-peerjs.js
const { PEERJS_URL, mockLibraries } = require('./fake-peerjs');

const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

// A camera from a canvas; jsQR "reads" window.__qr
async function setup(page) {
    await mockLibraries(page);
    await page.route(JSQR_URL, route => route.fulfill({
        contentType: 'application/javascript',
        body: 'window.jsQR = () => (window.__qr ? { data: window.__qr } : null);'
    }));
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
        navigator.mediaDevices.getUserMedia = async () => {
            if (window.__gumFail) throw new Error('denied');
            const stream = window.__makeStream();
            stream.getVideoTracks()[0].getSettings = () => ({ deviceId: 'cam-back' });
            return stream;
        };
        navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'cam-back', label: 'Back' }];
    });
}

test.describe('Offline pairing: the link', () => {
    test.beforeEach(async ({ page }) => {
        await setup(page);
        await page.goto('/?send=pc-peer');
        await page.waitForFunction(() => window.phoneSenderPage);
    });

    test('offer, answer, scan: linked; objects with binary data in pieces; closed once', async ({ page }) => {
        const result = await page.evaluate(async () => {
            OfflineLink.CHUNK = 1000;
            const tablet = new OfflineLink();
            const phone = new OfflineLink();
            const offer = await tablet.offer();
            const answer = await phone.answer(offer);
            // Each side opens on its own: in Firefox not at the same moment
            const opened = Promise.all([new Promise(r => phone.on('open', r)), new Promise(r => tablet.on('open', r))]);
            await tablet.accept(answer);
            await opened;
            const got = [];
            phone.on('message', m => got.push(m));
            tablet.send({ a: 1, data: new Uint8Array(2500).fill(7).buffer, none: new ArrayBuffer(0) });
            tablet.send({ b: 2 });
            await new Promise(r => setTimeout(r, 300));
            let closes = 0;
            tablet.on('close', () => closes++);
            const gone = new Promise(r => phone.on('close', r));
            tablet.close();
            tablet.close();
            await gone;
            return {
                prefix: answer.startsWith(OfflineLink.PREFIX), url: /^[\w-]+$/.test(offer),
                bytes: got[0].data.byteLength, last: new Uint8Array(got[0].data)[2499], none: got[0].none.byteLength, b: got[1].b,
                closes, open: tablet.open, offerIn: [OfflineLink.offerIn('#o=ab-c_1'), OfflineLink.offerIn('#x=1'), OfflineLink.offerIn(undefined)]
            };
        });
        expect(result).toEqual({ prefix: true, url: true, bytes: 2500, last: 7, none: 0, b: 2, closes: 1, open: false, offerIn: ['ab-c_1', '', ''] });
    });

    test('a wrong code; a failed connection; addresses that never complete', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const tablet = new OfflineLink();
            await tablet.offer();
            const errors = [];
            await tablet.accept('hello').catch(e => errors.push(e.message));
            await tablet.accept(OfflineLink.PREFIX + '!!!').catch(e => errors.push(e.message));
            // The connection fails: the link closes; other states do nothing
            let closed = 0;
            tablet.on('close', () => closed++);
            Object.defineProperty(tablet.pc, 'connectionState', { value: 'connecting', configurable: true });
            tablet.pc.dispatchEvent(new Event('connectionstatechange'));
            const before = closed;
            Object.defineProperty(tablet.pc, 'connectionState', { value: 'failed', configurable: true });
            tablet.pc.dispatchEvent(new Event('connectionstatechange'));
            // No "complete": the description as it is after a while
            OfflineLink.GATHER_MS = 10;
            const sdp = await OfflineLink.gathered({ iceGatheringState: 'new', localDescription: { sdp: 'x' }, addEventListener() {}, removeEventListener() {} });
            return { errors, before, closed, sdp };
        });
        expect(result).toEqual({
            errors: ['This is not the code of a phone camera.', 'This code cannot be read. Scan it again.'],
            before: 0, closed: 1, sdp: 'x'
        });
    });

    test('OfflinePeer: a call with video, a data connection, hang up, a lost link', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const tablet = new OfflineLink();
            const phone = new OfflineLink();
            const answer = await phone.answer(await tablet.offer());
            const opened = Promise.all([new Promise(r => phone.on('open', r)), new Promise(r => tablet.on('open', r))]);
            await tablet.accept(answer);
            await opened;
            const pc = new OfflinePeer(tablet, 'pc');
            const ph = new OfflinePeer(phone);
            const out = { open: await new Promise(r => pc.on('open', r)) };

            // A call: the phone sends, the PC answers without a stream
            const called = new Promise(r => pc.on('call', r));
            const call = ph.call('pc', window.__makeStream(), { sdpTransform: sdp => sdp });
            const incoming = await called;
            const streamed = new Promise(r => incoming.on('stream', r));
            const states = [];
            incoming.on('iceStateChanged', s => states.push(s));
            incoming.answer(undefined, {});
            out.tracks = (await streamed).getVideoTracks().length;
            await new Promise(r => setTimeout(r, 300));
            out.connected = states.includes('connected') || states.includes('completed');

            // A data connection
            const connected = new Promise(r => pc.on('connection', r));
            const conn = ph.connect('pc');
            conn.send({ early: true }); // not open yet: dropped
            const there = await connected;
            const data = new Promise(r => there.on('data', r));
            await new Promise(r => conn.on('open', r));
            conn.send({ hi: 1 });
            out.data = await data;

            // Hang up: the other side closes too; again does nothing
            const hungUp = new Promise(r => incoming.on('close', r));
            call.close();
            call.close();
            await hungUp;
            const connClosed = new Promise(r => there.on('close', r));
            conn.close();
            conn.close();
            await connClosed;
            out.items = [pc.items.size, ph.items.size];

            // Unknown ids: nothing
            pc._message({ k: 'answer', id: 'nope' });
            pc.reconnect();

            // A lost link: all closes, "disconnected"
            const second = ph.connect('pc');
            await new Promise(r => second.on('open', r));
            const lost = new Promise(r => ph.on('disconnected', r));
            const secondClosed = new Promise(r => second.on('close', r));
            tablet.close();
            await lost;
            await secondClosed;
            out.disconnected = ph.disconnected;
            ph.send({ k: 'x' }); // the link is gone: nothing
            return out;
        });
        expect(result).toEqual({ open: 'pc', tracks: 1, connected: true, data: { hi: 1 }, items: [0, 0], disconnected: true });
    });

    test('OfflinePeer: errors of a call; destroyed: quiet', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const link = new OfflineEmitter();
            link.open = false;
            const peer = new OfflinePeer(link);
            const errors = [];
            // No stream to send
            const call = peer.call('pc', null);
            call.on('error', e => errors.push('offer'));
            await new Promise(r => setTimeout(r, 50));
            // A broken answer
            call._answered('nonsense');
            await new Promise(r => setTimeout(r, 50));
            // A broken offer to answer
            const called = new OfflineCall(peer, 'c2');
            called.offerSdp = 'nonsense';
            called.on('error', () => errors.push('answer'));
            await called.answer(window.__makeStream());
            // A connection that closes before it is open: no "open"
            const conn = new OfflineConn(peer, 'c3');
            let opened = false;
            conn.on('open', () => { opened = true; });
            conn._opened();
            conn._closed();
            await new Promise(r => setTimeout(r, 20));
            // Destroyed: its calls close; messages and a lost link do nothing; no "open"
            const quiet = new OfflinePeer(link);
            let events = 0;
            quiet.on('open', () => events++).on('call', () => events++).on('disconnected', () => events++);
            const kept = quiet.call('pc', null);
            quiet.destroy();
            quiet.destroy();
            link.emit('message', { k: 'call', id: 'x', sdp: '' });
            link.emit('close');
            await new Promise(r => setTimeout(r, 20));
            return { errors, opened, events, kept: kept.closed, destroyed: quiet.destroyed };
        });
        expect(result).toEqual({ errors: ['offer', 'offer', 'answer'], opened: false, events: 0, kept: true, destroyed: true });
    });
});

test.describe('Offline pairing: the phone', () => {
    test.beforeEach(async ({ page }) => {
        await setup(page);
        await page.goto('/?send=pc-peer');
        await page.waitForFunction(() => window.phoneSenderPage);
        await page.evaluate(() => { PhoneCamera.RETRY_MS = 20; });
    });

    // The PC's QR code scanned: its offer comes in the link
    async function scanPc(page) {
        await page.evaluate(async () => {
            window.__tablet = new OfflineLink();
            location.hash = 'o=' + await window.__tablet.offer();
        });
        await expect(page.locator('#phoneOfflineRow')).toBeVisible();
    }

    test('no offer in the link: no Show; with one: Show, the code, scanned on the PC: linked, then calls over it', async ({ page }) => {
        await expect(page.locator('#phoneOfflineRow')).toBeHidden();
        await scanPc(page);
        await page.locator('#phoneOfflineShow').click();
        await expect(page.locator('#phoneOfflineBox')).toBeVisible();
        await expect(page.locator('#phoneOfflineQr svg')).toHaveAttribute('data-text', /^SDC1:/);
        // A tap: as big as the screen; X closes it
        await page.locator('#phoneOfflineQr').click();
        await expect(page.locator('#phoneQrFull')).toBeVisible();
        await expect(page.locator('#phoneQrFullCode svg')).toHaveAttribute('data-text', /^SDC1:/);
        await page.locator('#phoneQrFullClose').click();
        await expect(page.locator('#phoneQrFull')).toBeHidden();
        await page.locator('#phoneOfflineHide').click();
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();
        // Again: the same code (the same link)
        await page.locator('#phoneOfflineShow').click();
        await expect(page.locator('#phoneOfflineBox')).toBeVisible();
        await page.locator('#phoneOfflineQr').click();
        await expect(page.locator('#phoneQrFull')).toBeVisible();

        await page.evaluate(async () => {
            const tablet = window.__tablet;
            window.__pcPeer = null;
            tablet.on('open', () => {
                window.__pcPeer = new OfflinePeer(tablet, 'pc-peer');
                window.__pcPeer.on('call', call => { window.__pcCall = call; call.answer(); });
                window.__pcPeer.on('connection', conn => { window.__pcConn = conn; });
            });
            await tablet.accept(window.phoneSenderPage.offlineCode);
        });
        await expect(page.locator('#phoneSenderStatus')).toHaveText('Linked without internet. Tap Start.');
        await expect(page.locator('#phoneQrFull')).toBeHidden(); // paired: it closes by itself
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();
        await expect(page.locator('#phoneOfflineRow')).toBeHidden();
        // Linked already: Show does nothing
        await page.evaluate(() => window.phoneSenderPage.showOfflineCode());
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();

        // Start: no PeerJS needed; the call goes over the link
        await page.locator('#phoneSenderStart').click();
        await expect(page.locator('#phoneSenderStatus')).toHaveText(/^Streaming/, { timeout: 15000 });
        expect(await page.evaluate(() => window.phoneSenderPage.sender.peer instanceof OfflinePeer)).toBe(true);

        // The PC is gone: back to PeerJS; scan its new code
        await page.evaluate(() => window.__tablet.close());
        await expect(page.locator('#phoneSenderStatus')).toHaveText(/The link to the PC is lost. Scan its QR code again.|handshake|Calling/);
        await expect.poll(() => page.evaluate(() => window.phoneSenderPage.sender.offlineLink)).toBe(null);
        await expect(page.locator('#phoneOfflineRow')).toBeHidden();
    });

    test('streaming, then linked offline: the call moves to the link', async ({ page }) => {
        await scanPc(page);
        await page.locator('#phoneSenderStart').click();
        await page.locator('#phoneOfflineShow').click();
        await expect(page.locator('#phoneOfflineQr svg')).toHaveAttribute('data-text', /^SDC1:/);
        await page.evaluate(async () => {
            const tablet = window.__tablet;
            tablet.on('open', () => new OfflinePeer(tablet, 'pc-peer').on('call', call => call.answer()));
            await tablet.accept(window.phoneSenderPage.offlineCode);
        });
        await expect(page.locator('#phoneSenderStatus')).toHaveText(/^Streaming/, { timeout: 15000 });
        expect(await page.evaluate(() => window.phoneSenderPage.sender.peer instanceof OfflinePeer)).toBe(true);
    });

    test('no PeerJS (no internet): the code shows by itself, once', async ({ page }) => {
        await page.unroute(PEERJS_URL);
        await page.route(PEERJS_URL, route => route.abort());
        await page.evaluate(() => { delete window.Peer; });
        await scanPc(page);
        await page.locator('#phoneSenderStart').click();
        await expect(page.locator('#phoneOfflineBox')).toBeVisible();
        await expect(page.locator('#phoneSenderStatus')).toHaveText('Could not load PeerJS. Check the internet connection.');
        await page.locator('#phoneOfflineHide').click();
        // A new peer without PeerJS: it says so again, the code stays hidden
        await page.evaluate(() => window.phoneSenderPage.sender._openPeer());
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();
        // A new code of the PC: shown by itself again
        await page.evaluate(async () => { location.hash = 'o=' + await new OfflineLink().offer(); });
        await expect.poll(() => page.evaluate(() => window.phoneSenderPage.autoShown)).toBe(false);
        await page.evaluate(() => window.phoneSenderPage.sender.onServer(false));
        await expect(page.locator('#phoneOfflineBox')).toBeVisible();
    });

    test('the server does not answer, or fails: the code shows; PeerJS works: the code goes away', async ({ page }) => {
        await scanPc(page);
        await page.evaluate(async () => {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
            PhoneCamera.SERVER_MS = 50;
            const Base = window.Peer;
            window.Peer = class extends Base {
                emit(event, ...args) { if (event !== 'open') super.emit(event, ...args); }
            };
        });
        await page.locator('#phoneSenderStart').click();
        await expect(page.locator('#phoneOfflineBox')).toBeVisible();

        // A server error: also "cannot be reached"
        await page.evaluate(() => {
            window.phoneSenderPage.autoShown = false;
            window.phoneSenderPage.offlineBox(false);
            window.phoneSenderPage.sender.peer.emit('error', { type: 'network' });
        });
        await expect(page.locator('#phoneOfflineBox')).toBeVisible();

        // The PeerJS call works: the offline pairing ends
        await page.evaluate(() => window.phoneSenderPage.sender.onLinked(new window.__FakeCall('pc-peer', null, {})));
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();
        expect(await page.evaluate(() => [window.phoneSenderPage.offline, window.__tablet.closed])).toEqual([null, false]);
        // Paired: no "No internet connection?"; the call is lost: it is back
        await expect(page.locator('#phoneOfflineRow')).toBeHidden();
        await page.evaluate(() => window.phoneSenderPage.sender.onLinked(null));
        await expect(page.locator('#phoneOfflineRow')).toBeVisible();
    });

    test('a broken code of the PC; the QR code fails; closed before linked', async ({ page }) => {
        await page.evaluate(() => { location.hash = 'o=broken'; });
        await page.locator('#phoneOfflineShow').click();
        await expect(page.locator('#phoneSenderStatus')).toHaveText('The QR code of the PC cannot be read. Scan it again.');
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();

        await scanPc(page);
        await page.evaluate(() => { PhoneCamera.qrSvg = async () => { throw new Error('no'); }; });
        await page.locator('#phoneOfflineShow').click();
        await expect(page.locator('#phoneOfflineQr')).toHaveText('Could not make the QR code.');
        // Its link fails before it is used: just gone
        await page.evaluate(() => window.phoneSenderPage.offline.close());
        await expect(page.locator('#phoneOfflineBox')).toBeHidden();
        await expect(page.locator('#phoneOfflineRow')).toBeVisible();
    });
});

test.describe('Offline pairing: the PC', () => {
    test.beforeEach(async ({ page }) => {
        await setup(page);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => { PhoneCamera.RETRY_MS = 20; });
    });

    // A phone answers the code in the PC's QR code; its text for the scan
    async function phoneAnswers(page, url) {
        return page.evaluate(async (link) => {
            const phone = new OfflineLink();
            window.__phone = phone;
            return phone.answer(OfflineLink.offerIn(new URL(link).hash));
        }, url);
    }

    async function addPhone(page) {
        await page.locator('#addFirstCamera').click();
        await expect(page.locator('#phoneScanRow')).toBeVisible();
        const link = await page.locator('#phoneLink').getAttribute('href');
        expect(link).toContain('?send=');
        expect(link).toContain('#o=');
        return link;
    }

    // Add Camera: then the card has its receiver
    async function confirm(page) {
        await page.locator('#confirmAddCamera').click();
        await page.waitForFunction(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.getAllCameras()[0];
            return camera && app.cameraController.phoneReceivers.has(camera.id);
        });
        return page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
    }

    test('Add Camera: the QR code has the offer; Scan reads the phone: linked, its video comes', async ({ page }) => {
        test.slow(); // time for a second call, see below
        const link = await addPhone(page);
        // A click on the code: as big as the screen; X closes it
        await page.locator('#phoneQr').click();
        await expect(page.locator('#phoneQrFull')).toBeVisible();
        await expect(page.locator('#phoneQrFullCode svg')).toHaveAttribute('data-text', /#o=/);
        await page.locator('#phoneQrFullClose').click();
        await expect(page.locator('#phoneQrFull')).toBeHidden();
        const answer = await phoneAnswers(page, link);
        await page.evaluate((text) => { window.__qr = text; }, answer);
        await page.locator('#phoneScanRow button').click();
        await expect(page.locator('#toast')).toHaveText('Linked to the phone without internet');
        await expect(page.locator('#phoneScanRow')).toBeHidden();
        await expect(page.locator('#qrScanDialog')).not.toHaveClass(/active/);
        // Big again; the phone calls over the link: the preview shows it
        await page.locator('#phoneQr').click();
        await expect(page.locator('#phoneQrFull')).toBeVisible();
        await page.evaluate(() => {
            const sender = new PhoneSender('x', { onStatus() {} });
            window.__sender = sender;
            sender.stream = window.__makeStream();
            // Rarely WebKit never starts to encode. Then the phone calls again by itself, as in the app
            PhoneCamera.HEAL_MS = 3000;
            sender.offlineLink = window.__phone;
            sender.start();
        });
        await expect(page.locator('#phonePreview')).toBeVisible({ timeout: 15000 });
        await expect(page.locator('#phoneQrFull')).toBeHidden(); // connected: it closes by itself
        const camera = await confirm(page);
        await expect.poll(() => page.evaluate((id) => window.sportsDashcamApp.cameraReady.get(id), camera.id), { timeout: 40000 }).toBe(true);
    });

    test('Camera Settings: a QR button next to the phone link shows the big code, with the offer', async ({ page }) => {
        await addPhone(page);
        const camera = await confirm(page);
        const receiver = (expr) => page.evaluate(([id, e]) => {
            const r = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            return e === 'clear' ? (r.offlineCode = '') : r.offlineCode;
        }, [camera.id, expr]);
        const code = await receiver('code');
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.openCameraSettingsDialog(id), camera.id);
        await expect(page.locator('#editCameraLink')).toHaveText(camera.url);
        await page.locator('#editCameraQr').click();
        await expect(page.locator('#phoneQrFull')).toBeVisible();
        await expect(page.locator('#phoneQrFullCode svg')).toHaveAttribute('data-text', `${camera.url}#o=${code}`);
        await page.locator('#phoneQrFullClose').click();
        await expect(page.locator('#phoneQrFull')).toBeHidden();
        // No offer (e.g. linked): the plain link
        await receiver('clear');
        await page.locator('#editCameraQr').click();
        await expect(page.locator('#phoneQrFullCode svg')).toHaveAttribute('data-text', camera.url);
    });

    test('a camera card: only the QR code, with the offer; bigger in fullscreen; a new code after the link is lost', async ({ page }) => {
        await addPhone(page);
        const camera = await confirm(page);
        const overlay = page.locator(`#overlay-${camera.id}`);
        await expect(overlay.locator('.phone-scan-row')).toHaveCount(0);
        const code = () => page.evaluate((id) => window.sportsDashcamApp.cameraController.phoneReceivers.get(id).offlineCode, camera.id);
        const first = await code();
        await expect(overlay.locator('.phone-qr svg')).toHaveAttribute('data-text', new RegExp(`#o=${first}$`));
        // Fullscreen: the code grows
        const small = (await overlay.locator('.phone-qr').boundingBox()).width;
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.toggleVideoFullscreen(id), camera.id);
        await expect.poll(async () => (await overlay.locator('.phone-qr').boundingBox()).width).toBeGreaterThan(small * 1.5);
        await page.evaluate((id) => window.sportsDashcamApp.cameraController.toggleVideoFullscreen(id), camera.id);
        // Linked (scanned in Add Camera, or by hand here): then lost: a new code
        const answer = await phoneAnswers(page, `https://x/?send=1#o=${first}`);
        await page.evaluate(async ([id, text]) => {
            await window.sportsDashcamApp.cameraController.phoneReceivers.get(id).acceptOffline(text);
        }, [camera.id, answer]);
        await page.evaluate(() => window.__phone.close());
        await expect.poll(code, { timeout: 15000 }).not.toBe('');
        expect(await code()).not.toBe(first);
        await expect(overlay.locator('.phone-qr svg')).toHaveAttribute('data-text', new RegExp(`#o=${await code()}$`));
    });

    test('the QR code waits white for its offer: never the short, plain code first (reload, Add Camera); no offer: the plain one', async ({ page }) => {
        await addPhone(page);
        const camera = await confirm(page);
        // The next page: each offer waits for window.__offerGo(); every code the page shows is noted
        await page.addInitScript(() => {
            window.__shown = [];
            new MutationObserver(() => document.querySelectorAll('.phone-qr svg').forEach(svg => {
                const text = svg.getAttribute('data-text');
                if (window.__shown[window.__shown.length - 1] !== text) window.__shown.push(text);
            })).observe(document, { childList: true, subtree: true });
            document.addEventListener('DOMContentLoaded', () => {
                const offer = OfflineLink.prototype.offer;
                OfflineLink.prototype.offer = function (...args) {
                    return new Promise(go => { window.__offerGo = go; }).then(() => (window.__offerFail ? Promise.reject(new Error('no')) : offer.apply(this, args)));
                };
            });
        });
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp && window.__offerGo);
        const qr = page.locator(`#overlay-${camera.id} .phone-qr`);
        // Waiting for the offer: a white box, no code
        await expect(qr).toBeVisible();
        await expect(qr.locator('svg')).toHaveCount(0);
        await expect(qr).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        await page.evaluate(() => window.__offerGo());
        await expect(qr.locator('svg')).toHaveAttribute('data-text', /#o=/);
        expect(await page.evaluate(() => window.__shown.every(t => t.includes('#o=')))).toBe(true);

        // Add Camera: the same
        await page.evaluate(() => { window.__offerGo = null; window.__shown = []; });
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog()); // the phone is picked first
        await page.waitForFunction(() => window.__offerGo);
        await expect(page.locator('#phoneQr')).toBeVisible();
        await expect(page.locator('#phoneQr svg')).toHaveCount(0);
        await page.evaluate(() => window.__offerGo());
        await expect(page.locator('#phoneQr svg')).toHaveAttribute('data-text', /#o=/);
        expect(await page.evaluate(() => window.__shown.every(t => t.includes('#o=')))).toBe(true);

        // The offer fails: the plain link, not white for ever
        await page.locator('#cancelAddCamera').click();
        await page.evaluate(() => { window.__offerGo = null; window.__offerFail = true; });
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog()); // the phone is picked first
        await page.waitForFunction(() => window.__offerGo);
        await page.evaluate(() => window.__offerGo());
        await expect(page.locator('#phoneQr svg')).toHaveAttribute('data-text', /\?send=[^#]*$/);

        // No offer can start (no WebRTC): the plain link at once
        await page.locator('#cancelAddCamera').click();
        await page.evaluate(() => { window.RTCPeerConnection = undefined; });
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog());
        await expect(page.locator('#phoneQr svg')).toHaveAttribute('data-text', /\?send=[^#]*$/);
    });

    test('a wrong code, or no link: it says so', async ({ page }) => {
        await addPhone(page);
        const camera = await confirm(page);
        await page.evaluate((id) => {
            window.__qr = 'https://example.com';
            const controller = window.sportsDashcamApp.cameraController;
            controller.scanPhoneCode(controller.phoneReceivers.get(id));
        }, camera.id);
        await expect(page.locator('#toast')).toHaveText('This is not the code of a phone camera.');
        // Closed without a code: nothing
        await page.evaluate(() => {
            window.__qr = null;
            window.sportsDashcamApp.cameraController.scanPhoneCode(null);
        });
        await page.locator('#cancelQrScan').click();
        await expect(page.locator('#qrScanDialog')).not.toHaveClass(/active/);
        const errors = await page.evaluate(async (id) => {
            const receiver = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            PhoneReceiver.OFFLINE_MS = 50;
            receiver.offline.accept = async () => {};
            const out = [await receiver.acceptOffline('x').catch(e => e.message)];
            const idle = new PhoneReceiver('y', { onStream() {}, onEnd() {}, onStatus() {} });
            out.push(await idle.acceptOffline('x').catch(e => e.message));
            // Scanned, but this camera is gone: nothing
            window.__qr = 'SDC1:x';
            await window.sportsDashcamApp.cameraController.scanPhoneCode(null);
            return out;
        }, camera.id);
        expect(errors).toEqual(['No link to the phone. Are both in the same Wi-Fi?', 'Not waiting for a phone.']);
    });

    test('PeerJS wins: the offline pairing ends; the call ends: a new code', async ({ page }) => {
        await addPhone(page);
        const camera = await confirm(page);
        const result = await page.evaluate(async (id) => {
            const receiver = window.sportsDashcamApp.cameraController.phoneReceivers.get(id);
            const link = receiver.offline;
            const call = new window.__FakeCall(id, null, {});
            receiver.peer.emit('call', call);
            call.emit('stream', window.__makeStream());
            call.emit('iceStateChanged', 'connected');
            const out = { closed: link.closed, code: receiver.offlineCode };
            call.close();
            while (!receiver.offlineCode) await new Promise(r => setTimeout(r, 20));
            out.again = receiver.offline !== link;
            // Another link meanwhile: its code is not used
            const late = new PhoneReceiver('z', { onStream() {}, onEnd() {}, onStatus() {} });
            const made = late._openOffline();
            late.offline = null;
            await made;
            out.late = late.offlineCode;
            // The offer fails: no code
            const offer = OfflineLink.prototype.offer;
            OfflineLink.prototype.offer = async () => { throw new Error('no'); };
            await late._openOffline();
            OfflineLink.prototype.offer = offer;
            out.failed = late.offlineCode;
            late.stop();
            await late._openOffline(); // stopped: nothing
            return out;
        }, camera.id);
        expect(result).toEqual({ closed: true, code: '', again: true, late: '', failed: '' });
    });
});

test.describe('QR scanner', () => {
    test.beforeEach(async ({ page }) => {
        await setup(page);
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    test('jsQR: reads the code; no camera: it says so; the reader cannot load: it says so', async ({ page }) => {
        const text = await page.evaluate(() => {
            setTimeout(() => { window.__qr = 'hello'; }, 400);
            return window.sportsDashcamApp.qrScanner.scan();
        });
        expect(text).toBe('hello');

        await page.evaluate(() => { window.__gumFail = true; window.__scan = window.sportsDashcamApp.qrScanner.scan(); });
        await expect(page.locator('#qrScanStatus')).toHaveText('No camera access: denied');
        await page.locator('#closeQrScan').click();
        expect(await page.evaluate(() => window.__scan)).toBe(null);

        await page.unroute(JSQR_URL);
        await page.route(JSQR_URL, route => route.abort());
        await page.evaluate(() => { window.__gumFail = false; delete window.jsQR; window.sportsDashcamApp.qrScanner.scan(); });
        await expect(page.locator('#qrScanStatus')).toHaveText('Could not load the QR code reader. Check the internet connection.');
        await page.locator('#cancelQrScan').click();
    });

    test('BarcodeDetector where there is one; closed before the camera opens: it stops', async ({ page }) => {
        const text = await page.evaluate(() => {
            let n = 0;
            window.BarcodeDetector = class {
                async detect() {
                    n++;
                    if (n === 1) throw new Error('not ready');
                    return n < 3 ? [] : [{ rawValue: 'SDC1:abc' }];
                }
            };
            return window.sportsDashcamApp.qrScanner.scan();
        });
        expect(text).toBe('SDC1:abc');

        const stopped = await page.evaluate(async () => {
            let resolve;
            const track = { stopped: false, stop() { this.stopped = true; } };
            navigator.mediaDevices.getUserMedia = () => new Promise(r => { resolve = r; });
            const scanner = window.sportsDashcamApp.qrScanner;
            const scan = scanner.scan();
            scanner.finish(null);
            resolve({ getTracks: () => [track] });
            await new Promise(r => setTimeout(r, 20));
            return [await scan, track.stopped];
        });
        expect(stopped).toEqual([null, true]);
    });
});
