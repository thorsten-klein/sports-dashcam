/**
 * DeviceLinks - other devices with this app (e.g. a tablet and a PC), linked
 * once and then connected whenever both are open. DeviceSync uses it.
 *
 * Link: one device shows a QR code (either one can), the other one scans it,
 * in the app or with its camera app. The code is a link with "?link=<id>.<code>":
 * the id of the device that shows it, and a code for this one time. Both ask
 * the user. Then both keep the name, the id and a secret of the other one.
 *
 * Connections are like those of the phone remote: PeerJS only for finding each
 * other, the data goes from device to device. Of two linked devices, the one
 * with the smaller id calls.
 *
 * Messages: { t: 'pair', code, id, name, secret } → { t: 'paired', name, secret } or { t: 'refused' }
 *           { t: 'hello', id, name, secret } → { t: 'welcome', name } or { t: 'refused' }
 *           { t: 'ask', n, type, ... } → { t: 'answer', n, data } or { t: 'answer', n, error }
 *           { t: 'bye', id, secret }   unlinked → { t: 'gone' }. Without that answer: said again later
 *
 * Kept in localStorage: { id, name, devices: { [id]: { name, secret } }, removed: { [id]: secret } }.
 * removed: unlinked here, but the other device does not know it yet.
 */
class DeviceLinks {
    static KEY = 'sportsDashcam_devices';
    static CALL_MS = 5000; // how often a linked device is called that is not connected
    static ANSWER_MS = 20000; // no answer for this long: an error

    constructor(app) {
        this.app = app;
        this.peer = null;
        this.connections = new Map(); // device id -> open connection
        this.calling = new Set(); // devices called right now
        this.waiting = new Map(); // question number -> { resolve, reject, timer, conn }
        this.handlers = {}; // question type -> function (data, deviceId)
        // Set by DeviceSync and DeviceUI
        this.onChange = null; // a device came, went, or was renamed
        this.onConnected = null;
        this.onPaired = null;
        this.onUnlinked = null; // here or on the other device
        this.onRemoved = null; // on the other device: its name
        this.nr = 0;
        this.code = null; // for the QR code that is shown now
        this.state = this.load();
    }

    load() {
        let saved = null;
        try {
            saved = JSON.parse(localStorage.getItem(DeviceLinks.KEY));
        } catch (error) {
            // Broken: a new start
        }
        return { id: PhoneCamera.newPeerId(), name: DeviceLinks.defaultName(), devices: {}, removed: {}, ...saved };
    }

    save() {
        localStorage.setItem(DeviceLinks.KEY, JSON.stringify(this.state));
        this.onChange();
    }

    /** "Tablet", "Phone" or "Computer": the user can change it. */
    static defaultName(agent = navigator.userAgent, touch = navigator.maxTouchPoints) {
        if (/iPad|Tablet/.test(agent) || (/Macintosh/.test(agent) && touch > 1) || (/Android/.test(agent) && !/Mobile/.test(agent))) return 'Tablet';
        return /Mobile|iPhone/.test(agent) ? 'Phone' : 'Computer';
    }

    /** All linked devices: [{ id, name, connected }]. */
    list() {
        return Object.entries(this.state.devices).map(([id, { name }]) => ({ id, name, connected: this.connections.has(id) }));
    }

    name(id) {
        return this.state.devices[id]?.name || '';
    }

    rename(name) {
        this.state.name = PhoneRemote.cleanName(name) || DeviceLinks.defaultName();
        this.save();
        this.connections.forEach(conn => conn.send({ t: 'name', name: this.state.name }));
    }

    // ── The peer ───────────────────────────────────────────────────────────

    /** Be reachable. At the start of the app: only with a linked device. */
    async start() {
        if (this.started) return;
        this.started = true;
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this.started = false;
            this.setStatus('Could not load PeerJS. Check the internet connection.');
            return;
        }
        this.open();
        this.timer = setInterval(() => this.callAll(), DeviceLinks.CALL_MS);
    }

    open() {
        const peer = new window.Peer(this.state.id);
        this.peer = peer;
        this.ready = false;
        peer.on('open', () => {
            this.ready = true;
            this.setStatus('');
            this.callAll();
            if (this.scanned) this.pair(this.scanned);
        });
        peer.on('connection', (conn) => this.accept(conn));
        peer.on('disconnected', () => { if (peer === this.peer) peer.reconnect(); });
        peer.on('error', (error) => {
            if (peer !== this.peer) return;
            // The other device is not open now: the next call may reach it
            if (error.type === 'peer-unavailable') {
                this.calling.clear();
                if (this.pairing && String(error.message).includes(this.pairing.id)) this.failPair('The other device was not found. Is the app still open there?');
                return;
            }
            console.warn('Device link error:', error.type, error);
            this.peer = null;
            peer.destroy();
            this.setStatus('Connecting to handshake server...');
            setTimeout(() => this.open(), PhoneCamera.RETRY_MS);
        });
    }

    setStatus(text) {
        this.status = text;
        this.onChange();
    }

    /** Call the linked devices that are not connected, if it is on this one to call. */
    callAll() {
        if (!this.ready || !this.peer) return;
        for (const { id, connected } of this.list()) {
            if (connected || this.state.id > id || this.calling.has(id)) continue;
            this.calling.add(id);
            const conn = this.peer.connect(id, { reliable: true });
            conn.on('open', () => conn.send({ t: 'hello', id: this.state.id, name: this.state.name, secret: this.state.devices[id]?.secret }));
            conn.on('close', () => this.calling.delete(id));
            setTimeout(() => {
                this.calling.delete(id);
                if (this.connections.get(id) !== conn) conn.close();
            }, DeviceLinks.ANSWER_MS);
            this.listen(conn, id);
        }
        this.tellRemoved();
    }

    /** Devices that were unlinked here and did not answer yet: tell them now. */
    tellRemoved() {
        for (const [id, secret] of Object.entries(this.state.removed)) {
            if (this.calling.has(id)) continue;
            this.calling.add(id);
            const conn = this.peer.connect(id, { reliable: true });
            conn.on('open', () => conn.send({ t: 'bye', id: this.state.id, secret }));
            conn.on('data', () => this.told(id)); // "gone"
            setTimeout(() => {
                this.calling.delete(id);
                conn.close();
            }, DeviceLinks.ANSWER_MS);
        }
    }

    /** The device knows that it is not linked any more, or it is linked again. */
    told(id) {
        this.calling.delete(id);
        if (!this.state.removed[id]) return;
        delete this.state.removed[id];
        this.save();
    }

    /** A device calls this one. Who it is, its first message tells. */
    accept(conn) {
        this.listen(conn, null);
    }

    listen(conn, called) {
        let id = null; // known once it said hello and the secret is right
        const connect = (device, name) => {
            id = device;
            this.told(id);
            const old = this.connections.get(id);
            this.connections.set(id, conn);
            if (old && old !== conn) old.close();
            if (name) this.state.devices[id].name = PhoneRemote.cleanName(name);
            this.save();
            this.onConnected(id);
        };
        conn.on('data', async (message) => {
            if (!message || typeof message !== 'object') return;
            const known = this.state.devices[message.id];
            if (message.t === 'pair') await this.answerPair(conn, message, connect);
            else if (message.t === 'hello') {
                if (!known || known.secret !== message.secret) {
                    conn.send({ t: 'refused' });
                    this.told(message.id);
                } else {
                    conn.send({ t: 'welcome', name: this.state.name });
                    connect(message.id, message.name);
                }
            } else if (message.t === 'bye') {
                if (known?.secret === message.secret) this.removedThere(message.id);
                conn.send({ t: 'gone' });
                setTimeout(() => conn.close(), 500); // the answer must get out
            } else if (message.t === 'gone') {
                this.told(id);
                conn.close();
            } else if (message.t === 'welcome' && called && this.state.devices[called]) connect(called, message.name);
            else if (message.t === 'paired' && this.pairing?.conn === conn) {
                const { id: device, secret } = this.pairing;
                this.state.devices[device] = { name: message.name, secret };
                this.endPair(device);
                connect(device, message.name);
            } else if (message.t === 'refused') {
                if (this.pairing?.conn === conn) this.failPair('The other device did not agree, or its code is too old.');
                else this.removedThere(called); // unlinked there while this one was away
                conn.close();
            } else if (id) this.receive(conn, id, message);
        });
        conn.on('close', () => {
            for (const [n, question] of this.waiting) {
                if (question.conn === conn) this.settle(n, null, new Error('The connection was lost'));
            }
            if (this.pairing?.conn === conn) this.failPair('The connection was lost. Try it again.');
            if (!id || this.connections.get(id) !== conn) return;
            this.connections.delete(id);
            this.onChange();
        });
    }

    // ── Link two devices ───────────────────────────────────────────────────

    /** The link for the QR code of this device. Each time a new code: an old picture of it is useless. */
    newLink() {
        this.code = PhoneCamera.newPeerId().slice(4);
        return `${location.origin}${location.pathname}?link=${this.state.id}.${this.code}`;
    }

    /** No QR code is shown any more: nobody can link now. */
    endLink() {
        this.code = null;
    }

    /** What a scanned text says: { id, code }, or null if it is no link code. */
    static parse(text) {
        let value = null;
        try {
            value = new URL(text).searchParams.get('link');
        } catch (error) {
            // Not a link at all
        }
        const match = /^(sdc-[0-9a-f]{16})\.([0-9a-f]{16})$/.exec(value || '');
        return match && { id: match[1], code: match[2] };
    }

    /** This device scanned a code: call the one that shows it. Resolves with its id; an Error tells why not. */
    link(target) {
        if (target.id === this.state.id) return Promise.reject(new Error('This is the code of this device. Scan the one of the other device.'));
        this.scanned = target;
        const result = new Promise((resolve, reject) => { this.pairDone = { resolve, reject }; });
        this.start();
        if (this.ready) this.pair(target);
        return result;
    }

    pair({ id, code }) {
        this.scanned = null;
        const secret = PhoneCamera.newPeerId() + PhoneCamera.newPeerId();
        const conn = this.peer.connect(id, { reliable: true });
        this.pairing = { id, conn, secret };
        conn.on('open', () => conn.send({ t: 'pair', code, id: this.state.id, name: this.state.name, secret }));
        this.listen(conn, id);
        setTimeout(() => {
            if (this.pairing?.conn === conn && !conn.open) this.failPair('The other device was not found. Is the app still open there?');
        }, DeviceLinks.ANSWER_MS);
    }

    endPair(id) {
        this.pairing = null;
        this.pairDone.resolve(id);
    }

    failPair(text) {
        this.scanned = null;
        this.pairing = null;
        this.pairDone.reject(new Error(text));
    }

    /** Another device scanned the code of this one: ask the user. */
    async answerPair(conn, { code, id, name, secret }, connect) {
        if (!this.code || code !== this.code || !/^sdc-[0-9a-f]{16}$/.test(id) || typeof secret !== 'string') {
            conn.send({ t: 'refused' });
            return;
        }
        this.code = null; // once
        const text = PhoneRemote.cleanName(name) || 'Device';
        const ok = await Modal.confirm(`Link with "${text}"? It can then see and copy your full videos, and change the videos you sync with it.`, { title: 'Link device', ok: 'Link' });
        if (!ok) {
            conn.send({ t: 'refused' });
            return;
        }
        this.state.devices[id] = { name: text, secret };
        conn.send({ t: 'paired', name: this.state.name });
        connect(id, text);
        this.onPaired(id);
    }

    /** Not linked any more, on both sides (the other one hears it now, or later). */
    unlink(id) {
        const { secret } = this.state.devices[id];
        this.state.removed[id] = secret; // until it answers: it may sleep, and still look connected
        this.connections.get(id)?.send({ t: 'bye', id: this.state.id, secret });
        this.forget(id);
    }

    /** The other device removed this one: also here, and tell the user. */
    removedThere(id) {
        if (!this.state.devices[id]) return;
        const name = this.name(id);
        this.forget(id);
        this.onRemoved(name);
    }

    forget(id) {
        delete this.state.devices[id];
        this.connections.delete(id);
        this.onUnlinked(id);
        this.save();
    }

    // ── Questions and answers ──────────────────────────────────────────────

    /** Ask a device; its answer, or an Error. */
    ask(id, type, data = {}) {
        const conn = this.connections.get(id);
        if (!conn) return Promise.reject(new Error(`${this.name(id) || 'The device'} is not connected`));
        const n = ++this.nr;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.settle(n, null, new Error('No answer from the other device')), DeviceLinks.ANSWER_MS);
            this.waiting.set(n, { resolve, reject, timer, conn });
            conn.send({ t: 'ask', n, type, data });
        });
    }

    settle(n, data, error) {
        const question = this.waiting.get(n);
        if (!question) return;
        this.waiting.delete(n);
        clearTimeout(question.timer);
        if (error) question.reject(error);
        else question.resolve(data);
    }

    async receive(conn, id, message) {
        if (message.t === 'answer') this.settle(message.n, message.data, message.error ? new Error(message.error) : null);
        else if (message.t === 'name') {
            this.state.devices[id].name = PhoneRemote.cleanName(message.name);
            this.save();
        } else if (message.t === 'ask') {
            try {
                conn.send({ t: 'answer', n: message.n, data: await this.handlers[message.type](message.data, id) });
            } catch (error) {
                console.warn(`Question "${message.type}" failed:`, error);
                conn.send({ t: 'answer', n: message.n, error: error.message || 'Error' });
            }
        }
    }
}
