/**
 * PlayerDetection - "Player Detection" in the Studio (tab Draw) and in QuickDraw.
 *
 * On: each time the video stands still, it looks for the players and the
 * ball, and marks them. A second palette has tools that connect them.
 * With a field (Field settings): only the players on it, not the spectators.
 *
 * follow(): goes through the next seconds of the video in a hidden copy and
 * finds the way of the tied players. The drawing keeps it (`tracks`), so
 * playing and exporting need no detection.
 *
 * The work is done in js/player-worker.js. The video stays on this device.
 */
class PlayerDetection {
    static KEY = 'sportsDashcam_playerDetection';
    static STEP = 0.2; // s between two pictures when following
    static WAIT = 200; // ms the video must stand still before the search
    static MARGIN = 3; // m around the field that still count

    constructor(editor) {
        this.editor = editor;
        this.on = false;
        this.boxes = [];
        this.found = null; // the moment `boxes` belongs to
        this.wanted = null; // the moment being searched
        this.worker = null;
        this.loaded = false; // the files are here
        this.jobs = new Map(); // id -> { resolve, reject }
        this.lastId = 0;
        this.following = false;
        this.work = null; // the promise of follow()
        this.failed = new Set(); // drawings that could not be followed: not again and again
    }

    get board() {
        return this.editor.board;
    }

    init() {
        this.toggle = document.getElementById('playerDetection');
        this.info = document.getElementById('playerDetectionInfo');
        // The player tools: always there, but off (grey) while the detection is off
        this.tools = document.getElementById('followTools');
        this.hint = document.getElementById('followHint');
        this.progress = document.getElementById('playerDetectionProgress');
        this.toggle.addEventListener('change', () => {
            this.setOn(this.toggle.checked);
            if (this.on) this.load();
        });
        this.setOn(localStorage.getItem(PlayerDetection.KEY) === '1');
    }

    setOn(on) {
        this.on = on;
        this.toggle.checked = on;
        document.getElementById('quickDetection').checked = on; // the one of QuickDraw
        this.tools.querySelectorAll('button').forEach(button => { button.disabled = !on; });
        this.hint.classList.toggle('hidden', !on);
        if (!on) {
            this.board.dropFollowTool();
            clearTimeout(this.timer);
            if (this.worker) this.crashed('Player detection stopped');
        }
        localStorage.setItem(PlayerDetection.KEY, on ? '1' : '0');
        this.found = null;
        this.wanted = null;
        this.boxes = [];
        this.failed.clear(); // off and on: try again
        this.say('');
        this.showProgress(null);
        this.board.render();
        if (on) this.follow();
    }

    say(text) {
        this.info.textContent = text;
        this.info.classList.toggle('hidden', !text);
    }

    /** Next to the toggle: how much is downloaded (0 to 1). null: nothing to show. */
    showProgress(part) {
        this.progress.textContent = part === null ? '' : `${Math.round(part * 100)}%`;
    }

    /** Switched on: download the detection now, not only with the first picture. */
    async load() {
        try {
            await this.ask(null);
        } catch (error) {
            this.stopped(error);
        }
    }

    /** It does not work: switch it off and say so. */
    stopped(error) {
        console.warn('Player detection failed:', error);
        if (!this.on) return; // said already, or switched off
        this.setOn(false);
        this.say('Player detection did not work. Is there an internet connection? Switch it on to try again.');
    }

    // ── The worker ──────────────────────────────────────────────────────────

    /** Find the players in this picture (it is used up; null: only load). `parts`: only there. */
    ask(picture, parts = null) {
        if (!this.worker) {
            this.worker = new Worker('js/player-worker.js');
            this.worker.onmessage = ({ data }) => this.answer(data);
            this.worker.onerror = (event) => this.crashed(event.message || 'The player detection stopped');
        }
        return new Promise((resolve, reject) => {
            const id = ++this.lastId;
            this.jobs.set(id, { resolve, reject });
            this.worker.postMessage({ id, picture, parts }, picture ? [picture] : []);
        });
    }

    answer({ id, boxes, error, progress }) {
        if (progress !== undefined) {
            if (this.on) this.showProgress(progress);
            return;
        }
        this.showProgress(null); // loaded, or failed
        const job = this.jobs.get(id);
        this.jobs.delete(id);
        if (error) {
            job.reject(new Error(error));
            return;
        }
        this.loaded = true;
        job.resolve(boxes);
    }

    crashed(message) {
        this.worker.terminate();
        this.worker = null;
        this.loaded = false;
        this.showProgress(null);
        const jobs = [...this.jobs.values()];
        this.jobs.clear();
        jobs.forEach(job => job.reject(new Error(message)));
    }

    // ── The players in the picture that shows now ───────────────────────────

    /** The moment that shows now, or null: not standing still, or not ready. */
    moment() {
        const { editor } = this;
        if (!this.on || !editor.player || editor.runner.active) return null;
        const media = editor.media();
        const ready = media === editor.video ? media.readyState >= 2 && !media.seeking : media.complete && media.naturalWidth > 0;
        return ready ? `${editor.item.clipId} ${editor.player.time}` : null;
    }

    /** Called each time the picture is drawn: is there a new moment to search? */
    update() {
        const moment = this.moment();
        if (moment === this.wanted || moment === this.found) return;
        this.wanted = moment;
        clearTimeout(this.timer);
        if (moment) this.timer = setTimeout(() => this.search(moment), PlayerDetection.WAIT);
    }

    async search(moment) {
        // One at a time. The newest moment is searched when this one is done.
        if (this.searching || this.moment() !== moment) return;
        this.searching = true;
        if (!this.following) this.say(this.loaded ? 'Looking for players…' : 'Loading the player detection…');
        try {
            const boxes = await this.ask(await createImageBitmap(this.editor.media()));
            if (this.moment() === moment) {
                this.boxes = this.onField(boxes);
                this.found = moment;
                if (!this.following) this.say(this.count());
            }
        } catch (error) {
            this.stopped(error);
        } finally {
            this.searching = false;
            this.wanted = null;
            this.board.render(); // shows them, and looks for a newer moment
        }
    }

    count() {
        const n = this.boxes.filter(b => b.name === 'person').length;
        return `${n} player${n === 1 ? '' : 's'} found`;
    }

    /** With a field: only who stands on it. The ball can be in the air. */
    onField(boxes) {
        const { field } = this.board;
        if (!field) return boxes;
        const margin = PlayerDetection.MARGIN;
        return boxes.filter(box => {
            if (box.name !== 'person') return true;
            const [x, y] = PitchField.toGround(field, PlayerFinder.feet(box));
            return x >= -margin && y >= -margin && x <= field.length + margin && y <= field.width + margin;
        });
    }

    /** The boxes of the picture that shows now. */
    shown() {
        return this.found !== null && this.found === this.moment() ? this.boxes : [];
    }

    /** The feet of the player at this point (0 to 1), or null. `near`: px around the box that count too. */
    playerAt([x, y], rect, near) {
        const mx = near / rect.w;
        const my = near / rect.h;
        const distance = (b) => Math.hypot((x - b.x - b.w / 2) * rect.w, (y - b.y - b.h / 2) * rect.h);
        const hits = this.shown().filter(b => x >= b.x - mx && x <= b.x + b.w + mx && y >= b.y - my && y <= b.y + b.h + my);
        if (hits.length === 0) return null;
        return PlayerFinder.feet(hits.reduce((a, b) => (distance(b) < distance(a) ? b : a)));
    }

    /** Mark the players: a thin box. No circle: that is the Highlight tool. */
    draw(ctx, rect) {
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
        ctx.shadowBlur = 3;
        for (const box of this.shown()) {
            ctx.strokeStyle = box.name === 'person' ? 'rgba(56, 189, 248, 0.9)' : 'rgba(251, 146, 60, 0.9)';
            ctx.strokeRect(rect.x + box.x * rect.w, rect.y + box.y * rect.h, box.w * rect.w, box.h * rect.h);
        }
        ctx.restore();
    }

    // ── Follow the players of a drawing ─────────────────────────────────────

    /** The next drawing whose players were not followed long enough. */
    next() {
        return this.board.shapes.find(d => d.players && !((d.tracked || 0) >= this.board.stayOf(d)) && !this.failed.has(this.key(d)));
    }

    /** Another place, moment or time of the drawing: another key. */
    key(d) {
        return JSON.stringify([d.id, d.time, this.board.stayOf(d), d.points, d.players]);
    }

    /** Follow the players of all drawings that need it, one after another. The promise: all done. */
    follow() {
        if (!this.following && this.editor.item) {
            this.following = true;
            this.work = this.followAll();
        }
        return this.work;
    }

    async followAll() {
        let d;
        let text = '';
        let reader = null;
        let readerClip = null; // the video `reader` is open for
        let length = 0;
        try {
            while ((d = this.next())) {
                const key = this.key(d);
                try {
                    // The video of these drawings: another one may be open by now
                    const { clipId } = this.board;
                    if (readerClip !== clipId) {
                        if (reader) reader.close();
                        reader = new FrameReader(await this.editor.app.cacheManager.getClip(clipId));
                        length = await reader.open();
                        readerClip = clipId;
                    }
                    const tracks = await this.followOne(d, key, reader, length);
                    const now = tracks && this.current(key); // undo makes new objects
                    if (now) {
                        now.tracks = tracks;
                        now.tracked = this.board.stayOf(now);
                        this.board.save();
                        this.board.render();
                    }
                } catch (error) {
                    console.warn('Could not follow the players:', error);
                    this.failed.add(key);
                    text = 'Could not follow the players. Switch Player Detection off and on to try again.';
                }
            }
        } finally {
            if (reader) reader.close();
        }
        this.following = false;
        this.say(text || (this.shown().length ? this.count() : ''));
    }

    /** The drawing with this key, or undefined: changed, removed or another video. */
    current(key) {
        return this.board.shapes.find(d => this.key(d) === key);
    }

    /** The way of each tied player: see PlayerTracker.tracks. null: not needed any more. */
    async followOne(shape, key, reader = null, length = 0) {
        const { time, points, players } = shape;
        const stay = this.board.stayOf(shape);
        const ownReader = !reader;
        if (ownReader) {
            const clip = await this.editor.app.cacheManager.getClip(this.editor.item.clipId);
            reader = new FrameReader(clip);
            length = await reader.open();
        }
        try {
            let tracker = null;
            const steps = Math.ceil(stay / PlayerDetection.STEP - 0.001);
            for (let i = 0; i <= steps; i++) {
                if (!this.current(key)) return null;
                this.say(`Following the players… ${Math.round((i / (steps + 1)) * 100)}%`);
                const t = Math.min(stay, i * PlayerDetection.STEP);
                if (time + t > length) break;
                // First picture: all of it. Then only around the players.
                const places = tracker ? tracker.places(t) : [];
                if (tracker && places.length === 0) break; // none was found
                const picture = await reader.at(time + t);
                const { width, height } = picture;
                tracker = tracker || new PlayerTracker(points.map((p, k) => (players[k] ? p : null)), width / height);
                tracker.step(t, await this.ask(picture, i === 0 ? null : PlayerFinder.around(places, width, height)));
            }
            return tracker ? tracker.tracks : points.map(() => null);
        } finally {
            if (ownReader) reader.close();
        }
    }
}

/** FrameReader - single pictures of a video, from a hidden copy of it. */
class FrameReader {
    constructor(clip) {
        this.clip = clip;
        this.frames = Array.isArray(clip.data) ? clip.data : null;
    }

    /** Returns the length in seconds (Infinity: not known). */
    async open() {
        if (this.frames) {
            this.fps = this.frames.length / (this.clip.metadata.duration || this.frames.length / 15);
            return this.frames.length / this.fps;
        }
        this.video = document.createElement('video');
        this.video.muted = true;
        this.video.playsInline = true;
        this.video.preload = 'auto';
        this.url = URL.createObjectURL(this.clip.data);
        this.video.src = this.url;
        await SceneRecorder.once(this.video, 'loadeddata');
        return this.video.duration;
    }

    /** The picture at this time, as an ImageBitmap. */
    async at(time) {
        if (this.frames) {
            const index = Math.min(this.frames.length - 1, Math.round(time * this.fps));
            return createImageBitmap(this.frames[index]);
        }
        if (this.video.currentTime !== time) {
            const seeked = SceneRecorder.once(this.video, 'seeked');
            this.video.currentTime = time;
            await seeked;
        }
        return createImageBitmap(this.video);
    }

    close() {
        if (!this.video) return;
        this.video.removeAttribute('src');
        this.video.load();
        URL.revokeObjectURL(this.url);
    }
}
