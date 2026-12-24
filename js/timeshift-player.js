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
 * At the bottom the same bar as in the player of full videos, with 15 s jumps
 * and without speed and repeat. Right of the progress: the Live button, back
 * to the live picture.
 * The time, rewound: the place in the recording, below it how far behind live.
 * Left of Record: the clock, the time of day on the live picture and in the recording.
 */
class TimeshiftPlayer {
    static TAP_WINDOW = 300;    // ms to wait for one more tap
    static HIDE_AFTER = 3000;   // ms until the controls hide
    static PIN_KEY = 'sportsDashcam_timeshiftPinned';
    static FRAME = 1000 / 30;   // ms of one step in a video
    static NEWEST = 4000;       // ms; the newest video is not stored yet: go back at least this far
    static AHEAD = 20000;       // ms of video to have loaded ahead
    static SCRUB_AHEAD = 1500;  // ms while the slider moves: one picture is enough, more comes when it plays
    static KEEP = 30000;        // ms of played video to keep in memory
    static FREE_STEP = 10000;   // ms; free played video in steps this big

    constructor(app, cameraId, container) {
        this.app = app;
        this.cameraId = cameraId;
        this.container = container;
        this.position = null;   // shown time (ms); null: live
        this.playing = true;
        this.taps = 0;
        this.load = 0;          // number of the newest seek; older seeks are dropped
        this.session = 0;       // number of the shown playback; its loads stop when it ends
        this.appendId = 0;      // number of the newest stream append; older ones stop
        this.restreaming = false;
        this.kind = null;       // 'mjpeg', 'stream' (MediaSource) or 'file' (one video file)
        this.frames = [];       // MJPEG: loaded frames
        this.loaded = 0;        // time of the newest loaded chunk
        this.noMore = false;    // the last load found no newer chunk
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
            <div class="timeshift-title">
                <span class="timeshift-rec-dot"></span>
                <span class="timeshift-name"></span>
                <span class="timeshift-rec-text">REC</span>
            </div>
            <div class="timeshift-scenes"></div>
            <div class="timeshift-clock hidden"></div>
            <div class="timeshift-top-right">
                <button class="timeshift-clock-btn" aria-pressed="false"><span class="material-icons">schedule</span></button>
                <button class="timeshift-record" title="Start Recording">
                    <span class="material-icons">fiber_manual_record</span>
                    <span class="timeshift-record-label">Record</span>
                </button>
            </div>
            <div class="fsc-bar timeshift-bar">
                <div class="fsc-track">
                    <div class="timeshift-track">
                        <input class="timeshift-progress" type="range" min="0" max="1" step="any" value="1" aria-label="Position">
                        <div class="timeshift-markers"></div>
                        <div class="fsc-scene-moment timeshift-scene-moment hidden">
                            <span class="fsc-scene-moment-label"><span class="timeshift-moment-name"></span><span class="timeshift-moment-text"></span></span>
                        </div>
                    </div>
                    <button class="timeshift-live" title="Go to live">LIVE</button>
                </div>
                <div class="fsc-left">
                    <button class="fsc-pin timeshift-pin" title="Pin: the controls stay"><span class="material-icons">push_pin</span></button>
                    <span class="fsc-time timeshift-time"><span class="timeshift-place">LIVE</span><small class="timeshift-behind"></small></span>
                </div>
                ${FullscreenControls.transport('timeshift-play', [1, 5, 15])}
            </div>
            <button class="fsc-studio-events timeshift-event hidden" title="Events: the Events sidebar over the video. The recording goes on." aria-label="Events">
                <span class="material-icons">local_offer</span>
            </button>
            <button class="fsc-studio-events fsc-jump timeshift-jump" title="Jump to" aria-label="Jump to">
                <span class="material-icons">format_list_bulleted</span>
            </button>`;
        this.container.appendChild(this.layer);
        this.video = this.layer.querySelector('.timeshift-video');
        this.frame = this.layer.querySelector('.timeshift-frame');
        this.flashEl = this.layer.querySelector('.timeshift-flash');
        this.playBtn = this.layer.querySelector('.timeshift-play');
        this.placeEl = this.layer.querySelector('.timeshift-place');
        this.behindEl = this.layer.querySelector('.timeshift-behind');
        this.clockEl = this.layer.querySelector('.timeshift-clock');
        this.clockBtn = this.layer.querySelector('.timeshift-clock-btn');
        this.progress = this.layer.querySelector('.timeshift-progress');
        this.liveBtn = this.layer.querySelector('.timeshift-live');
        this.pinBtn = this.layer.querySelector('.timeshift-pin');
        this.recordBtn = this.layer.querySelector('.timeshift-record');
        this.titleEl = this.layer.querySelector('.timeshift-title');
        this.scenesEl = this.layer.querySelector('.timeshift-scenes');
        this.markersEl = this.layer.querySelector('.timeshift-markers');
        this.momentEl = this.layer.querySelector('.timeshift-scene-moment');
        this.momentId = null; // the scene or event jumped to: its time is shown below the bar
        // Like the Record button of the top bar (hidden in fullscreen): all cameras
        this.recordBtn.addEventListener('click', () => this.app.recordingController.toggleRecordingAll());
        this.clockBtn.addEventListener('click', () => this.setTimeOfDay(!this.clockOn));
        this.eventBtn = this.layer.querySelector('.timeshift-event');
        this.eventBtn.addEventListener('click', () => this.openEvents());
        this.layer.querySelector('.timeshift-jump').addEventListener('click', () => this.app.liveJump.open(this));
        this.pinned = TimeshiftPlayer.storedPin();

        // No click here may reach the video box (it shows error details)
        this.layer.addEventListener('click', (e) => e.stopPropagation());
        this.layer.querySelector('.timeshift-taps').addEventListener('click', (e) => this.onTap(e));
        this.playBtn.addEventListener('click', () => this.togglePlay());
        this.liveBtn.addEventListener('click', () => this.goLive());
        this.layer.querySelectorAll('[data-jump]').forEach(button => {
            button.addEventListener('click', () => this.seekBy(Number(button.dataset.jump)));
        });
        this.layer.querySelectorAll('[data-frame]').forEach(button => {
            button.addEventListener('click', () => this.step(Number(button.dataset.frame)));
        });
        this.pinBtn.addEventListener('click', () => this.setPinned(!this.pinned));
        this.setPinned(this.pinned);
        this.progress.addEventListener('input', () => {
            this.scrubbing = true;
            this.seekTo(Number(this.progress.value));
            this.showControls();
        });
        this.progress.addEventListener('change', () => {
            this.scrubbing = false;
            this.showControls();
        });
        this.video.addEventListener('timeupdate', () => this.onVideoTime());
        this.video.addEventListener('ended', () => this.onFileEnd());

        // Only the fullscreen box is visible: show the app's toast in it, at the top
        this.toast = document.getElementById('toast');
        this.toastHome = this.toast.parentNode;
        this.toast.classList.add('timeshift-toast');
        this.layer.appendChild(this.toast);

        this.ticker = setInterval(() => this.tick(), 250);
        this.showClock();
        this.showControls();
        this.render();
    }

    /** Remove the controls and free the memory. */
    close() {
        this.app.liveEvents.close();
        this.app.liveJump.close();
        clearInterval(this.ticker);
        cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
        cancelAnimationFrame(this.clockRequest);
        this.pauseLive(false);
        clearTimeout(this.tapTimer);
        clearTimeout(this.hideTimer);
        clearTimeout(this.flashTimer);
        this.load++;
        this.stopPlayback();
        this.toast.classList.remove('timeshift-toast');
        this.toastHome.appendChild(this.toast);
        this.layer.remove();
        this.container.classList.remove('timeshift-controls-hidden');
    }

    /**
     * How far back rewinding goes (ms), or null: nothing to rewind.
     * The recording's start, also across its parts, but not further back
     * than the rewind limit (Settings; 0: no limit).
     */
    get oldest() {
        const first = TimeshiftPlayer.recordingStart(this.app, this.cameraId);
        if (first === null) return null;
        const limitMs = (this.app.settings.timeshiftMinutes || 0) * 60000;
        return limitMs > 0 ? Math.max(first, Date.now() - limitMs) : first;
    }

    /** When this recording began (ms), with all its parts. Null: the camera does not record. */
    static recordingStart(app, cameraId) {
        const start = app.recordingStartTimes.get(cameraId);
        if (start === undefined) return null;
        return Math.min(start, app.videoRecorders.get(cameraId)?.startedAt ?? start);
    }

    /** Collect taps; act when no more tap comes. */
    onTap(e) {
        // Controls hidden: the first tap only shows them
        if (this.taps === 0 && this.container.classList.contains('timeshift-controls-hidden')) {
            this.showControls();
            return;
        }
        this.taps++;
        const box = e.currentTarget.getBoundingClientRect();
        const direction = e.clientX < box.left + box.width / 2 ? -1 : 1;
        clearTimeout(this.tapTimer);
        this.tapTimer = setTimeout(() => {
            const taps = this.taps;
            this.taps = 0;
            if (taps === 1) {
                // Like a video player: play or pause (nothing recorded yet: the controls)
                if (this.oldest !== null) this.togglePlay();
                else this.toggleControls();
            } else {
                this.seekBy(direction * (taps === 2 ? 5 : 15));
            }
        }, TimeshiftPlayer.TAP_WINDOW);
    }

    // ── The clock ───────────────────────────────────────────────────────────

    /** Kept for each camera. */
    get clockOn() {
        return Boolean(this.app.cameraManager.getCamera(this.cameraId)?.clock);
    }

    setTimeOfDay(on) {
        this.app.cameraManager.updateCamera(this.cameraId, { clock: on });
        const recorder = this.app.videoRecorders.get(this.cameraId);
        if (recorder) {
            recorder.clock = on;
            // A running recording cannot change where its picture comes from
            if (recorder.isRecording && !recorder.draws) {
                this.app.showToast(`The recording goes on ${on ? 'without' : 'with'} the clock. The next one has ${on ? 'it' : 'none'}.`);
            }
        }
        this.showClock();
        this.showControls();
    }

    /** The clock over the live picture, at the place it has in the recording. Rewound: it is in the recorded picture. */
    showClock() {
        const on = this.clockOn;
        this.clockBtn.classList.toggle('active', on);
        this.clockBtn.setAttribute('aria-pressed', String(on));
        this.clockBtn.title = on ? 'Clock on: click to hide the time of day' : 'Show the time of day on the picture and in the recording';
        cancelAnimationFrame(this.clockRequest);
        this.clockEl.classList.toggle('hidden', !on || !this.live);
        if (!on) {
            this.titleEl.style.top = '';
            return;
        }
        this.placeClock();
        const tick = () => {
            this.clockEl.classList.toggle('hidden', !this.live);
            if (this.live) this.clockEl.textContent = BaseRecorder.clockText();
            this.clockRequest = requestAnimationFrame(tick);
        };
        tick();
    }

    placeClock() {
        const media = document.getElementById(`video-${this.cameraId}`);
        const { rotation } = this.app.cameraController.localTurn(this.cameraId);
        const size = [media.videoWidth || media.naturalWidth || 16, media.videoHeight || media.naturalHeight || 9];
        const [width, height] = rotation % 180 ? size.reverse() : size;
        const { clientWidth, clientHeight } = this.layer;
        const scale = Math.min(clientWidth / width, clientHeight / height);
        const textSize = BaseRecorder.clockSize(width * scale, height * scale);
        const top = (clientHeight - height * scale) / 2;
        this.clockEl.style.left = `${(clientWidth - width * scale) / 2}px`;
        this.clockEl.style.top = `${top}px`;
        this.clockEl.style.fontSize = `${textSize}px`;
        // The camera name is in that corner too: then it goes below the clock
        const { offsetHeight } = this.titleEl;
        this.titleEl.style.top = top < 12 + offsetHeight ? `${Math.max(12, top + textSize * 1.4 + 6)}px` : '';
    }

    /** Pinned: the controls stay (no hiding, also not with a tap). Kept for the next time. */
    setPinned(on) {
        this.pinned = on;
        this.pinBtn.classList.toggle('active', on);
        this.pinBtn.title = on ? 'Pinned: tap to let the controls hide again' : 'Pin: the controls stay';
        try {
            localStorage.setItem(TimeshiftPlayer.PIN_KEY, on ? '1' : '');
        } catch (error) {
            // Only a convenience
        }
        this.showControls();
    }

    static storedPin() {
        try {
            return localStorage.getItem(TimeshiftPlayer.PIN_KEY) === '1';
        } catch (error) {
            return false;
        }
    }

    toggleControls() {
        if (this.pinned) return;
        if (this.container.classList.contains('timeshift-controls-hidden')) {
            this.showControls();
        } else {
            this.container.classList.add('timeshift-controls-hidden');
        }
    }

    /** Show the controls; while playing, hide them again after a while. */
    showControls() {
        this.container.classList.remove('timeshift-controls-hidden');
        this.render();
        clearTimeout(this.hideTimer);
        if (this.playing && !this.pinned && !this.scrubbing) {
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
        this.toast.classList.add('toast-center'); // where the jumps show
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
        } else if (this.kind === 'mjpeg') {
            this.setClock();
        } else if (this.kind) {
            this.video.play().catch(() => {});
        }
        this.showControls();
        this.render();
    }

    /** Jump. Then show how far it really went: not before the start, and from live at least NEWEST. */
    async seekBy(seconds) {
        this.showControls();
        if (!this.hasData()) return;
        const wasLive = this.live;
        const now = Date.now();
        const from = wasLive ? now : this.position;
        const time = from + seconds * 1000;
        const jump = this.lastJump = (this.lastJump || 0) + 1;
        await this.seekTo(seconds < 0 && this.playing ? Math.min(time, now - TimeshiftPlayer.NEWEST) : time);
        if (this.lastJump !== jump) return; // a newer jump shows its own
        const moved = Math.round((this.position - from) / 1000);
        if (this.live) {
            if (!wasLive) this.flash('LIVE');
        } else if (moved) {
            this.flash(`${moved > 0 ? '+' : '−'}${Math.abs(moved)} s`);
        }
    }

    /** Pause and go one frame back (-1) or forward (1). Live: first the newest frame. */
    async step(direction) {
        if (!this.hasData()) return;
        this.playing = false;
        this.video.pause();
        if (this.live) await this.seekTo(Date.now());
        if (!this.live) { // still live: nothing is stored yet
            const next = this.frames[this.frames.indexOf(this.shownFrame) + direction]; // MJPEG
            await this.seekTo(next ? next.timestamp : this.position + direction * TimeshiftPlayer.FRAME);
        }
        this.showControls();
    }

    /**
     * Show the picture at time `time` (ms). One load at a time: while one
     * runs, only the newest place waits (a drag asks for many). Before, each
     * move started its own load: 89 in a 2 s drag, and few pictures showed.
     */
    seekTo(time) {
        this.wanted = time;
        if (!this.seeking) {
            this.seeking = (async () => {
                try {
                    while (this.wanted !== undefined) {
                        const next = this.wanted;
                        this.wanted = undefined;
                        await this.seekOnce(next);
                    }
                } finally {
                    this.seeking = null;
                }
            })();
        }
        return this.seeking;
    }

    /** Near the end: live. */
    async seekOnce(time) {
        if (time >= Date.now() - 1000 && this.playing) {
            this.goLive();
            return;
        }
        time = Math.max(time, this.oldest);
        const load = ++this.load;
        // Already loaded: just jump there
        if (this.jumpTo(time)) return;
        this.position = time;

        // Start at a key frame (video) or at the frame shown at `time` (MJPEG).
        // Only this recording: older data in the cache is from an earlier one.
        const cache = this.app.cacheManager;
        const ahead = this.scrubbing ? TimeshiftPlayer.SCRUB_AHEAD : TimeshiftPlayer.AHEAD;
        // The newest frames are not stored yet: only needed near now
        if (time + ahead > Date.now() - TimeshiftPlayer.AHEAD) await this.app.videoRecorders.get(this.cameraId)?.flush();
        const first = await cache.getRecordingStart(this.cameraId, time, this.oldest);
        const from = first && !(first.type === 'mjpeg-frame' && time - first.timestamp > 1000) ? first.timestamp : time;
        const chunks = await cache.getRecordingChunks(this.cameraId, from, time + ahead);
        if (load !== this.load) return; // a newer seek came
        if (chunks.length === 0) {
            this.goLive();
            return;
        }
        const last = chunks[chunks.length - 1];
        if ((last.end ?? last.timestamp) < time) {
            // After the newest data (pause while live): show its end
            time = this.position = last.timestamp;
        }

        // Streaming already: the new pieces into the same stream. No new
        // player and decoder for each place of a drag.
        if (this.kind === 'stream' && chunks[0].t0 >= this.base) {
            this.position = time;
            this.loaded = last.timestamp;
            this.noMore = false;
            await this.restream(chunks, time, this.session);
            this.render();
            return;
        }
        this.stopPlayback();
        const session = this.session;
        this.position = time;
        this.loaded = last.timestamp;
        this.noMore = false;
        if (chunks[0].type === 'mjpeg-frame') {
            this.kind = 'mjpeg';
            this.frames = chunks;
            this.setClock();
            this.showMedia(this.frame);
            this.showFrame();
            if (!this.frameRequest) this.animate();
        } else if (VideoRecorder.canStream(chunks[0].mimeType)) {
            await this.startStream(chunks, time, session);
        } else {
            await this.startFile(chunks, time, session);
        }
        this.render();
    }

    /** `time` is in what is loaded: jump there, without loading again. */
    jumpTo(time) {
        if (this.kind === 'mjpeg' && this.frames.length && time >= this.frames[0].timestamp && time <= this.loaded) {
            this.position = time;
            this.setClock();
            this.showFrame();
        } else if (this.kind === 'stream' && this.inBuffer((time - this.base) / 1000)) {
            this.position = time;
            this.video.currentTime = (time - this.base) / 1000;
        } else {
            return false;
        }
        this.render();
        return true;
    }

    inBuffer(seconds) {
        const ranges = this.video.buffered;
        for (let i = 0; i < ranges.length; i++) {
            if (seconds >= ranges.start(i) && seconds <= ranges.end(i)) return true;
        }
        return false;
    }

    /**
     * Video: stream the pieces into the player (MediaSource). More pieces
     * are added while it plays, so it never has to load again.
     */
    async startStream(pieces, time, session) {
        const Source = window.MediaSource || window.ManagedMediaSource;
        const source = new Source();
        this.video.disableRemotePlayback = true; // needed by ManagedMediaSource (Safari)
        this.setUrl(URL.createObjectURL(source));
        this.video.src = this.url;
        await new Promise(resolve => source.addEventListener('sourceopen', resolve, { once: true }));
        if (session !== this.session) return;
        this.buffer = source.addSourceBuffer(pieces[0].mimeType);
        this.base = null;   // video time 0 is this time (ms)
        this.stream = null; // recording of the last added piece
        this.keys = [];     // video times (s) of the added key frames
        this.appending = Promise.resolve();
        await this.append(pieces, session);
        if (session !== this.session) return;
        this.kind = 'stream'; // ready: now it may load more
        this.video.currentTime = (time - this.base) / 1000;
        this.skipGap(); // not before the first frame: Firefox waits there, it does not jump
        this.showMedia(this.video);
        this.video.autoplay = this.playing;
        if (this.playing) this.video.play().catch(() => {});
    }

    /** Another place in the stream: what is loaded goes, the new pieces come. */
    async restream(pieces, time, session) {
        this.appendId++;
        this.restreaming = true;
        try {
            await this.appending;
            if (session !== this.session) return;
            const ranges = this.buffer.buffered;
            if (ranges.length) {
                await new Promise(resolve => {
                    this.buffer.addEventListener('updateend', resolve, { once: true });
                    this.buffer.remove(0, ranges.end(ranges.length - 1));
                });
            }
            this.keys = [];
            // First pieces enough to seek at once; the rest follows without holding up the jump
            const split = pieces.findIndex((p, i) => i > 0 && p.timestamp > time + TimeshiftPlayer.SCRUB_AHEAD);
            const head = split > 0 ? pieces.slice(0, split) : pieces;
            const tail = split > 0 ? pieces.slice(split) : [];
            await this.append(head, session, false);
            if (session !== this.session) return;
            this.video.currentTime = (time - this.base) / 1000;
            this.skipGap();
            if (tail.length) this.append(tail, session);
        } finally {
            this.restreaming = false;
        }
    }

    /** Add pieces to the stream, one after the other. */
    append(pieces, session, trim = true) {
        const id = this.appendId;
        this.appending = this.appending.then(async () => {
            for (const piece of pieces) {
                if (session !== this.session || id !== this.appendId) return;
                if (piece.stream !== this.stream) {
                    if (!piece.header) continue; // a new recording must start with its file start
                    this.stream = piece.stream;
                    // Time 0: the start of the recording, so later places fit into this stream
                    if (this.base === null) this.base = Math.min(piece.t0, this.oldest ?? piece.t0);
                    // Recordings follow each other in real time
                    this.buffer.timestampOffset = (piece.t0 - this.base) / 1000;
                    await this.appendData(piece.header, session);
                }
                if (piece.key) this.keys.push((piece.timestamp - this.base) / 1000);
                await this.appendData(piece.data, session);
            }
            if (trim) await this.trim(session);
        }).catch(error => console.warn('Timeshift playback failed:', error));
        return this.appending;
    }

    async appendData(blob, session) {
        const data = await blob.arrayBuffer();
        if (session !== this.session) return;
        await new Promise((resolve, reject) => {
            this.buffer.addEventListener('updateend', resolve, { once: true });
            this.buffer.addEventListener('error', reject, { once: true });
            this.buffer.appendBuffer(data);
        });
    }

    /**
     * Free what was played long ago. Only up to a key frame: the browser also
     * drops the frames after the freed part up to the next key frame
     * (Firefox makes key frames rarely). Waits until it is done: the next
     * append needs the buffer.
     */
    async trim(session) {
        if (session !== this.session) return;
        const keepFrom = this.video.currentTime - TimeshiftPlayer.KEEP / 1000;
        const until = this.keys.filter(t => t <= keepFrom).pop();
        const ranges = this.buffer.buffered;
        // A little before the key frame: removing up to its exact time may
        // take the key frame too (rounding; Firefox), and all frames after it
        const end = until === undefined ? 0 : until - 0.05;
        if (!(ranges.length && ranges.start(0) < end - TimeshiftPlayer.FREE_STEP / 1000)) return;
        this.keys = this.keys.filter(t => t >= until);
        await new Promise(resolve => {
            this.buffer.addEventListener('updateend', resolve, { once: true });
            this.buffer.remove(0, end);
        });
    }

    /** No MediaSource for this type: play the pieces as one file. */
    async startFile(pieces, time, session) {
        const blob = await VideoRecorder.buildVideo(pieces);
        if (session !== this.session) return;
        this.kind = 'file';
        this.base = pieces.find(p => p.key).timestamp;
        this.setUrl(URL.createObjectURL(blob));
        this.video.autoplay = this.playing;
        this.video.src = this.url;
        this.video.currentTime = Math.max(0, (time - this.base) / 1000);
        this.showMedia(this.video);
    }

    /** The file played to its end: load it again with the newer pieces, or go live. */
    async onFileEnd() {
        if (this.kind !== 'file') return;
        const session = this.session;
        const newer = await this.app.cacheManager.getRecordingChunks(this.cameraId, this.loaded + 1, Date.now());
        if (session !== this.session) return;
        if (newer.length === 0) {
            this.goLive();
        } else {
            this.seekTo(this.loaded + 1);
        }
    }

    onVideoTime() {
        if (this.live || this.restreaming || this.kind === 'mjpeg' || this.base === undefined || this.base === null) return;
        this.position = this.base + this.video.currentTime * 1000;
    }

    /** MJPEG: the position moves with the real time, from here on. */
    setClock() {
        this.clockStart = performance.now();
        this.clockPosition = this.position;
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

    /** Each screen frame: move MJPEG playback on. */
    animate() {
        this.frameRequest = null;
        if (this.kind !== 'mjpeg') return; // only MJPEG needs each screen frame
        this.frameRequest = requestAnimationFrame(() => this.animate());
        if (!this.playing) return;
        this.position = this.clockPosition + (performance.now() - this.clockStart);
        this.showFrame();
    }

    /** Every 250 ms: load more if needed, go live at the end, update the bar. */
    tick() {
        if (this.clockOn) this.placeClock(); // the screen may have turned
        if (!this.live && !this.restreaming && this.playing && this.kind) {
            if (this.kind === 'stream') this.skipGap();
            if (this.atEnd() && this.noMore) {
                this.goLive();
                return;
            }
            if (this.loaded - this.position < TimeshiftPlayer.AHEAD / 2) this.loadMore();
        }
        this.render();
    }

    /**
     * A gap in the video (between two recordings, or before the first
     * frame): jump over it. Chrome does that for small gaps, Firefox not.
     */
    skipGap() {
        const time = this.video.currentTime;
        const ranges = this.video.buffered;
        if (ranges.length && time < ranges.start(0)) {
            this.video.currentTime = ranges.start(0);
            return;
        }
        for (let i = 1; i < ranges.length; i++) {
            if (time >= ranges.end(i - 1) - 0.3 && time < ranges.start(i)) {
                this.video.currentTime = ranges.start(i);
                return;
            }
        }
    }

    /** Played all that is loaded? */
    atEnd() {
        if (this.kind === 'mjpeg') return this.position > this.loaded;
        if (this.kind === 'file') return false; // its "ended" event says it
        const ranges = this.video.buffered;
        // No range yet: not ready, not the end (Firefox shows none for a moment)
        return ranges.length > 0 && this.video.currentTime >= ranges.end(ranges.length - 1) - 0.3;
    }

    /** Load the chunks after the loaded ones. */
    async loadMore() {
        if (this.loading || this.kind === 'file') return;
        this.loading = true;
        const session = this.session;
        try {
            const cache = this.app.cacheManager;
            let chunks = await cache.getRecordingChunks(this.cameraId, this.loaded + 1, this.position + TimeshiftPlayer.AHEAD);
            if (chunks.length === 0) {
                // A gap (between two recordings): load from the next chunk on
                const [next] = await cache.getRecordingChunks(this.cameraId, this.loaded + 1, Date.now(), 1);
                if (next) chunks = await cache.getRecordingChunks(this.cameraId, next.timestamp, next.timestamp + TimeshiftPlayer.AHEAD);
            }
            if (session !== this.session) return;
            this.noMore = chunks.length === 0;
            if (this.noMore) return;
            this.loaded = chunks[chunks.length - 1].timestamp;
            if (this.kind === 'mjpeg') {
                // Keep a few seconds back, for the frame shown now
                this.frames = this.frames.filter(f => f.timestamp >= this.position - 5000).concat(chunks);
            } else {
                await this.append(chunks, session);
            }
        } finally {
            this.loading = false;
        }
    }

    goLive() {
        this.scrubbing = false;
        this.momentId = null;
        this.wanted = undefined; // a place that still waits: not after this
        this.load++;
        this.position = null;
        this.playing = true;
        this.stopPlayback();
        this.showMedia(null);
        this.render();
    }

    /** End the shown playback and free its memory. */
    stopPlayback() {
        this.session++;
        this.kind = null;
        this.frames = [];
        this.shownFrame = null;
        this.buffer = null;
        this.base = null;
        this.loading = false;
        this.video.pause();
        if (this.video.getAttribute('src')) {
            this.video.removeAttribute('src');
            this.video.load();
        }
        this.setUrl(null);
    }

    /** Show one playback element over the live picture, or none (live). */
    showMedia(element) {
        this.video.classList.toggle('hidden', element !== this.video);
        this.frame.classList.toggle('hidden', element !== this.frame);
        this.pauseLive(Boolean(element));
    }

    /**
     * While the player shows its own picture, the live picture behind it is
     * not seen: pause it, less work for weak devices. Only a live stream
     * (phone camera): it is live again at once on play. Not when the
     * recording takes its picture from it.
     */
    pauseLive(pause) {
        const live = document.getElementById(`video-${this.cameraId}`);
        if (!live || !live.srcObject) return;
        if (!pause) {
            if (this.pausedLive) live.play().catch(() => {});
            this.pausedLive = false;
            return;
        }
        const recorder = this.app.videoRecorders.get(this.cameraId);
        if (this.pausedLive || live.paused || (recorder && recorder.isRecording && recorder.needsElement)) return;
        live.pause();
        this.pausedLive = true;
    }

    setUrl(url) {
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = url;
    }

    render() {
        if (this.container.classList.contains('timeshift-controls-hidden')) return;
        const now = Date.now();
        this.renderRecord();
        Utils.setText(this.playBtn.querySelector('.material-icons'), this.playing ? 'pause' : 'play_arrow');
        TimeshiftPlayer.setProp(this.playBtn, 'title', this.playing ? 'Pause' : 'Play');
        this.liveBtn.classList.toggle('is-live', this.live);
        const start = TimeshiftPlayer.recordingStart(this.app, this.cameraId); // null: the recording just ended
        const clock = (ms) => FullscreenControls.format(Math.max(0, ms) / 1000);
        Utils.setText(this.placeEl, this.live ? 'LIVE' : start === null ? '' : `${clock(this.position - start)} / ${clock(now - start)}`);
        Utils.setText(this.behindEl, this.live ? '' : `−${clock(now - this.position)}`);
        // Live without a recording: nothing to show on the bar. Leave it alone,
        // so it is not drawn again over the video 4 times a second.
        const oldest = this.oldest;
        TimeshiftPlayer.setProp(this.progress, 'disabled', oldest === null);
        this.renderMarkers(oldest, now);
        this.renderSceneMoment(oldest, now);
        if (oldest === null) {
            TimeshiftPlayer.setProp(this.progress, 'min', '0');
            TimeshiftPlayer.setProp(this.progress, 'max', '1');
            TimeshiftPlayer.setProp(this.progress, 'value', '1'); // live: at the end
            return;
        }
        this.progress.min = oldest;
        this.progress.max = now;
        this.progress.value = this.live ? now : this.position;
    }

    /**
     * Below the bar, after a jump to a scene or event: "Scene B: 1:05" or
     * "Goal: 1:05", at its place on the bar.
     */
    renderSceneMoment(oldest, now) {
        const scene = this.momentId && this.app.sceneManager.getScene(this.momentId);
        const event = this.momentId && !scene && this.app.liveEvents.marks(this.cameraId).find(m => m.id === this.momentId);
        const time = scene ? scene.tagTimestamp : event?.time;
        const shown = Boolean(time) && oldest !== null && time >= oldest;
        this.momentEl.classList.toggle('hidden', !shown);
        if (!shown) return;
        // Its time like the time of the bar: from the start of the recording
        const clock = FullscreenControls.format((time - oldest) / 1000);
        Utils.setText(this.momentEl.querySelector('.timeshift-moment-name'), event ? event.name : '');
        Utils.setText(this.momentEl.querySelector('.timeshift-moment-text'), event ? `: ${clock}` : `Scene ${scene.label || 'A'}: ${clock}`);
        if (event) TimeshiftPlayer.paintEvent(this.momentEl, event.color);
        else SportsDashcamApp.paintScene(this.momentEl, scene.label || 'A');
        const share = (time - oldest) / Math.max(1, now - oldest);
        const box = this.momentEl.firstElementChild;
        TimeshiftPlayer.setProp(box.style, 'left', `${(share * 100).toFixed(3)}%`);
        box.classList.toggle('flip', share > 0.6); // else it runs off the right end
    }

    /**
     * The Adjust dialog for the scene below the bar (from the menu of its marker): move it, delete it, set
     * its event. Its time line: seconds from the oldest moment to now.
     */
    adjustScene() {
        const scene = this.app.sceneManager.getScene(this.momentId);
        const from = this.oldest;
        const host = {
            ...this.adjustHost(from),
            saveScene: async (t, change) => {
                const saved = this.app.sceneManager.adjustScene(t.id, change);
                this.markersEl.dataset.key = ''; // drawn again at its new place
                this.render();
                if (change.begin !== undefined) {
                    const recorder = this.app.videoRecorders.get(this.cameraId);
                    if (recorder) {
                        const result = await recorder.createClipFromCache(0, saved.clipId, from + change.begin * 1000, from + change.end * 1000);
                        if (result.success) {
                            const { duration, frameCount, thumbnail } = result;
                            this.app.sceneUI.refreshScene(this.app.sceneManager.updateScene(saved.id, { duration, frameCount, thumbnail }));
                        }
                    }
                }
            },
            deleteScene: async (t) => {
                await this.app.sceneUI.removeScene(t.id);
                this.momentId = null;
                this.render();
            },
            openIn: (t, view) => this.openSceneIn(t, view) // "Open in ..." of the Adjust dialog
        };
        this.app.editorUI.analysis.adjust.open({ scene: { scene, time: (scene.tagTimestamp - from) / 1000 } }, host);
    }

    /** The Adjust dialog for an event or substitution: its time, and the scene around it. */
    adjustEvent({ item, time }) {
        const ui = this.app.liveEvents.adjustUi(this.cameraId, time);
        this.app.editorUI.analysis.adjust.open(item, { ...this.adjustHost(ui.start), ui });
    }

    /** The player for the Adjust dialog. Its time line: seconds from `from` (ms) to now. It stands still. */
    adjustHost(from) {
        const span = Date.now() - from;
        if (this.playing) this.togglePlay();
        const seek = (seconds) => this.seekTo(from + seconds * 1000);
        const player = this;
        return {
            player: {
                duration: span / 1000,
                frame: TimeshiftPlayer.FRAME / 1000,
                playing: false,
                get time() { return ((player.position ?? from + span) - from) / 1000; },
                seek
            },
            media: () => (this.kind === 'mjpeg' ? this.frame : this.video),
            seek
        };
    }

    /**
     * Open a scene in QuickDraw or the Studio (`view`). Closing it comes back here.
     */
    async openSceneIn(scene, view) {
        return this.app.recordingController.openSceneInEditor(this.app.sceneManager.getScene(scene.id), null, view);
    }

    /** Where a scene's scene starts (ms): the time before the scene, before its moment. */
    static savedSceneStart(scene, settings) {
        const before = scene.preTagDuration ?? settings.preTagDuration;
        return scene.tagTimestamp - before * 1000;
    }

    /**
     * A marker on the bar at each scene and event of this camera that can be
     * rewound to. A tap jumps to its start. Right click or long press: a menu.
     */
    renderMarkers(oldest, now) {
        const scenes = oldest === null ? [] : this.app.sceneManager.getAllScenes()
            .filter(t => t.cameraId === this.cameraId && t.tagTimestamp >= oldest && t.tagTimestamp <= now);
        const events = oldest === null ? [] : this.app.liveEvents.marks(this.cameraId).filter(m => m.time >= oldest && m.time <= now);
        const key = [...scenes.map(t => `${t.id}${t.label}`), ...events.map(m => JSON.stringify(m))].join();
        if (this.markersEl.dataset.key !== key) {
            this.markersEl.dataset.key = key;
            this.markersEl.innerHTML = '';
            events.forEach(event => this.markersEl.appendChild(this.eventMarker(event)));
            scenes.forEach(scene => {
                const marker = document.createElement('button');
                const label = scene.label || 'A';
                marker.className = 'player-scene-marker timeshift-marker'; // looks like in the full video player
                marker.dataset.time = scene.tagTimestamp;
                marker.title = `Scene ${label}: jump to its start. Long press: menu`;
                marker.textContent = label;
                SportsDashcamApp.paintScene(marker, label);
                marker.addEventListener('click', () => {
                    this.flash(`Scene ${label}`);
                    this.momentId = scene.id;
                    this.seekTo(TimeshiftPlayer.savedSceneStart(scene, this.app.settings));
                });
                // Like in the full video player: "Adjust" or "Open in ..."
                ContextMenu.attach(marker, (x, y) => ContextMenu.open([
                    { icon: 'tune', text: 'Adjust', run: () => {
                        this.momentId = scene.id; // its time shows below the bar
                        this.adjustScene();
                    } },
                    { icon: 'open_in_new', text: 'Open in ...', run: () => this.app.openInMenu(scene, null, { at: { x, y }, open: (view) => this.openSceneIn(scene, view) }) }
                ], x, y));
                this.markersEl.appendChild(marker);
            });
        }
        // Their place moves as the bar grows
        const span = Math.max(1, now - oldest);
        this.markersEl.querySelectorAll('.timeshift-marker').forEach(marker => {
            const share = (Number(marker.dataset.time) - oldest) / span;
            TimeshiftPlayer.setProp(marker.style, 'left', `calc(8px + (100% - 16px) * ${share.toFixed(4)})`);
        });
    }

    /** The marker of an event: a circle like for a scene, in its color, with its initials. */
    eventMarker(event) {
        const { id, time, start, name, color } = event;
        const marker = document.createElement('button');
        marker.className = 'player-scene-marker timeshift-marker timeshift-event-marker';
        marker.dataset.time = time;
        marker.title = `${name}: jump to its start. Long press: menu`;
        marker.textContent = TimeshiftPlayer.initials(name);
        TimeshiftPlayer.paintEvent(marker, color);
        marker.addEventListener('click', () => {
            this.flash(name);
            this.momentId = id;
            this.seekTo(start);
        });
        ContextMenu.attach(marker, (x, y) => ContextMenu.open([
            { icon: 'tune', text: 'Adjust', run: () => {
                this.momentId = id; // its time shows at its dot
                this.adjustEvent(event);
            } }
        ], x, y));
        return marker;
    }

    /** "Goal" → "G", "Kick-off" → "KO", "3 points" → "3P". */
    static initials(name) {
        return name.split(/[\s-]+/).map(word => word.charAt(0)).join('').slice(0, 2).toUpperCase();
    }

    /** The color of an event (CSS: --scene-color, --scene-text): dark text on a light color. */
    static paintEvent(element, color) {
        const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
        element.style.setProperty('--scene-color', color);
        element.style.setProperty('--scene-text', r * 0.3 + g * 0.59 + b * 0.11 > 165 ? '#1a1a1a' : '#ffffff');
    }

    static setProp(element, name, value) {
        if (element[name] !== value) element[name] = value;
    }

    /**
     * Top left: the camera name and if this camera records (red dot, REC).
     * Top right: the Record button shows what the top bar's one shows.
     */
    renderRecord() {
        const camera = this.app.cameraManager.getCamera(this.cameraId);
        const recorder = this.app.videoRecorders.get(this.cameraId);
        Utils.setText(this.titleEl.querySelector('.timeshift-name'), camera ? camera.name : '');
        this.titleEl.classList.toggle('recording', Boolean(recorder && recorder.isRecording));

        const top = document.getElementById('startRecordingBtn');
        const recording = top.classList.contains('recording');
        this.recordBtn.classList.toggle('recording', recording);
        TimeshiftPlayer.setProp(this.recordBtn, 'disabled', top.disabled);
        TimeshiftPlayer.setProp(this.recordBtn, 'title', recording ? 'Stop Recording' : 'Start Recording');
        Utils.setText(this.recordBtn.querySelector('.material-icons'), recording ? 'stop' : 'fiber_manual_record');
        Utils.setText(this.recordBtn.querySelector('.timeshift-record-label'), recording ? 'Stop' : 'Record');
        this.renderScenes(recording);
    }

    /**
     * Top middle, only while recording: the scene buttons A, B, ... like the
     * scene bar (it scenes all recording cameras). They stay when the controls hide.
     */
    renderScenes(recording) {
        this.scenesEl.classList.toggle('hidden', !recording);
        this.eventBtn.classList.toggle('hidden', this.oldest === null); // this camera records
        const labels = this.app.settings.enabledTags;
        const shown = labels.map(label => label + this.app.sceneName(label)).join('');
        if (this.scenesEl.dataset.labels === shown) return;
        this.scenesEl.dataset.labels = shown;
        this.scenesEl.innerHTML = '';
        labels.forEach(label => {
            const color = SportsDashcamApp.SCENE_COLORS[label];
            const button = document.createElement('button');
            button.className = 'timeshift-scene';
            button.textContent = label;
            button.style.backgroundColor = color;
            button.title = this.app.sceneTitle(label);
            button.addEventListener('click', () => {
                // Rewound: scene the moment shown, not the live one
                if (this.live) {
                    this.app.recordingController.addSceneToAllCameras(label);
                    this.flash(`Scene saved: ${label}`);
                } else {
                    this.app.recordingController.addSceneToAllCameras(label, this.position);
                    this.flash(`Scene saved: ${label} at −${TimeshiftPlayer.format(Date.now() - this.position)}`);
                }
            });
            // Long press: pick event type, phase, team and players first. The moment of the press.
            SceneDetails.attach(this.app, button, label, (at, details) => {
                this.app.recordingController.addSceneToAllCameras(label, at, { details });
                this.flash(`Scene saved: ${label}`);
            }, () => (this.live ? Date.now() : this.position));
            this.scenesEl.appendChild(button);
        });
    }

    /**
     * The Events tab of the Studio over the video, for the moment shown now.
     * Live goes on meanwhile. Rewound: it waits, and plays on after a scene.
     */
    openEvents() {
        const { live, playing } = this;
        const at = live ? Date.now() : this.position;
        if (!live && playing) this.togglePlay();
        this.app.liveEvents.open(this.layer, this.cameraId, at, playing, (play) => {
            if (play && !this.playing) this.togglePlay();
        });
    }

    /** 75000 → "1:15" */
    static format(ms) {
        const seconds = Math.max(0, Math.round(ms / 1000));
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
}
