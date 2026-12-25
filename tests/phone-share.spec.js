const { test, expect } = require('./test-config');
const { mockLibraries } = require('./fake-peerjs');

// One phone camera for more tablets (js/phone-share.js): the code on the phone,
// the scan on the tablet, and the extra calls.

const TARGET = 'sdc-00000000000000aa';
const PHONE = 'sdc-00000000000000bb';
const CODE = '00000000000000cc';

test.describe('Use on additional device: the phone', () => {
    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
        await page.addInitScript(() => {
            navigator.mediaDevices.getUserMedia = async () => {
                const canvas = document.createElement('canvas');
                canvas.getContext('2d').fillRect(0, 0, 10, 10);
                const stream = canvas.captureStream(10);
                stream.getVideoTracks()[0].getSettings = () => ({ deviceId: 'cam' });
                return stream;
            };
            navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'cam', label: 'Back' }];
        });
        await open(page);
    });

    async function open(page) {
        await page.goto('/?send=pc-peer');
        await page.waitForFunction(() => window.phoneSenderPage);
        await page.evaluate(() => { PhoneCamera.RETRY_MS = 20; });
    }

    const status = (page) => page.locator('#phoneShareStatus');
    const rows = (page) => page.locator('.phone-share-tablet');

    async function openDialog(page) {
        await page.locator('#phoneShareBtn').click();
        await expect(status(page)).toHaveText('Ready: scan the code with the other tablet.');
    }

    // A tablet asks. Returns the phone's answer.
    const ask = (page, message = {}) => page.evaluate(([message, target]) => {
        const { share } = window.phoneSenderPage;
        const conn = new window.__FakeConn('tablet');
        share.peer.emit('connection', conn);
        conn.emit('data', message === null ? null : { type: 'join', code: share.code, target, name: 'Bench', ...message });
        return conn.sent[0];
    }, [message, TARGET]);

    const callsTo = (page, target) => page.evaluate(t => (window.__calls || []).filter(c => c.target === t).length, target);

    test('the dialog shows the code and the ID; a tablet joins; each code only once', async ({ page }) => {
        await openDialog(page);
        const id = await page.locator('#phoneShareId').textContent();
        expect(id).toMatch(/^sdc-[0-9a-f]{16}$/);
        const first = await page.evaluate(() => window.phoneSenderPage.share.code);
        await expect(page.locator('#phoneShareQr svg')).toHaveAttribute('data-text', new RegExp(`\\?phone=${id}\\.${first}$`));
        // A tap on the code: as big as the screen
        await page.locator('#phoneShareQr').click();
        await expect(page.locator('#phoneQrFull')).toBeVisible();

        // Not started yet
        expect(await ask(page)).toEqual({ type: 'joined', streaming: false });
        await expect(page.locator('#phoneQrFull')).toBeHidden();
        await expect(status(page)).toHaveText('Bench is linked.');
        await expect(rows(page)).toHaveCount(1);
        await expect(rows(page)).toContainText('Tap Start to send.');
        expect(await callsTo(page, TARGET)).toBe(0);

        expect(await ask(page, { code: first })).toEqual({ type: 'refused' }); // used
        expect(await ask(page, { target: 'x' })).toEqual({ type: 'refused' });
        expect(await ask(page, null)).toEqual({ type: 'refused' });
        // The same tablet again, and the first tablet: no second call to them
        expect(await ask(page, { name: '' })).toEqual({ type: 'joined', streaming: false });
        await expect(status(page)).toHaveText('Tablet is linked.');
        await expect(rows(page)).toHaveCount(1);

        // Start: both tablets are called
        await page.locator('#phoneShareDone').click();
        await page.locator('#phoneSenderStart').click();
        await expect.poll(() => callsTo(page, TARGET)).toBe(1);
        await expect.poll(() => callsTo(page, 'pc-peer')).toBe(1);
        // Stop: Start is needed again
        await page.locator('#phoneSenderStop').click();
        await page.locator('#phoneShareBtn').click();
        await expect(rows(page)).toContainText('Tap Start to send.');
    });

    test('while it films: called at once; gets the turned and the new picture; delete ends it', async ({ page }) => {
        await page.locator('#phoneSenderStart').click();
        await expect.poll(() => callsTo(page, 'pc-peer')).toBe(1);
        await openDialog(page);
        expect(await ask(page)).toEqual({ type: 'joined', streaming: true });
        await expect.poll(() => callsTo(page, TARGET)).toBe(1);

        const result = await page.evaluate(async (target) => {
            const { sender, share } = window.phoneSenderPage;
            const extra = share.tablets.get(target).sender;
            const sent = [];
            share.first.onLocal({ type: 'phoneSettings' }); // no connection yet: nothing sent
            extra.control = { open: true, send: m => sent.push(m), close() {} };
            // Turned on the phone: no new call
            const replaced = [];
            const pc = { getSenders: () => [{ track: { kind: 'video' }, replaceTrack: async t => replaced.push(t) }] };
            extra.call.peerConnection = pc;
            sender.turnedStream = () => { sender.turned = { rotation: 90, mirrored: false }; return sender.camera; };
            await sender.setTurn({ rotation: 90, mirrored: false });
            await new Promise(r => setTimeout(r, 20));
            share.first.onLocal({ type: 'phoneSettings', rotation: 90 });
            const same = extra.stream === sender.stream;
            // Its size and turn are not used, only its codec
            const { height } = sender.settings;
            extra._onControl({ type: 'settings', height: 480, rotation: 180 });
            const size = sender.settings.height === height && sender.turn.rotation === 90;
            extra._onControl({ type: 'settings', codec: 'vp8' });
            // Any other question, e.g. for the copies on the phone
            await extra._onControl({ type: 'videos', req: 1 });
            return { sent, replaced: replaced.length, same, size, codec: extra.settings.codec };
        }, TARGET);
        expect(result.sent.slice(0, 2)).toEqual([{ type: 'turned', rotation: 90, mirrored: false }, { type: 'phoneSettings', rotation: 90 }]);
        expect(result).toMatchObject({ replaced: 1, same: true, size: true, codec: 'vp8' });

        // Another codec, "restart" and another camera: a new call each time
        await expect.poll(() => callsTo(page, TARGET)).toBe(2);
        await page.evaluate(t => window.phoneSenderPage.share.tablets.get(t).sender._onControl({ type: 'restart' }), TARGET);
        await expect.poll(() => callsTo(page, TARGET)).toBe(3);
        await page.evaluate(() => window.phoneSenderPage.sender.switchCamera());
        await expect.poll(() => callsTo(page, TARGET)).toBe(4);

        await rows(page).locator('button').click();
        await expect(rows(page)).toHaveCount(0);
        const left = await page.evaluate(() => ({
            open: window.__calls.filter(c => !c.closed).map(c => c.target),
            camera: window.phoneSenderPage.sender.cameraTrack().readyState
        }));
        expect(left).toEqual({ open: ['pc-peer'], camera: 'live' });
    });

    test('after a reload: the same tablets, but not for another first tablet; broken storage', async ({ page }) => {
        await openDialog(page);
        await ask(page);
        const id = await page.locator('#phoneShareId').textContent();
        await open(page);
        await page.locator('#phoneShareBtn').click();
        await expect(rows(page)).toContainText('Bench');
        await expect(page.locator('#phoneShareId')).toHaveText(id);
        await page.goto('/?send=other-peer');
        await page.waitForFunction(() => window.phoneSenderPage);
        await page.locator('#phoneShareBtn').click();
        await expect(status(page)).toHaveText(/Ready/);
        await expect(rows(page)).toHaveCount(0);
        await expect(page.locator('#phoneShareId')).toHaveText(id);
        await page.evaluate(() => localStorage.setItem('sportsDashcam_phoneShare', '{'));
        await open(page);
        await expect(page.locator('#phoneShareId')).not.toHaveText(id);
    });

    test('the server: connects again; closed: it listens no more', async ({ page }) => {
        await openDialog(page);
        const peers = () => page.evaluate(() => {
            const { id } = window.phoneSenderPage.share;
            return window.__peers.filter(p => p.id === id).map(p => p.destroyed);
        });
        expect(await page.evaluate(() => {
            const { share } = window.phoneSenderPage;
            const { peer } = share;
            share.listen(); // listens already: no second one
            peer.emit('disconnected');
            peer.emit('error', { type: 'unavailable-id' });
            peer.emit('error', { type: 'late' }); // an old one: ignored
            return peer.reconnects;
        })).toBe(1);
        await expect.poll(peers).toEqual([true, false]);
        await expect(status(page)).toHaveText(/Ready/);
        await page.locator('#phoneShareClose').click();
        await expect(page.locator('#phoneShareDialog')).not.toHaveClass(/active/);
        expect(await peers()).toEqual([true, true]);
        await page.evaluate(() => window.phoneSenderPage.share.listen()); // closed: no
        expect(await peers()).toEqual([true, true]);
    });

    test('a tablet deleted while PeerJS loads is not called', async ({ page }) => {
        const peers = await page.evaluate(async (target) => {
            const { share } = window.phoneSenderPage;
            const sender = new PhoneExtraSender(target, share.first, () => {});
            sender._openPeer(); // no stream
            return window.__peers ? window.__peers.length : 0;
        }, TARGET);
        expect(peers).toBe(0);
    });
});

test('Use on additional device on the phone without internet: messages', async ({ page }) => {
    await mockLibraries(page, { peerjs: 'fail', qrcode: 'fail' });
    await page.goto('/?send=pc-peer');
    await page.waitForFunction(() => window.phoneSenderPage);
    await page.locator('#phoneShareBtn').click();
    await expect(page.locator('#phoneShareStatus')).toHaveText('Could not load PeerJS. Check the internet connection.');
    await expect(page.locator('#phoneShareQr')).toHaveText('Could not make the QR code.');
});

test.describe('Use on additional device: the tablet', () => {
    async function start(page, url = '/', options = {}) {
        await mockLibraries(page, options);
        await page.goto(url);
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    }

    const status = (page) => page.locator('#phoneStatus');

    // Scan `text` with "Scan phone"
    const scan = async (page, text) => {
        await page.evaluate(t => { window.sportsDashcamApp.qrScanner.scan = async () => t; }, text);
        await page.locator('#scanPhoneCamera').click();
    };

    // The phone answers the question of the tablet. Returns what it was asked.
    async function phoneAnswers(page, answer) {
        await page.waitForFunction(id => (window.__conns || []).some(c => c.target === id && !c.answered), PHONE);
        return page.evaluate(([id, answer]) => {
            const conn = window.__conns.find(c => c.target === id && !c.answered);
            conn.answered = true;
            conn.emit('open');
            conn.emit('data', answer);
            return conn.sent[0];
        }, [PHONE, answer]);
    }

    const link = (page) => new URL(`/?phone=${PHONE}.${CODE}`, page.url()).href;

    test('scan the phone: it is asked to call this dialog', async ({ page }) => {
        await start(page);
        await page.locator('#addFirstCamera').click();
        await scan(page, null); // closed the scanner
        await scan(page, 'just text');
        await expect(page.locator('.toast').filter({ hasText: 'This is not the code of a phone camera.' }).last()).toBeVisible();
        await scan(page, 'https://example.com/?a=1');

        await scan(page, link(page));
        await expect(status(page)).toHaveText('Asking the phone...');
        const target = await page.evaluate(() => window.sportsDashcamApp.cameraController.pendingPeerId);
        expect(await phoneAnswers(page, { type: 'joined', streaming: true })).toMatchObject({ type: 'join', code: CODE, target });
        await expect(status(page)).toHaveText('The phone is calling...');

        await scan(page, link(page));
        await phoneAnswers(page, { type: 'joined', streaming: false });
        await expect(status(page)).toHaveText('Linked. Tap Start on the phone.');

        await scan(page, link(page));
        await phoneAnswers(page, { type: 'refused' });
        await expect(status(page)).toHaveText('This code was used already. Scan the new one on the phone.');
    });

    test('no answer, not found, or the dialog closed meanwhile', async ({ page }) => {
        await start(page);
        await page.evaluate(() => { PhoneShare.JOIN_MS = 50; });
        await page.locator('#addFirstCamera').click();
        await scan(page, link(page));
        await expect(status(page)).toHaveText('The phone was not found. Is its code still open?');

        await page.evaluate(() => { PhoneShare.JOIN_MS = 10000; });
        const before = await page.evaluate(() => window.__conns.length);
        await scan(page, link(page));
        await page.waitForFunction(n => window.__conns.length > n, before);
        await page.evaluate(() => window.__peers.at(-1).emit('error', { type: 'peer-unavailable' }));
        await expect(status(page)).toHaveText('The phone was not found. Is its code still open?');

        const asked = await page.evaluate(() => window.__conns.length);
        await scan(page, link(page));
        await page.waitForFunction(n => window.__conns.length > n, asked);
        await page.evaluate(() => {
            window.sportsDashcamApp.closeAddCameraDialog();
            window.__conns.at(-1).emit('data', { type: 'joined', streaming: true });
        });
        await page.waitForTimeout(50);
        await expect(status(page)).toHaveText('Asking the phone...'); // not touched any more
    });

    test('without internet: a message', async ({ page }) => {
        await start(page, '/', { peerjs: 'fail' });
        await page.locator('#addFirstCamera').click();
        await scan(page, link(page));
        await expect(status(page)).toHaveText('Could not load PeerJS. Check the internet connection.');
    });

    test('the link opened by the camera app: Add Camera opens and asks the phone', async ({ page }) => {
        await start(page, `/?phone=${PHONE}.${CODE}`);
        await expect(page.locator('#addCameraDialog')).toHaveClass(/active/);
        await phoneAnswers(page, { type: 'joined', streaming: true });
        await expect(status(page)).toHaveText('The phone is calling...');
        expect(new URL(page.url()).search).toBe('');
        // Not a good code: the app just opens
        await page.goto('/?phone=x');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect.poll(() => new URL(page.url()).search).toBe('');
        await expect(page.locator('#addCameraDialog')).not.toHaveClass(/active/);
    });
});
