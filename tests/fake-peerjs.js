// Fake PeerJS and QR code libraries (not a spec). Served instead of the CDN files,
// so the tests need no network and can drive every event.
const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const QRCODE_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';

const FAKE_PEERJS = `
class FakeEmitter {
    constructor() { this.handlers = {}; }
    on(event, fn) { (this.handlers[event] = this.handlers[event] || []).push(fn); return this; }
    emit(event, ...args) { (this.handlers[event] || []).forEach(fn => fn(...args)); }
}
class FakeCall extends FakeEmitter {
    constructor(target, stream, options) {
        super();
        this.target = target;
        this.stream = stream;
        this.options = options;
        this.closed = false;
        this.peerConnection = null;
    }
    answer(stream, options) { this.answerOptions = options; }
    close() {
        if (this.closed) return;
        this.closed = true;
        this.emit('close');
    }
}
class FakeConn extends FakeEmitter {
    constructor(target) {
        super();
        this.target = target;
        this.open = false;
        this.sent = [];
        this.closed = false;
    }
    send(message) { this.sent.push(message); }
    close() {
        if (this.closed) return;
        this.closed = true;
        this.open = false;
        this.emit('close');
    }
}
class Peer extends FakeEmitter {
    constructor(id) {
        super();
        this.id = id || 'phone-' + window.__peers.length;
        this.destroyed = false;
        this.reconnects = 0;
        window.__peers.push(this);
        setTimeout(() => this.emit('open', this.id), 0);
    }
    call(target, stream, options) {
        const call = new FakeCall(target, stream, options);
        window.__calls.push(call);
        return call;
    }
    connect(target) {
        const conn = new FakeConn(target);
        window.__conns.push(conn);
        return conn;
    }
    reconnect() { this.reconnects++; }
    destroy() {
        // Real PeerJS fires "disconnected" before it is marked destroyed.
        this.emit('disconnected');
        this.destroyed = true;
    }
}
window.__peers = [];
window.__calls = [];
window.__conns = [];
window.__FakeCall = FakeCall;
window.__FakeConn = FakeConn;
window.Peer = Peer;
`;

const FAKE_QRCODE = `
window.qrcode = () => ({
    addData(text) { this.text = text; },
    make() {},
    createSvgScene() { return '<svg class="fake-qr" data-text="' + this.text + '"></svg>'; }
});
`;

async function mockLibraries(page, { peerjs = 'ok', qrcode = 'ok' } = {}) {
    await page.route(PEERJS_URL, async route => {
        if (peerjs === 'fail') return route.abort();
        if (peerjs === 'slow') await new Promise(r => setTimeout(r, 800));
        return route.fulfill({ contentType: 'application/javascript', body: FAKE_PEERJS });
    });
    await page.route(QRCODE_URL, route => {
        if (qrcode === 'fail') return route.abort();
        return route.fulfill({ contentType: 'application/javascript', body: FAKE_QRCODE });
    });
}

module.exports = { PEERJS_URL, QRCODE_URL, FAKE_PEERJS, FAKE_QRCODE, mockLibraries };
