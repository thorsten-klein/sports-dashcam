/**
 * ScrubFrames - pictures of a video, ready for dragging through it.
 *
 * A tablet needs long to decode a frame far from where the video is. So
 * while the finger moves, a stored picture shows over the video at full
 * size, at once. When the drag rests, the video seeks to the exact frame.
 *
 * One picture per key frame (what a quick seek shows anyway), at most MAX
 * per video: a bar of 1000 pixels shows no more places. JPEGs up to WIDTH
 * pixels wide, kept in the store "frames". Made once, in the background,
 * coarse to fine: soon there is a picture near every place.
 */
class ScrubFrames {
    static WIDTH = 960;
    static QUALITY = 0.7;
    static MAX = 1200;
    static MIN_PICTURES = 60; // short clips (e.g. scenes): denser than sparse key frames
    static MIN_STEP = 0.2; // s: at most 5 pictures per second
    static BATCH = 10; // pictures per write
    static YIELD_MS = 30; // ms between pictures: leaves the decoder free for playback and seeks

    /** `cache`: CacheManager; `clipId`: where the pictures are kept. */
    constructor(cache, clipId, blob) {
        this.cache = cache;
        this.clipId = clipId;
        this.blob = blob;
        this.times = []; // seconds with a picture, sorted
        this.pictures = new Map(); // seconds -> JPEG
        this.stopped = false;
        this.paused = false;
        this.wake = null;
        this.ready = this.load().then(() => this.make()).catch(error => {
            if (!this.stopped) console.info('No pictures for dragging:', error.message);
        });
    }

    /** Pause while the video itself seeks: a second decoder slows seeks down. */
    pause() {
        this.paused = true;
    }

    resume() {
        this.paused = false;
        this.wake?.();
        this.wake = null;
    }

    async wait() {
        await new Promise(resolve => setTimeout(resolve, ScrubFrames.YIELD_MS));
        while (this.paused) await new Promise(resolve => { this.wake = resolve; });
    }

    stop() {
        this.stopped = true;
        this.resume();
        if (this.maker) {
            this.maker.removeAttribute('src');
            this.maker.load();
            URL.revokeObjectURL(this.makerUrl);
            this.maker = null;
        }
    }

    async load() {
        for (const { time, blob } of await this.cache.getFrames(this.clipId)) this.add(time, blob);
    }

    /** Keep a picture. False if there is one for this time already. */
    add(time, blob) {
        if (this.pictures.has(time)) return false;
        this.pictures.set(time, blob);
        let i = this.times.length;
        while (i > 0 && this.times[i - 1] > time) i--;
        this.times.splice(i, 0, time);
        return true;
    }

    static DENSE_FPS = 15; // pictures per second of a short part
    static DENSE_SPEED = 4; // it plays this fast to make them

    /**
     * Many pictures of a short part (from, to in s), like the Adjust dialog
     * shows: one per second is too few there. It plays the part once,
     * hidden and fast, and keeps a picture every 1/DENSE_FPS s. In memory
     * only, until dropDense().
     */
    async dense(from, to) {
        if (this.denseRange && this.denseRange[0] <= from && this.denseRange[1] >= to) return;
        this.dropDense();
        const run = this.denseRun = { stopped: false, times: [] };
        this.denseRange = [from, to];
        const video = document.createElement('video');
        if (!video.requestVideoFrameCallback) return; // an old browser: the key frames only
        video.muted = true;
        const url = URL.createObjectURL(this.blob);
        video.src = url;
        try {
            await ScrubFrames.event(video, 'loadedmetadata');
            video.currentTime = from;
            await ScrubFrames.event(video, 'seeked');
            const scale = Math.min(1, ScrubFrames.WIDTH / video.videoWidth);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            const ctx = canvas.getContext('2d');
            video.playbackRate = ScrubFrames.DENSE_SPEED;
            await new Promise(resolve => {
                let next = from;
                const grab = (now, meta) => {
                    const t = meta.mediaTime;
                    if (run.stopped || t >= to) return resolve();
                    if (t >= next) {
                        next = t + 1 / ScrubFrames.DENSE_FPS;
                        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                        canvas.toBlob(blob => {
                            if (!run.stopped && blob && this.add(t, blob)) run.times.push(t);
                        }, 'image/jpeg', ScrubFrames.QUALITY);
                    }
                    video.requestVideoFrameCallback(grab);
                };
                video.requestVideoFrameCallback(grab);
                video.addEventListener('ended', resolve, { once: true });
                video.play().catch(resolve);
            });
        } catch (error) {
            // not playable here: the key frames only
        } finally {
            video.pause();
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(url);
        }
    }

    /** The pictures of dense() go: they are only for the open dialog. */
    dropDense() {
        const run = this.denseRun;
        this.denseRun = null;
        this.denseRange = null;
        if (!run) return;
        run.stopped = true;
        const gone = new Set(run.times);
        run.times.forEach(t => this.pictures.delete(t));
        this.times = this.times.filter(t => !gone.has(t));
    }

    /** The picture nearest to `t` (s), or null. */
    near(t) {
        const list = this.times;
        if (!list.length) return null;
        let lo = 0;
        let hi = list.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (list[mid] <= t) lo = mid;
            else hi = mid - 1;
        }
        const next = list[lo + 1];
        const time = next !== undefined && Math.abs(next - t) < Math.abs(list[lo] - t) ? next : list[lo];
        return { time, blob: this.pictures.get(time) };
    }

    /** The places to have a picture of: key frames for long videos, denser for short clips, at most MAX, coarse to fine. */
    static plan(keys, duration) {
        const want = Math.min(ScrubFrames.MIN_PICTURES, Math.floor(duration / ScrubFrames.MIN_STEP));
        let times;
        if (keys?.length >= want && keys.length > 0) {
            times = keys;
        } else {
            const step = Math.max(ScrubFrames.MIN_STEP, duration / ScrubFrames.MIN_PICTURES);
            times = Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => Math.round(i * step * 100) / 100);
        }
        const gap = duration / ScrubFrames.MAX;
        if (gap > 0) {
            const kept = [];
            for (const t of times) if (!kept.length || t - kept[kept.length - 1] >= gap) kept.push(t);
            times = kept;
        }
        // Every 16th first, then every 8th, ...: soon one near every place
        const order = [];
        const done = new Set();
        for (let step = 16; step >= 1; step /= 2) {
            for (let i = 0; i < times.length; i += step) {
                if (!done.has(i)) {
                    done.add(i);
                    order.push(times[i]);
                }
            }
        }
        return order;
    }

    /** Decode the missing pictures with a second, hidden video. */
    async make() {
        const keys = await Mp4Frag.keys(this.blob).catch(() => null);
        const video = this.maker = document.createElement('video');
        video.muted = true;
        video.preload = 'auto';
        this.makerUrl = URL.createObjectURL(this.blob);
        video.src = this.makerUrl;
        await ScrubFrames.event(video, 'loadedmetadata');
        if (this.stopped) return;
        const todo = ScrubFrames.plan(keys, video.duration).filter(t => !this.pictures.has(t));
        if (!todo.length) return this.stop();
        const scale = Math.min(1, ScrubFrames.WIDTH / video.videoWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext('2d');
        let batch = [];
        for (const time of todo) {
            await this.wait();
            if (this.stopped) return;
            video.currentTime = time;
            await ScrubFrames.event(video, 'seeked');
            if (this.stopped) return;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', ScrubFrames.QUALITY));
            this.add(time, blob);
            batch.push({ time, blob });
            if (batch.length >= ScrubFrames.BATCH) {
                await this.cache.putFrames(this.clipId, batch);
                batch = [];
            }
        }
        if (batch.length) await this.cache.putFrames(this.clipId, batch);
        this.stop();
    }

    static event(target, name) {
        return new Promise((resolve, reject) => {
            const done = (e) => {
                target.removeEventListener(name, done);
                target.removeEventListener('error', done);
                if (e.type === 'error') reject(new Error('the video does not play'));
                else resolve();
            };
            target.addEventListener(name, done);
            target.addEventListener('error', done);
        });
    }
}
