// A network for two app windows (not a spec). It takes the place of PeerJS:
// what one window sends arrives in the other one. A test can cut it.
const { PEERJS_URL, QRCODE_URL, FAKE_QRCODE } = require('./fake-peerjs');

const PEER = `
(() => {
    class Emitter {
        constructor() { this.handlers = {}; }
        on(event, fn) { (this.handlers[event] = this.handlers[event] || []).push(fn); return this; }
        emit(event, ...args) { (this.handlers[event] || []).forEach(fn => fn(...args)); }
    }
    // Bytes go as text through the test
    const pack = (value) => JSON.stringify(value, (key, v) => (v instanceof ArrayBuffer ? { $bytes: btoa(Array.from(new Uint8Array(v), c => String.fromCharCode(c)).join('')) } : v));
    const unpack = (text) => JSON.parse(text, (key, v) => (v && v.$bytes !== undefined ? Uint8Array.from(atob(v.$bytes), c => c.charCodeAt(0)).buffer : v));
    const conns = new Map();
    let nr = 0;
    class Conn extends Emitter {
        constructor(id) { super(); this.id = id; this.open = false; conns.set(id, this); }
        send(message) { if (this.open) window.__netSend({ t: 'data', conn: this.id, text: pack(message) }); }
        close() { window.__netSend({ t: 'close', conn: this.id }); this.closed(); }
        closed() { if (!conns.delete(this.id)) return; this.open = false; this.emit('close'); }
    }
    let peer = null;
    window.Peer = class extends Emitter {
        constructor(id) { super(); this.id = id; peer = this; window.__netSend({ t: 'peer', id }); }
        connect(target) {
            const conn = new Conn(this.id + '#' + Date.now() + '-' + nr++);
            window.__netSend({ t: 'connect', from: this.id, to: target, conn: conn.id });
            return conn;
        }
        reconnect() {}
        destroy() { conns.forEach(conn => conn.close()); this.emit('disconnected'); }
    };
    window.__net = ({ t, conn: id, text, type, message }) => {
        const conn = conns.get(id);
        if (t === 'ready') peer.emit('open', peer.id);
        else if (t === 'error') peer.emit('error', { type, message });
        else if (t === 'incoming') { const made = new Conn(id); peer.emit('connection', made); made.open = true; made.emit('open'); }
        else if (t === 'open' && conn) { conn.open = true; conn.emit('open'); }
        else if (t === 'data' && conn) conn.emit('data', unpack(text));
        else if (t === 'close' && conn) conn.closed();
    };
})();
`;

class DeviceNet {
    constructor() {
        this.peers = new Map(); // peer id -> page
        this.conns = new Map(); // connection id -> [page, page]
        this.queues = new Map(); // page -> the messages on their way, in order
        this.up = true;
        this.count = 0; // messages with data so far
        this.onData = null; // (message, from) => false: it gets lost and the line is cut
    }

    async add(page) {
        await page.exposeFunction('__netSend', (message) => this.receive(page, message));
        await page.route(PEERJS_URL, route => route.fulfill({ contentType: 'application/javascript', body: PEER }));
        await page.route(QRCODE_URL, route => route.fulfill({ contentType: 'application/javascript', body: FAKE_QRCODE }));
    }

    send(page, message) {
        const next = (this.queues.get(page) || Promise.resolve())
            .then(() => page.evaluate((m) => window.__net?.(m), message))
            .catch(() => {}); // the page was reloaded or closed
        this.queues.set(page, next);
        return next;
    }

    receive(page, message) {
        const { t, conn } = message;
        if (t === 'peer') {
            // Loaded again: its old connections are gone
            this.drop(pages => pages.includes(page));
            this.peers.set(message.id, page);
            this.send(page, { t: 'ready' });
        } else if (t === 'connect') {
            const target = this.peers.get(message.to);
            if (!this.up || !target) {
                this.send(page, { t: 'error', type: 'peer-unavailable', message: `Could not connect to peer ${message.to}` });
                return;
            }
            this.conns.set(conn, [page, target]);
            this.send(target, { t: 'incoming', conn });
            this.send(page, { t: 'open', conn });
        } else if (this.conns.has(conn)) {
            const other = this.conns.get(conn).find(p => p !== page);
            if (t === 'data') {
                this.count++;
                if (this.onData && this.onData(JSON.parse(message.text), page) === false) {
                    this.cut();
                    return;
                }
            } else this.conns.delete(conn);
            this.send(other, message);
        }
    }

    drop(test) {
        for (const [conn, pages] of [...this.conns]) {
            if (!test(pages)) continue;
            this.conns.delete(conn);
            pages.forEach(page => this.send(page, { t: 'close', conn }));
        }
    }

    /** The line is dead, until join(). */
    cut() {
        this.up = false;
        this.drop(() => true);
    }

    join() {
        this.up = true;
        this.onData = null;
    }
}

module.exports = { DeviceNet };
