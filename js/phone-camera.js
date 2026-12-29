/**
 * Phone camera over WebRTC.
 *
 * The PC shows a QR code. The phone scans it and opens this page with
 * "?send=<peerId>". The phone then calls the PC. PeerJS's free cloud
 * server only does the handshake. Video and audio go straight from
 * device to device.
 *
 * Next to the call, the phone opens a data connection. The PC sends its
 * settings for this camera there: { type: 'settings', height, frameRate }
 * (e.g. 720 and 30). The phone then sends that size and frame rate.
 * Smaller is less work for the PC.
 * The phone sends what its camera can do: { type: 'capabilities', height, frameRate }
 * (the largest). It does so on each new connection, so also after a camera switch.
 *
 * The settings also hold the turn of the camera: rotation (0, 90, 180, 270)
 * and mirrored. The phone turns its picture before sending, if its browser
 * can (then the PC need not: less work there). It answers what it does:
 * { type: 'turned', rotation, mirrored }. The PC turns the rest itself.
 */
const PhoneCamera = {
    PEERJS_URL: 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
    QRCODE_URL: 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js',
    RETRY_MS: 3000,
    SERVER_MS: 8000, // the phone: no answer from the PeerJS server for this long: show the offline QR code
    // Self-healing: the phone starts sending again after this long without
    // a working link; the PC checks the link this often.
    HEAL_MS: 15000,
    RECONNECT_MS: 10000,
    MAX_BITRATE: 8000000, // 8 Mbps, fine on local Wi-Fi
    NO_TURN: { rotation: 0, mirrored: false },
    // The link never came up: mostly the phone is on mobile internet.
    // Then the video finds no path from the phone to the PC.
    NETWORK_ERROR: 'Error: The connected camera is not in the same local network. Please connect them to the same WiFi network.',
    PHONE_NETWORK_ERROR: 'Error: This phone is not in the same local network as the PC. Please connect them to the same WiFi network.',

    /**
     * What is left to turn when `done` is done already: want = rest ∘ done.
     * A turn is "rotate by rotation, after mirroring" (like the CSS
     * rotate() scaleX(-1)). Mirroring flips the direction of a rotation.
     */
    /**
     * Video bytes sent or received so far in a call ('outbound-rtp' or
     * 'inbound-rtp'). Null: not known (no connection or no numbers).
     */
    async videoBytes(pc, type) {
        if (!pc || !pc.getStats) return null;
        let bytes = null;
        (await pc.getStats()).forEach(report => {
            const video = (report.kind || report.mediaType) === 'video';
            if (report.type === type && video) bytes = (bytes || 0) + (type === 'inbound-rtp' ? report.bytesReceived : report.bytesSent);
        });
        return bytes;
    },

    restTurn(want, done) {
        const inverse = done.mirrored ? done : { rotation: (360 - done.rotation) % 360, mirrored: false };
        const rotation = want.rotation + (want.mirrored ? -inverse.rotation : inverse.rotation);
        return { rotation: ((rotation % 360) + 360) % 360, mirrored: want.mirrored !== inverse.mirrored };
    },

    /** Can this browser turn the frames of a camera (Chrome, Edge)? */
    canTurn() {
        return typeof MediaStreamTrackProcessor !== 'undefined' && typeof MediaStreamTrackGenerator !== 'undefined'
            && typeof OffscreenCanvas !== 'undefined';
    },

    _scripts: new Map(),

    /** Load a script once. Resolves when `globalName` exists. */
    loadScript(url, globalName) {
        if (window[globalName]) return Promise.resolve();
        if (this._scripts.has(url)) return this._scripts.get(url);
        const promise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = () => {
                this._scripts.delete(url);
                resolve();
            };
            script.onerror = () => {
                script.remove();
                this._scripts.delete(url);
                reject(new Error(`Could not load ${url}`));
            };
            document.head.appendChild(script);
        });
        this._scripts.set(url, promise);
        return promise;
    },

    newPeerId() {
        const bytes = crypto.getRandomValues(new Uint8Array(8));
        return 'sdc-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    },

    /** Link for the phone. Uses the address of the current page. */
    senderUrl(peerId) {
        return `${location.origin}${location.pathname}?send=${encodeURIComponent(peerId)}`;
    },

    /**
     * The QR code in `container` as big as the screen; null: close it.
     * X closes it too.
     */
    bigQr(container) {
        const full = document.getElementById('phoneQrFull');
        full.classList.toggle('hidden', !container);
        document.getElementById('phoneQrFullCode').innerHTML = container ? container.innerHTML : '';
        document.getElementById('phoneQrFullClose').onclick = () => this.bigQr(null);
    },

    /** The phone's link with the offer for pairing without internet (OfflineLink), if there is one. */
    offlineUrl(url, code) {
        return code ? `${url}#o=${code}` : url;
    },

    /** Phones only allow the camera on HTTPS. Returns a hint or ''. */
    senderUrlHint(loc = location) {
        const host = loc.hostname;
        if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
            return 'This page runs on localhost. Your phone cannot open it. Use the PC\'s network address instead.';
        }
        if (loc.protocol !== 'https:') {
            return 'This page is not on HTTPS. Phones block the camera on plain HTTP.';
        }
        return '';
    },

    async qrSvg(text) {
        await this.loadScript(this.QRCODE_URL, 'qrcode');
        const qr = window.qrcode(0, 'M');
        qr.addData(text);
        qr.make();
        return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    },

    /** Move H.264 to the front of the video codec list. */
    preferH264(sdp) {
        return PhoneCamera.preferCodec(sdp, 'H264');
    },

    /** The video codecs to pick in Camera Settings. 'auto': H.264 (most phones encode it with the GPU). */
    CODECS: { auto: 'H264', h264: 'H264', h264only: 'H264', vp8: 'VP8', vp9: 'VP9' },

    /**
     * The version of an old Chrome, else 0. Chrome 138 came out in June
     * 2025, then about one every 4 weeks: 10 behind is about 9 months.
     * Samsung Internet and other browsers: 0, their versions differ.
     */
    oldChrome(userAgent = navigator.userAgent, now = Date.now()) {
        const match = /Chrome\/(\d+)/.exec(userAgent);
        if (!match || /SamsungBrowser|Edg|OPR/.test(userAgent)) return 0;
        const today = 138 + Math.floor((now - Date.UTC(2025, 5, 24)) / (28 * 24 * 3600 * 1000));
        const version = Number(match[1]);
        return version <= today - 10 ? version : 0;
    },

    /**
     * The codec a call will use, e.g. "H.264": the chosen one (Auto: H.264)
     * if this browser can send it, else the next it can (like the call).
     */
    expectedCodec(codec) {
        const caps = typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities && RTCRtpSender.getCapabilities('video');
        const can = new Set(((caps && caps.codecs) || []).map(c => c.mimeType.split('/')[1].toUpperCase()));
        const wanted = PhoneCamera.CODECS[codec] || 'H264';
        const name = [wanted, 'H264', 'VP8', 'VP9'].find(n => can.has(n)) || wanted;
        return VideoRecorder.codecName(`video/${name}`);
    },

    /**
     * An SDP transform that puts this codec (a CODECS key) first.
     * "h264only" (an experiment): H.264 and nothing else, so the browser
     * cannot switch to VP8 when its H.264 encoder fails.
     */
    codecTransform(codec) {
        const name = PhoneCamera.CODECS[codec] || 'H264';
        if (codec === 'h264only') return (sdp) => PhoneCamera.onlyCodec(sdp, name);
        return (sdp) => PhoneCamera.preferCodec(sdp, name);
    },

    /** The SDP transform of the phone's call: the codec, and on an iPhone or iPad a picture that is turned right. */
    senderTransform(codec, userAgent = navigator.userAgent) {
        const pick = PhoneCamera.codecTransform(codec);
        const safari = /AppleWebKit/.test(userAgent) && !/Chrome\//.test(userAgent);
        return safari ? (sdp) => PhoneCamera.turnedPixels(pick(sdp)) : pick;
    },

    /**
     * Safari sends the turn of the picture beside it (an RTP extension). PhoneTap
     * stores only the picture: the recording was upside down. Without the
     * extension, Safari turns the picture itself before it encodes.
     * Not for Chrome: it then drops the frames that are not turned yet.
     */
    turnedPixels(sdp) {
        return sdp.replace(/^a=extmap:.*urn:3gpp:video-orientation.*\r\n/gm, '');
    },

    /** Keep only the video codec `name` in the SDP (and its repair stream "rtx"). Not in it: unchanged. */
    onlyCodec(sdp, name) {
        const lines = sdp.split('\r\n');
        const start = lines.findIndex(line => line.startsWith('m=video'));
        if (start === -1) return sdp;
        let end = lines.findIndex((line, i) => i > start && line.startsWith('m='));
        if (end === -1) end = lines.length;
        const section = lines.slice(start, end);
        const matches = (re) => section.map(line => line.match(re)).filter(Boolean);
        const keep = new Set(matches(new RegExp(`^a=rtpmap:(\\d+) ${name}/90000`, 'i')).map(m => m[1]));
        if (keep.size === 0) return sdp;
        matches(/^a=fmtp:(\d+) apt=(\d+)/).forEach(([, rtx, apt]) => { if (keep.has(apt)) keep.add(rtx); });
        const dropped = (line) => {
            const m = /^a=(rtpmap|fmtp|rtcp-fb):(\d+)/.exec(line);
            return Boolean(m) && !keep.has(m[2]);
        };
        const parts = section[0].split(' ');
        const head = [...parts.slice(0, 3), ...parts.slice(3).filter(p => keep.has(p))].join(' ');
        return [...lines.slice(0, start), head, ...section.slice(1).filter(line => !dropped(line)), ...lines.slice(end)].join('\r\n');
    },

    /** Put the codec `name` (e.g. "VP8") first in the video line of the SDP. */
    preferCodec(sdp, name) {
        const lines = sdp.split('\r\n');
        const mIndex = lines.findIndex(line => line.startsWith('m=video'));
        if (mIndex === -1) return sdp;

        const rtpmap = new RegExp(`^a=rtpmap:(\\d+) ${name}/90000`, 'i');
        const wanted = lines
            .map(line => line.match(rtpmap))
            .filter(Boolean)
            .map(match => match[1]);
        if (wanted.length === 0) return sdp;

        const parts = lines[mIndex].split(' ');
        const others = parts.slice(3).filter(p => !wanted.includes(p));
        lines[mIndex] = [...parts.slice(0, 3), ...wanted, ...others].join(' ');
        return lines.join('\r\n');
    }
};

/**
 * PhoneReceiver - PC side. Waits for a phone to call this peer ID.
 *
 * Event handlers check "peer === this.peer". So events from an old or
 * destroyed peer are ignored. PeerJS even fires "disconnected" inside destroy().
 */
class PhoneReceiver {
    static OFFLINE_MS = 15000; // after the scan: wait this long for the link
    static PIECE_BYTES = 256 * 1024; // a download from the phone, piece by piece
    constructor(peerId, { onStream, onEnd, onStatus, onCapabilities = () => {}, onTurned = () => {}, onPhoneSettings = () => {}, onStopped = () => {}, onOfflineCode = () => {} }) {
        this.peerId = peerId;
        this.onOfflineCode = onOfflineCode; // a new code for the QR code (offline pairing), or '' once used
        this.offline = null; // OfflineLink: pairing without internet (js/phone-offline.js)
        this.offlineCode = ''; // its offer, for the QR code
        this.offerPending = false; // the offer is being made: the QR code waits for it
        this.offlinePeer = null;
        this.onStream = onStream;
        this.onEnd = onEnd;
        this.onStopped = onStopped; // the phone was stopped on purpose (not a lost link)
        this.onStatus = onStatus;
        this.onCapabilities = onCapabilities; // the phone's camera can do this
        this.capabilities = null; // { height, frameRate }: the largest; null: not known
        this.onTurned = onTurned; // the phone turns its picture now like this
        this.onPhoneSettings = onPhoneSettings; // settings changed on the phone
        this.turned = null; // { rotation, mirrored } the phone does; null: not known (it does nothing)
        this.lastStatus = '';
        this.networkError = false; // the last call never got a link
        this.peer = null;
        this.call = null;
        this.control = null; // data connection from the phone
        this.video = {}; // { height, frameRate } the phone shall send; unset: the phone's default
        this.bufferMs = 0; // hold live video this long (Settings → Developer)
        this.stopped = false;
        this.retryTimer = null;
        this.requests = new Map(); // req -> resolve: the phone's answers
        this.nextRequest = 1;
    }

    /** The phone is there to talk to (it can answer requests). */
    get linked() {
        return Boolean(this.control && this.control.open);
    }

    /**
     * Let the phone open its camera again and call again, as a reload of
     * its page would. E.g. the picture stayed bad after a weak Wi-Fi.
     * false: no phone to tell.
     */
    restartPhone() {
        if (!this.linked) return false;
        this.control.send({ type: 'restart' });
        return true;
    }

    /** Ask the phone, e.g. { type: 'videos' }. Its answer, or an error after `timeoutMs`. */
    ask(message, timeoutMs = 20000) {
        if (!this.linked) return Promise.reject(new Error('The phone is not connected.'));
        const req = this.nextRequest++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.requests.delete(req);
                reject(new Error('The phone did not answer.'));
            }, timeoutMs);
            this.requests.set(req, (answer) => {
                clearTimeout(timer);
                if (answer.error) reject(new Error(answer.error));
                else resolve(answer);
            });
            this.control.send({ ...message, req });
        });
    }

    /** The copies kept on the phone (PhoneStore), with their times on this device's clock. */
    async phoneVideos() {
        const sent = Date.now();
        const answer = await this.ask({ type: 'videos' });
        // The phone's clock may be off: move its times by the difference
        const shift = Math.round((sent + Date.now()) / 2) - answer.now;
        return answer.videos.map(v => ({ ...v, start: v.start + shift, end: v.end + shift }));
    }

    /** Download a copy from the phone, in pieces. onProgress(done, total) in bytes. */
    async download(video, onProgress) {
        const parts = [];
        let offset = 0;
        let size = Infinity;
        while (offset < size) {
            const answer = await this.ask({ type: 'piece', id: video.id, offset, size: PhoneReceiver.PIECE_BYTES });
            size = answer.size;
            const data = answer.data;
            if (!data || !data.byteLength) break;
            parts.push(data);
            offset += data.byteLength;
            onProgress(offset, size);
        }
        return new Blob(parts, { type: video.type });
    }

    async start() {
        // Both at once: PeerJS (internet) and the QR codes (no internet). The first one wins.
        this._openOffline();
        this.watchTimer = setInterval(() => this._checkLink(), PhoneCamera.RECONNECT_MS);
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this._status('Could not load PeerJS. Check the internet connection.');
            return;
        }
        if (this.stopped) return;
        this._openPeer();
    }

    /** Offline pairing: a new offer for the QR code. The phone's answer comes with acceptOffline(). */
    async _openOffline() {
        if (this.stopped || this.offline) return;
        const link = new OfflineLink();
        this.offline = link;
        this.offlineCode = '';
        this.offerPending = true;
        link.on('open', () => {
            const peer = new OfflinePeer(link, this.peerId);
            this.offlinePeer = peer;
            peer.on('call', (call) => this._answer(call));
            peer.on('connection', (conn) => this._control(conn));
            this.offlineCode = '';
            this.onOfflineCode('');
        });
        link.on('close', () => {
            if (this.offline !== link) return;
            this.offline = null;
            this.offlinePeer = null;
            this._openOffline(); // a new code for the next pairing
        });
        const code = await link.offer().catch(() => ''); // e.g. stopped meanwhile
        if (this.offline !== link) return;
        this.offerPending = false;
        this.offlineCode = code;
        this.onOfflineCode(code);
    }

    /** End the offline pairing, e.g. PeerJS won. */
    _closeOffline() {
        const link = this.offline;
        this.offline = null;
        this.offlineCode = '';
        this.offerPending = false;
        if (this.offlinePeer) this.offlinePeer.destroy();
        this.offlinePeer = null;
        if (link) link.close();
    }

    /** The text of the phone's QR code (scanned on this device): link to the phone without internet. */
    async acceptOffline(text) {
        const link = this.offline;
        if (!link || !this.offlineCode) throw new Error('Not waiting for a phone.');
        await link.accept(text);
        if (link.open) return;
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('No link to the phone. Are both in the same Wi-Fi?')), PhoneReceiver.OFFLINE_MS);
            link.on('open', () => {
                clearTimeout(timer);
                resolve();
            });
        });
    }

    /**
     * Self-healing, every 10 s:
     * - Lost the handshake server, and reconnect did not help: open a new peer.
     *   (Else the phone can never call again.)
     * - A call, but no video came since the last check: drop it.
     *   The phone then calls again.
     */
    async _checkLink() {
        if (this.stopped) return;
        const peer = this.peer;
        if (peer && (peer.disconnected || peer.destroyed)) {
            if (this.serverLost) {
                console.warn('PhoneReceiver: no handshake server for 10 s, connecting again');
                this.serverLost = false;
                this.peer = null;
                peer.destroy();
                this._openPeer();
                return;
            }
            this.serverLost = true;
        } else {
            this.serverLost = false;
        }
        const call = this.call;
        if (!call) return;
        const bytes = await PhoneCamera.videoBytes(call.peerConnection, 'inbound-rtp').catch(() => null);
        if (bytes === null || this.call !== call) return;
        const last = this.lastBytes;
        this.lastBytes = { call, bytes };
        if (last && last.call === call && bytes <= last.bytes) {
            console.warn('PhoneReceiver: no video from the phone for 10 s, dropping the call');
            this.call = null;
            this._closeCall(call);
            this.onEnd();
        }
    }

    _closeCall(call) {
        if (call.tap) call.tap.close();
        call.close();
    }

    stop() {
        this.stopped = true;
        clearTimeout(this.retryTimer);
        clearInterval(this.watchTimer);
        this._closeOffline();
        const { call, peer, control } = this;
        this.call = null; // first, so the close event is ignored
        this.peer = null;
        this.control = null;
        if (call) this._closeCall(call);
        if (control) control.close();
        if (peer) peer.destroy();
    }

    /**
     * What the phone shall send, e.g. { height: 720, frameRate: 30, rotation: 90,
     * mirrored: false, codec: 'h264' }. A new codec: the phone calls again.
     */
    setVideo({ height, frameRate, rotation = 0, mirrored = false, codec = 'auto' }) {
        this.video = { height: height || null, frameRate: frameRate || null, rotation, mirrored, codec };
        this._sendSettings();
    }

    /**
     * Hold the live video `ms` before showing it (0: as soon as possible).
     * Frames that arrive in bunches are then shown evenly. Chrome and Edge only.
     */
    setBuffer(ms) {
        this.bufferMs = ms || 0;
        this._applyBuffer(this.call);
    }

    _applyBuffer(call) {
        const pc = call && call.peerConnection;
        if (!pc || !pc.getReceivers) return;
        pc.getReceivers().forEach(receiver => {
            if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = this.bufferMs || null;
        });
    }

    /** The data connection of the phone: send our settings once it is open. */
    _control(conn) {
        const old = this.control;
        this.control = conn;
        if (old) old.close();
        conn.on('open', () => this._sendSettings());
        // A new connection: what the phone does is not known until it says so
        this.turned = null;
        conn.on('data', (message) => {
            const waiting = message && this.requests.get(message.req);
            if (waiting) {
                this.requests.delete(message.req);
                waiting(message);
            } else if (message && message.type === 'capabilities') {
                this.capabilities = { height: message.height || null, frameRate: message.frameRate || null };
                this.onCapabilities(this.capabilities);
            } else if (message && message.type === 'phoneSettings') {
                this.onPhoneSettings(message);
            } else if (message && message.type === 'stopped') {
                this.onStopped();
            } else if (message && message.type === 'turned') {
                const before = this.turned;
                this.turned = { rotation: message.rotation || 0, mirrored: Boolean(message.mirrored) };
                this.onTurned(this.turned, before);
            }
        });
        conn.on('close', () => { if (this.control === conn) this.control = null; });
    }

    _sendSettings() {
        const conn = this.control;
        const { height, frameRate, rotation = 0, mirrored = false, codec = 'auto' } = this.video;
        if (conn && conn.open && (height || frameRate || rotation || mirrored || codec !== 'auto')) {
            conn.send({ type: 'settings', height, frameRate, rotation, mirrored, codec });
        }
    }

    _openPeer() {
        const peer = new window.Peer(this.peerId);
        this.peer = peer;

        peer.on('open', () => this._status('Waiting for phone...'));
        peer.on('call', (call) => this._answer(call));
        peer.on('connection', (conn) => { if (peer === this.peer) this._control(conn); });
        peer.on('disconnected', () => {
            // Lost the handshake server. A running call keeps working.
            if (peer === this.peer) peer.reconnect();
        });
        peer.on('error', (error) => {
            console.warn('PhoneReceiver error:', error.type, error);
            if (peer !== this.peer) return;
            // E.g. "unavailable-id": the old session of this ID is still
            // registered after a reload. Try again in a moment.
            this._status('Connecting to handshake server...');
            this.peer = null;
            peer.destroy();
            this.retryTimer = setTimeout(() => this._openPeer(), PhoneCamera.RETRY_MS);
        });
    }

    /** Remember the status, so a new owner can show it. */
    _status(text) {
        this.lastStatus = text;
        this.onStatus(text);
    }

    _answer(call) {
        const old = this.call;
        this.call = call;
        if (old) this._closeCall(old);

        const end = () => {
            if (this.call !== call) return;
            this.call = null;
            if (call.tap) call.tap.close();
            this.onEnd();
            this._openOffline(); // waiting again: also for a phone without internet
        };

        call.on('stream', (stream) => {
            if (this.call !== call) return;
            this._applyBuffer(call); // the receivers are there now
            this.onStream(stream);
        });
        call.on('close', end);
        call.on('error', end);
        let linked = false;
        call.on('iceStateChanged', (state) => {
            if (state === 'connected' || state === 'completed') {
                linked = true;
                this.networkError = false;
                // PeerJS won: the offline pairing is not needed
                if (!(call instanceof OfflineCall) && this.call === call) this._closeOffline();
            } else if (state === 'failed' && !linked) {
                // No path to the phone at all, not a drop
                if (this.call !== call) return;
                this.networkError = true;
                end();
                this._status(PhoneCamera.NETWORK_ERROR);
            } else if (state === 'failed' || state === 'closed' || state === 'disconnected') {
                end();
            }
        });
        call.answer(undefined, { sdpTransform: PhoneCamera.codecTransform(this.video.codec) });
        // Tap the phone's encoded frames to record them as they are. From the
        // start: in Chrome a tap set later gets no frames.
        const pc = call.peerConnection;
        if (pc && PhoneTap.supported()) {
            call.tap = new PhoneTap(pc);
            pc.addEventListener('track', (event) => call.tap.add(event.receiver));
        }
    }
}

/**
 * PhoneSender - phone side. Sends camera and microphone to the PC.
 * Calls again until the PC answers, and again when the link drops.
 */
class PhoneSender {
    static HANG_UP_MS = 300; // after "stopped", before hanging up

    constructor(targetId, { onStatus, onSettings = () => {}, onRestart = () => {}, onServer = () => {} }) {
        this.onServer = onServer; // true: the PeerJS server answered; false: it cannot be reached
        this.onStream = null; // another stream to send. true: the same camera, only turned (PhoneShare)
        this.onLocal = null; // settings changed on this phone (PhoneShare)
        this.onLinked = () => {}; // a call works now (PeerJS or offline); null: not any more
        this.offlineLink = null; // OfflineLink: calls go over it instead of PeerJS (no internet)
        this.onRestart = onRestart; // the camera was opened again: its new stream
        this.store = null; // copies kept on this phone (PhoneStore), to send to the PC
        this.targetId = targetId;
        this.onStatus = onStatus;
        this.onSettings = onSettings; // the PC changed a setting
        this.stream = null;
        this.peer = null;
        this.call = null;
        this.control = null; // data connection to the PC
        this.callTimer = null;
        this.peerTimer = null;
        this.deviceId = null; // camera in use
        this.settings = { ...PhoneSender.DEFAULT_SETTINGS };
        this.networkError = false; // the last call never got a link
        this.camera = null; // the stream of the camera; `stream` is what is sent (maybe turned)
        this.turn = PhoneCamera.NO_TURN; // what the PC wants
        this.turned = PhoneCamera.NO_TURN; // what this phone does
        this.turnTrack = null; // the turned video track
    }

    static DEFAULT_SETTINGS = { height: 1080, frameRate: 30, audio: true, codec: 'auto' };

    /** Open a camera. Without `deviceId`, use the back camera. */
    async getStream(deviceId = null) {
        this._stopTracks();
        const { height, frameRate, audio } = this.settings;
        const video = {
            width: { ideal: Math.round(height * 16 / 9) },
            height: { ideal: height },
            frameRate: { ideal: frameRate }
        };
        if (deviceId) {
            video.deviceId = { exact: deviceId };
        } else {
            video.facingMode = 'environment';
        }
        this.camera = await navigator.mediaDevices.getUserMedia({ video, audio });
        this.deviceId = this.cameraTrack().getSettings().deviceId;
        this.stream = this.turnedStream();
        this.onStream?.(false);
        return this.stream;
    }

    cameraTrack() {
        return this.camera && this.camera.getVideoTracks()[0];
    }

    /**
     * The stream to send: the camera, turned like the PC wants, if this
     * browser can. Each frame is drawn turned and goes on as a new frame.
     */
    turnedStream() {
        if (this.turnTrack) this.turnTrack.stop();
        this.turnTrack = null;
        const { rotation, mirrored } = this.turn;
        if ((!rotation && !mirrored) || !PhoneCamera.canTurn()) {
            this.turned = PhoneCamera.NO_TURN;
            return this.camera;
        }
        const processor = new MediaStreamTrackProcessor({ track: this.cameraTrack() });
        const generator = new MediaStreamTrackGenerator({ kind: 'video' });
        const canvas = new OffscreenCanvas(1, 1);
        const ctx = canvas.getContext('2d');
        const turned = rotation % 180 !== 0;
        processor.readable.pipeThrough(new TransformStream({
            transform(frame, controller) {
                const timestamp = frame.timestamp;
                try {
                    const w = frame.displayWidth;
                    const h = frame.displayHeight;
                    const width = turned ? h : w;
                    const height = turned ? w : h;
                    if (canvas.width !== width || canvas.height !== height) {
                        canvas.width = width;
                        canvas.height = height;
                    }
                    ctx.setTransform(1, 0, 0, 1, width / 2, height / 2);
                    ctx.rotate((rotation * Math.PI) / 180);
                    if (mirrored) ctx.scale(-1, 1);
                    ctx.drawImage(frame, -w / 2, -h / 2, w, h);
                } finally {
                    frame.close();
                }
                controller.enqueue(new VideoFrame(canvas, { timestamp }));
            }
        })).pipeTo(generator.writable).catch(() => {}); // ends when the camera stops
        this.turnTrack = generator;
        this.turned = { rotation, mirrored };
        return new MediaStream([generator, ...this.camera.getAudioTracks()]);
    }

    /**
     * The PC wants the picture turned like this. Turn it here, and send the
     * new video track in the running call: no new call needed.
     */
    async setTurn(turn) {
        if (turn.rotation === this.turn.rotation && turn.mirrored === this.turn.mirrored) return;
        this.turn = turn;
        if (!this.camera) return;
        this.stream = this.turnedStream();
        this.onStream?.(true);
        await this.replaceVideo();
        this.onSettings(this.settings);
    }

    /** Send the video track of `stream` in the running call, and tell the PC how it is turned. */
    async replaceVideo() {
        const pc = this.call && this.call.peerConnection;
        const sender = pc && pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) await sender.replaceTrack(this.stream.getVideoTracks()[0]);
        this.sendTurned();
    }

    /**
     * Settings changed on the phone: use them, and tell the PC (it shows and
     * keeps them). The last change wins, on either side.
     */
    async applyLocal({ height, frameRate, rotation, mirrored, codec, audio }) {
        // First tell the PC: a new codec or sound calls again, that closes the connection
        const conn = this.control;
        const message = { type: 'phoneSettings', height, frameRate, rotation, mirrored, codec };
        if (conn && conn.open) conn.send(message);
        this.onLocal?.(message);
        if (audio !== this.settings.audio) await this.applySettings({ ...this.settings, audio });
        await this.setVideo({ height, frameRate });
        await this.setTurn({ rotation, mirrored });
        this.setCodec(codec);
    }

    /** The video codec in the call, e.g. "H.264", from the WebRTC numbers; '' while not known. */
    async usedCodec() {
        const pc = this.call && this.call.peerConnection;
        if (!pc) return '';
        const stats = await pc.getStats();
        let codec = '';
        let chip; // true: the video chip encodes; false: the processor; undefined: not known
        stats.forEach(report => {
            // Older browsers call "kind" "mediaType"
            const video = (report.kind || report.mediaType) === 'video';
            if (report.type === 'outbound-rtp' && video && stats.get(report.codecId)) {
                codec = stats.get(report.codecId).mimeType;
                chip = report.powerEfficientEncoder;
            }
        });
        if (!codec) {
            // No codec in the numbers: the first codec of the video sender
            const sender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
            const codecs = (sender && sender.getParameters().codecs) || [];
            codec = codecs.length ? codecs[0].mimeType : '';
        }
        if (!codec) return '';
        const name = VideoRecorder.codecName(codec);
        const notes = [chip === true ? 'video chip' : chip === false ? 'processor' : '', this.codecReason(pc, name)].filter(Boolean);
        return notes.length ? `${name} (${notes.join('; ')})` : name;
    }

    /**
     * Why the call does not use the chosen codec: this phone did not offer
     * it, the PC left it out of its answer (it cannot decode it), or both
     * have it: then the phone's encoder failed, and the browser switched to
     * another codec by itself. '' if the call uses it.
     */
    codecReason(pc, used) {
        const want = PhoneCamera.CODECS[this.settings.codec] || 'H264';
        const name = VideoRecorder.codecName(`video/${want}`);
        if (used === name) return '';
        const has = (description) => new RegExp(`a=rtpmap:\\d+ ${want}/`, 'i').test((description && description.sdp) || '');
        if (!has(pc.localDescription)) return `this phone cannot send ${name}`;
        if (!has(pc.remoteDescription)) return `the PC cannot take ${name}`;
        // An old browser is the usual cause, e.g. after a reset of the phone
        const old = PhoneCamera.oldChrome();
        if (old) return `the ${name} encoder of this phone failed; Chrome ${old} is old: update it in the Play Store`;
        return `the ${name} encoder of this phone failed; an update of the browser may help`;
    }

    /** Tell the PC what this phone turns: it turns the rest. */
    sendTurned() {
        const conn = this.control;
        if (conn && conn.open) conn.send({ type: 'turned', ...this.turned });
    }

    /** All cameras, e.g. front, back and wide angle. */
    async listCameras() {
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices.filter(d => d.kind === 'videoinput');
    }

    async start() {
        this.badSince = null;
        clearInterval(this.healTimer);
        this.healTimer = setInterval(() => this._checkLink(), PhoneCamera.HEAL_MS / 3);
        if (!this.offlineLink) {
            try {
                await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
            } catch (error) {
                this.onStatus('Could not load PeerJS. Check the internet connection.');
                this.onServer(false);
                return;
            }
        }
        this._openPeer();
    }

    /**
     * Send over this link (offline pairing won), or over PeerJS again (null:
     * the link is gone). While streaming: a new call at once.
     */
    useOffline(link) {
        this.offlineLink = link;
        clearTimeout(this.serverTimer);
        if (this.stream) this._newPeer();
    }

    /**
     * Self-healing: no working link for 15 s (not connected, or no video
     * goes out): start sending again, with a new peer and a new call.
     */
    async _checkLink() {
        if (!this.stream) return;
        if (await this._linkOk()) {
            this.badSince = null;
        } else if (this.badSince === null) {
            this.badSince = Date.now();
        } else if (Date.now() - this.badSince >= PhoneCamera.HEAL_MS) {
            this.badSince = null;
            this._restart();
        }
    }

    async _linkOk() {
        const { peer, call } = this;
        if (!peer || peer.disconnected || peer.destroyed || !call || this.linkedCall !== call) return false;
        const bytes = await PhoneCamera.videoBytes(call.peerConnection, 'outbound-rtp').catch(() => null);
        if (bytes === null || this.call !== call) return true; // not known: trust the connection
        const last = this.lastBytes;
        this.lastBytes = { call, bytes };
        return !last || last.call !== call || bytes > last.bytes;
    }

    /** Start sending again from scratch: new peer, new call. The camera stays. */
    _restart() {
        console.warn('PhoneSender: no working link for 15 s, starting again');
        this.onStatus('Connection lost. Starting again...');
        this._newPeer();
    }

    /** A new peer and a new call. */
    _newPeer() {
        clearTimeout(this.callTimer);
        clearTimeout(this.peerTimer);
        this._dropCall();
        const peer = this.peer;
        this.peer = null; // first, so its events are ignored
        if (peer) peer.destroy();
        this._openPeer();
    }

    /** Go to the next camera, then call again. Returns which camera is used. */
    async switchCamera() {
        const cameras = await this.listCameras();
        const index = (cameras.findIndex(c => c.deviceId === this.deviceId) + 1) % cameras.length;
        await this.getStream(cameras[index].deviceId);
        this._callLater(0);
        return { number: index + 1, count: cameras.length, label: cameras[index].label };
    }

    /** Use new settings. While streaming, reopen the camera and call again. */
    async applySettings(settings) {
        this.settings = { ...this.settings, ...settings };
        if (!this.stream) return;
        await this.getStream(this.deviceId);
        this._callLater(0);
    }

    /** What the camera really delivers, e.g. "1920×1080 @ 30 fps". */
    videoInfo() {
        const { width, height, frameRate } = this.cameraTrack().getSettings();
        if (!width || !height) return '';
        return `${width}×${height}` + (frameRate ? ` @ ${Math.round(frameRate)} fps` : '');
    }

    /**
     * Stop streaming and release the camera. First tell the PC that this
     * is on purpose: it then stops recording. Hang up a moment later, so
     * the message gets there.
     */
    stop() {
        clearTimeout(this.callTimer);
        clearTimeout(this.peerTimer);
        clearTimeout(this.serverTimer);
        clearInterval(this.healTimer);
        this.onLinked(null);
        const { call, control, peer } = this;
        this.call = null; // first, so their events are ignored
        this.control = null;
        this.peer = null;
        const hangUp = () => {
            if (call) call.close();
            if (control) control.close();
            if (peer) peer.destroy();
        };
        if (control && control.open) {
            control.send({ type: 'stopped' });
            setTimeout(hangUp, PhoneSender.HANG_UP_MS);
        } else {
            hangUp();
        }
        this._stopTracks();
        this.stream = null;
        this.camera = null;
    }

    _stopTracks() {
        if (this.camera) this.camera.getTracks().forEach(t => t.stop());
        if (this.turnTrack) this.turnTrack.stop();
        this.turnTrack = null;
    }

    _openPeer() {
        const offline = Boolean(this.offlineLink);
        if (!offline && !window.Peer) {
            // PeerJS never loaded (no internet), and no offline link yet
            this.onStatus('Could not load PeerJS. Check the internet connection.');
            this.onServer(false);
            return;
        }
        const peer = offline ? new OfflinePeer(this.offlineLink) : new window.Peer();
        this.peer = peer;
        this.onStatus(offline ? 'Calling the PC...' : 'Connecting to handshake server...');
        clearTimeout(this.serverTimer);
        // No answer from the server for a while: it cannot be reached
        if (!offline) this.serverTimer = setTimeout(() => this.onServer(false), PhoneCamera.SERVER_MS);

        peer.on('open', () => {
            clearTimeout(this.serverTimer);
            if (!offline) this.onServer(true);
            this._call();
        });
        peer.on('disconnected', () => {
            if (peer === this.peer) peer.reconnect();
        });
        peer.on('error', (error) => {
            console.warn('PhoneSender error:', error.type, error);
            if (peer !== this.peer) return;
            if (error.type !== 'peer-unavailable') this.onServer(false);
            if (error.type === 'peer-unavailable') {
                // The PC is not listening yet.
                this.onStatus('Waiting for the PC...');
                this._callLater(PhoneCamera.RETRY_MS);
                return;
            }
            this.onStatus('Connection error. Retrying...');
            this._dropCall();
            clearTimeout(this.callTimer);
            this.peer = null;
            peer.destroy();
            this.peerTimer = setTimeout(() => this._openPeer(), PhoneCamera.RETRY_MS);
        });
    }

    _call() {
        // No peer while it reconnects. "open" will call again.
        if (!this.peer) return;
        this._dropCall();

        const call = this.peer.call(this.targetId, this.stream, { sdpTransform: PhoneCamera.senderTransform(this.settings.codec) });
        this.call = call;
        // Keep the error on screen while it tries again
        this.onStatus(this.networkError ? PhoneCamera.PHONE_NETWORK_ERROR : 'Calling the PC...');

        let linked = false;
        const lost = () => {
            if (this.call !== call) return;
            if (linked) this.onLinked(null);
            this.onStatus(this.networkError ? PhoneCamera.PHONE_NETWORK_ERROR : 'Connection lost. Retrying...');
            this._callLater(PhoneCamera.RETRY_MS);
        };

        call.on('close', lost);
        call.on('error', lost);
        call.on('iceStateChanged', (state) => {
            if (state === 'connected' || state === 'completed') {
                linked = true;
                this.linkedCall = call;
                this.networkError = false;
                this._onConnected(call);
            } else if (state === 'failed' || state === 'closed' || state === 'disconnected') {
                // No path to the PC at all, not a drop
                if (state === 'failed' && !linked && this.call === call) this.networkError = true;
                lost();
            }
        });
    }

    _dropCall() {
        const { call, control } = this;
        this.call = null; // first, so the close event is ignored
        this.control = null;
        if (call) call.close();
        if (control) control.close();
    }

    _callLater(delayMs) {
        this._dropCall();
        clearTimeout(this.callTimer);
        this.callTimer = setTimeout(() => this._call(), delayMs);
    }

    async _onConnected(call) {
        this.onStatus('Streaming');
        this.onLinked(call);
        this._raiseBitrate(call);
        this._openControl();
        const address = await this._remoteAddress(call);
        if (this.call === call) this.onStatus(`Streaming to ${address || 'the PC'}`);
    }

    /**
     * IP address of the PC, from the WebRTC stats.
     * Browsers may hide local IPs behind "xxxx.local" names. Then it returns ''.
     */
    async _remoteAddress(call) {
        const pc = call.peerConnection;
        if (!pc) return '';
        const stats = await pc.getStats();
        let pair = null;
        stats.forEach(report => {
            if (report.type === 'candidate-pair' && report.nominated && report.state === 'succeeded') pair = report;
        });
        const remote = pair && stats.get(pair.remoteCandidateId);
        const address = remote ? (remote.address || remote.ip || '') : '';
        return address.endsWith('.local') ? '' : address;
    }

    /** Data connection to the PC, for its settings (see PhoneReceiver). */
    _openControl() {
        if (!this.peer || this.control) return;
        const conn = this.peer.connect(this.targetId);
        this.control = conn;
        conn.on('data', (message) => this._onControl(message));
        conn.on('open', () => {
            conn.send({ type: 'capabilities', ...this.capabilities() });
            conn.send({ type: 'turned', ...this.turned });
        });
        conn.on('close', () => { if (this.control === conn) this.control = null; });
    }

    /**
     * The largest size (short side, like "1080" in 1080p) and frame rate
     * the camera in use can do. null where the browser does not tell.
     */
    capabilities() {
        const track = this.cameraTrack();
        const caps = (track && track.getCapabilities && track.getCapabilities()) || {};
        const max = (range) => (range && range.max > 0 ? range.max : null);
        const width = max(caps.width);
        const height = max(caps.height);
        return {
            height: width && height ? Math.min(width, height) : height,
            frameRate: max(caps.frameRate) && Math.round(max(caps.frameRate))
        };
    }

    /**
     * The PC asks for something:
     * - settings: what to send;
     * - restart: open the camera again and call again (like a new page);
     * - videos: the copies kept on this phone (PhoneStore), with the phone's time;
     * - piece: `size` bytes of a copy from `offset`.
     */
    _onControl(message) {
        if (!message) return;
        if (message.type === 'restart') {
            this.restartAll();
            return;
        }
        if (message.type === 'videos' || message.type === 'piece') return this._answerStore(message);
        if (message.type !== 'settings') return;
        const video = {};
        if (message.height > 0) video.height = message.height;
        if (message.frameRate > 0) video.frameRate = message.frameRate;
        this.setVideo(video);
        this.setTurn({ rotation: message.rotation || 0, mirrored: Boolean(message.mirrored) });
        this.setCodec(message.codec || 'auto');
    }

    async _answerStore(message) {
        const reply = (data) => { if (this.control && this.control.open) this.control.send({ type: message.type, req: message.req, ...data }); };
        if (!this.store) {
            reply({ error: 'This phone keeps no copies.' });
            return;
        }
        try {
            if (message.type === 'videos') {
                reply({ now: Date.now(), videos: await this.store.list() });
                return;
            }
            const file = await this.store.file(message.id);
            if (!file) throw new Error('This video is not on the phone any more.');
            const end = Math.min(file.size, message.offset + message.size);
            reply({ size: file.size, offset: message.offset, data: await file.slice(message.offset, end).arrayBuffer() });
        } catch (error) {
            reply({ error: error.message });
        }
    }

    /** Open the camera again and start sending again from scratch, as a reload of the page would. */
    async restartAll() {
        if (!this.stream) return;
        this.onStatus('Starting again...');
        try {
            await this.getStream(this.deviceId);
        } catch (error) {
            this.onStatus(`No camera access: ${error.message}`);
            return;
        }
        this.onRestart(this.stream);
        this._restart();
    }

    /** Another codec: it is chosen when the call starts, so call again. */
    setCodec(codec) {
        if (codec === this.settings.codec) return;
        this.settings = { ...this.settings, codec };
        this.onSettings(this.settings);
        if (this.stream) this._callLater(0);
    }

    /**
     * Send this size and frame rate, e.g. { height: 720, frameRate: 30 }.
     * The running camera changes at once, without a new call.
     */
    async setVideo(video) {
        const settings = { ...this.settings, ...video };
        if (settings.height === this.settings.height && settings.frameRate === this.settings.frameRate) return;
        this.settings = settings;
        const { height, frameRate } = settings;
        const track = this.cameraTrack();
        if (track) {
            try {
                await track.applyConstraints({
                    width: { ideal: Math.round(height * 16 / 9) },
                    height: { ideal: height },
                    frameRate: { ideal: frameRate }
                });
            } catch (error) {
                console.warn('Could not change resolution or frame rate:', error);
            }
        }
        this.onSettings(this.settings);
    }

    /** Browsers cap WebRTC video at a low bitrate. Allow more on local Wi-Fi. */
    async _raiseBitrate(call) {
        const pc = call.peerConnection;
        if (!pc) return;
        for (const sender of pc.getSenders()) {
            if (!sender.track || sender.track.kind !== 'video') continue;
            const params = sender.getParameters();
            if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
            params.encodings[0].maxBitrate = PhoneCamera.MAX_BITRATE;
            try {
                await sender.setParameters(params);
            } catch (error) {
                console.warn('Could not raise bitrate:', error);
            }
        }
    }
}

/**
 * PhoneSenderPage - the page the phone sees after scanning the QR code.
 */
class PhoneSenderPage {
    /**
     * Settings → "Reload app": load the page again. Tests replace it: a real
     * reload would throw away the coverage measured in the page.
     */
    /* c8 ignore next 3 */
    static reload() {
        location.reload();
    }

    static SETTINGS_KEY = 'sportsDashcam_phoneSettings';
    static LANDSCAPE_KEY = 'sportsDashcam_phoneLandscape';

    constructor(targetId) {
        this.preview = document.getElementById('phoneSenderPreview');
        this.status = document.getElementById('phoneSenderStatus');
        this.cameraInfo = document.getElementById('phoneSenderCamera');
        this.startBtn = document.getElementById('phoneSenderStart');
        this.hint = document.getElementById('phoneSenderHint');
        this.switchBtn = document.getElementById('phoneSenderSwitch');
        this.stopBtn = document.getElementById('phoneSenderStop');
        this.wakeLock = null;
        this.cameraLabel = '';
        this.codec = '';

        // Keep the top bar. Hide the dashboard.
        document.body.classList.add('sender-mode');
        // The page as high as the visible screen, also where 100dvh counts the address bar
        const fit = () => document.documentElement.style.setProperty('--app-height', `${window.innerHeight}px`);
        fit();
        window.addEventListener('resize', fit);
        document.getElementById('phoneSender').classList.remove('hidden');

        this.sender = new PhoneSender(targetId, {
            onStatus: (text) => this.setStatus(text),
            onSettings: (settings) => this.onRemoteSettings(settings),
            onRestart: (stream) => {
                this.preview.srcObject = stream;
                this.keepCopy();
            }
        });
        this.sender.settings = { ...this.sender.settings, ...this.loadSettings() };
        // Pairing without internet: the tablet's offer is in the link (js/phone-offline.js)
        this.offer = OfflineLink.offerIn(location.hash);
        this.offline = null; // OfflineLink
        this.offlineCode = ''; // the answer, for the QR code
        this.sender.onServer = (ok) => { if (!ok && !this.autoShown) this.showOfflineCode(true); };
        this.sender.onLinked = (call) => {
            this.paired = Boolean(call);
            // PeerJS won: the offline pairing is not needed
            if (call && !(call instanceof OfflineCall)) this.closeOffline();
            this.updateOffline();
        };
        document.getElementById('phoneOfflineShow').addEventListener('click', () => this.showOfflineCode());
        document.getElementById('phoneReload').addEventListener('click', () => PhoneSenderPage.reload());
        document.getElementById('phoneOfflineHide').addEventListener('click', () => this.offlineBox(false));
        // A tap on the code: as big as the screen; X closes it
        document.getElementById('phoneOfflineQr').addEventListener('click', () => PhoneCamera.bigQr(document.getElementById('phoneOfflineQr')));
        window.addEventListener('hashchange', () => {
            // A new QR code of the tablet scanned
            this.closeOffline();
            this.offer = OfflineLink.offerIn(location.hash);
            this.autoShown = false;
            this.updateOffline();
        });
        this.updateOffline();
        // A copy of the video on this phone (off by default)
        this.store = new PhoneStore();
        this.sender.store = this.store;
        this.share = new PhoneShare(this.sender); // more tablets
        document.getElementById('phoneStoreClear').addEventListener('click', async () => {
            await this.store.clear();
            this.showStore();
            if (document.getElementById('phoneVideosDialog').classList.contains('active')) this.showVideos();
        });
        document.getElementById('phoneShowVideos').addEventListener('click', () => this.showVideos());
        document.getElementById('closePhoneVideos').addEventListener('click', () => this.hideVideos());
        document.getElementById('phonePlayerClose').addEventListener('click', () => PhoneSenderPage.closePlayer());
        this.startBtn.addEventListener('click', () => this.start());
        // The phone turned (or the size changed): show the new size
        this.preview.addEventListener('resize', () => this.updateCameraInfo());
        this.switchBtn.addEventListener('click', () => this.switchCamera());
        this.stopBtn.addEventListener('click', () => this.stop());

        // Top bar: black screen (saves battery) and fullscreen
        this.blackScreen = document.getElementById('blackScreen');
        this.fullscreenBtn = document.getElementById('fullscreenBtn');
        document.getElementById('blackScreenBtn').addEventListener('click', () => this.black(true));
        document.getElementById('blackScreenEnd').addEventListener('click', () => this.black(false));
        // A stream that comes while it is black starts by itself (autoplay): pause it too
        this.preview.addEventListener('play', () => { if (this.blackScreen.classList.contains('active')) this.preview.pause(); });
        this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
        document.addEventListener('fullscreenchange', () => this.updateFullscreenButton());

        // Top bar: landscape (the camera sends a wide picture: nothing to turn)
        this.landscapeBtn = document.getElementById('landscapeBtn');
        this.landscapeBtn.addEventListener('click', () => this.toggleLandscape());
        this.landscape = false;

        // Top bar: settings (resolution, frame rate, audio)
        this.settingsDialog = document.getElementById('phoneSettingsDialog');
        document.getElementById('settingsBtn').addEventListener('click', () => this.openSettings());
        for (const tab of this.settingsDialog.querySelectorAll('.phone-tab')) {
            tab.addEventListener('click', () => PhoneSenderPage.showTab(tab.dataset.tab));
        }
        document.getElementById('closePhoneSettings').addEventListener('click', () => this.cancelSettings());
        document.getElementById('cancelPhoneSettings').addEventListener('click', () => this.cancelSettings());
        document.getElementById('savePhoneSettings').addEventListener('click', () => this.saveSettings());
        // Each change is used at once: the preview shows it, the PC gets it
        for (const id of ['phoneResolution', 'phoneFrameRate', 'phoneRotation', 'phoneCodec', 'phoneMirrored', 'phoneAudio', 'phoneKeepCopy']) {
            document.getElementById(id).addEventListener('change', () => this.applyDialog());
        }
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.sender.stream) this.keepScreenOn();
        });
    }

    setStatus(text) {
        this.status.textContent = text;
        this.refreshCodec();
    }

    /** "No internet connection? ... Show": only with an offer of the PC, and while not paired. */
    updateOffline() {
        const linked = Boolean(this.offline && this.offline.open);
        document.getElementById('phoneOfflineRow').classList.toggle('hidden', !this.offer || linked || Boolean(this.paired));
    }

    offlineBox(on) {
        document.getElementById('phoneOfflineBox').classList.toggle('hidden', !on);
        if (!on) PhoneCamera.bigQr(null);
    }

    /**
     * Show the phone's answer as a QR code, for "Scan" on the tablet. `auto`:
     * the PeerJS server cannot be reached (shown once by itself).
     */
    async showOfflineCode(auto = false) {
        if (auto) this.autoShown = true;
        if (!this.offer) return;
        if (!this.offline) {
            const link = new OfflineLink();
            this.offline = link;
            link.on('open', () => {
                this.offlineBox(false);
                this.updateOffline();
                this.sender.useOffline(link);
                this.setStatus(this.sender.stream ? 'Linked without internet. Calling the PC...' : 'Linked without internet. Tap Start.');
            });
            link.on('close', () => {
                if (this.offline !== link) return;
                this.offline = null;
                this.offlineCode = '';
                if (this.sender.offlineLink === link) {
                    // The tablet makes a new code: this one is used up
                    this.offer = '';
                    this.sender.useOffline(null);
                    this.setStatus('The link to the PC is lost. Scan its QR code again.');
                }
                this.offlineBox(false);
                this.updateOffline();
            });
            try {
                this.offlineCode = await link.answer(this.offer);
            } catch (error) {
                this.closeOffline();
                this.setStatus('The QR code of the PC cannot be read. Scan it again.');
                return;
            }
        }
        if (!this.offlineCode || this.offline.open) return;
        this.offlineBox(true);
        const container = document.getElementById('phoneOfflineQr');
        try {
            container.innerHTML = await PhoneCamera.qrSvg(this.offlineCode);
        } catch (error) {
            container.textContent = 'Could not make the QR code.';
        }
    }

    /** End the offline pairing, e.g. PeerJS won. */
    closeOffline() {
        const link = this.offline;
        this.offline = null;
        this.offlineCode = '';
        this.offlineBox(false);
        if (link) link.close();
        this.updateOffline();
    }

    /** The codec is known once the call runs; it changes with a new call. */
    async refreshCodec() {
        this.codec = await this.sender.usedCodec();
        this.updateCameraInfo();
        if (this.settingsDialog.classList.contains('active')) this.showSent();
    }

    showRunning(running) {
        this.hint.classList.toggle('hidden', running);
        this.startBtn.classList.toggle('hidden', running);
        this.switchBtn.classList.toggle('hidden', !running);
        this.stopBtn.classList.toggle('hidden', !running);
    }

    /**
     * Black screen on or off. On: all black to save battery, only a dim Show
     * button is left. The preview pauses (nothing to draw); the stream to the PC goes on.
     */
    black(on) {
        this.blackScreen.classList.toggle('active', on);
        if (on) this.preview.pause();
        else if (this.preview.srcObject) this.preview.play().catch(() => {});
    }

    /**
     * Camera name, real size and codec, e.g. "camera2 2, facing back · 1920×1080 @ 30 fps · H.264".
     * The size of the shown picture: it changes when the phone turns.
     */
    updateCameraInfo() {
        const running = Boolean(this.sender.stream);
        const settings = running ? this.sender.cameraTrack().getSettings() : {};
        const { videoWidth, videoHeight } = this.preview;
        const size = videoWidth ? `${videoWidth}×${videoHeight}` : settings.width ? `${settings.width}×${settings.height}` : '';
        const video = size && settings.frameRate ? `${size} @ ${Math.round(settings.frameRate)} fps` : size;
        // The codec in use; before the call runs: the one it will use
        const codec = `Codec: ${(running && this.codec) || PhoneCamera.expectedCodec(this.sender.settings.codec)}`;
        this.cameraInfo.textContent = [this.cameraLabel, video, codec].filter(Boolean).join(' · ');
    }

    /** The PC changed resolution, frame rate or turn: keep it, show the new size and picture. */
    onRemoteSettings(settings) {
        this.storeSettings(settings);
        if (this.sender.stream && this.preview.srcObject !== this.sender.stream) this.preview.srcObject = this.sender.stream;
        this.updateCameraInfo();
        this.keepCopy();
    }

    /**
     * "Keep a copy on this phone": record what is sent. A new stream (other
     * camera, turned, opened again): a new copy. Off, or stopped: no copy.
     */
    async keepCopy() {
        const stream = this.sender.stream;
        if (!stream || !this.sender.settings.keepCopy) {
            this.copyOf = null;
            await this.store.stop();
            return;
        }
        if (this.store.recording && this.copyOf === stream) return;
        this.copyOf = stream;
        await this.store.start(stream, this.cameraLabel || 'Phone camera');
    }

    /** How many copies are on the phone, and their size. */
    async showStore() {
        const { count, bytes } = await this.store.usage().catch(() => ({ count: 0, bytes: 0 }));
        const codec = PhoneStore.codecName(PhoneStore.mimeType(Boolean(this.sender.settings.audio)));
        const copies = count ? `${count} cop${count === 1 ? 'y' : 'ies'} on this phone, ${Utils.formatBytes(bytes)}` : 'No copies on this phone';
        document.getElementById('phoneStoreInfo').textContent = `${copies} · Recorded as ${codec}`;
        document.getElementById('phoneStoreClear').disabled = !count;
    }

    storeSettings(settings) {
        try {
            localStorage.setItem(PhoneSenderPage.SETTINGS_KEY, JSON.stringify(settings));
        } catch (error) {
            console.warn('Could not save settings:', error);
        }
    }

    loadSettings() {
        try {
            return JSON.parse(localStorage.getItem(PhoneSenderPage.SETTINGS_KEY)) || {};
        } catch (error) {
            return {};
        }
    }

    openSettings() {
        const { settings, turn } = this.sender;
        const field = (id) => document.getElementById(id);
        field('phoneResolution').value = String(settings.height);
        field('phoneFrameRate').value = String(settings.frameRate);
        field('phoneRotation').value = String(turn.rotation);
        field('phoneMirrored').checked = turn.mirrored;
        field('phoneCodec').value = settings.codec || 'auto';
        field('phoneAudio').checked = settings.audio;
        field('phoneKeepCopy').checked = Boolean(settings.keepCopy);
        this.showStore();
        this.atOpen = this.dialogValues(); // Cancel goes back to these
        this.showSent();
        PhoneSenderPage.showTab('phoneGeneralTab');
        this.settingsDialog.classList.add('active');
    }

    /** Show one tab of the phone settings (its id), hide the others. */
    static showTab(id) {
        for (const tab of document.querySelectorAll('#phoneSettingsDialog .phone-tab')) {
            tab.classList.toggle('active', tab.dataset.tab === id);
            document.getElementById(tab.dataset.tab).classList.toggle('hidden', tab.dataset.tab !== id);
        }
    }

    dialogValues() {
        const field = (id) => document.getElementById(id);
        return {
            height: Number(field('phoneResolution').value),
            frameRate: Number(field('phoneFrameRate').value),
            rotation: Number(field('phoneRotation').value),
            mirrored: field('phoneMirrored').checked,
            codec: field('phoneCodec').value,
            audio: field('phoneAudio').checked,
            keepCopy: field('phoneKeepCopy').checked
        };
    }

    /** Use the values of the dialog now, and show the new picture. */
    async applyDialog(values = this.dialogValues()) {
        const { keepCopy, ...video } = values;
        try {
            await this.sender.applyLocal(video);
        } catch (error) {
            this.setStatus(`Could not apply settings: ${error.message}`);
            return;
        }
        this.sender.settings = { ...this.sender.settings, keepCopy: Boolean(keepCopy) };
        this.storeSettings(this.sender.settings);
        if (this.sender.stream) this.preview.srcObject = this.sender.stream;
        await this.keepCopy();
        this.showStore();
        this.updateCameraInfo();
        if (this.settingsDialog.classList.contains('active')) this.showSent();
    }

    /** Cancel: back to the values from when the dialog opened. */
    async cancelSettings() {
        const changed = JSON.stringify(this.dialogValues()) !== JSON.stringify(this.atOpen);
        this.closeSettings();
        if (changed) await this.applyDialog(this.atOpen);
    }

    /** The small preview: the picture as it is sent (turned, its shape), and its numbers. */
    showSent() {
        const preview = document.getElementById('phoneSettingsPreview');
        const info = document.getElementById('phoneSendsInfo');
        preview.srcObject = this.sender.stream;
        const update = () => {
            const camera = this.sender.cameraTrack();
            const frameRate = camera && camera.getSettings().frameRate;
            info.textContent = [
                preview.videoWidth ? `${preview.videoWidth}×${preview.videoHeight}` : '',
                frameRate ? `${Math.round(frameRate)} fps` : '',
                this.codec
            ].filter(Boolean).join(' · ') || 'Not sending yet';
        };
        preview.onloadedmetadata = update;
        preview.onresize = update;
        update();
    }

    closeSettings() {
        this.settingsDialog.classList.remove('active');
        document.getElementById('phoneSettingsPreview').srcObject = null;
        this.hideVideos();
    }

    /** A dialog with the copies on this phone, newest first: thumbnail, name, length, size, buttons. */
    async showVideos() {
        const list = document.getElementById('phoneVideoList');
        this.hideVideos();
        document.getElementById('phoneVideosDialog').classList.add('active');
        const videos = await this.store.list().catch(() => []);
        if (!videos.length) {
            list.textContent = 'No copies on this phone';
            return;
        }
        const rows = await Promise.all(videos.map(video => this.videoRow(video)));
        list.replaceChildren(...rows.filter(Boolean));
    }

    /** Close the list and free its files. */
    hideVideos() {
        document.getElementById('phoneVideosDialog').classList.remove('active');
        document.getElementById('phoneVideoList').replaceChildren();
        document.getElementById('phoneVideosStatus').textContent = '';
        for (const url of this.videoUrls || []) URL.revokeObjectURL(url);
        this.videoUrls = [];
    }

    /** One copy of the list. Null if it is gone. */
    async videoRow(video) {
        const blob = await this.store.file(video.id).catch(() => null);
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        this.videoUrls.push(url);
        const filename = PhoneSenderPage.videoFilename(video);
        const row = document.createElement('div');
        row.className = 'phone-video-row';
        row.innerHTML = `
            <button type="button" class="phone-video-open phone-video-thumb" aria-label="Play">
                <span class="material-icons">play_circle</span>
            </button>
            <button type="button" class="phone-video-open phone-video-info">
                <span class="phone-video-name"></span>
                <span class="phone-video-meta"></span>
            </button>
            <div class="phone-video-actions">
                <a class="icon-button phone-video-download" title="Download" aria-label="Download">
                    <span class="material-icons">download</span>
                </a>
                <button type="button" class="icon-button phone-video-share hidden" title="Share" aria-label="Share">
                    <span class="material-icons">share</span>
                </button>
                <button type="button" class="icon-button phone-video-delete" title="Delete" aria-label="Delete">
                    <span class="material-icons">delete</span>
                </button>
            </div>`;
        const start = new Date(video.start);
        const seconds = Math.round((video.end - video.start) / 1000);
        row.querySelector('.phone-video-name').textContent = video.name;
        row.querySelector('.phone-video-meta').textContent =
            `${Utils.formatDate(start)} ${Utils.formatTime(start)} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · ${Utils.formatBytes(video.size)}`;
        for (const open of row.querySelectorAll('.phone-video-open')) open.addEventListener('click', () => PhoneSenderPage.play(url));
        const remove = row.querySelector('.phone-video-delete');
        if (video.id === this.store.video?.id) remove.remove(); // still being recorded
        else remove.addEventListener('click', () => this.deleteVideo(video, row));
        const download = row.querySelector('.phone-video-download');
        download.href = url;
        download.download = filename;
        const file = new File([blob], filename, { type: PhoneSenderPage.shareType(video.type) });
        const share = row.querySelector('.phone-video-share');
        if (navigator.canShare?.({ files: [file] })) {
            share.classList.remove('hidden');
            share.addEventListener('click', () => PhoneSenderPage.share(file));
        }
        // The thumbnail comes later: it needs the video to load
        Utils.thumbnailFromVideoBlob(blob).then((image) => {
            if (image) row.querySelector('.phone-video-thumb').style.backgroundImage = `url("${image}")`;
        });
        return row;
    }

    /** Delete one copy, after asking. */
    async deleteVideo(video, row) {
        const when = `${Utils.formatDate(new Date(video.start))} ${Utils.formatTime(new Date(video.start))}`;
        if (!(await Modal.confirm(`Delete "${video.name}" from ${when}?`, { ok: 'Delete', danger: true }))) return;
        await this.store.remove(video.id);
        row.remove();
        const list = document.getElementById('phoneVideoList');
        if (!list.children.length) list.textContent = 'No copies on this phone';
        this.showStore();
    }

    /**
     * The type to share a copy as. Chrome on Android shares only some types;
     * its H.264 in WebM is "video/x-matroska", which it refuses. It is WebM.
     */
    static shareType(type) {
        return /mp4/.test(type) ? 'video/mp4' : 'video/webm';
    }

    /** A file name like "Phone camera 20261222-142233.webm". */
    static videoFilename(video) {
        const name = video.name.replace(/[\\/:*?"<>|]+/g, '-');
        return `${name} ${Utils.formatTimestamp(new Date(video.start))}.${/mp4/.test(video.type) ? 'mp4' : 'webm'}`;
    }

    /** Share a copy, e.g. to a messenger or the phone's files. Cancelled: nothing. */
    static async share(file) {
        try {
            await navigator.share({ files: [file], title: file.name });
        } catch (error) {
            if (error.name === 'AbortError') return;
            const hint = error.name === 'NotAllowedError' ? ' This phone does not share this video: use Download.' : '';
            document.getElementById('phoneVideosStatus').textContent = `Could not share: ${error.message}${hint}`;
        }
    }

    /** Play a copy over the whole page. */
    static play(url) {
        const video = document.getElementById('phonePlayerVideo');
        video.src = url;
        document.getElementById('phonePlayer').classList.remove('hidden');
        video.play().catch(() => {}); // no autoplay: the user taps play
    }

    static closePlayer() {
        const video = document.getElementById('phonePlayerVideo');
        video.pause();
        video.removeAttribute('src');
        video.load();
        document.getElementById('phonePlayer').classList.add('hidden');
    }

    /** Save: the values are in use already; keep them. */
    async saveSettings() {
        const values = this.dialogValues();
        this.closeSettings();
        await this.applyDialog(values);
    }

    async start() {
        // Landscape from the last visit: now, with the tap (and before the camera opens)
        if (this.storedLandscape()) await this.enterLandscape();
        try {
            this.preview.srcObject = await this.sender.getStream(this.sender.deviceId);
        } catch (error) {
            this.setStatus(`No camera access: ${error.message}`);
            return;
        }
        this.updateCameraInfo();
        this.showRunning(true);
        this.keepScreenOn();
        // The codec comes a moment after the call starts: look again now and then
        clearInterval(this.codecTimer);
        this.codecTimer = setInterval(() => this.refreshCodec(), 3000);
        this.keepCopy();
        await this.sender.start();
    }

    stop() {
        this.sender.stop();
        this.share.stop();
        this.keepCopy(); // no stream: the copy ends
        clearInterval(this.codecTimer);
        this.preview.srcObject = null;
        this.updateCameraInfo();
        this.showRunning(false);
        this.setStatus('Stopped. Tap Start to stream again.');
        if (this.wakeLock) this.wakeLock.release();
        this.wakeLock = null;
    }

    async switchCamera() {
        try {
            const camera = await this.sender.switchCamera();
            this.preview.srcObject = this.sender.stream;
            this.cameraLabel = `Camera ${camera.number} of ${camera.count}: ${camera.label || 'unnamed'}`;
            this.updateCameraInfo();
            this.keepCopy();
        } catch (error) {
            this.setStatus(`Could not switch camera: ${error.message}`);
        }
    }

    async toggleFullscreen() {
        try {
            if (document.fullscreenElement) {
                await document.exitFullscreen();
            } else {
                await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
            }
        } catch (error) {
            console.warn('Fullscreen failed:', error);
        }
    }

    updateFullscreenButton() {
        const on = Boolean(document.fullscreenElement);
        this.fullscreenBtn.querySelector('.material-icons').textContent = on ? 'fullscreen_exit' : 'fullscreen';
        this.fullscreenBtn.title = on ? 'Exit Fullscreen' : 'Toggle Fullscreen';
        // Leaving fullscreen ends the lock of the screen
        if (!on && this.landscape) this.setLandscape(false);
    }

    /**
     * Landscape: fullscreen, and the screen stays wide even when the phone
     * cannot turn by itself (auto-rotate off). The camera then sends a wide
     * picture: no turn needed on the PC, which saves a lot of work there.
     * Kept for the next visit; it starts again with Start (browsers allow
     * fullscreen only after a tap).
     */
    async toggleLandscape() {
        if (this.landscape) {
            screen.orientation.unlock?.();
            this.setLandscape(false);
            return;
        }
        await this.enterLandscape();
    }

    async enterLandscape() {
        try {
            if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
            await screen.orientation.lock('landscape');
            this.setLandscape(true);
        } catch (error) {
            this.setStatus('This browser cannot keep the screen wide. Turn the picture in the Camera Settings on the PC instead.');
        }
    }

    storedLandscape() {
        try {
            return localStorage.getItem(PhoneSenderPage.LANDSCAPE_KEY) === '1';
        } catch (error) {
            return false;
        }
    }

    setLandscape(on) {
        this.landscape = on;
        this.landscapeBtn.classList.toggle('active', on);
        this.landscapeBtn.title = on ? 'Landscape is on: tap to let the screen turn freely' : 'Landscape: fullscreen, and the screen stays wide';
        try {
            localStorage.setItem(PhoneSenderPage.LANDSCAPE_KEY, on ? '1' : '');
        } catch (error) {
            // Only a convenience
        }
    }

    /** The browser stops the camera when the screen turns off. */
    async keepScreenOn() {
        if (!('wakeLock' in navigator)) return;
        try {
            this.wakeLock = await navigator.wakeLock.request('screen');
        } catch (error) {
            console.warn('Wake lock failed:', error);
        }
    }
}
