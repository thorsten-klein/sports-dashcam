/**
 * LiveStats - measure mode for live fullscreen. On with Settings → Debug,
 * or with "?debug=1" in the address.
 *
 * A small box on the picture shows why the picture may stall:
 *   - GAP: no new frame for a while (shown late)
 *   - LONG TASK / TIMER LATE: the page itself was busy
 *   - KEY, LOST, FREEZE, SIZE: what came from the phone (WebRTC stats)
 * Each line has the time since start, to see a rhythm (e.g. every 2 s).
 *
 * A second box on the left: the device. Pages cannot read the real CPU,
 * GPU or RAM load, so it shows what comes closest:
 *   - CPU: cores, pressure (newer Chrome), how busy this page was
 *   - GPU: name of the chip, screen redraws per second, frames the player dropped
 *   - RAM: memory of the device (rough) and of this page (Chrome)
 */
class LiveStats {
    static GAP_MS = 100;        // a frame later than this is a gap
    static LONG_MS = 50;        // a task longer than this blocks the page
    static TIMER_MS = 100;      // the page timer, to see if it runs late
    static MAX_EVENTS = 12;     // lines in the log

    /** On with "?debug=1" in the address. */
    static enabled(search = location.search) {
        return new URLSearchParams(search).get('debug') === '1';
    }

    /** `getPeer` returns the RTCPeerConnection of the camera, or null. */
    /** The kinds of events, with what each means (Settings → Developer). */
    static EVENTS = {
        'GAP': 'No new frame shown for a while',
        'PLAYER DROPPED': 'The player threw frames away',
        'LONG TASK': 'The page was blocked (Chrome)',
        'TIMER LATE': 'The page was blocked',
        'KEY': 'A key frame came from the phone',
        'LOST': 'Packets from the phone got lost',
        'DROPPED': 'Frames from the phone were dropped',
        'FREEZE': 'The video froze (WebRTC)',
        'SIZE': 'The phone changed the picture size'
    };

    /** `hidden`: kinds of events to leave out of the log. */
    constructor(video, getPeer, container, { hidden = [] } = {}) {
        this.hidden = new Set(hidden);
        this.video = video;
        this.getPeer = getPeer;
        this.container = container;
        this.events = [];
        this.values = {};
        this.prev = null;
        this.frames = 0;
        this.lastFrame = 0;
        this.stopped = false;
        this.busyMs = 0;        // ms this page was blocked in the last second
        this.redraws = 0;       // screen redraws in the last second
        this.pressure = null;   // CPU pressure: nominal, fair, serious, critical
        this.device = {};
    }

    start() {
        this.t0 = performance.now();
        this.box = document.createElement('div');
        this.box.className = 'live-stats live-stats-video';
        this.container.appendChild(this.box);
        this.deviceBox = document.createElement('div');
        this.deviceBox.className = 'live-stats live-stats-device';
        this.container.appendChild(this.deviceBox);
        this.gpu = LiveStats.gpuName();
        this.watchPressure();
        this.countRedraws();

        // Frames shown on the screen
        if (this.video && this.video.requestVideoFrameCallback) {
            const onFrame = (now, meta) => {
                if (this.stopped) return;
                this.frames++;
                if (this.lastFrame && now - this.lastFrame > LiveStats.GAP_MS) {
                    this.log('GAP', `${Math.round(now - this.lastFrame)} ms`);
                }
                this.lastFrame = now;
                this.values.shown = `${meta.width}x${meta.height}`;
                this.vfcHandle = this.video.requestVideoFrameCallback(onFrame);
            };
            this.vfcHandle = this.video.requestVideoFrameCallback(onFrame);
        } else {
            this.values.shown = 'no frame info in this browser';
        }

        // Page busy: long tasks (Chrome) and a timer that runs late (all browsers)
        try {
            this.observer = new PerformanceObserver(list => list.getEntries().forEach(e => {
                if (e.duration > LiveStats.LONG_MS) this.log('LONG TASK', `${Math.round(e.duration)} ms`);
            }));
            this.observer.observe({ entryTypes: ['longtask'] });
        } catch (error) {
            this.observer = null; // not in this browser: the timer still tells
        }
        let expected = performance.now() + LiveStats.TIMER_MS;
        this.timer = setInterval(() => {
            const late = performance.now() - expected;
            // Busy: how late the timer runs (works in all browsers)
            if (late > 0) this.busyMs += late;
            if (late > LiveStats.LONG_MS) this.log('TIMER LATE', `${Math.round(late)} ms`);
            expected = performance.now() + LiveStats.TIMER_MS;
        }, LiveStats.TIMER_MS);

        this.statsTimer = setInterval(() => this.readStats(), 1000);
        this.render();
    }

    stop() {
        this.stopped = true;
        clearInterval(this.timer);
        clearInterval(this.statsTimer);
        cancelAnimationFrame(this.redrawRequest);
        if (this.vfcHandle && this.video.cancelVideoFrameCallback) {
            this.video.cancelVideoFrameCallback(this.vfcHandle);
        }
        if (this.observer) this.observer.disconnect();
        if (this.pressureObserver) this.pressureObserver.disconnect();
        if (this.box) this.box.remove();
        if (this.deviceBox) this.deviceBox.remove();
    }

    /** Name of the graphics chip, from WebGL. '' when the browser hides it. */
    static gpuName() {
        try {
            const gl = document.createElement('canvas').getContext('webgl');
            if (!gl) return '';
            const info = gl.getExtension('WEBGL_debug_renderer_info');
            const name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '';
            const lose = gl.getExtension('WEBGL_lose_context');
            if (lose) lose.loseContext(); // free it again
            return String(name);
        } catch (error) {
            return '';
        }
    }

    /** CPU pressure (Compute Pressure API): only in newer Chrome. */
    watchPressure() {
        if (typeof PressureObserver === 'undefined') return;
        try {
            this.pressureObserver = new PressureObserver(records => {
                this.pressure = records[records.length - 1].state;
            });
            this.pressureObserver.observe('cpu', { sampleInterval: 1000 }).catch(() => {});
        } catch (error) {
            this.pressureObserver = null;
        }
    }

    /** Screen redraws: about 60 a second; fewer when the device cannot keep up. */
    countRedraws() {
        const next = () => {
            if (this.stopped) return;
            this.redraws++;
            this.redrawRequest = requestAnimationFrame(next);
        };
        this.redrawRequest = requestAnimationFrame(next);
    }

    /** Each second: the device values. */
    readDevice() {
        const d = this.device;
        d.redraws = this.redraws;
        this.redraws = 0;
        d.busy = Math.min(100, Math.round(this.busyMs / 10)); // ms of 1000 → %
        this.busyMs = 0;
        const quality = this.video && this.video.getVideoPlaybackQuality && this.video.getVideoPlaybackQuality();
        if (quality) {
            const dropped = quality.droppedVideoFrames;
            if (this.droppedBefore !== undefined && dropped > this.droppedBefore) {
                this.log('PLAYER DROPPED', `+${dropped - this.droppedBefore}`);
            }
            d.dropped = dropped - (this.droppedBefore ?? dropped);
            this.droppedBefore = dropped;
        }
        const memory = performance.memory;
        if (memory) d.heap = `${Math.round(memory.usedJSHeapSize / 1048576)} / ${Math.round(memory.jsHeapSizeLimit / 1048576)} MB`;
    }

    /** Seconds since start, like "12.34". */
    at() {
        return ((performance.now() - this.t0) / 1000).toFixed(2);
    }

    /** One line in the log, unless this kind is switched off (Settings → Developer). */
    log(kind, text = '') {
        if (this.hidden.has(kind)) return;
        this.events.unshift(`${this.at()} ${kind} ${text}`.trimEnd());
        this.events.length = Math.min(this.events.length, LiveStats.MAX_EVENTS);
        this.render();
    }

    /** Each second: what came from the phone. */
    async readStats() {
        const fps = this.frames;
        this.frames = 0;
        this.values.fpsShown = fps;
        this.readDevice();
        const peer = this.getPeer();
        if (!peer) {
            this.values.peer = 'no phone connection';
            this.render();
            return;
        }
        const stats = await peer.getStats();
        if (this.stopped) return;
        stats.forEach(s => {
            if (s.type === 'inbound-rtp' && s.kind === 'video') this.useInbound(s);
        });
        this.render();
    }

    useInbound(s) {
        const prev = this.prev;
        this.prev = s;
        const size = `${s.frameWidth}x${s.frameHeight}`;
        Object.assign(this.values, {
            peer: '',
            fpsIn: s.framesPerSecond ?? '?',
            size,
            decoder: s.decoderImplementation || '?'
        });
        if (!prev) return;
        const diff = (key) => (s[key] ?? 0) - (prev[key] ?? 0);
        const emitted = diff('jitterBufferEmittedCount');
        if (emitted > 0) this.values.buffer = `${Math.round(diff('jitterBufferDelay') / emitted * 1000)} ms`;
        const kbits = diff('bytesReceived') * 8 / 1000;
        this.values.rate = `${(kbits / 1000).toFixed(1)} Mbit/s`;
        if (diff('keyFramesDecoded') > 0) this.log('KEY', `+${diff('keyFramesDecoded')}`);
        if (diff('packetsLost') > 0) this.log('LOST', `+${diff('packetsLost')}`);
        if (diff('freezeCount') > 0) this.log('FREEZE', `+${diff('freezeCount')}`);
        if (diff('framesDropped') > 0) this.log('DROPPED', `+${diff('framesDropped')}`);
        const prevSize = `${prev.frameWidth}x${prev.frameHeight}`;
        if (prev.frameWidth && size !== prevSize) this.log('SIZE', `${prevSize} → ${size}`);
    }

    render() {
        if (!this.box) return;
        const v = this.values;
        const lines = [
            `shown ${v.fpsShown ?? '?'} fps  ${v.shown ?? ''}`,
            v.peer ? v.peer : `in ${v.fpsIn ?? '?'} fps  ${v.size ?? ''}  ${v.rate ?? ''}`,
            v.peer ? '' : `buffer ${v.buffer ?? '?'}  decoder ${v.decoder ?? '?'}`,
            `screen ${screen.width}x${screen.height} @${devicePixelRatio}`,
            '—',
            ...this.events
        ].filter(Boolean);
        this.box.textContent = lines.join('\n');
        this.renderDevice();
    }

    renderDevice() {
        if (!this.deviceBox) return;
        const d = this.device;
        const lines = [
            'CPU',
            `  cores ${navigator.hardwareConcurrency || '?'}`,
            `  pressure ${this.pressure || '? (not in this browser)'}`,
            `  page busy ${d.busy ?? '?'} %`,
            'GPU',
            `  ${this.gpu || '? (hidden by the browser)'}`,
            `  screen redraws ${d.redraws ?? '?'} /s`,
            `  player dropped ${d.dropped ?? '?'} /s`,
            'RAM',
            `  device ${navigator.deviceMemory ? `~${navigator.deviceMemory} GB` : '?'}`,
            `  page ${d.heap ?? '? (Chrome only)'}`
        ];
        this.deviceBox.textContent = lines.join('\n');
    }
}
