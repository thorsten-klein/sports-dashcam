/**
 * PhoneTap - records a phone camera as the phone encoded it.
 *
 * The phone already sends H.264 (or VP8 / VP9). A worker taps the frames
 * of the call (RTCRtpScriptTransform) and writes them into pieces. So
 * this device only decodes the video to show it: no second encoding.
 * See js/rtc-tap-worker.js and js/stream-mux.js.
 */
class PhoneTap {
    static worker = null;
    static taps = new Map(); // id -> PhoneTap

    /** Can this browser tap the frames of a call? */
    static supported() {
        return typeof RTCRtpScriptTransform !== 'undefined';
    }

    /** One worker for all calls; it starts when needed. */
    static getWorker() {
        if (!PhoneTap.worker) {
            PhoneTap.worker = new Worker('js/rtc-tap-worker.js');
            PhoneTap.worker.onmessage = ({ data }) => {
                const tap = PhoneTap.taps.get(data.id);
                if (tap) tap.onMessage(data);
            };
        }
        return PhoneTap.worker;
    }

    /** Tap all tracks the call receives. */
    constructor(pc) {
        this.pc = pc;
        this.id = Math.random().toString(36).slice(2, 10);
        this.onPiece = null;
        this.stopping = null;
        PhoneTap.taps.set(this.id, this);
        for (const receiver of pc.getReceivers()) this.add(receiver);
    }

    /** Tap one receiver. Chrome: only before its media flows (in the "track" event). */
    add(receiver) {
        if (!receiver.track || receiver.transform) return;
        receiver.transform = new RTCRtpScriptTransform(PhoneTap.getWorker(), { id: this.id, kind: receiver.track.kind });
    }

    hasAudio() {
        return this.pc.getReceivers().some(r => r.track && r.track.kind === 'audio');
    }

    /** The video codec of the call: 'H264', 'VP8' or 'VP9' (from the WebRTC numbers). */
    async codec() {
        const stats = await this.pc.getStats();
        let codec = null;
        stats.forEach(report => {
            if (report.type === 'inbound-rtp' && report.kind === 'video' && report.codecId) codec = stats.get(report.codecId);
        });
        return codec ? codec.mimeType.split('/')[1].toUpperCase() : 'H264';
    }

    /** Start writing pieces; `onPiece` gets each one. A key frame each `keyEvery` ms. */
    async start(size, onPiece, keyEvery = VideoRecorder.KEY_FRAME_EVERY) {
        this.onPiece = onPiece;
        const codec = await this.codec();
        PhoneTap.getWorker().postMessage({ type: 'start', id: this.id, codec, size, audio: this.hasAudio(), keyEvery });
        return codec;
    }

    /** Stop: the last piece comes, then this resolves. */
    stop() {
        this.stopping = new Promise(resolve => { this.resolveStop = resolve; });
        PhoneTap.getWorker().postMessage({ type: 'stop', id: this.id });
        return this.stopping;
    }

    close() {
        PhoneTap.getWorker().postMessage({ type: 'close', id: this.id });
        PhoneTap.taps.delete(this.id);
    }

    onMessage(message) {
        if (message.type === 'piece') {
            if (this.onPiece) this.onPiece(message);
        } else if (message.type === 'stopped') {
            this.onPiece = null;
            if (this.resolveStop) this.resolveStop();
        }
    }
}

/**
 * TapRecorder - a phone camera's recorder. With a tap and nothing to turn
 * here, it stores the phone's own frames (no encoding). Else (the PC must
 * turn the picture or draw the clock, or the browser cannot tap) it records
 * like VideoRecorder.
 */
class TapRecorder extends VideoRecorder {
    constructor(videoElement, cameraId, settings, cacheManager, sourceStream, tap) {
        super(videoElement, cameraId, settings, cacheManager, sourceStream);
        this.tap = tap;
        this.tapping = false;
    }

    /** Tapping is possible: a tap, and the picture needs no turn and no clock on this device. */
    get canTap() {
        return Boolean(this.tap) && !this.rotation && !this.mirrored && !this.clock;
    }

    get needsElement() {
        return this.canTap && !this.draws ? false : super.needsElement;
    }

    async _startRecording() {
        if (!this.canTap) return super._startRecording();
        this.tapping = true;
        this.tapHeaders = {};
        this.videoTrack = this.sourceStream.getVideoTracks()[0] || null;
        const take = `${this.cameraId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const size = { width: this.videoElement.videoWidth || 1280, height: this.videoElement.videoHeight || 720 };
        this.tapCodec = await this.tap.start(size, (out) => this._queue(() => this._storeTapped(take, out)), this.keyFrameEvery);
    }

    /** Store a piece from the tap, like the pieces of VideoRecorder. */
    async _storeTapped(take, { index, t0, mimeType, header, piece }) {
        this.lastDataAt = Date.now();
        const stream = `${take}_${index}`;
        if (header) this.tapHeaders = { ...this.tapHeaders, [stream]: new Blob([header], { type: mimeType }) };
        await this.cacheManager.storeRecordingChunk(this.cameraId, new Blob([piece.data], { type: mimeType }), Math.round(t0 + piece.start), 'video-piece', {
            stream, t0, mimeType,
            key: piece.key,
            end: Math.round(t0 + piece.end),
            header: piece.key ? this.tapHeaders[stream] : undefined
        });
    }

    stop() {
        if (!this.tapping) {
            super.stop();
            return;
        }
        this.isRecording = false;
        this.tapping = false;
        this.stopped = this.tap.stop();
    }

    /** "H.264": stored as the phone sent it. */
    async codecLabel() {
        // Recording: how it started. The clock may have been switched since.
        if (!this.tapping && (this.draws || !this.canTap)) return super.codecLabel();
        return VideoRecorder.codecName(this.tapCodec || await this.tap.codec());
    }
}
