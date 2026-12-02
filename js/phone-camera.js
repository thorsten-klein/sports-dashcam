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
    MAX_BITRATE: 8000000, // 8 Mbps, fine on local Wi-Fi
    NO_TURN: { rotation: 0, mirrored: false },

    /**
     * What is left to turn when `done` is done already: want = rest ∘ done.
     * A turn is "rotate by rotation, after mirroring" (like the CSS
     * rotate() scaleX(-1)). Mirroring flips the direction of a rotation.
     */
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

    /** Load a script once. Resolves when `globalName` exists. */
    loadScript(url, globalName) {
        if (window[globalName]) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = () => resolve();
            script.onerror = () => {
                script.remove();
                reject(new Error(`Could not load ${url}`));
            };
            document.head.appendChild(script);
        });
    },

    newPeerId() {
        const bytes = crypto.getRandomValues(new Uint8Array(8));
        return 'sdc-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    },

    /** Link for the phone. Uses the address of the current page. */
    senderUrl(peerId) {
        return `${location.origin}${location.pathname}?send=${encodeURIComponent(peerId)}`;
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
        const lines = sdp.split('\r\n');
        const mIndex = lines.findIndex(line => line.startsWith('m=video'));
        if (mIndex === -1) return sdp;

        const h264 = lines
            .map(line => line.match(/^a=rtpmap:(\d+) H264\/90000/i))
            .filter(Boolean)
            .map(match => match[1]);
        if (h264.length === 0) return sdp;

        const parts = lines[mIndex].split(' ');
        const others = parts.slice(3).filter(p => !h264.includes(p));
        lines[mIndex] = [...parts.slice(0, 3), ...h264, ...others].join(' ');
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
    constructor(peerId, { onStream, onEnd, onStatus, onCapabilities = () => {}, onTurned = () => {} }) {
        this.peerId = peerId;
        this.onStream = onStream;
        this.onEnd = onEnd;
        this.onStatus = onStatus;
        this.onCapabilities = onCapabilities; // the phone's camera can do this
        this.capabilities = null; // { height, frameRate }: the largest; null: not known
        this.onTurned = onTurned; // the phone turns its picture now like this
        this.turned = null; // { rotation, mirrored } the phone does; null: not known (it does nothing)
        this.lastStatus = '';
        this.peer = null;
        this.call = null;
        this.control = null; // data connection from the phone
        this.video = {}; // { height, frameRate } the phone shall send; unset: the phone's default
        this.stopped = false;
        this.retryTimer = null;
    }

    async start() {
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this._status('Could not load PeerJS. Check the internet connection.');
            return;
        }
        if (this.stopped) return;
        this._openPeer();
    }

    stop() {
        this.stopped = true;
        clearTimeout(this.retryTimer);
        const { call, peer, control } = this;
        this.call = null; // first, so the close event is ignored
        this.peer = null;
        this.control = null;
        if (call) call.close();
        if (control) control.close();
        if (peer) peer.destroy();
    }

    /** Size, frame rate and turn the phone shall send, e.g. { height: 720, frameRate: 30, rotation: 90, mirrored: false }. */
    setVideo({ height, frameRate, rotation = 0, mirrored = false }) {
        this.video = { height: height || null, frameRate: frameRate || null, rotation, mirrored };
        this._sendSettings();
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
            if (message && message.type === 'capabilities') {
                this.capabilities = { height: message.height || null, frameRate: message.frameRate || null };
                this.onCapabilities(this.capabilities);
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
        const { height, frameRate, rotation = 0, mirrored = false } = this.video;
        if (conn && conn.open && (height || frameRate || rotation || mirrored)) conn.send({ type: 'settings', height, frameRate, rotation, mirrored });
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
        if (old) old.close();

        const end = () => {
            if (this.call !== call) return;
            this.call = null;
            this.onEnd();
        };

        call.on('stream', (stream) => {
            if (this.call === call) this.onStream(stream);
        });
        call.on('close', end);
        call.on('error', end);
        call.on('iceStateChanged', (state) => {
            if (state === 'failed' || state === 'closed' || state === 'disconnected') end();
        });
        call.answer(undefined, { sdpTransform: PhoneCamera.preferH264 });
    }
}

/**
 * PhoneSender - phone side. Sends camera and microphone to the PC.
 * Calls again until the PC answers, and again when the link drops.
 */
class PhoneSender {
    constructor(targetId, { onStatus, onSettings = () => {} }) {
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
        this.camera = null; // the stream of the camera; `stream` is what is sent (maybe turned)
        this.turn = PhoneCamera.NO_TURN; // what the PC wants
        this.turned = PhoneCamera.NO_TURN; // what this phone does
        this.turnTrack = null; // the turned video track
    }

    static DEFAULT_SETTINGS = { height: 1080, frameRate: 30, audio: true };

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
                const timestamp = frame.timestamp;
                frame.close();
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
        const pc = this.call && this.call.peerConnection;
        const sender = pc && pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) await sender.replaceTrack(this.stream.getVideoTracks()[0]);
        this.sendTurned();
        this.onSettings(this.settings);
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
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this.onStatus('Could not load PeerJS. Check the internet connection.');
            return;
        }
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

    /** Stop streaming and release the camera. */
    stop() {
        clearTimeout(this.callTimer);
        clearTimeout(this.peerTimer);
        this._dropCall();
        const peer = this.peer;
        this.peer = null; // first, so its events are ignored
        if (peer) peer.destroy();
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
        const peer = new window.Peer();
        this.peer = peer;
        this.onStatus('Connecting to handshake server...');

        peer.on('open', () => this._call());
        peer.on('disconnected', () => {
            if (peer === this.peer) peer.reconnect();
        });
        peer.on('error', (error) => {
            console.warn('PhoneSender error:', error.type, error);
            if (peer !== this.peer) return;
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

        const call = this.peer.call(this.targetId, this.stream, { sdpTransform: PhoneCamera.preferH264 });
        this.call = call;
        this.onStatus('Calling the PC...');

        const lost = () => {
            if (this.call !== call) return;
            this.onStatus('Connection lost. Retrying...');
            this._callLater(PhoneCamera.RETRY_MS);
        };

        call.on('close', lost);
        call.on('error', lost);
        call.on('iceStateChanged', (state) => {
            if (state === 'connected' || state === 'completed') {
                this._onConnected(call);
            } else if (state === 'failed' || state === 'closed' || state === 'disconnected') {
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

    _onControl(message) {
        if (!message || message.type !== 'settings') return;
        const video = {};
        if (message.height > 0) video.height = message.height;
        if (message.frameRate > 0) video.frameRate = message.frameRate;
        this.setVideo(video);
        this.setTurn({ rotation: message.rotation || 0, mirrored: Boolean(message.mirrored) });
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

        // Keep the top bar. Hide the dashboard.
        document.body.classList.add('sender-mode');
        document.getElementById('phoneSender').classList.remove('hidden');

        this.sender = new PhoneSender(targetId, {
            onStatus: (text) => this.setStatus(text),
            onSettings: (settings) => this.onRemoteSettings(settings)
        });
        this.sender.settings = { ...this.sender.settings, ...this.loadSettings() };
        this.startBtn.addEventListener('click', () => this.start());
        this.switchBtn.addEventListener('click', () => this.switchCamera());
        this.stopBtn.addEventListener('click', () => this.stop());

        // Top bar: lock (blocks taps, e.g. in a pocket) and fullscreen
        this.lockOverlay = document.getElementById('lockScreenOverlay');
        this.fullscreenBtn = document.getElementById('fullscreenBtn');
        document.getElementById('lockScreenBtn').addEventListener('click', () => this.lock());
        document.getElementById('blackScreenBtn').addEventListener('click', () => this.lock(true));
        document.getElementById('unlockBtn').addEventListener('click', () => this.unlock());
        this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
        document.addEventListener('fullscreenchange', () => this.updateFullscreenButton());

        // Top bar: landscape (the camera sends a wide picture: nothing to turn)
        this.landscapeBtn = document.getElementById('landscapeBtn');
        this.landscapeBtn.addEventListener('click', () => this.toggleLandscape());
        this.landscape = false;

        // Top bar: settings (resolution, frame rate, audio)
        this.settingsDialog = document.getElementById('phoneSettingsDialog');
        document.getElementById('settingsBtn').addEventListener('click', () => this.openSettings());
        document.getElementById('closePhoneSettings').addEventListener('click', () => this.closeSettings());
        document.getElementById('cancelPhoneSettings').addEventListener('click', () => this.closeSettings());
        document.getElementById('savePhoneSettings').addEventListener('click', () => this.saveSettings());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.sender.stream) this.keepScreenOn();
        });
    }

    setStatus(text) {
        this.status.textContent = text;
    }

    showRunning(running) {
        this.hint.classList.toggle('hidden', running);
        this.startBtn.classList.toggle('hidden', running);
        this.switchBtn.classList.toggle('hidden', !running);
        this.stopBtn.classList.toggle('hidden', !running);
    }

    /**
     * Lock the screen (blocks taps, e.g. in a pocket). `black`: also all
     * black to save battery, only a dim "LOCKED" and Unlock are left. The preview
     * pauses then (nothing to draw); the stream to the PC goes on.
     */
    lock(black = false) {
        this.lockOverlay.classList.add('active');
        this.lockOverlay.classList.toggle('black', black);
        if (black) this.preview.pause();
    }

    unlock() {
        this.lockOverlay.classList.remove('active', 'black');
        if (this.preview.srcObject) this.preview.play().catch(() => {});
    }

    /** Camera name and real size, e.g. "camera2 2, facing back · 1920×1080 @ 30 fps". */
    updateCameraInfo() {
        const video = this.sender.stream ? this.sender.videoInfo() : '';
        this.cameraInfo.textContent = [this.cameraLabel, video].filter(Boolean).join(' · ');
    }

    /** The PC changed resolution, frame rate or turn: keep it, show the new size and picture. */
    onRemoteSettings(settings) {
        this.storeSettings(settings);
        if (this.sender.stream && this.preview.srcObject !== this.sender.stream) this.preview.srcObject = this.sender.stream;
        this.updateCameraInfo();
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
        document.getElementById('phoneAudio').checked = this.sender.settings.audio;
        this.settingsDialog.classList.add('active');
    }

    closeSettings() {
        this.settingsDialog.classList.remove('active');
    }

    async saveSettings() {
        // Resolution and frame rate come from the PC (its Camera Settings)
        const settings = { ...this.sender.settings, audio: document.getElementById('phoneAudio').checked };
        this.closeSettings();
        this.storeSettings(settings);
        try {
            await this.sender.applySettings(settings);
        } catch (error) {
            this.setStatus(`Could not apply settings: ${error.message}`);
            return;
        }
        if (this.sender.stream) this.preview.srcObject = this.sender.stream;
        this.updateCameraInfo();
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
        await this.sender.start();
    }

    stop() {
        this.sender.stop();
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
            screen.orientation.unlock();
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
