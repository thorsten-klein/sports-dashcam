/**
 * BaseRecorder - shared state and logic for MJPEG and regular video recording.
 *
 * Subclasses must implement:
 *   _startRecording()  — start the media capture loop
 *   _storeFullVideo(chunks, sessionId, startTime, endTime)  — assemble + store
 *   _storeClip(chunks, clipId, startTime, endTime)          — assemble + store clip
 */
class BaseRecorder {
    static NO_DATA = 'No recording data available';
    static FLUSH_MS = 15000; // wait this long for the last data

    constructor(videoElement, cameraId, settings, cacheManager) {
        this.videoElement = videoElement;
        this.cameraId = cameraId;
        this.settings = settings;
        this.cacheManager = cacheManager;
        this.isRecording = false;
        this.segments = [];
        this.maxSegments = 0;
        this.segmentTimer = null;
        this.rotation = 0;
        this.mirrored = false;
        this.clock = false; // the time of day is drawn on the picture
        this.isMjpeg = false; // overridden by MjpegRecorder
        this._intervalMs = 2000; // overridden by each subclass
        this.written = Promise.resolve(); // all stores so far are done
        this.stopped = Promise.resolve(); // the recorder gave its last data
        this.ended = Promise.resolve(); // the current take ended: its last data is in, its end queued
        this.startedAt = null;
        this.lastDataAt = null; // when the last video was stored
    }

    /** ms between key frames (Settings → Developer), default 1 s. */
    get keyFrameEvery() {
        return (this.settings && this.settings.keyFrameEvery) || VideoRecorder.KEY_FRAME_EVERY;
    }

    updateSettings(settings) {
        this.settings = settings;
        this.updateMaxSegments();
    }

    updateRotation(rotation, mirrored) {
        this.rotation = rotation || 0;
        this.mirrored = mirrored || false;
    }

    updateMaxSegments() {
        const totalBufferDuration = (this.settings.preTagDuration || 10) + (this.settings.postTagDuration || 2);
        this.maxSegments = Math.ceil((totalBufferDuration * 1000) / this._intervalMs);
    }

    async start() {
        if (this.isRecording) return;
        this.startedAt = Date.now();
        await this._startRecording();
        this.isRecording = true;
    }

    stop() {
        this.isRecording = false;
        if (this.segmentTimer) {
            clearTimeout(this.segmentTimer);
            clearInterval(this.segmentTimer);
            this.segmentTimer = null;
        }
    }

    /**
     * Apply rotation + mirroring transform to a 2D canvas context.
     * Call after ctx.translate(cx, cy).
     */
    applyCanvasTransform(ctx, sourceWidth, sourceHeight) {
        ctx.rotate((this.rotation * Math.PI) / 180);
        if (this.mirrored) ctx.scale(-1, 1);
        ctx.drawImage(this.videoElement, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight);
    }

    /** The picture is drawn here, frame by frame: so the clock can come and go while it records. */
    get draws() {
        return true;
    }

    /** "14:05:09.37" */
    static clockText(date = new Date()) {
        const two = (n) => String(n).padStart(2, '0');
        return `${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(':')}.${two(Math.floor(date.getMilliseconds() / 10))}`;
    }

    /** Text size of the clock on a picture of this size. It is in the top left corner. Also for the live picture. */
    static clockSize(width, height) {
        return Math.max(10, Math.min(width, height) * 0.03);
    }

    /** Draw the clock, when it is on. */
    drawClock(ctx, width, height) {
        if (!this.clock) return;
        const size = BaseRecorder.clockSize(width, height);
        const text = BaseRecorder.clockText();
        ctx.save();
        ctx.font = `700 ${size}px monospace`;
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fillRect(0, 0, ctx.measureText(text).width + size * 0.6, size * 1.4);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, size * 0.3, size * 0.7);
        ctx.restore();
    }

    /**
     * Wait until all video of a stopped recorder is stored. Not for ever:
     * without a connection the last data may never come.
     */
    static async flushed(recorder) {
        let timer;
        const late = new Promise(resolve => { timer = setTimeout(() => resolve('late'), BaseRecorder.FLUSH_MS); });
        const done = Promise.resolve(recorder.stopped).then(() => recorder.written);
        if (await Promise.race([done, late]) === 'late') console.warn('The recorder did not finish; its last moment may be missing');
        clearTimeout(timer);
    }

    /** Store what is still in memory. */
    flush() {
        return this.written;
    }

    /** `onProgress` gets how much is done: 0 to 1. */
    async createFullVideo(sessionId, startTime, onProgress) {
        const endTime = Date.now();
        try {
            await BaseRecorder.flushed(this);
            const chunks = await this.cacheManager.getRecordingChunks(this.cameraId, startTime, endTime);
            if (chunks.length === 0) return { success: false, error: BaseRecorder.NO_DATA };
            return await this._storeFullVideo(chunks, sessionId, startTime, endTime, onProgress);
        } catch (error) {
            console.error('Error creating full video:', error);
            return { success: false, error: error.message };
        }
    }

    async createClipFromCache(tagTimestamp, clipId, startTime = tagTimestamp - (this.settings.preTagDuration || 10) * 1000, endTime = tagTimestamp + (this.settings.postTagDuration || 2) * 1000) {
        try {
            await this.stopped;
            await this.flush();
            const from = await this._clipStart(startTime);
            const chunks = await this.cacheManager.getRecordingChunks(this.cameraId, from, endTime);
            if (chunks.length === 0) return { success: false, error: 'No recording data available for this time range' };
            return await this._storeClip(chunks, clipId, startTime, endTime);
        } catch (error) {
            console.error('Error creating clip from cache:', error);
            return { success: false, error: error.message };
        }
    }

    /** How the recording is encoded, for the camera card. MJPEG: each frame as JPEG. */
    async codecLabel() {
        return 'JPEG';
    }

    /** Where a clip from `time` on starts in the cache. MJPEG: every frame stands alone. */
    async _clipStart(time) {
        return time;
    }
}

// ---------------------------------------------------------------------------

/**
 * VideoRecorder - MediaRecorder-based recording for regular video streams.
 *
 * One MediaRecorder runs the whole time. Each second it gives the next part
 * of one long WebM file. A worker cuts it into pieces that play alone from
 * each key frame (WebmSplitter). Each piece is stored in the cache.
 * So no frame is lost between pieces, and the encoder never restarts.
 */
class VideoRecorder extends BaseRecorder {
    static TIMESLICE = 1000;        // ms per part from the recorder
    static KEY_FRAME_EVERY = 1000;  // ms; clips and playback start at key frames
    static hardware = new Map();    // type -> encoded by the GPU (asked once)

    /**
     * `sourceStream` is optional. Phone cameras pass their WebRTC stream,
     * so the recording keeps its audio.
     */
    constructor(videoElement, cameraId, settings, cacheManager, sourceStream = null) {
        super(videoElement, cameraId, settings, cacheManager);
        this.sourceStream = sourceStream;
        this.isMjpeg = false;
        this._intervalMs = VideoRecorder.TIMESLICE;
        this.mediaRecorder = null;
        this.rotationCanvas = null;
        this.codec = 'auto'; // the codec chosen in Camera Settings
        this.updateMaxSegments();
    }

    async _startRecording() {
        try {
            let stream;
            if (this.rotation !== 0 || this.mirrored || this.clock) {
                stream = await this._createRotatedCanvasStream();
                // The canvas has no sound. Add the audio of the source.
                if (this.sourceStream) {
                    this.sourceStream.getAudioTracks().forEach(track => stream.addTrack(track));
                }
            } else if (this.sourceStream) {
                stream = this.sourceStream;
            } else {
                stream = this._capture();
            }

            if (!stream) {
                console.error('captureStream not supported for this stream');
                return;
            }

            this.videoTrack = stream.getVideoTracks()[0] || null; // for its frame rate
            const options = await this._getMediaRecorderOptions(stream.getAudioTracks().length > 0);
            const recorder = new MediaRecorder(stream, {
                ...options,
                // Chrome: a key frame every second or as set (other browsers ignore it)
                videoKeyFrameIntervalDuration: this.keyFrameEvery
            });
            this.mediaRecorder = recorder;
            const take = {
                id: `${this.cameraId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                start: Date.now(),
                mimeType: recorder.mimeType || 'video/webm',
                header: null,
                first: true,
                last: null
            };
            // WebM and our H.264 MP4 are cut into pieces; others (Safari) are kept as they come
            take.format = take.mimeType.includes('webm') ? 'webm'
                : options.mimeType && options.mimeType.startsWith('video/mp4;codecs=avc1') ? 'mp4' : 'raw';
            recorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) this._queue(() => this._write(take, event.data));
            };
            // The end of the take after its last piece (busy Firefox: it may come after 'stop')
            this.ended = VideoRecorder.lastData(recorder).then(() => {
                this._queue(() => MediaWorkers.run('splitEnd', { id: take.id }, { key: take.id }));
                this._queue(() => MediaWorkers.release(take.id));
            });
            recorder.onstop = () => {
                // Stopped by itself (after an error): start a new one
                if (this.mediaRecorder === recorder && this.isRecording) this._restart();
            };
            recorder.onerror = (event) => console.warn('MediaRecorder error:', event.error);
            if (this.needsElement) this._keepPlaying();
            try {
                recorder.start(VideoRecorder.TIMESLICE);
            } catch (error) {
                this._restart();
            }
        } catch (error) {
            console.error('MediaRecorder error:', error);
        }
    }

    /**
     * The picture of the video element as a stream. Kept for a new recorder
     * after an error: Chrome gives a second capture of a video no frames.
     */
    _capture() {
        const live = this.captured && this.captured.getVideoTracks().some(t => t.readyState === 'live');
        if (!live) {
            this.captured = this.videoElement.captureStream
                ? this.videoElement.captureStream()
                : this.videoElement.mozCaptureStream();
        }
        return this.captured;
    }

    get draws() {
        return Boolean(this.rotationCanvas);
    }

    /** The recording takes its picture from the video element (not from the camera's own stream). */
    get needsElement() {
        return !this.sourceStream || Boolean(this.rotationCanvas);
    }

    /** Do `work` after all earlier writes, in order. */
    _queue(work) {
        this.written = this.written.then(work).catch(error => console.error('Error storing recording:', error));
        return this.written;
    }

    /** Store the next part of the recording as pieces. */
    async _write(take, blob) {
        this.lastDataAt = Date.now();
        const store = (data, timestamp, extra) => this.cacheManager.storeRecordingChunk(this.cameraId, data, Math.round(timestamp), 'video-piece', {
            stream: take.id, t0: take.start, mimeType: take.mimeType, ...extra
        });
        if (take.format === 'raw') {
            // Not cut (Safari): the parts only play from the first one on
            const time = take.last ?? take.start;
            take.last = Date.now();
            await store(blob, time, { key: take.first, end: take.last });
            take.first = false;
            return;
        }
        const out = await MediaWorkers.run('split', { id: take.id, blob, format: take.format }, { key: take.id });
        if (out.header) take.header = new Blob([out.header], { type: take.mimeType });
        for (const piece of out.pieces) {
            await store(new Blob([piece.data], { type: take.mimeType }), take.start + piece.start, {
                key: piece.key,
                end: Math.round(take.start + piece.end),
                // A piece to start from carries the file start: it plays alone
                header: piece.key ? take.header : undefined
            });
        }
    }

    stop() {
        super.stop();
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            // The last data comes after stop(): the take ends once it is in
            this.stopped = this.ended;
            this.mediaRecorder.stop();
        }
        this._stopCanvasStream();
        this.videoElement.removeEventListener('pause', this._resume);
    }

    _stopCanvasStream() {
        this.rotationCanvas = null;
        if (this._canvasStream) {
            this._canvasStream.getTracks().forEach(t => t.stop());
            this._canvasStream = null;
        }
    }

    /**
     * Without the phone's own stream, the recording takes the picture of
     * the video element. Chrome on Android pauses a muted video that is
     * not visible (other tab, scrolled away). Then each piece would show
     * the same frame. So while recording, play it again at once.
     */
    _keepPlaying() {
        this.videoElement.removeEventListener('pause', this._resume);
        this._resume = () => this.videoElement.play().catch(() => {});
        this.videoElement.addEventListener('pause', this._resume);
    }

    /** The recorder broke: make a new one, so recording goes on. */
    _restart() {
        console.warn('MediaRecorder stopped working; starting a new one');
        this.mediaRecorder = null;
        this._stopCanvasStream();
        this.segmentTimer = setTimeout(() => {
            if (this.isRecording) this._startRecording();
        }, 1000);
    }

    async _createRotatedCanvasStream() {
        const sourceWidth = this.videoElement.videoWidth || 640;
        const sourceHeight = this.videoElement.videoHeight || 480;

        const canvas = document.createElement('canvas');
        this.rotationCanvas = canvas;
        const ctx = canvas.getContext('2d');

        if (this.rotation === 90 || this.rotation === 270) {
            this.rotationCanvas.width = sourceHeight;
            this.rotationCanvas.height = sourceWidth;
        } else {
            this.rotationCanvas.width = sourceWidth;
            this.rotationCanvas.height = sourceHeight;
        }

        // Note: isRecording is still false here. It is set after this returns.
        // So only stop when stop() has removed the canvas.
        // Draw 30 times a second, like the stream takes it. (Each screen frame
        // would be up to 120 times a second on tablets, per camera.)
        let last = -Infinity;
        const drawFrame = (now = performance.now()) => {
            if (this.rotationCanvas !== canvas) return; // stopped, or a new canvas
            if (now - last >= 1000 / 30 - 2) {
                last = now;
                ctx.save();
                ctx.clearRect(0, 0, this.rotationCanvas.width, this.rotationCanvas.height);
                ctx.translate(this.rotationCanvas.width / 2, this.rotationCanvas.height / 2);
                this.applyCanvasTransform(ctx, sourceWidth, sourceHeight);
                ctx.restore();
                this.drawClock(ctx, canvas.width, canvas.height);
            }
            requestAnimationFrame(drawFrame);
        };
        drawFrame();
        this._canvasStream = this.rotationCanvas.captureStream(30);
        return this._canvasStream;
    }

    /**
     * Resolves once a MediaRecorder has stopped and its last data is in. Set
     * up before it stops. Firefox, when busy, may give an empty piece, then
     * 'stop', and only then the last data: that is waited for (`wait` ms at most).
     */
    static lastData(recorder, wait = 1000) {
        return new Promise(resolve => {
            let empty = false; // the latest piece was empty: the last data may still come
            let timer = null;
            const done = () => {
                clearTimeout(timer);
                recorder.removeEventListener('dataavailable', onData);
                resolve();
            };
            const onData = (event) => {
                empty = !(event.data && event.data.size > 0);
                if (timer && !empty) done();
            };
            recorder.addEventListener('dataavailable', onData);
            recorder.addEventListener('stop', () => {
                if (empty) timer = setTimeout(done, wait);
                else done();
            }, { once: true });
        });
    }

    /** Stop a MediaRecorder: resolves once its last data is in (see lastData). */
    static stop(recorder, wait = 1000) {
        const done = VideoRecorder.lastData(recorder, wait);
        recorder.stop();
        return done;
    }

    /**
     * The types to try, as [name, types (with sound first), the video-only type].
     * H.264 only in MP4: the only H.264 type the browser can stream.
     */
    static codecs(hasAudio) {
        const h264 = 'video/mp4;codecs=avc1.42E01E';
        const webm = (c) => [hasAudio ? [`video/webm;codecs=${c},opus`] : [], `video/webm;codecs=${c}`];
        return [
            ['H.264', hasAudio ? [`${h264},mp4a.40.2`, `${h264},opus`] : [h264], h264],
            ['VP8', ...webm('vp8')],
            ['VP9', ...webm('vp9')]
        ].map(([name, types, video]) => [name, types.length ? types : [video], video]);
    }

    /**
     * Pick the recording type. The video must stay fluent: a tablet cannot
     * encode VP8 at 720p on the CPU in time.
     * 1. H.264 in MP4, if it can be recorded and streamed (timeshift). Phones
     *    and tablets record H.264 only with the GPU; on a PC its CPU encoder
     *    is fast too.
     * 2. A type the GPU encodes (if the browser says so).
     * 3. VP8 on the CPU: much faster than VP9.
     */
    async _getMediaRecorderOptions(hasAudio = false) {
        const supported = (type) => MediaRecorder.isTypeSupported(type);
        const usable = (types) => types.find(t => supported(t) && VideoRecorder.canStream(t));
        const all = VideoRecorder.codecs(hasAudio);
        // Chosen in Camera Settings: that one, if this browser can record it
        const chosen = all.find(([name]) => name === { h264: 'H.264', h264only: 'H.264', vp8: 'VP8', vp9: 'VP9' }[this.codec]);
        const forced = chosen && chosen[1].find(supported);
        if (forced) return { mimeType: forced };
        const [h264, ...others] = all;
        const first = usable(h264[1]);
        if (first) return { mimeType: first };
        for (const [, types, video] of others) {
            const type = usable(types);
            if (type && await this._isHardware(video)) return { mimeType: type };
        }
        const withAudio = hasAudio ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'] : [];
        const mimeType = [...withAudio, 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find(supported);
        return mimeType ? { mimeType } : {};
    }

    /**
     * What this browser can do, for Camera Settings:
     * "H.264: record ✓ · timeshift ✓ · GPU ?", one line per type.
     * GPU "?": the browser does not say (it may still use the GPU).
     */
    async codecChecks() {
        const audio = Boolean(this.sourceStream && this.sourceStream.getAudioTracks().length);
        const mark = (ok) => (ok ? '✓' : '✗');
        const lines = [];
        for (const [name, types, video] of VideoRecorder.codecs(audio)) {
            const type = types.find(t => MediaRecorder.isTypeSupported(t));
            const gpu = await this._isHardware(video);
            lines.push(`${name}: record ${mark(type)} · timeshift ${mark(type && VideoRecorder.canStream(type))} · GPU ${gpu ? '✓' : '?'}`);
        }
        return lines;
    }

    /** Does the GPU encode this type at the camera's size? */
    async _isHardware(type) {
        const width = this.videoElement.videoWidth || 1280;
        const height = this.videoElement.videoHeight || 720;
        const key = `${type} ${width}x${height}`;
        if (!VideoRecorder.hardware.has(key)) {
            const ask = async () => {
                const info = await navigator.mediaCapabilities.encodingInfo({
                    type: 'record',
                    video: { contentType: type, width, height, bitrate: 2500000, framerate: 30 }
                });
                return Boolean(info.supported && info.powerEfficient);
            };
            VideoRecorder.hardware.set(key, await ask().catch(() => false));
        }
        return VideoRecorder.hardware.get(key);
    }

    /**
     * How the recording is encoded, e.g. "H.264 (GPU)" or "VP8".
     * "(GPU)" only when the browser says so: many do not tell, even when the
     * GPU encodes (Android records H.264 only with the GPU).
     * Before it records: the type it will pick.
     */
    async codecLabel() {
        let type = this.mediaRecorder && this.mediaRecorder.mimeType;
        if (!type) {
            const audio = Boolean(this.sourceStream && this.sourceStream.getAudioTracks().length);
            type = (await this._getMediaRecorderOptions(audio)).mimeType || '';
        }
        const name = VideoRecorder.codecName(type);
        const video = { 'H.264': 'video/mp4;codecs=avc1.42E01E', VP8: 'video/webm;codecs=vp8', VP9: 'video/webm;codecs=vp9' }[name] || type;
        return `${name}${await this._isHardware(video) ? ' (GPU)' : ''}`;
    }

    /** "H.264", "VP8", "VP9", "AV1", or the container ("WEBM", "MP4"). */
    static codecName(type) {
        if (/avc1|h264/i.test(type)) return 'H.264';
        if (/vp9/i.test(type)) return 'VP9';
        if (/vp8/i.test(type)) return 'VP8';
        if (/av01|av1/i.test(type)) return 'AV1';
        return (type.split(';')[0].split('/')[1] || '?').toUpperCase();
    }

    /** Can the browser play this type piece by piece (timeshift)? */
    static canStream(type) {
        // Firefox: its MediaSource drops WebM pieces that do not start with a
        // key frame, and its recorder makes one only about every 10 s.
        // There the timeshift plays one file instead.
        if (/firefox/i.test(navigator.userAgent) && type.includes('webm')) return false;
        const Source = window.MediaSource || window.ManagedMediaSource;
        return Boolean(Source && Source.isTypeSupported(type));
    }

    /**
     * Make one playable video of stored pieces (oldest first).
     * Each recording starts at a piece with a key frame and the file start.
     * The joining runs in a worker.
     */
    static async buildVideo(pieces, onProgress) {
        const files = [];
        let file = null;
        for (const piece of pieces) {
            if (!file || piece.stream !== file.stream) {
                if (!piece.key) continue; // cannot play from here
                file = { stream: piece.stream, parts: piece.header ? [piece.header] : [] };
                files.push(file);
            }
            file.parts.push(piece.data);
        }
        if (files.length === 0) throw new Error(BaseRecorder.NO_DATA);
        const type = pieces[0].mimeType;
        return MediaWorkers.run('join', { blobs: files.map(f => new Blob(f.parts, { type })), type }, { onProgress });
    }

    /** Clips start at the last key frame before `time`, but not before this recording. */
    async _clipStart(time) {
        const start = await this.cacheManager.getRecordingStart(this.cameraId, time, this.startedAt ?? 0);
        return start ? start.timestamp : time;
    }

    generateThumbnail(videoBlob) {
        return Utils.thumbnailFromVideoBlob(videoBlob);
    }

    /** Size and frame rate of the recording, e.g. { width: 1280, height: 720, frameRate: 30 }. */
    videoInfo() {
        const source = this.rotationCanvas;
        const width = source ? source.width : this.videoElement.videoWidth;
        const height = source ? source.height : this.videoElement.videoHeight;
        const frameRate = this.videoTrack?.getSettings().frameRate || null;
        return { width: width || null, height: height || null, frameRate: frameRate && Math.round(frameRate) };
    }

    async _storeFullVideo(chunks, sessionId, startTime, endTime, onProgress) {
        const combinedBlob = await VideoRecorder.buildVideo(chunks, onProgress);
        const duration = (endTime - startTime) / 1000;
        const thumbnail = await this.generateThumbnail(combinedBlob);
        await this.cacheManager.storeClip(sessionId, this.cameraId, combinedBlob, {
            type: 'full-video', duration, mimeType: combinedBlob.type, startTime, endTime, thumbnail
        });
        return { success: true, sessionId, type: 'full-video', duration, size: combinedBlob.size, mimeType: combinedBlob.type, thumbnail, ...this.videoInfo() };
    }

    async _storeClip(chunks, clipId, startTime, endTime) {
        const combinedBlob = await VideoRecorder.buildVideo(chunks);
        // The real length: from the first piece to the end of the last one.
        // Right after the recording started there is less than "pre-scene" before.
        const last = chunks.reduce((end, c) => Math.max(end, c.end ?? c.timestamp), 0);
        const duration = Math.max(0, last - chunks[0].timestamp) / 1000;
        const thumbnail = await this.generateThumbnail(combinedBlob);
        await this.cacheManager.storeClip(clipId, this.cameraId, combinedBlob, {
            startTime, endTime, duration, mimeType: combinedBlob.type, thumbnail
        });
        return { success: true, clipId, mimeType: combinedBlob.type, duration, frameCount: 0, thumbnail };
    }
}

// ---------------------------------------------------------------------------

/**
 * MjpegRecorder - interval-based JPEG frame capture for MJPEG streams.
 */
class MjpegRecorder extends BaseRecorder {
    static BATCH_MS = 500; // frames of this time are stored together

    constructor(videoElement, cameraId, settings, cacheManager) {
        super(videoElement, cameraId, settings, cacheManager);
        this.isMjpeg = true;
        this.captureInterval = 67; // ~15 fps
        this._intervalMs = this.captureInterval;
        this.corsErrorLogged = false;
        this.batch = []; // frames not stored yet
        this.updateMaxSegments();
    }

    async _startRecording() {
        let capturing = false;
        this.segmentTimer = setInterval(async () => {
            // Skip this tick if the previous capture is still in flight. Under an
            // unstable stream, individual captures can take longer than the interval,
            // so without this guard multiple captures overlap and whichever encode
            // finishes first wins the earliest timestamp - even if it started later.
            // That reorders frames out of capture sequence (e.g. an earlier frame
            // ends up stored after a later one, so playback jumps backward to it).
            if (capturing) return;
            capturing = true;
            const timestamp = Date.now();
            try {
                const frameData = await this._captureFrame();
                if (frameData) {
                    this.batch.push({ data: frameData, timestamp });
                    // Enough, or the recording stopped meanwhile
                    if (timestamp - this.batch[0].timestamp >= MjpegRecorder.BATCH_MS || !this.segmentTimer) await this.flush();
                }
                this.lastDataAt = timestamp;
                this.segments.push({ timestamp, duration: this.captureInterval / 1000, mjpeg: true });
                if (this.segments.length > this.maxSegments) this.segments.shift();
            } catch (error) {
                if (!error.message || !error.message.includes('Tainted canvases')) {
                    console.error('Error in MJPEG capture loop:', error);
                }
            } finally {
                capturing = false;
            }
        }, this.captureInterval);
    }

    stop() {
        super.stop();
        this.flush();
    }

    flush() {
        if (this.batch.length > 0) {
            const frames = this.batch;
            this.batch = [];
            this.written = this.written.then(() => this.cacheManager.storeRecordingFrames(this.cameraId, frames))
                .catch(error => console.error('Error storing recording:', error));
        }
        return this.written;
    }

    async _captureFrame() {
        try {
            const sourceWidth = this.videoElement.naturalWidth || this.videoElement.width || 640;
            const sourceHeight = this.videoElement.naturalHeight || this.videoElement.height || 480;
            // One canvas per camera, used again for each frame (15 a second):
            // a new one each time is work for the garbage collector
            if (!this.captureCanvas) this.captureCanvas = document.createElement('canvas');
            const canvas = this.captureCanvas;
            const ctx = canvas.getContext('2d');

            const turned = this.rotation === 90 || this.rotation === 270;
            const width = turned ? sourceHeight : sourceWidth;
            const height = turned ? sourceWidth : sourceHeight;
            // Setting the size clears it; only do it when the size changes
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            } else {
                ctx.clearRect(0, 0, width, height);
            }

            ctx.save();
            ctx.translate(canvas.width / 2, canvas.height / 2);
            this.applyCanvasTransform(ctx, sourceWidth, sourceHeight);
            ctx.restore();
            this.drawClock(ctx, width, height);

            // JPEG encoding is the slow part: a worker does it
            const bitmap = await createImageBitmap(canvas);
            return await MediaWorkers.run('jpeg', { bitmap, quality: 0.85 }, { transfer: [bitmap] });
        } catch (error) {
            if (!this.corsErrorLogged) {
                console.warn('MJPEG frame capture blocked by CORS policy. Recording will track timing only.');
                console.warn('To enable frame capture, run the app from an HTTP server or configure CORS on the camera.');
                this.corsErrorLogged = true;
            }
            return null;
        }
    }

    generateThumbnail(frames) {
        if (!Array.isArray(frames) || frames.length === 0) return Promise.resolve(null);
        return Utils.thumbnailFromImageBlob(frames[0]);
    }

    async _storeFullVideo(chunks, sessionId, startTime, endTime) {
        const frames = chunks.map(c => c.data);
        const duration = (endTime - startTime) / 1000;
        const thumbnail = await this.generateThumbnail(frames);
        await this.cacheManager.storeClip(sessionId, this.cameraId, frames, {
            type: 'mjpeg-full-video', frameCount: frames.length, duration, startTime, endTime, thumbnail
        });
        // The real frame rate: frames per second of the recording
        const frameRate = Math.round(frames.length / duration);
        const canvas = this.captureCanvas;
        return {
            success: true, sessionId, type: 'mjpeg-full-video', duration, frameCount: frames.length, thumbnail,
            width: canvas ? canvas.width : null, height: canvas ? canvas.height : null, frameRate
        };
    }

    async _storeClip(chunks, clipId) {
        const frames = chunks.map(c => c.data);
        const duration = chunks.length * (this.captureInterval / 1000);
        const thumbnail = await this.generateThumbnail(frames);
        await this.cacheManager.storeClip(clipId, this.cameraId, frames, {
            type: 'mjpeg-sequence', frameCount: frames.length, duration, thumbnail
        });
        return { success: true, clipId, type: 'mjpeg-sequence', frameCount: frames.length, duration, thumbnail };
    }
}
