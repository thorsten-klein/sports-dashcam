/**
 * TimeshiftPlayer - pause and rewind a live camera in fullscreen.
 *
 * It plays back what the recorder wrote to the cache. Only the running
 * recording: from its start up to now. Without a recording: live only.
 *
 * Like on YouTube:
 *   - tap: show or hide the controls
 *   - double tap left / right: back / forward 5 s
 *   - triple tap left / right: back / forward 15 s
 * At the bottom: play / pause, the time behind live, a progress bar and
 * a Live button that jumps back to the live picture.
 */
class TimeshiftPlayer {
    static TAP_WINDOW = 300;    // ms to wait for one more tap
    static HIDE_AFTER = 3000;   // ms until the controls hide
    static WINDOW = 30000;      // ms of video to load at once
    static SEGMENT = 2000;      // ms of one recorded WebM piece

    constructor(app, cameraId, container) {
        this.app = app;
        this.cameraId = cameraId;
        this.container = container;
        this.position = null;   // shown time (ms); null: live
        this.playing = true;
        this.taps = 0;
        this.load = 0;          // number of the newest load; older loads are dropped
        this.frames = [];       // MJPEG: loaded frames
        this.url = null;
    }

    get live() {
        return this.position === null;
    }

    /** Build the controls and start. */
    open() {
        this.layer = document.createElement('div');
        this.layer.className = 'timeshift';
        this.layer.innerHTML = `
            <video class="timeshift-media timeshift-video hidden" muted playsinline></video>
            <img class="timeshift-media timeshift-frame hidden" alt="">
            <div class="timeshift-taps"></div>
            <div class="timeshift-flash hidden"></div>
            <div class="timeshift-bar">
                <button class="timeshift-play" title="Pause"><span class="material-icons">pause</span></button>
                <span class="timeshift-time">LIVE</span>
                <input class="timeshift-progress" type="range" min="0" max="1" step="100" value="1" aria-label="Position">
                <button class="timeshift-live" title="Go to live">LIVE</button>
            </div>`;
        this.container.appendChild(this.layer);
        this.video = this.layer.querySelector('.timeshift-video');
        this.frame = this.layer.querySelector('.timeshift-frame');
        this.flashEl = this.layer.querySelector('.timeshift-flash');
        this.playBtn = this.layer.querySelector('.timeshift-play');
        this.timeEl = this.layer.querySelector('.timeshift-time');
        this.progress = this.layer.querySelector('.timeshift-progress');
        this.liveBtn = this.layer.querySelector('.timeshift-live');

        // No click here may reach the video box (it shows error details)
        this.layer.addEventListener('click', (e) => e.stopPropagation());
        this.layer.querySelector('.timeshift-taps').addEventListener('click', (e) => this.onTap(e));
        this.playBtn.addEventListener('click', () => this.togglePlay());
        this.liveBtn.addEventListener('click', () => this.goLive());
        this.progress.addEventListener('input', () => this.seekTo(Number(this.progress.value)));
        this.video.addEventListener('timeupdate', () => this.onVideoTime());
        this.video.addEventListener('ended', () => this.loadNext());

        // Only the fullscreen box is visible: show the app's toast in it, at the top
        this.toast = document.getElementById('toast');
        this.toastHome = this.toast.parentNode;
        this.toast.classList.add('timeshift-toast');
        this.layer.appendChild(this.toast);

        this.ticker = setInterval(() => this.tick(), 250);
        this.showControls();
        this.render();
    }

    /** Remove the controls and free the memory. */
    close() {
        clearInterval(this.ticker);
        clearTimeout(this.tapTimer);
        clearTimeout(this.hideTimer);
        clearTimeout(this.flashTimer);
        this.load++;
        this.setUrl(null);
        this.toast.classList.remove('timeshift-toast');
        this.toastHome.appendChild(this.toast);
        this.layer.remove();
        this.container.classList.remove('timeshift-controls-hidden');
    }

    /** Start (ms) of the running recording, or null: nothing to rewind. */
    get oldest() {
        return this.app.recordingStartTimes.get(this.cameraId) ?? null;
    }

    /** Collect taps; act when no more tap comes. */
    onTap(e) {
        this.taps++;
        const box = e.currentTarget.getBoundingClientRect();
        const direction = e.clientX < box.left + box.width / 2 ? -1 : 1;
        clearTimeout(this.tapTimer);
        this.tapTimer = setTimeout(() => {
            const taps = this.taps;
            this.taps = 0;
            if (taps === 1) {
                this.toggleControls();
            } else {
                this.seekBy(direction * (taps === 2 ? 5 : 15));
            }
        }, TimeshiftPlayer.TAP_WINDOW);
    }

    toggleControls() {
        if (this.container.classList.contains('timeshift-controls-hidden')) {
            this.showControls();
        } else {
            this.container.classList.add('timeshift-controls-hidden');
        }
    }

    /** Show the controls; while playing, hide them again after a while. */
    showControls() {
        this.container.classList.remove('timeshift-controls-hidden');
        clearTimeout(this.hideTimer);
        if (this.playing) {
            this.hideTimer = setTimeout(() => this.container.classList.add('timeshift-controls-hidden'),
                TimeshiftPlayer.HIDE_AFTER);
        }
    }

    /** Short text in the middle, like "−5 s". */
    flash(text) {
        this.flashEl.textContent = text;
        this.flashEl.classList.remove('hidden');
        clearTimeout(this.flashTimer);
        this.flashTimer = setTimeout(() => this.flashEl.classList.add('hidden'), 800);
    }

    /** Without a running recording there is nothing to pause or rewind. */
    hasData() {
        if (this.oldest !== null) return true;
        this.app.showToast('Start recording first to pause and rewind');
        return false;
    }

    togglePlay() {
        if (!this.hasData()) return;
        this.playing = !this.playing;
        if (!this.playing) {
            if (this.live) {
                this.seekTo(Date.now());
            } else {
                this.video.pause();
            }
        } else if (!this.live) {
            this.seekTo(this.position);
        }
        this.showControls();
        this.render();
    }

    seekBy(seconds) {
        this.flash(`${seconds > 0 ? '+' : '−'}${Math.abs(seconds)} s`);
        this.showControls();
        if (!this.hasData()) return;
        const base = this.live ? Date.now() : this.position;
        this.seekTo(base + seconds * 1000);
    }

    /**
     * Show the picture at time `time` (ms). Near the end: live.
     * `next`: only go on with newer data; without it: live.
     */
    async seekTo(time, next = false) {
        if (time >= Date.now() - 1000 && this.playing) {
            this.goLive();
            return;
        }
        time = Math.max(time, this.oldest);
        this.position = time;
        const load = ++this.load;
        // Only this recording: older data in the cache is from an earlier one
        const chunks = await this.app.cacheManager.getRecordingChunks(
            this.cameraId, Math.max(time - TimeshiftPlayer.WINDOW, this.oldest), time + TimeshiftPlayer.WINDOW);
        if (load !== this.load) return; // a newer seek came
        // A WebM piece has the time of its end: start with the piece that holds `time`
        let from = chunks.findIndex(c => c.timestamp >= time);
        if (from === -1) {
            if (next || chunks.length === 0) {
                this.goLive();
                return;
            }
            // After the newest data (pause while live): show its end
            from = chunks.length - 1;
            time = this.position = chunks[from].timestamp;
        }
        if (chunks[0].type === 'mjpeg-frame') {
            this.frames = chunks;
            this.showMedia(this.frame);
            this.showFrame();
        } else {
            await this.playChunks(chunks.slice(from), time, load);
        }
        this.render();
    }

    /** Join the WebM pieces and play them from `time`. */
    async playChunks(chunks, time, load) {
        const blob = await VideoRecorder.joinSegments(chunks.map(c => c.data));
        if (load !== this.load) return;
        this.chunks = chunks;
        this.start = chunks[0].timestamp - TimeshiftPlayer.SEGMENT;
        this.setUrl(URL.createObjectURL(blob));
        this.video.autoplay = this.playing;
        this.video.src = this.url;
        this.video.currentTime = Math.max(0, (time - this.start) / 1000);
        this.showMedia(this.video);
    }

    /** The video played all loaded pieces: load the next ones. */
    loadNext() {
        this.seekTo(this.chunks[this.chunks.length - 1].timestamp + 1, true);
    }

    onVideoTime() {
        if (this.live) return;
        this.position = this.start + this.video.currentTime * 1000;
    }

    /** MJPEG: show the newest frame up to the position. */
    showFrame() {
        let shown = this.frames[0];
        for (const frame of this.frames) {
            if (frame.timestamp > this.position) break;
            shown = frame;
        }
        if (shown !== this.shownFrame) {
            this.shownFrame = shown;
            this.setUrl(URL.createObjectURL(shown.data));
            this.frame.src = this.url;
        }
    }

    /** Every 250 ms: move MJPEG playback on and update the bar. */
    tick() {
        if (!this.live && this.playing && this.frames.length) {
            this.position += 250;
            if (this.position > this.frames[this.frames.length - 1].timestamp) {
                this.seekTo(this.position, true);
            } else {
                this.showFrame();
            }
        }
        this.render();
    }

    goLive() {
        this.load++;
        this.position = null;
        this.playing = true;
        this.frames = [];
        this.shownFrame = null;
        this.video.pause();
        this.showMedia(null);
        this.setUrl(null);
        this.render();
    }

    /** Show one playback element over the live picture, or none (live). */
    showMedia(element) {
        this.video.classList.toggle('hidden', element !== this.video);
        this.frame.classList.toggle('hidden', element !== this.frame);
    }

    setUrl(url) {
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = url;
    }

    render() {
        const now = Date.now();
        this.playBtn.querySelector('.material-icons').textContent = this.playing ? 'pause' : 'play_arrow';
        this.playBtn.title = this.playing ? 'Pause' : 'Play';
        this.liveBtn.classList.toggle('is-live', this.live);
        this.timeEl.textContent = this.live ? 'LIVE' : `−${TimeshiftPlayer.format(now - this.position)}`;
        this.progress.min = this.oldest ?? now;
        this.progress.max = now;
        this.progress.value = this.live ? now : this.position;
        this.progress.disabled = this.oldest === null;
    }

    /** 75000 → "1:15" */
    static format(ms) {
        const seconds = Math.max(0, Math.round(ms / 1000));
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
}
