/**
 * BaseRecorder - shared state and logic for MJPEG and regular video recording.
 *
 * Subclasses must implement:
 *   _startRecording()  — start the media capture loop
 *   _storeFullVideo(chunks, sessionId, startTime, endTime)  — assemble + store
 *   _storeClip(chunks, clipId, startTime, endTime)          — assemble + store clip
 */
class BaseRecorder {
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
        this.isMjpeg = false; // overridden by MjpegRecorder
        this._intervalMs = 2000; // overridden by each subclass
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

    async createFullVideo(sessionId, startTime) {
        const endTime = Date.now();
        try {
            const chunks = await this.cacheManager.getRecordingChunks(this.cameraId, startTime, endTime);
            if (chunks.length === 0) return { success: false, error: 'No recording data available' };
            return await this._storeFullVideo(chunks, sessionId, startTime, endTime);
        } catch (error) {
            console.error('Error creating full video:', error);
            return { success: false, error: error.message };
        }
    }

    async createClipFromCache(tagTimestamp, clipId) {
        const startTime = tagTimestamp - (this.settings.preTagDuration || 10) * 1000;
        const endTime = tagTimestamp + (this.settings.postTagDuration || 2) * 1000;
        try {
            const chunks = await this.cacheManager.getRecordingChunks(this.cameraId, startTime, endTime);
            if (chunks.length === 0) return { success: false, error: 'No recording data available for this time range' };
            return await this._storeClip(chunks, clipId, startTime, endTime);
        } catch (error) {
            console.error('Error creating clip from cache:', error);
            return { success: false, error: error.message };
        }
    }
}

// ---------------------------------------------------------------------------

/**
 * VideoRecorder - MediaRecorder-based recording for regular video streams.
 */
class VideoRecorder extends BaseRecorder {
    /**
     * `sourceStream` is optional. Phone cameras pass their WebRTC stream,
     * so the recording keeps its audio.
     */
    constructor(videoElement, cameraId, settings, cacheManager, sourceStream = null) {
        super(videoElement, cameraId, settings, cacheManager);
        this.sourceStream = sourceStream;
        this.isMjpeg = false;
        this.segmentDuration = 2000; // ms per segment
        this._intervalMs = this.segmentDuration;
        this.mediaRecorder = null;
        this.recordedChunks = [];
        this.rotationCanvas = null;
        this.updateMaxSegments();
    }

    async _startRecording() {
        try {
            let stream;
            if (this.rotation !== 0 || this.mirrored) {
                stream = await this._createRotatedCanvasStream();
                // The canvas has no sound. Add the audio of the source.
                if (this.sourceStream) {
                    this.sourceStream.getAudioTracks().forEach(track => stream.addTrack(track));
                }
            } else if (this.sourceStream) {
                stream = this.sourceStream;
            } else {
                stream = this.videoElement.captureStream
                    ? this.videoElement.captureStream()
                    : this.videoElement.mozCaptureStream();
            }

            if (!stream) {
                console.error('captureStream not supported for this stream');
                return;
            }

            this.videoTrack = stream.getVideoTracks()[0] || null; // for its frame rate
            const options = this._getMediaRecorderOptions(stream.getAudioTracks().length > 0);
            const recorder = new MediaRecorder(stream, options);
            this.mediaRecorder = recorder;
            recorder.ondataavailable = (event) => {
                if (event.data && event.data.size > 0) this.recordedChunks.push(event.data);
            };
            // Each stop ends one piece. Start the next one at once, also after an error.
            recorder.onstop = async () => {
                if (this.mediaRecorder !== recorder) return;
                clearTimeout(this.segmentTimer); // after an error the 2 s timer still runs
                if (this.isRecording) this.segmentTimer = setTimeout(() => this._startSegmentRecording(), 100);
                await this._processSegment();
            };
            recorder.onerror = (event) => console.warn('MediaRecorder error:', event.error);
            this._keepPlaying();
            this._startSegmentRecording();
        } catch (error) {
            console.error('MediaRecorder error:', error);
        }
    }

    stop() {
        super.stop();
        if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
            this.mediaRecorder.stop();
        }
        this.rotationCanvas = null;
        this.videoElement.removeEventListener('pause', this._resume);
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
        this.rotationCanvas = null;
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
            }
            requestAnimationFrame(drawFrame);
        };
        drawFrame();
        return this.rotationCanvas.captureStream(30);
    }

    // VP8 first: it is much faster to encode than VP9. Recording runs all the
    // time, and VP9 made tablets slow (the phone camera sends 1080p).
    _getMediaRecorderOptions(hasAudio = false) {
        const withAudio = hasAudio ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus'] : [];
        const mimeTypes = [...withAudio, 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4'];
        for (const mimeType of mimeTypes) {
            if (MediaRecorder.isTypeSupported(mimeType)) {
                return { mimeType };
            }
        }
        return {};
    }

    _startSegmentRecording() {
        const recorder = this.mediaRecorder;
        if (!recorder) return;
        this.recordedChunks = [];
        try {
            recorder.start();
        } catch (error) {
            this._restart();
            return;
        }
        this.segmentTimer = setTimeout(() => {
            // After an error the recorder is inactive: then start a new one
            if (recorder.state === 'inactive') {
                this._restart();
            } else {
                recorder.stop(); // onstop starts the next piece
            }
        }, this.segmentDuration);
    }

    async _processSegment() {
        if (this.recordedChunks.length === 0) {
            return;
        }
        const blob = new Blob(this.recordedChunks, { type: this.mediaRecorder.mimeType });
        const timestamp = Date.now();
        try {
            const id = await this.cacheManager.storeRecordingChunk(this.cameraId, blob, timestamp, 'video-chunk');
        } catch (error) {
            console.error('Error storing chunk to cache:', error);
        }
        this.segments.push({ blob, timestamp, duration: this.segmentDuration / 1000 });
        if (this.segments.length > this.maxSegments) this.segments.shift();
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

    /**
     * Join the 2-second WebM files into one playable file.
     * Plain gluing would only play the first file.
     */
    _joinSegments(blobs) {
        return VideoRecorder.joinSegments(blobs);
    }

    static async joinSegments(blobs) {
        const type = blobs[0].type;
        if (!type.includes('webm')) return new Blob(blobs, { type });
        try {
            return await WebmJoin.join(blobs, type);
        } catch (error) {
            console.warn('Could not join WebM files:', error);
            return new Blob(blobs, { type });
        }
    }

    async _storeFullVideo(chunks, sessionId, startTime, endTime) {
        const combinedBlob = await this._joinSegments(chunks.map(c => c.data));
        const duration = (endTime - startTime) / 1000;
        const thumbnail = await this.generateThumbnail(combinedBlob);
        await this.cacheManager.storeClip(sessionId, this.cameraId, combinedBlob, {
            type: 'full-video', duration, mimeType: combinedBlob.type, startTime, endTime, thumbnail
        });
        return { success: true, sessionId, type: 'full-video', duration, size: combinedBlob.size, mimeType: combinedBlob.type, thumbnail, ...this.videoInfo() };
    }

    async _storeClip(chunks, clipId, startTime, endTime) {
        const combinedBlob = await this._joinSegments(chunks.map(c => c.data));
        const duration = (endTime - startTime) / 1000;
        const thumbnail = await this.generateThumbnail(combinedBlob);
        await this.cacheManager.storeClip(clipId, this.cameraId, combinedBlob, {
            startTime, endTime, duration, mimeType: combinedBlob.type, thumbnail
        });
        return { success: true, clipId, mimeType: combinedBlob.type, duration, thumbnail };
    }

    async getClipBlob() {
        if (this.segments.length === 0) return { success: false, error: 'No video segments available. Start recording first.' };
        try {
            const combinedBlob = await this._joinSegments(this.segments.map(s => s.blob));
            return { success: true, blob: combinedBlob, mimeType: this.mediaRecorder.mimeType };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

}

// ---------------------------------------------------------------------------

/**
 * MjpegRecorder - interval-based JPEG frame capture for MJPEG streams.
 */
class MjpegRecorder extends BaseRecorder {
    constructor(videoElement, cameraId, settings, cacheManager) {
        super(videoElement, cameraId, settings, cacheManager);
        this.isMjpeg = true;
        this.captureInterval = 67; // ~15 fps
        this._intervalMs = this.captureInterval;
        this.corsErrorLogged = false;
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
                    await this.cacheManager.storeRecordingChunk(this.cameraId, frameData, timestamp, 'mjpeg-frame');
                }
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

            return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.85));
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
