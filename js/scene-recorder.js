/**
 * SceneRecorder - record a part of a video into a new WebM file.
 *
 * For videos that WebmJoin cannot cut, like MP4. Plays the part in a
 * hidden video and records its picture and sound. The sound goes only
 * into the file, not to the speakers. Recording takes as long as the part.
 *
 * It must keep up in real time, also with 4K 60 fps videos (GoPro).
 * So the clip is at most 1280 px wide and 30 fps, and uses VP8, which
 * is much faster to make than VP9.
 */
const SceneRecorder = {
    MAX_WIDTH: 1280,
    FPS: 30,
    BITS_PER_SECOND: 6000000,

    /**
     * Record `source` (a video Blob) from `from` to `to` seconds.
     * `onProgress(part)`: part done, 0 to 1.
     * Returns { blob, start, duration }, like WebmJoin.cut.
     */
    async record(source, from, to, onProgress = () => {}) {
        const video = document.createElement('video');
        const url = URL.createObjectURL(source);
        video.playsInline = true;
        video.preload = 'auto';
        video.src = url;
        let audio = null;
        let stream = null;
        try {
            await this.once(video, 'loadedmetadata');
            const length = Number.isFinite(video.duration) ? video.duration : to;
            const start = Math.max(0, Math.min(from, length));
            const end = Math.min(to, length);
            if (end - start < 0.1) throw new Error('The scene is too short');
            video.currentTime = start;
            await this.once(video, 'seeked');

            // Real picture size, at most 1920 wide; encoders like even sizes
            const scale = Math.min(1, this.MAX_WIDTH / video.videoWidth);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round((video.videoWidth * scale) / 2) * 2;
            canvas.height = Math.round((video.videoHeight * scale) / 2) * 2;
            const ctx = canvas.getContext('2d');
            const draw = () => ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            draw();

            // Where the track can do it (Chrome), a frame goes to the recording only
            // when we say so. Else the canvas is taken FPS times a second.
            const manual = 'CanvasCaptureMediaStreamTrack' in window && 'requestFrame' in CanvasCaptureMediaStreamTrack.prototype;
            stream = canvas.captureStream(manual ? 0 : this.FPS);
            const [track] = stream.getVideoTracks();
            const requestFrame = manual ? () => track.requestFrame() : () => {};
            audio = await this.audioContext();
            if (audio) {
                const destination = audio.createMediaStreamDestination();
                audio.createMediaElementSource(video).connect(destination);
                destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
            } else {
                video.muted = true; // sound is blocked: picture only, and silent
            }

            // With opus but no sound track, Firefox never finishes the file
            const types = stream.getAudioTracks().length
                ? ['video/webm;codecs=vp8,opus', 'video/webm']
                : ['video/webm;codecs=vp8', 'video/webm'];
            const mimeType = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
            const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: this.BITS_PER_SECOND });
            const chunks = [];
            recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
            recorder.start(1000);
            requestFrame();
            await video.play();

            // Draw each new video frame, at most FPS a second, until the end of the part.
            // (requestVideoFrameCallback would be exact, but Firefox does not call it
            // for a video that is not on the page.)
            let last = -Infinity;
            let shown = -1;
            await new Promise(resolve => {
                const step = () => {
                    const now = performance.now();
                    if (video.currentTime !== shown && now - last >= 1000 / this.FPS - 2) {
                        last = now;
                        shown = video.currentTime;
                        draw();
                        requestFrame();
                        onProgress(Math.min(1, (video.currentTime - start) / (end - start)));
                    }
                    if (video.ended || video.currentTime >= end) {
                        onProgress(1);
                        return resolve();
                    }
                    requestAnimationFrame(step);
                };
                requestAnimationFrame(step);
            });
            video.pause();
            const duration = video.currentTime - start;
            await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });

            // Add the length to the file, so players can show it and seek
            const recorded = new Blob(chunks, { type: recorder.mimeType });
            const blob = await MediaWorkers.run('join', { blobs: [recorded], type: recorded.type }).catch(() => recorded);
            return { blob, start, duration };
        } finally {
            if (stream) stream.getTracks().forEach(track => track.stop());
            if (audio) audio.close();
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(url);
        }
    },

    /**
     * A running AudioContext, or null. Without a recent click, some
     * browsers (Firefox) keep it suspended, and resume() never ends.
     */
    async audioContext() {
        const audio = new AudioContext();
        await Promise.race([audio.resume(), new Promise(resolve => setTimeout(resolve, 500))]);
        if (audio.state === 'running') return audio;
        audio.close();
        return null;
    },

    /** Wait for one event of the video. A load error rejects. */
    once(video, name) {
        return new Promise((resolve, reject) => {
            video.addEventListener(name, resolve, { once: true });
            video.addEventListener('error', () => reject(new Error('Could not play the video')), { once: true });
        });
    }
};
