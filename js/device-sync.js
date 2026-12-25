/**
 * DeviceSync - copies full videos from a linked device and keeps all their
 * data (Studio, drawings, voices, live scenes, name, notes) the same on both.
 *
 * A video can be synced with several devices. Each pair (video, device) has
 * its own merge. What comes from one device goes on to the others like a
 * change of the user.
 *
 * Kept in IndexedDB (store "sync"): { clipId, devices: [pair, ...] }, a pair is
 *   { clipId, device, on, base, conflicts, at, before }
 *   on: false after a pause, what both had last stays known;
 *   base: the records both had last (SyncRecords); conflicts: see SyncMerge,
 *   side a is the device with the smaller id; before: this device's state
 *   before the last merge that changed it, to go back, with its time.
 *
 * A sync: the device with the smaller id (the leader) asks the other one for its
 * state, merges, sends it the result and then changes its own. If the link
 * breaks in between, the next sync gives the same result.
 *
 * Changes are found by looking at the stored data once a second. So no part
 * of the app must tell this one.
 */
class DeviceSync {
    static LOOK_MS = 1000;
    static PIECE_BYTES = 512 * 1024; // small enough for a slow Wi-Fi (see DeviceLinks.ANSWER_MS)
    static BUSY = 'The other device is editing this video right now. Try it again.';
    static AT_ONCE = 3; // pieces asked for at the same time
    static KEYS = ['sportsDashcam_analysis', 'sportsDashcam_editor', 'sportsDashcam_tags', 'sportsDashcam_fullVideos'];

    constructor(app) {
        this.app = app;
        this.cache = app.cacheManager;
        this.links = new DeviceLinks(app);
        // The key of a pair: see DeviceSync.key()
        this.syncs = new Map(); // key -> the pair
        this.seen = new Map(); // key -> text of the state after the last sync
        this.running = new Map(); // key -> the sync that runs now
        this.errors = new Map(); // key -> why the last sync failed
        this.merged = new Set(); // keys: pairs merged since the devices are connected
        this.pointers = new Set();
        this.retries = new Map(); // key -> timer
        this.loading = new Map(); // clipId -> the download that runs now
        this.applying = new Map(); // clipId -> the change that is put into the app now
        this.onChange = null; // set by DeviceUI
        this.copies = new Map(); // clipId -> { done, total, stop, shows } of an import that runs
        Object.assign(this.links.handlers, {
            videos: () => this.videoList(),
            thumbnail: ({ clipId }) => this.video(clipId)?.thumbnail || null,
            clip: ({ clipId }) => this.clipInfo(clipId),
            piece: (data) => this.piece(data),
            voice: ({ id }) => this.voiceData(id),
            state: ({ clipId }, device) => this.answerState(clipId, device),
            apply: (data, device) => this.answerApply(data, device),
            same: (data, device) => this.answerSame(data, device),
            resolve: ({ clipId, conflict, side }, device) => this.answerResolve(clipId, conflict, side, device),
            enable: ({ clipId, known }, device) => this.answerEnable(clipId, known, device),
            offer: ({ clipId, name }, device) => this.offered(clipId, name, device),
            changed: ({ clipId }, device) => this.answerChanged(clipId, device)
        });
        this.cache.onDelete = (clipId) => this.forget(clipId);
        this.links.onConnected = (device) => this.connected(device);
        this.links.onUnlinked = (device) => {
            for (const sync of [...this.syncs.values()]) if (sync.device === device) this.disable(sync.clipId, device);
        };
    }

    async init() {
        await this.cache.openSync();
        for (const { clipId, devices = [] } of await this.cache.getSyncs()) devices.forEach(pair => this.syncs.set(DeviceSync.key(clipId, pair.device), pair));
        ['pointerdown', 'pointerup', 'pointercancel'].forEach(name => window.addEventListener(name, (e) => {
            if (name === 'pointerdown') this.pointers.add(e.pointerId);
            else this.pointers.delete(e.pointerId);
        }, true));
        if (this.links.list().length || Object.keys(this.links.state.removed).length) this.links.start();
        this.timer = setInterval(() => this.look(), DeviceSync.LOOK_MS);
    }

    isLeader(device) {
        return this.links.state.id < device;
    }

    video(clipId) {
        return this.app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === clipId) || null;
    }

    // ── The pairs ──────────────────────────────────────────────────────────

    static key(clipId, device) {
        return `${clipId} ${device}`;
    }

    pair(clipId, device) {
        return this.syncs.get(DeviceSync.key(clipId, device));
    }

    /** All pairs of a video, also those that pause. */
    pairs(clipId) {
        return [...this.syncs.values()].filter(s => s.clipId === clipId);
    }

    /** The pairs of a video that are on. */
    active(clipId) {
        return this.pairs(clipId).filter(s => s.on);
    }

    // ── The state of a video ───────────────────────────────────────────────

    /** Its live scenes. */
    scenes(video) {
        return VideoMetadata.liveScenes(this.app, video.cameraId, Number(video.timestamp), video.duration);
    }

    async own(clipId) {
        // load() gives fixed ids to old data
        const analysis = Analysis.has(clipId) ? Analysis.load(clipId).toJSON() : null;
        return { analysis, editor: EditorDrawing.stored(clipId), voices: await this.cache.getVoices(clipId) };
    }

    async records(clipId) {
        const video = this.video(clipId);
        const records = { 'video/main': { filename: video.filename, notes: video.notes || '' }, ...SyncRecords.own(await this.own(clipId)) };
        // durationKnown: a note of the scene list of this device
        for (const { id, thumbnail, durationKnown, ...scene } of this.scenes(video)) {
            records[`tags/${id}`] = SyncMerge.copy(scene);
            Object.assign(records, SyncRecords.own(await this.own(scene.clipId), `${id}|`));
        }
        return records;
    }

    /** The teams of the settings this video uses. */
    teams(records) {
        const ids = new Set(Object.values(records).map(r => r.library).filter(Boolean));
        return TeamLibrary.load().filter(t => ids.has(t.id));
    }

    // ── Answers for the other device ───────────────────────────────────────

    videoList() {
        return this.app.fullVideoManager.getAllFullVideos().filter(v => v.sessionId && !v.isRecording && v.type !== 'lost')
            .map(({ sessionId, filename, cameraName, timestamp, duration, size }) => ({ clipId: sessionId, name: filename || cameraName, timestamp, duration, size }));
    }

    async readClip(clipId) {
        if (this.lastClip?.id !== clipId) {
            const clip = await this.cache.getClip(clipId);
            if (!clip?.data) throw new Error('The video was not found on the other device');
            this.lastClip = { ...clip, blob: Array.isArray(clip.data) ? new Blob(clip.data) : clip.data };
        }
        return this.lastClip;
    }

    /** What is needed to store the clip there: its data comes in pieces. */
    async clipInfo(clipId) {
        this.lastClip = null;
        const { cameraId, metadata: { linked, ...metadata }, data, blob } = await this.readClip(clipId);
        const frames = Array.isArray(data) ? data.map(f => f.size) : null;
        const video = this.video(clipId);
        const thumbnail = this.app.sceneManager.getAllScenes().find(t => t.clipId === clipId)?.thumbnail;
        return { cameraId, metadata: SyncMerge.copy(metadata), size: blob.size, type: frames ? data[0]?.type : blob.type, frames, video: video && SyncMerge.copy(video), thumbnail };
    }

    async piece({ clipId, offset }) {
        const { blob } = await this.readClip(clipId);
        return blob.slice(offset, offset + DeviceSync.PIECE_BYTES).arrayBuffer();
    }

    async voiceData(id) {
        const voice = (await this.cache.getAllVoices()).find(v => v.id === id);
        if (!voice) throw new Error('The voice overlay was not found');
        return { type: voice.blob.type, data: await voice.blob.arrayBuffer() };
    }

    // ── Copy a video ───────────────────────────────────────────────────────

    /** The data of a clip from the other device. Pieces that came before are kept: it goes on there. */
    async download(device, clipId, onProgress, copy) {
        // Two devices may have the same new clip: one after the other
        while (this.loading.has(clipId)) await this.loading.get(clipId).catch(() => {});
        const run = this.downloadNow(device, clipId, onProgress, copy);
        this.loading.set(clipId, run);
        try {
            return await run;
        } finally {
            this.loading.delete(clipId);
        }
    }

    async downloadNow(device, clipId, onProgress = () => {}, copy = {}) {
        const info = await this.links.ask(device, 'clip', { clipId });
        if (await this.cache.getClip(clipId)) return info; // copied before, only the rest broke
        let here = await this.cache.getPieces(clipId);
        if (here.some(p => p.total !== info.size)) {
            await this.cache.deletePieces(clipId);
            here = [];
        }
        const have = new Set(here.map(p => p.offset));
        let done = here.reduce((sum, p) => sum + p.blob.size, 0);
        // At the end the pieces and the whole video are here for a moment: twice its size
        const needed = info.size * 2 - done;
        const space = await navigator.storage?.estimate?.();
        if (space?.quota && space.quota - space.usage < needed) throw new Error(`Not enough space on this device. The copy needs ${Utils.formatBytes(needed)} free.`);
        const open = [];
        for (let offset = 0; offset < info.size; offset += DeviceSync.PIECE_BYTES) if (!have.has(offset)) open.push(offset);
        onProgress(done, info.size);
        let failed = null;
        const work = async () => {
            while (open.length && !failed && !copy.stop) {
                const offset = open.shift();
                try {
                    const data = await this.links.ask(device, 'piece', { clipId, offset });
                    await this.cache.putPiece(clipId, offset, info.size, new Blob([data]));
                    done += data.byteLength;
                    onProgress(done, info.size);
                } catch (error) {
                    failed = error;
                }
            }
        };
        await Promise.all(Array.from({ length: DeviceSync.AT_ONCE }, work));
        if (copy.stop) {
            await this.cache.deletePieces(clipId); // nothing is left of it
            throw new DOMException('Aborted', 'AbortError');
        }
        if (failed) throw failed; // the pieces stay: it can go on
        const whole = new Blob((await this.cache.getPieces(clipId)).map(p => p.blob), { type: info.type });
        let at = 0;
        const data = info.frames ? info.frames.map(size => whole.slice(at, at += size, info.type)) : whole;
        await this.cache.storeClip(clipId, info.cameraId, data, info.metadata);
        await this.cache.deletePieces(clipId);
        return info;
    }

    /** "From linked device": copy the video and all its data, and keep it in sync. */
    async importVideo(device, clipId, onProgress = () => {}) {
        const copy = { done: 0, total: 0, stop: false, shows: new Set() };
        this.copies.set(clipId, copy);
        try {
            await this.copyVideo(device, clipId, copy, (done, total) => {
                Object.assign(copy, { done, total });
                copy.shows.forEach(show => show());
                onProgress(done, total);
            });
        } finally {
            this.copies.delete(clipId);
            copy.shows.forEach(show => show());
        }
    }

    /** Stop an import. The pieces that came are deleted. */
    abortImport(clipId) {
        this.copies.get(clipId).stop = true;
    }

    async copyVideo(device, clipId, copy, onProgress) {
        const { app } = this;
        const info = await this.download(device, clipId, onProgress, copy);
        await this.links.ask(device, 'enable', { clipId, known: false });
        if (!this.video(clipId)) app.fullVideoManager.fullVideos.push(info.video); // else it came from another device meanwhile
        app.fullVideoManager.fullVideos.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
        app.fullVideoManager.saveToStorage();
        await this.store({ clipId, device, on: true, base: {}, conflicts: [], at: null });
        app.fullVideoUI.loadFullVideos();
        app.fullVideoUI.updateFullVideosEmptyState();
        // Its data. If this breaks, the next sync brings it.
        await this.sync(clipId, device, () => this.firstState(clipId, device));
    }

    async firstState(clipId, device) {
        const { busy, records, teams } = await this.links.ask(device, 'state', { clipId });
        if (busy) {
            this.later(clipId, device);
            return;
        }
        await this.apply(clipId, device, await this.records(clipId), records, teams);
        // Both have the same now, and both must know it
        const at = Date.now();
        await this.links.ask(device, 'same', { clipId, base: records, at });
        await this.answerSame({ clipId, base: records, at }, device);
    }

    async answerSame({ clipId, base, at }, device) {
        this.checkOn(clipId, device);
        await this.store({ ...this.pair(clipId, device), base, conflicts: [], at });
    }

    // ── On and off ─────────────────────────────────────────────────────────

    async store(sync) {
        const { clipId } = sync;
        const key = DeviceSync.key(clipId, sync.device);
        this.syncs.set(key, sync);
        this.errors.delete(key); // an old one
        await this.cache.putSync({ clipId, devices: this.pairs(clipId) });
        this.onChange(sync.clipId);
    }

    /** Sync this video also with `device`. What both had last stays known, also after a pause. */
    async enable(clipId, device) {
        const known = await this.turnOn(clipId, device);
        const has = (await this.links.ask(device, 'videos')).some(v => v.clipId === clipId);
        if (!has) return this.links.ask(device, 'offer', { clipId, name: this.video(clipId).filename });
        const { known: knownThere } = await this.links.ask(device, 'enable', { clipId, known });
        if (!knownThere) await this.turnOn(clipId, device, false);
        return this.sync(clipId, device);
    }

    /**
     * On, here only. `known`: the other device still knows what both had last.
     * Both must know it. Else a video that came back there without its data
     * would look as if all was deleted, and it would be deleted here too.
     * Returns if this device knows it.
     */
    async turnOn(clipId, device, known = true) {
        if (!this.video(clipId)) throw new Error('The video was not found on the other device');
        const old = this.pair(clipId, device);
        const knownHere = Boolean(old?.at);
        this.merged.delete(DeviceSync.key(clipId, device)); // a copy of the state before is kept again
        await this.store({ clipId, base: {}, conflicts: [], at: null, ...(known && knownHere && old), device, on: true });
        return knownHere;
    }

    /** `known`: see turnOn(); a new copy knows nothing. */
    async answerEnable(clipId, known, device) {
        // The copy starts with the same bars and teams. Else each device makes its own ones: many conflicts.
        if (!known && this.video(clipId) && !Analysis.has(clipId)) Analysis.load(clipId).save(clipId);
        return { known: await this.turnOn(clipId, device, known) };
    }

    /** Off, here only. The video and its data stay on both devices. */
    async disable(clipId, device) {
        const sync = this.pair(clipId, device);
        if (sync?.on) await this.store({ ...sync, on: false, conflicts: [] });
    }

    /**
     * The video is being deleted here. Its data goes step by step, and the video
     * itself last. A sync in between would delete the data on the other device too.
     */
    forget(clipId) {
        for (const { device } of this.pairs(clipId)) this.syncs.delete(DeviceSync.key(clipId, device));
    }

    /** The other device wants to sync a video that is not here: ask the user, then copy it. */
    async offered(clipId, name, device) {
        this.askOffer(clipId, name, device); // the answer must not wait for the user
        return null;
    }

    async askOffer(clipId, name, device) {
        const from = this.links.name(device);
        if (!(await Modal.confirm(`"${from}" wants to sync the video "${name}" with this device. Copy it now?`, { title: 'Sync a video', ok: 'Copy' }))) return;
        try {
            await this.importVideo(device, clipId, (done, total) => this.app.showToast(`Copying "${name}": ${Math.floor(done / total * 100)} %`, 60000));
            this.app.showToast(`"${name}" is copied`);
        } catch (error) {
            this.app.showToast(DeviceSync.failText(error), 6000);
        }
    }

    static failText(error) {
        return error.name === 'AbortError' ? 'Copy aborted' : `Copy failed: ${error.message}`;
    }

    // ── Sync ───────────────────────────────────────────────────────────────

    connected(device) {
        for (const [key, { clipId, on, device: other }] of this.syncs) {
            if (!on || other !== device) continue;
            this.merged.delete(key);
            this.sync(clipId, device);
        }
        this.onChange();
    }

    /** Something changed here? Then sync the videos it is about. */
    async look() {
        if (!this.syncs.size || this.looking) return;
        const state = [this.cache.voiceChanges, ...DeviceSync.KEYS.map(key => localStorage.getItem(key))];
        if (this.lastState?.every((value, i) => value === state[i])) return;
        // A deleted video: if it comes back, it starts new
        for (const [key, { clipId }] of [...this.syncs]) if (!this.video(clipId)) this.syncs.delete(key);
        const synced = [...this.syncs.values()].filter(s => s.on);
        const active = synced.filter(s => this.links.connections.has(s.device));
        this.looking = true;
        try {
            // One slow device must not stop the others
            await Promise.all(active.map(async ({ clipId, device }) => {
                if (SyncMerge.text(await this.records(clipId)) !== this.seen.get(DeviceSync.key(clipId, device))) await this.sync(clipId, device);
            }));
            this.lastState = state;
            if (active.length < synced.length) this.onChange(); // more changes are waiting
        } finally {
            this.looking = false;
        }
    }

    /**
     * Is the user in the middle of something with this video? A drag, a
     * dialog, a shape or a voice that is not finished: a change would break it.
     */
    busy(clipId) {
        const { editorUI, itemSettings } = this.app;
        if (itemSettings.record && itemSettings.clipId === clipId) return true;
        if (editorUI.item?.clipId !== clipId) return false;
        return this.pointers.size > 0 || Boolean(editorUI.board.current) || Boolean(editorUI.voices.recording)
            || Boolean(document.querySelector('.dialog-overlay.active:not(#syncDialog)'));
    }

    /** One sync at a time per pair; asked for meanwhile: once more after it. */
    sync(clipId, device, first = null) {
        const key = DeviceSync.key(clipId, device);
        const now = this.running.get(key);
        if (now) {
            now.again = true;
            return now.done;
        }
        const run = { again: false };
        run.done = (async () => {
            let job = first || (() => this.syncOnce(clipId, device));
            do {
                run.again = false;
                try {
                    await job();
                    this.errors.delete(key);
                } catch (error) {
                    console.warn('Sync failed:', error);
                    this.errors.set(key, error.message);
                }
                job = () => this.syncOnce(clipId, device);
            } while (run.again);
            this.running.delete(key);
            this.onChange(clipId);
        })();
        this.running.set(key, run);
        this.onChange(clipId);
        return run.done;
    }

    later(clipId, device) {
        const key = DeviceSync.key(clipId, device);
        clearTimeout(this.retries.get(key));
        this.retries.set(key, setTimeout(() => this.sync(clipId, device), DeviceSync.LOOK_MS));
    }

    async syncOnce(clipId, device) {
        const sync = this.pair(clipId, device);
        if (!sync?.on || !this.video(clipId) || !this.links.connections.has(device)) return;
        if (!this.isLeader(device)) {
            await this.links.ask(device, 'changed', { clipId });
            return;
        }
        if (this.busy(clipId)) return this.later(clipId, device);
        const other = await this.links.ask(device, 'state', { clipId });
        if (other.busy) return this.later(clipId, device);
        const mine = await this.records(clipId);
        // Turned on again or off, or deleted meanwhile: what both had last may be another one now
        if (this.pair(clipId, device) !== sync) return this.later(clipId, device);
        const merged = SyncMerge.merge(sync.base, mine, other.records);
        const at = Date.now();
        await this.links.ask(device, 'apply', { clipId, sent: other.records, records: merged.b, base: merged.base, conflicts: merged.conflicts, teams: this.teams(mine), at });
        await this.finish(sync, mine, merged.a, merged, other.teams, at);
    }

    async finish(sync, sent, records, { base, conflicts }, teams, at) {
        const { clipId, device } = sync;
        const before = await this.apply(clipId, device, sent, records, teams);
        const pair = this.pair(clipId, device);
        if (!pair) return; // the video was deleted meanwhile
        // To go back: only the first merge after a time apart. Live changes come one by one.
        const key = DeviceSync.key(clipId, device);
        const first = before && !this.merged.has(key) && sync.at;
        this.merged.add(key);
        const news = conflicts.length > sync.conflicts.length;
        await this.store({ ...pair, base, conflicts, at, ...(first && { before: { ...before, at } }) });
        this.seen.set(key, SyncMerge.text(records));
        if (news) this.app.showToast(`${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'} with "${this.links.name(device)}": choose what to keep`, 6000);
    }

    /** Is this video here, and synced with `device`? If not, the other device shows that. */
    checkOn(clipId, device) {
        if (!this.video(clipId) || !this.pair(clipId, device)?.on) throw new Error('Sync is off for this video on the other device');
    }

    /** The other device changed something: this one leads the sync. */
    answerChanged(clipId, device) {
        this.checkOn(clipId, device);
        this.sync(clipId, device); // it asks the other device: do not wait for it here
        return null;
    }

    async answerState(clipId, device) {
        this.checkOn(clipId, device);
        if (this.busy(clipId)) return { busy: true };
        const records = await this.records(clipId);
        this.checkOn(clipId, device); // it may be deleted since the start
        return { records, teams: this.teams(records) };
    }

    async answerApply({ clipId, sent, records, base, conflicts, teams, at }, device) {
        this.checkOn(clipId, device);
        await this.finish(this.pair(clipId, device), sent, records, { base, conflicts }, teams, at);
    }

    // ── Conflicts ──────────────────────────────────────────────────────────

    /** Which side of a conflict is this device: 'a' (the leader) or 'b'. */
    side(device) {
        return this.isLeader(device) ? 'a' : 'b';
    }

    /** Keep the value of this device (`mine`) or of the other one. The leader does it. */
    async resolve(clipId, device, conflicts, mine) {
        const own = this.side(device);
        const side = mine ? own : (own === 'a' ? 'b' : 'a');
        if (own === 'a') return this.decide(clipId, device, conflicts, side);
        return this.links.ask(device, 'resolve', { clipId, conflict: conflicts, side });
    }

    answerResolve(clipId, conflicts, side, device) {
        this.checkOn(clipId, device);
        if (this.busy(clipId)) throw new Error(DeviceSync.BUSY);
        return this.decide(clipId, device, conflicts, side);
    }

    async decide(clipId, device, conflicts, side) {
        await this.running.get(DeviceSync.key(clipId, device))?.done;
        const sync = this.pair(clipId, device);
        const other = await this.links.ask(device, 'state', { clipId });
        if (other.busy) throw new Error(DeviceSync.BUSY);
        const states = { a: await this.records(clipId), b: other.records };
        this.checkOn(clipId, device); // it may be deleted since the start
        let { base } = sync;
        for (const conflict of conflicts) base = SyncMerge.resolve(base, conflict, side, states);
        await this.store({ ...sync, base });
        await this.sync(clipId, device);
        return null;
    }

    // ── Put a state into the app ───────────────────────────────────────────

    /**
     * Change this device from `sent` (its state when the merge began) to
     * `records`. What the user did meanwhile stays. Returns the state before, or
     * null if nothing changed.
     */
    async apply(clipId, device, sent, records, teams = []) {
        if (SyncMerge.same(sent, records)) return null;
        // First all that takes time: sounds and clips that are not here
        const sounds = new Map();
        for (const [key, voice] of Object.entries(records)) {
            const [, id] = key.match(/(?:^|\|)voices\/(.+)$/) || [];
            if (id && !sent[key]) sounds.set(id, { ...voice, ...await this.links.ask(device, 'voice', { id }) });
        }
        const clips = new Map();
        for (const [key, scene] of Object.entries(records)) {
            if (key.startsWith('tags/') && sent[key]?.clipId !== scene.clipId) clips.set(key, await this.download(device, scene.clipId));
        }
        // Then one change at a time: several devices may send one
        const turn = (this.applying.get(clipId) || Promise.resolve()).catch(() => {}).then(() => this.put(clipId, sent, records, teams, sounds, clips));
        this.applying.set(clipId, turn);
        return turn;
    }

    /** See apply(). `sounds`, `clips`: what is new here. */
    async put(clipId, sent, records, teams, sounds, clips) {
        const now = await this.records(clipId);
        const target = SyncMerge.same(now, sent) ? records : SyncMerge.merge(sent, now, records).a;
        const before = { records: now, voices: await this.cache.getVoices(clipId) };

        const library = TeamLibrary.load();
        const missing = teams.filter(t => !library.some(own => own.id === t.id));
        if (missing.length) TeamLibrary.save([...library, ...missing]);

        this.putVideo(clipId, target['video/main']);
        await this.putScenes(clipId, now, target, clips);
        await this.putOwn(clipId, target, '', sounds);
        for (const key of Object.keys(target).filter(k => k.startsWith('tags/'))) {
            await this.putOwn(target[key].clipId, target, `${key.slice(5)}|`, sounds);
        }
        return before;
    }

    putVideo(clipId, { filename, notes }) {
        const { app } = this;
        const video = this.video(clipId);
        if (video.filename === filename && (video.notes || '') === (notes || '')) return;
        Object.assign(video, { filename, notes: notes || '' });
        app.fullVideoManager.saveToStorage();
        document.getElementById(`fullvideo-${video.id}`)?.replaceWith(app.fullVideoUI.createFullVideoItem(video));
        app.editorUI.renamed(clipId, filename);
    }

    async putScenes(clipId, now, target, clips) {
        const { app } = this;
        const keys = [...new Set([...Object.keys(now), ...Object.keys(target)])].filter(k => k.startsWith('tags/'));
        for (const key of keys) {
            const id = key.slice(5);
            if (SyncMerge.same(now[key], target[key])) continue;
            if (!target[key]) {
                await app.sceneUI.removeScene(id);
                continue;
            }
            const { thumbnail } = clips.get(key) || app.sceneManager.getScene(id);
            const scene = { id, ...target[key], thumbnail };
            // A field that is gone there goes here too
            if (now[key]) app.sceneManager.updateScene(id, { ...Object.fromEntries(Object.keys(now[key]).map(k => [k, undefined])), ...scene });
            else {
                app.sceneManager.scenes.push(scene);
                app.sceneManager.scenes.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
                app.sceneManager.saveToStorage();
            }
            const item = document.getElementById(`scene-${id}`);
            if (item) item.replaceWith(app.sceneUI.createSceneItem(scene));
            else app.sceneUI.renderScene(scene);
            app.sceneUI.updateScenesEmptyState();
        }
    }

    /** Studio, drawings and voices of one clip. Open in the Studio or QuickDraw: shown at once. */
    async putOwn(clipId, records, prefix, sounds) {
        const own = await this.own(clipId);
        const next = SyncRecords.toOwn(records, own, prefix);
        if (!SyncMerge.same(own.analysis, next.analysis)) {
            const all = Analysis.readAll();
            if (next.analysis) all[clipId] = next.analysis;
            else delete all[clipId];
            localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        }
        if (!SyncMerge.same(own.editor, next.editor)) {
            const all = EditorDrawing.readStored();
            if (next.editor) all[clipId] = next.editor;
            else delete all[clipId];
            localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(all));
        }
        const wanted = new Map(next.voices.map(v => [v.id, v]));
        for (const voice of own.voices) if (!wanted.has(voice.id)) await this.cache.deleteVoice(voice.id);
        for (const voice of next.voices) {
            const old = own.voices.find(v => v.id === voice.id);
            const sound = sounds.get(voice.id);
            const blob = old?.blob || (sound && (sound.blob || new Blob([sound.data], { type: sound.type })));
            const { blob: _, clipId: __, ...was } = old || {};
            if (blob && !SyncMerge.same(was, voice)) await this.cache.putVoice({ ...voice, clipId, blob });
        }
        this.show(clipId, own, next);
    }

    /** The open video: the new state on the screen. Undo still takes back only the own steps. */
    show(clipId, own, next) {
        const { editorUI } = this.app;
        if (editorUI.item?.clipId !== clipId) return;
        const { analysis: ui, board, voices } = editorUI;
        const move = (list, from, to, read, write) => list.forEach((step, i) => {
            const mine = read(JSON.parse(step));
            list[i] = JSON.stringify(write(SyncMerge.merge(from, mine, to).a, JSON.parse(step)));
        });
        if (!SyncMerge.same(own.analysis, next.analysis)) {
            const read = (analysis) => SyncRecords.own({ analysis });
            const write = (records, analysis) => SyncRecords.toOwn(records, { analysis }).analysis;
            [ui.undoStack, ui.redoStack].forEach(list => move(list, read(own.analysis), read(next.analysis), read, write));
            ui.analysis = Analysis.load(clipId);
            ui.refresh();
        }
        if (!SyncMerge.same(own.editor, next.editor)) {
            const read = ({ drawings, shapes }) => SyncRecords.own({ editor: { freezes: drawings, drawings: shapes } });
            const write = (records, step) => {
                const { editor } = SyncRecords.toOwn(records, { editor: { drawings: step.shapes } });
                return { drawings: editor?.freezes || [], shapes: editor?.drawings || [] };
            };
            const state = (editor) => read({ drawings: editor?.freezes || [], shapes: editor?.drawings || [] });
            [board.undoStack, board.redoStack].forEach(list => move(list, state(own.editor), state(next.editor), read, write));
            board.show(next.editor);
        }
        if (!SyncMerge.same(own.voices.map(({ blob, ...v }) => v), next.voices.map(v => ({ ...v, clipId })))) voices.load(clipId);
        editorUI.updateControls();
    }

    // ── What the user sees ─────────────────────────────────────────────────

    /** How many records changed here since the last sync. */
    async waiting({ clipId, base, conflicts }) {
        const now = await this.records(clipId);
        const open = new Set(conflicts.flatMap(c => [c.key, c.other, ...c.held]));
        return [...new Set([...Object.keys(base), ...Object.keys(now)])].filter(k => !open.has(k) && !SyncMerge.same(base[k], now[k])).length;
    }

    /** { kind, text } for a video and a device: 'conflict', 'busy', 'away', 'error' or 'ok'; null: not synced. */
    async status(clipId, device) {
        const sync = this.pair(clipId, device);
        if (!sync?.on) return null;
        const name = this.links.name(device);
        const n = sync.conflicts.length;
        if (n) return { kind: 'conflict', text: `${n} conflict${n === 1 ? '' : 's'} with ${name}` };
        if (!this.links.connections.has(device)) {
            const count = await this.waiting(sync);
            return { kind: 'away', text: count ? `${name} not connected · ${count} change${count === 1 ? '' : 's'} waiting` : `${name} not connected` };
        }
        const error = this.errors.get(DeviceSync.key(clipId, device));
        if (error) return { kind: 'error', text: error };
        if (!sync.at) return { kind: 'busy', text: `Not synced with ${name} yet` };
        return { kind: 'ok', text: `In sync with ${name}` };
    }

    /** The pair whose merge changed this device last (there is a state to go back to), or undefined. */
    lastMerge(clipId) {
        return this.pairs(clipId).filter(s => s.before).sort((a, b) => b.before.at - a.before.at)[0];
    }

    /** Back to the state before the last merge after a time apart. Live scenes stay as they are. */
    async goBack(clipId) {
        const sync = this.lastMerge(clipId);
        const now = await this.records(clipId);
        const isScene = (key) => key.startsWith('tags/') || key.includes('|');
        const pick = (records, test) => Object.fromEntries(Object.entries(records).filter(([key]) => test(key)));
        const target = { ...pick(sync.before.records, key => !isScene(key)), ...pick(now, isScene) };
        this.putVideo(clipId, target['video/main']);
        await this.putOwn(clipId, target, '', new Map(sync.before.voices.map(v => [v.id, v])));
        await this.store({ ...this.pair(clipId, sync.device), before: null });
    }
}
