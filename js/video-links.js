/**
 * VideoLinks - two videos of the same game in this app share their Studio data:
 * bars, events, phases, teams, players, substitutions and collections. A change
 * in one of them goes to the other, moved by the offset.
 *
 * Each video keeps its own: name, notes, drawings, field, voice overlays and
 * live scenes. They belong to its picture.
 *
 * A link: { source, from, target, offset, kinds, skip, base }. `from`: the name of the source. `source`, `target`: clip ids.
 * `kinds`: what is shared ('events', 'phases', 'lineups', 'collections'; the teams and
 * event types always are). `skip`: keys of single items that are not.
 * A time in the target is the time in the source + `offset` (s). `base`: the
 * records both had last (see SyncMerge), with the times of the source.
 * Kept in the store "sync" (IndexedDB) as { clipId: 'link:<target>', link }.
 *
 * Only the time both videos have is shared (the window). What is outside stays
 * in its video. The phase and the players on the court from before the window
 * count at its start.
 */
class VideoLinks {
    static LOOK_MS = 1000;
    static PREFIX = 'link:';
    static SETUP = ['groups', 'types', 'teams', 'players'];

    constructor(app) {
        this.app = app;
        this.links = [];
        this.lastText = null; // the stored analyses after the last look
    }

    /** After DeviceSync.init(): it opens the store. */
    async init() {
        this.links = (await this.app.cacheManager.getSyncs()).filter(r => r.link).map(r => r.link);
        this.timer = setInterval(() => this.look(), VideoLinks.LOOK_MS);
    }

    // ── The links ──────────────────────────────────────────────────────────

    /** All links of a video, from and to it. */
    of(clipId) {
        return this.links.filter(l => l.source === clipId || l.target === clipId);
    }

    /** The other video of a link. */
    static other(link, clipId) {
        return link.source === clipId ? link.target : link.source;
    }

    /** The full video or scene with this clip, or undefined. */
    video(clipId) {
        return this.app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === clipId)
            || this.app.sceneManager.getAllScenes().find(s => s.clipId === clipId);
    }

    name(clipId) {
        const video = this.video(clipId);
        return video?.filename || video?.cameraName || '';
    }

    async store(link) {
        await this.app.cacheManager.putSync({ clipId: VideoLinks.PREFIX + link.target, link });
    }

    /**
     * Both videos get what the other one has, and stay the same from now on.
     * A video has one source: an older link to the target ends. Also one that would
     * make a circle. Different teams or event types: those of the source.
     */
    async connect(source, target, offset, { kinds, skip }) {
        const ended = this.links.filter(l => l.target === target);
        const into = (id) => this.links.find(l => l.target === id);
        for (let up = into(source); up; up = into(up.source)) if (up.source === target) ended.push(up);
        for (const link of ended) await this.unlink(link);
        if (!Analysis.has(source)) Analysis.load(source).save(source);
        const link = { source, from: this.name(source), target, offset, kinds, skip, base: {} };
        // Bars and teams that nothing uses there are not worth keeping
        const own = VideoLinks.join(this.records(target) || {}, {}, true);
        own['imported/main'] = { ids: [...new Set([...(own['imported/main']?.ids || []), ...(kinds.includes('events') ? this.liveScenes(link) : [])])] };
        this.write(target, own);
        this.merge(link, 'a');
        this.links.push(link);
        await this.store(link);
    }

    /** The live scenes of the target that the source has an event for: it must not come twice. */
    liveScenes({ source, target, offset }) {
        const video = this.video(target);
        if (video.clipId) return [video.id]; // a scene itself
        const start = Number(video.timestamp);
        const times = Analysis.load(source).events.map(e => e.time + offset);
        return VideoMetadata.liveScenes(this.app, video.cameraId, start, video.duration)
            .filter(scene => times.some(t => Math.abs(t - (EditorUI.sceneMoment(scene) - start) / 1000) < 1)).map(scene => scene.id);
    }

    /** The end of a link. Both videos keep what they have, and the offset can still be changed. */
    async unlink(link) {
        this.links = this.links.filter(l => l !== link);
        await this.app.cacheManager.deleteSync(VideoLinks.PREFIX + link.target);
        if (this.video(link.target)) await this.app.metadataImport.keepLink(link);
    }

    /** Another offset: the shared items move in the target. */
    async setOffset(link, offset) {
        this.merge(link); // the last changes, with the old offset
        const own = this.records(link.target) || {};
        const view = this.view(link, link.target, own);
        const shared = (records) => Object.fromEntries(Object.entries(records).filter(([key]) => !(view[key] && VideoLinks.timed(key, view[key]))));
        link.offset = offset;
        this.place(link, shared(own), shared(view));
        await this.store(link);
    }

    /** Put what the source has in the window into the target. `own`: what the target keeps; `view`: the part of it that is shared. */
    place(link, own, view) {
        link.base = this.view(link, link.source, this.records(link.source) || {});
        this.write(link.target, VideoLinks.back(own, view, link.base, link.offset));
    }

    // ── Sync ───────────────────────────────────────────────────────────────

    /** Something changed? Then merge the linked videos. Not while the user is in the middle of something. */
    look() {
        // A video was deleted: its links end
        this.links.filter(l => !this.video(l.source) || !this.video(l.target)).forEach(l => this.unlink(l).catch(VideoLinks.warn));
        if (!this.links.length || localStorage.getItem(Analysis.STORAGE_KEY) === this.lastText) return;
        let waiting = false;
        for (const link of this.links) {
            if ([link.source, link.target].some(id => this.app.deviceSync.busy(id))) {
                waiting = true;
            } else if (this.merge(link)) {
                this.store(link).catch(VideoLinks.warn); // not saved: the next merge finds both equal
                waiting = true; // the other links of these videos: once more
            }
        }
        this.lastText = waiting ? null : localStorage.getItem(Analysis.STORAGE_KEY);
    }

    static warn(error) {
        console.warn('A link of two videos was not saved:', error);
    }

    /**
     * One merge of both videos. All at once, so no edit can come in between.
     * Both changed the same thing: the video that is open wins, else the source
     * (`side`: 'a' the source, 'b' the target). True: something changed.
     */
    merge(link, side = this.app.editorUI.item?.clipId === link.target ? 'b' : 'a') {
        const own = { a: this.records(link.source), b: this.records(link.target) };
        if (!own.a || !own.b) {
            // One has no data at all: it is being deleted. If not, it gets that of the other once it has some
            link.refill = true;
            return false;
        }
        const base = link.refill ? {} : link.base;
        delete link.refill;
        const view = { a: this.view(link, link.source, own.a), b: this.view(link, link.target, own.b) };
        let merged = SyncMerge.merge(base, view.a, view.b);
        for (let i = 0; i < 5 && merged.conflicts.length; i++) {
            const next = merged.conflicts.reduce((all, conflict) => SyncMerge.resolve(all, conflict, side, merged), merged.base);
            merged = SyncMerge.merge(next, merged.a, merged.b);
        }
        const changed = !SyncMerge.same(link.base, merged.base);
        link.base = merged.base;
        if (!SyncMerge.same(view.a, merged.a)) this.write(link.source, VideoLinks.back(own.a, view.a, merged.a, 0));
        if (!SyncMerge.same(view.b, merged.b)) this.write(link.target, VideoLinks.back(own.b, view.b, merged.b, link.offset));
        return changed;
    }

    // ── Records ────────────────────────────────────────────────────────────

    /** The Studio data of a video as records (see SyncRecords); null: it has none. */
    records(clipId) {
        return Analysis.has(clipId) ? SyncRecords.own({ analysis: Analysis.load(clipId).toJSON() }) : null;
    }

    /** Save the records of a video. Open in the Studio: shown at once. */
    write(clipId, records) {
        const analysis = Analysis.has(clipId) ? Analysis.load(clipId).toJSON() : null;
        const next = SyncRecords.toOwn(records, { analysis }).analysis;
        const all = Analysis.readAll();
        all[clipId] = next;
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
        this.app.deviceSync.show(clipId, { analysis, editor: null, voices: [] }, { analysis: next, editor: null, voices: [] });
    }

    static kind(key) {
        return key.split('/')[0];
    }

    /** Has it its own time in the video? A shape mostly has the one of its drawing. */
    static timed(key, record) {
        const kind = VideoLinks.kind(key);
        return ['events', 'lineups', 'freezes', 'voices'].includes(kind) || (kind === 'shapes' && !record.freezeId);
    }

    /** Only the records this link shares. */
    shared({ kinds, skip }, records) {
        return Object.fromEntries(Object.entries(records).filter(([key]) => (
            VideoLinks.SETUP.includes(VideoLinks.kind(key)) || (kinds.includes(MetadataImport.kindOf(records, key)) && !skip.includes(key)))));
    }

    /**
     * Put the records `add` into `own`; the same key: `add` wins. `setup`: also its
     * teams and event types, then the own ones that nothing uses go. Else `own`
     * keeps its teams and event types and gets only those that are needed.
     */
    static join(own, add, setup) {
        const isSetup = (key) => VideoLinks.SETUP.includes(VideoLinks.kind(key));
        const pick = (records, test) => Object.fromEntries(Object.entries(records).filter(([key]) => test(key)));
        const items = { ...pick(own, key => !isSetup(key)), ...pick(add, key => !isSetup(key)) };
        const [first, second] = setup ? [add, own] : [own, add];
        const out = { ...items, ...pick(first, isSetup) };
        const open = Object.keys(out);
        const need = (key) => {
            if (out[key] || !second[key]) return;
            out[key] = second[key];
            open.push(key);
        };
        while (open.length) {
            const key = open.pop();
            const record = out[key];
            SyncMerge.needs(key, record).forEach(need);
            if (VideoLinks.kind(key) === 'events') (record.players || []).forEach(p => need(`players/${p}`));
            if (VideoLinks.kind(key) === 'lineups') record.players.forEach(n => need(`players/${record.teamId}:${n}`));
            // A team that only the second one has: with all its players
            if (VideoLinks.kind(key) === 'teams' && !first[key]) Object.keys(second).filter(k => k.startsWith(`players/${key.slice('teams/'.length)}:`)).forEach(need);
        }
        return out;
    }

    /** In ms: a time moved there and back is the same again. */
    static round(seconds) {
        return Math.round(seconds * 1000) / 1000;
    }

    /** What a video of the link shares, with the times of the source. */
    view(link, clipId, records) {
        const length = (id) => Number(this.video(id)?.duration) || Infinity;
        const start = Math.max(0, -link.offset);
        const end = Math.min(length(link.source), length(link.target) - link.offset);
        return VideoLinks.window(this.shared(link, records), clipId === link.target ? link.offset : 0, start, end);
    }

    /** The records from `start` to `end`, `shift` seconds earlier. `keep(id)`: a scene that stays in its collection. */
    static window(records, shift, start, end, keep = () => false) {
        const view = {};
        const before = new Map(); // place -> the last one before the start
        const taken = new Set(); // places with their own one at the start
        for (const [key, record] of Object.entries(records)) {
            const kind = VideoLinks.kind(key);
            if (kind === 'imported') continue;
            if (!VideoLinks.timed(key, record)) {
                view[key] = SyncMerge.copy(record);
                continue;
            }
            const time = VideoLinks.round(record.time - shift);
            const place = SyncMerge.place(records, key, record); // null: a moment, not a phase
            if (time < start) {
                if (place && !(before.get(place)?.time > time)) before.set(place, { key, time, record });
            } else if (time <= end) {
                view[key] = { ...SyncMerge.copy(record), time };
                if (place && time - start <= SyncMerge.SAME_TIME) taken.add(place);
            }
        }
        for (const [place, { key, record }] of before) {
            if (!taken.has(place) && record.typeId !== Analysis.END) view[key] = { ...SyncMerge.copy(record), time: start };
        }
        // Shapes without their drawing go too. Collections: only items that are in the window
        for (const [key, record] of Object.entries(view)) {
            if (record.freezeId && !view[`freezes/${record.freezeId}`]) delete view[key];
            if (VideoLinks.kind(key) !== 'collections') continue;
            ['events', 'dropped'].filter(f => record[f]).forEach(f => { record[f] = record[f].filter(id => view[`events/${id}`] || keep(id)); });
        }
        return view;
    }

    /**
     * The merged part goes back into the records of a video. `own`: all it had,
     * `view`: the part of it that was shared, `merged`: that part now. What
     * was not shared stays. What did not change keeps its exact time.
     */
    static back(own, view, merged, shift) {
        const out = {};
        for (const key of Object.keys(own)) if (!view[key]) out[key] = own[key];
        const outside = Object.keys(out);
        for (const [key, record] of Object.entries(merged)) {
            const old = view[key] && own[key];
            if (old && SyncMerge.same(view[key], record)) {
                out[key] = old;
                continue;
            }
            const next = SyncMerge.copy(record);
            if (VideoLinks.timed(key, record)) next.time = old && view[key].time === record.time ? old.time : Math.max(0, VideoLinks.round(record.time + shift));
            if (old && VideoLinks.kind(key) === 'collections') {
                ['events', 'dropped'].filter(f => old[f]).forEach(f => {
                    next[f] = [...new Set([...(next[f] || []), ...old[f].filter(id => !(view[key][f] || []).includes(id))])];
                });
            }
            out[key] = next;
        }
        // The other video deleted e.g. an event type, but an event outside still needs it: it stays
        for (let i = 0; i < outside.length; i++) {
            for (const need of SyncMerge.needs(outside[i], out[outside[i]])) {
                if (out[need] || !own[need]) continue;
                out[need] = own[need];
                outside.push(need);
            }
        }
        return out;
    }
}
