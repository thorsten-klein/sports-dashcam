/**
 * Pairing without internet. PeerJS finds the phone through a server on the
 * internet. Without it, the two devices swap their connection details by
 * QR code:
 * 1. The tablet's QR code also holds its offer (the link ends in "#o=...").
 * 2. The phone answers. It shows its answer as a QR code: by itself when the
 *    PeerJS server cannot be reached, or with "Show".
 * 3. "Scan" on the tablet reads that code with the tablet's camera.
 * That gives a direct link over the local Wi-Fi (OfflineLink). OfflinePeer
 * then works like a PeerJS peer over it: calls and data connections.
 * Both ways start at the same time. The first one that works wins.
 */

/** on() and emit(), like PeerJS objects. */
class OfflineEmitter {
    constructor() {
        this.handlers = {};
    }

    on(event, fn) {
        (this.handlers[event] = this.handlers[event] || []).push(fn);
        return this;
    }

    emit(event, ...args) {
        (this.handlers[event] || []).forEach(fn => fn(...args));
    }
}

/** A direct data link to the other device, set up by QR codes. */
class OfflineLink extends OfflineEmitter {
    static PREFIX = 'SDC1:'; // the phone's code starts with this
    static CHUNK = 16 * 1024; // binary data goes in pieces of this size
    static GATHER_MS = 3000; // wait at most this long for the own addresses

    constructor() {
        super();
        this.pc = new RTCPeerConnection({ iceServers: [] }); // the local network only
        this.channel = null;
        this.closed = false;
        this.pending = null; // a message whose binary parts are still coming
        this.pc.addEventListener('connectionstatechange', () => {
            if (this.pc.connectionState === 'failed') this.close();
        });
    }

    /** The link of a phone page, e.g. "#o=abc": the tablet's offer, or ''. */
    static offerIn(hash) {
        const match = /[#&]o=([\w-]+)/.exec(hash || '');
        return match ? match[1] : '';
    }

    /** Tablet: its offer, packed for the QR code. */
    async offer() {
        this._use(this.pc.createDataChannel('signal'));
        await this.pc.setLocalDescription(await this.pc.createOffer());
        return OfflineLink.pack(await OfflineLink.gathered(this.pc));
    }

    /** Tablet: the text of the phone's QR code. */
    async accept(text) {
        if (!String(text).startsWith(OfflineLink.PREFIX)) throw new Error('This is not the code of a phone camera.');
        const answer = await OfflineLink.unpack(text.slice(OfflineLink.PREFIX.length), 'answer')
            .catch(() => { throw new Error('This code cannot be read. Scan it again.'); });
        await this.pc.setRemoteDescription(answer);
    }

    /** Phone: answer the tablet's offer. The text for its QR code. */
    async answer(offer) {
        this.pc.addEventListener('datachannel', (event) => this._use(event.channel));
        await this.pc.setRemoteDescription(await OfflineLink.unpack(offer, 'offer'));
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        return OfflineLink.PREFIX + await OfflineLink.pack(await OfflineLink.gathered(this.pc));
    }

    /** The local description once all own addresses are in it (no server sends them later). */
    static gathered(pc) {
        return new Promise(resolve => {
            const done = () => {
                clearTimeout(timer);
                pc.removeEventListener('icegatheringstatechange', check);
                resolve(pc.localDescription.sdp);
            };
            const check = () => { if (pc.iceGatheringState === 'complete') done(); };
            const timer = setTimeout(done, OfflineLink.GATHER_MS);
            pc.addEventListener('icegatheringstatechange', check);
            check();
        });
    }

    /** An SDP, small for a QR code: compressed, then base64url. */
    static async pack(sdp) {
        const stream = new Blob([sdp]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    static async unpack(code, type) {
        const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return { type, sdp: await new Response(stream).text() };
    }

    _use(channel) {
        this.channel = channel;
        channel.binaryType = 'arraybuffer';
        channel.onopen = () => this.emit('open');
        channel.onclose = () => this.close();
        channel.onmessage = (event) => this._receive(event.data);
    }

    get open() {
        return Boolean(this.channel) && this.channel.readyState === 'open';
    }

    /** Send an object. Its ArrayBuffers go after it, in pieces. */
    send(message) {
        const buffers = [];
        const text = JSON.stringify(message, (key, value) => (value instanceof ArrayBuffer ? { __bin: buffers.push(value) - 1 } : value));
        this.channel.send(JSON.stringify({ text, sizes: buffers.map(b => b.byteLength) }));
        for (const buffer of buffers) {
            for (let i = 0; i < buffer.byteLength; i += OfflineLink.CHUNK) this.channel.send(buffer.slice(i, i + OfflineLink.CHUNK));
        }
    }

    _receive(data) {
        if (typeof data === 'string') {
            const { text, sizes } = JSON.parse(data);
            this.pending = { text, sizes, buffers: sizes.map(size => new Uint8Array(size)), index: 0, got: 0 };
        } else {
            const part = this.pending;
            part.buffers[part.index].set(new Uint8Array(data), part.got);
            part.got += data.byteLength;
            if (part.got >= part.sizes[part.index]) {
                part.index++;
                part.got = 0;
            }
        }
        const part = this.pending;
        while (part.index < part.sizes.length && part.sizes[part.index] === 0) part.index++;
        if (part.index < part.sizes.length) return;
        this.pending = null;
        this.emit('message', JSON.parse(part.text, (key, value) => (value && value.__bin !== undefined ? part.buffers[value.__bin].buffer : value)));
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        if (this.channel) this.channel.close();
        this.pc.close();
        this.emit('close');
    }
}

/**
 * Like a PeerJS Peer, over an OfflineLink: call(), connect(), and the
 * events "open", "call", "connection", "disconnected". So PhoneSender and
 * PhoneReceiver work the same way with or without internet.
 */
class OfflinePeer extends OfflineEmitter {
    constructor(link, id = 'offline') {
        super();
        this.link = link;
        this.id = id;
        this.items = new Map(); // id -> OfflineCall or OfflineConn
        this.disconnected = false;
        this.destroyed = false;
        link.on('message', (message) => { if (!this.destroyed) this._message(message); });
        link.on('close', () => {
            if (this.destroyed) return;
            this.items.forEach(item => item._closed());
            this.disconnected = true;
            this.emit('disconnected');
        });
        setTimeout(() => { if (!this.destroyed) this.emit('open', id); }, 0);
    }

    static newId() {
        return Math.random().toString(36).slice(2, 10);
    }

    /** Send a video stream to the other device. */
    call(target, stream, options = {}) {
        const call = new OfflineCall(this, OfflinePeer.newId(), options);
        this.items.set(call.id, call);
        call._offer(stream);
        return call;
    }

    /** A data connection to the other device. */
    connect() {
        const conn = new OfflineConn(this, OfflinePeer.newId());
        this.items.set(conn.id, conn);
        this.send({ k: 'connect', id: conn.id });
        return conn;
    }

    send(message) {
        if (this.link.open) this.link.send(message);
    }

    _message(message) {
        const item = this.items.get(message.id);
        if (message.k === 'call') {
            const call = new OfflineCall(this, message.id);
            call.offerSdp = message.sdp;
            this.items.set(call.id, call);
            this.emit('call', call);
        } else if (message.k === 'connect') {
            const conn = new OfflineConn(this, message.id);
            this.items.set(conn.id, conn);
            this.emit('connection', conn);
            this.send({ k: 'connected', id: conn.id });
            conn._opened();
        } else if (!item) {
            return; // e.g. closed here already
        } else if (message.k === 'answer') {
            item._answered(message.sdp);
        } else if (message.k === 'connected') {
            item._opened();
        } else if (message.k === 'data') {
            item.emit('data', message.m);
        } else if (message.k === 'close') {
            item._closed();
        }
    }

    reconnect() {
        // Nothing to do: the link is there or gone (then "disconnected" came)
    }

    destroy() {
        if (this.destroyed) return;
        this.items.forEach(item => item.close());
        this.destroyed = true;
        this.disconnected = true;
    }
}

/** Like a PeerJS MediaConnection: its own WebRTC connection, set up over the link. */
class OfflineCall extends OfflineEmitter {
    constructor(peer, id, options = {}) {
        super();
        this.peer = peer;
        this.id = id;
        this.options = options;
        this.closed = false;
        this.offerSdp = '';
        const pc = new RTCPeerConnection({ iceServers: [] });
        this.peerConnection = pc;
        let streamed = false;
        pc.addEventListener('track', (event) => {
            if (streamed) return;
            streamed = true;
            this.emit('stream', event.streams[0]);
        });
        pc.addEventListener('iceconnectionstatechange', () => this.emit('iceStateChanged', pc.iceConnectionState));
    }

    _transform(sdp, options) {
        return options.sdpTransform ? options.sdpTransform(sdp) : sdp;
    }

    async _local(description, options) {
        const pc = this.peerConnection;
        await pc.setLocalDescription({ type: description.type, sdp: this._transform(description.sdp, options) });
        return OfflineLink.gathered(pc);
    }

    /** Caller: send the offer. */
    async _offer(stream) {
        const pc = this.peerConnection;
        await null; // the caller adds its handlers first
        try {
            stream.getTracks().forEach(track => pc.addTrack(track, stream));
            const sdp = await this._local(await pc.createOffer(), this.options);
            this.peer.send({ k: 'call', id: this.id, sdp });
        } catch (error) {
            this.emit('error', error);
        }
    }

    _answered(sdp) {
        this.peerConnection.setRemoteDescription({ type: 'answer', sdp }).catch(error => this.emit('error', error));
    }

    /** Called: answer it (as PeerJS: with a stream to send back, or none). */
    async answer(stream, options = {}) {
        const pc = this.peerConnection;
        try {
            await pc.setRemoteDescription({ type: 'offer', sdp: this.offerSdp });
            if (stream) stream.getTracks().forEach(track => pc.addTrack(track, stream));
            const sdp = await this._local(await pc.createAnswer(), options);
            this.peer.send({ k: 'answer', id: this.id, sdp });
        } catch (error) {
            this.emit('error', error);
        }
    }

    close() {
        if (this.closed) return;
        this.peer.send({ k: 'close', id: this.id });
        this._closed();
    }

    _closed() {
        if (this.closed) return;
        this.closed = true;
        this.peer.items.delete(this.id);
        this.peerConnection.close();
        this.emit('close');
    }
}

/** Like a PeerJS DataConnection: its messages go over the link. */
class OfflineConn extends OfflineEmitter {
    constructor(peer, id) {
        super();
        this.peer = peer;
        this.id = id;
        this.open = false;
        this.closed = false;
    }

    _opened() {
        this.open = true;
        // Later: who got this connection adds its handlers first
        setTimeout(() => { if (this.open) this.emit('open'); }, 0);
    }

    send(message) {
        if (this.open) this.peer.send({ k: 'data', id: this.id, m: message });
    }

    close() {
        if (this.closed) return;
        this.peer.send({ k: 'close', id: this.id });
        this._closed();
    }

    _closed() {
        if (this.closed) return;
        this.closed = true;
        this.open = false;
        this.peer.items.delete(this.id);
        this.emit('close');
    }
}
