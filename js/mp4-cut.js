/**
 * Mp4Cut - cut a scene out of an MP4 or MOV file without encoding again.
 *
 * Fast and keeps the full quality, also for big 4K files (GoPro, phones):
 * only the index (moov) and the bytes of the scene are read.
 *
 * The scene starts at the video key frame at or before `from`, like
 * WebmJoin.cut. The new file has the video track and the first sound
 * track. Other tracks (time code, GoPro sensor data) are left out.
 *
 * Works for normal MP4 / MOV files with an index of all samples.
 * Fragmented MP4 (like browser recordings) throws: use SceneRecorder.
 *
 * Boxes: the parts of an MP4 file. Each has a size, a 4-letter type and
 * its data, often more boxes. Times are in "units" of the track timescale.
 */
const Mp4Cut = {
    /** Returns { blob, start, duration } in seconds. Throws if it cannot cut this file. */
    async cut(blob, from, to) {
        const movie = this.parseMovie(await this.readMoov(blob));
        const video = movie.tracks.find(t => t.handler === 'vide');
        if (!video) throw new Error('No video track');
        const audio = movie.tracks.find(t => t.handler === 'soun');

        const scene = this.pickVideo(video, from, to);
        const parts = [{ track: video, samples: scene.samples }];
        if (audio) {
            const samples = this.pickAudio(audio, scene.start, scene.start + scene.duration);
            if (samples.length) parts.push({ track: audio, samples });
        }
        return { blob: this.build(blob, movie, parts), start: scene.start, duration: scene.duration };
    },

    // ── Reading ─────────────────────────────────────────────────────────────

    /** The moov box (the index) as bytes. It can be at the start or the end. */
    async readMoov(blob) {
        let pos = 0;
        while (pos + 8 <= blob.size) {
            const head = new DataView(await blob.slice(pos, pos + 16).arrayBuffer());
            let size = head.getUint32(0);
            const type = this.type(head, 4);
            if (size === 1) size = Number(head.getBigUint64(8));
            if (size === 0) size = blob.size - pos;
            if (size < 8) break;
            if (type === 'moov') return new DataView(await blob.slice(pos, pos + size).arrayBuffer());
            pos += size;
        }
        throw new Error('No MP4 index (moov)');
    },

    type(view, at) {
        return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
    },

    /** Child boxes from `start` to `end`: { type, start, end, data } (data: after the header). */
    boxes(view, start, end) {
        const list = [];
        let pos = start;
        while (pos + 8 <= end) {
            let size = view.getUint32(pos);
            let header = 8;
            if (size === 1) {
                size = Number(view.getBigUint64(pos + 8));
                header = 16;
            }
            if (size === 0) size = end - pos;
            if (size < header || pos + size > end) break;
            list.push({ type: this.type(view, pos + 4), start: pos, end: pos + size, data: pos + header });
            pos += size;
        }
        return list;
    },

    child(view, box, type) {
        return this.boxes(view, box.data, box.end).find(b => b.type === type) || null;
    },

    /** The whole box as bytes, to copy it into the new file. */
    raw(view, box) {
        return new Uint8Array(view.buffer.slice(box.start, box.end));
    },

    parseMovie(view) {
        const moov = this.boxes(view, 0, view.byteLength)[0];
        if (this.child(view, moov, 'mvex')) throw new Error('Fragmented MP4');
        const mvhd = this.child(view, moov, 'mvhd');
        const v1 = view.getUint8(mvhd.data) === 1;
        const timescale = view.getUint32(mvhd.data + (v1 ? 20 : 12));
        const tracks = this.boxes(view, moov.data, moov.end)
            .filter(b => b.type === 'trak')
            .map(trak => this.parseTrack(view, trak))
            .filter(Boolean);
        return { timescale, tracks };
    },

    /** One track with all its samples, or null if it is not usable. */
    parseTrack(view, trak) {
        const tkhd = this.child(view, trak, 'tkhd');
        const mdia = this.child(view, trak, 'mdia');
        const mdhd = mdia && this.child(view, mdia, 'mdhd');
        const hdlr = mdia && this.child(view, mdia, 'hdlr');
        const minf = mdia && this.child(view, mdia, 'minf');
        const stbl = minf && this.child(view, minf, 'stbl');
        if (!tkhd || !mdhd || !hdlr || !stbl) return null;

        const mdhdV1 = view.getUint8(mdhd.data) === 1;
        const tkhdV1 = view.getUint8(tkhd.data) === 1;
        const minfBoxes = this.boxes(view, minf.data, minf.end);
        const header = minfBoxes.find(b => /^(vmhd|smhd|nmhd|gmhd)$/.test(b.type));
        const dinf = minfBoxes.find(b => b.type === 'dinf');
        const edts = this.child(view, trak, 'edts');
        const elst = edts && this.child(view, edts, 'elst');
        return {
            id: view.getUint32(tkhd.data + (tkhdV1 ? 20 : 12)),
            handler: this.type(view, hdlr.data + 8),
            timescale: view.getUint32(mdhd.data + (mdhdV1 ? 20 : 12)),
            language: view.getUint16(mdhd.data + (mdhdV1 ? 32 : 20)),
            // Matrix (turned video), width and height: the last 44 bytes of tkhd
            tkhdEnd: new Uint8Array(view.buffer.slice(tkhd.end - 44, tkhd.end)),
            mediaTime: elst ? this.mediaTime(view, elst) : 0,
            hdlr: this.raw(view, hdlr),
            header: header ? this.raw(view, header) : null,
            dinf: dinf ? this.raw(view, dinf) : null,
            ...this.parseSamples(view, stbl)
        };
    },

    /** Where the track starts in its own time (edit list), e.g. to skip B-frame delay. */
    mediaTime(view, elst) {
        const v1 = view.getUint8(elst.data) === 1;
        const count = view.getUint32(elst.data + 4);
        let pos = elst.data + 8;
        for (let i = 0; i < count; i++) {
            const time = v1 ? Number(view.getBigInt64(pos + 8)) : view.getInt32(pos + 4);
            if (time >= 0) return time; // -1: an empty edit (a pause before)
            pos += v1 ? 20 : 12;
        }
        return 0;
    },

    /** All samples of a track: { offset, size, dts, duration, cts, sync } and its sample description. */
    parseSamples(view, stbl) {
        const find = (type) => this.child(view, stbl, type);
        const stsd = find('stsd');
        const stsz = find('stsz');
        const chunks = find('stco') || find('co64');
        if (!stsd || !stsz || !chunks || !find('stts') || !find('stsc')) throw new Error('Missing sample table');

        // Sizes
        const fixed = view.getUint32(stsz.data + 4);
        const count = view.getUint32(stsz.data + 8);
        const samples = Array.from({ length: count }, (_, i) => ({
            size: fixed || view.getUint32(stsz.data + 12 + i * 4), offset: 0, dts: 0, duration: 0, cts: 0, sync: true
        }));

        // Decode times (stts: runs of the same duration)
        let i = 0;
        let dts = 0;
        this.entries(view, find('stts'), 8).forEach(pos => {
            const run = view.getUint32(pos);
            const delta = view.getUint32(pos + 4);
            for (let k = 0; k < run && i < count; k++, i++) {
                samples[i].dts = dts;
                samples[i].duration = delta;
                dts += delta;
            }
        });

        // Show time - decode time (ctts), only with B-frames
        const ctts = find('ctts');
        if (ctts) {
            i = 0;
            this.entries(view, ctts, 8).forEach(pos => {
                const run = view.getUint32(pos);
                const offset = view.getInt32(pos + 4);
                for (let k = 0; k < run && i < count; k++, i++) samples[i].cts = offset;
            });
        }

        // Key frames (stss). Without it, every sample is one.
        const stss = find('stss');
        if (stss) {
            samples.forEach(s => { s.sync = false; });
            this.entries(view, stss, 4).forEach(pos => {
                const n = view.getUint32(pos) - 1;
                if (samples[n]) samples[n].sync = true;
            });
        }

        // Where each sample is: chunks (stco / co64) hold runs of samples (stsc)
        const wide = chunks.type === 'co64';
        const chunkOffsets = this.entries(view, chunks, wide ? 8 : 4)
            .map(pos => (wide ? Number(view.getBigUint64(pos)) : view.getUint32(pos)));
        const runs = this.entries(view, find('stsc'), 12).map(pos => ({ first: view.getUint32(pos) - 1, perChunk: view.getUint32(pos + 4) }));
        i = 0;
        runs.forEach((run, r) => {
            const lastChunk = r + 1 < runs.length ? runs[r + 1].first : chunkOffsets.length;
            for (let c = run.first; c < lastChunk; c++) {
                let offset = chunkOffsets[c];
                for (let k = 0; k < run.perChunk && i < count; k++, i++) {
                    samples[i].offset = offset;
                    offset += samples[i].size;
                }
            }
        });
        if (i < count) throw new Error('Sample table does not add up');

        return { stsd: this.raw(view, stsd), cttsUsed: Boolean(ctts), stssUsed: Boolean(stss), samples };
    },

    /** Positions of the entries of a full box with an entry count. */
    entries(view, box, entrySize) {
        const count = view.getUint32(box.data + 4);
        return Array.from({ length: count }, (_, i) => box.data + 8 + i * entrySize);
    },

    // ── Picking the scene ───────────────────────────────────────────────────

    /** Video samples from the key frame at or before `from` to `to`. */
    pickVideo(track, from, to) {
        const { samples, timescale, mediaTime } = track;
        const show = (s) => (s.dts + s.cts - mediaTime) / timescale;
        let first = samples.findIndex(s => s.sync);
        if (first < 0) throw new Error('No key frame');
        samples.forEach((s, i) => { if (s.sync && show(s) <= from + 1e-6) first = i; });
        // In decode order: take all up to the last frame shown before `to`
        let last = first;
        for (let i = first; i < samples.length; i++) {
            if (show(samples[i]) < to) last = i;
            if ((samples[i].dts - mediaTime) / timescale >= to) break;
        }
        const picked = samples.slice(first, last + 1);
        const units = picked.reduce((sum, s) => sum + s.duration, 0);
        return { samples: picked, start: show(samples[first]), duration: units / timescale };
    },

    /** Sound samples from `start` to `end` seconds. */
    pickAudio(track, start, end) {
        const time = (s) => (s.dts - track.mediaTime) / track.timescale;
        return track.samples.filter(s => time(s) >= start - 1e-6 && time(s) < end);
    },

    // ── Writing ─────────────────────────────────────────────────────────────

    /** The new file: ftyp, moov, then mdat with the sample bytes (not copied: Blob slices). */
    build(source, movie, parts) {
        const ftyp = this.box('ftyp', this.text('isom'), this.u32(0x200), this.text('isomiso2avc1mp41'));
        const make = (dataStart) => this.moov(movie, parts, dataStart);
        const moovSize = make(0).length;
        const dataStart = ftyp.length + moovSize + 16; // mdat with a 16-byte header
        const moov = make(dataStart);

        const slices = parts.flatMap(p => p.samples.map(s => source.slice(s.offset, s.offset + s.size)));
        const dataSize = parts.reduce((sum, p) => sum + p.samples.reduce((n, s) => n + s.size, 0), 0);
        const mdatHeader = this.concat([this.u32(1), this.text('mdat'), this.u64(16 + dataSize)]);
        return new Blob([ftyp, moov, mdatHeader, ...slices], { type: 'video/mp4' });
    },

    moov(movie, parts, dataStart) {
        let offset = dataStart;
        const traks = parts.map(part => {
            const offsets = part.samples.map(s => { const at = offset; offset += s.size; return at; });
            return this.trak(movie, part, offsets);
        });
        const duration = Math.max(...parts.map(p => this.movieUnits(movie, p)));
        const nextId = Math.max(...parts.map(p => p.track.id)) + 1;
        const mvhd = this.fullBox('mvhd', 0, 0,
            this.u32(0), this.u32(0), this.u32(movie.timescale), this.u32(duration),
            this.u32(0x00010000), this.u16(0x0100), new Uint8Array(10),
            this.matrix(), new Uint8Array(24), this.u32(nextId));
        return this.box('moov', mvhd, ...traks);
    },

    /** Length of a part in the movie timescale. */
    movieUnits(movie, part) {
        const units = part.samples.reduce((sum, s) => sum + s.duration, 0);
        return Math.round((units / part.track.timescale) * movie.timescale);
    },

    trak(movie, part, offsets) {
        const { track, samples } = part;
        const units = samples.reduce((sum, s) => sum + s.duration, 0);
        const movieUnits = this.movieUnits(movie, part);
        const sound = track.handler === 'soun';

        const tkhd = this.fullBox('tkhd', 0, 7,
            this.u32(0), this.u32(0), this.u32(track.id), this.u32(0), this.u32(movieUnits),
            new Uint8Array(8), this.u16(0), this.u16(0), this.u16(sound ? 0x0100 : 0), this.u16(0),
            track.tkhdEnd);
        // Keep the B-frame delay of the source
        const edts = track.mediaTime > 0
            ? [this.box('edts', this.fullBox('elst', 0, 0, this.u32(1), this.u32(movieUnits), this.u32(track.mediaTime), this.u32(0x00010000)))]
            : [];
        const mdhd = this.fullBox('mdhd', 0, 0, this.u32(0), this.u32(0), this.u32(track.timescale), this.u32(units), this.u16(track.language), this.u16(0));
        const dinf = track.dinf || this.box('dinf', this.fullBox('dref', 0, 0, this.u32(1), this.fullBox('url ', 0, 1)));
        const minf = this.box('minf', ...(track.header ? [track.header] : []), dinf, this.stbl(track, samples, offsets));
        return this.box('trak', tkhd, ...edts, this.box('mdia', mdhd, track.hdlr, minf));
    },

    stbl(track, samples, offsets) {
        const boxes = [track.stsd];

        // stts: runs of the same duration (written into a single buffer to avoid stack overflow on >65k samples)
        const stts = [];
        samples.forEach(s => {
            const runEnd = stts[stts.length - 1];
            if (runEnd && runEnd[1] === s.duration) runEnd[0]++;
            else stts.push([1, s.duration]);
        });
        const sttsBuf = new Uint8Array(4 + stts.length * 8);
        const sttsView = new DataView(sttsBuf.buffer);
        sttsView.setUint32(0, stts.length);
        for (let i = 0; i < stts.length; i++) {
            sttsView.setUint32(4 + i * 8, stts[i][0]);
            sttsView.setUint32(8 + i * 8, stts[i][1]);
        }
        boxes.push(this.fullBox('stts', 0, 0, sttsBuf));

        if (track.cttsUsed) {
            const ctts = [];
            samples.forEach(s => {
                const runEnd = ctts[ctts.length - 1];
                if (runEnd && runEnd[1] === s.cts) runEnd[0]++;
                else ctts.push([1, s.cts]);
            });
            const signed = ctts.some(([, c]) => c < 0);
            const cttsBuf = new Uint8Array(4 + ctts.length * 8);
            const cttsView = new DataView(cttsBuf.buffer);
            cttsView.setUint32(0, ctts.length);
            for (let i = 0; i < ctts.length; i++) {
                cttsView.setUint32(4 + i * 8, ctts[i][0]);
                cttsView.setInt32(8 + i * 8, ctts[i][1]);
            }
            boxes.push(this.fullBox('ctts', signed ? 1 : 0, 0, cttsBuf));
        }
        if (track.stssUsed) {
            const keys = samples.map((s, i) => (s.sync ? i + 1 : 0)).filter(Boolean);
            const stssBuf = new Uint8Array(4 + keys.length * 4);
            const stssView = new DataView(stssBuf.buffer);
            stssView.setUint32(0, keys.length);
            for (let i = 0; i < keys.length; i++) stssView.setUint32(4 + i * 4, keys[i]);
            boxes.push(this.fullBox('stss', 0, 0, stssBuf));
        }
        // One sample per chunk: simple, and every offset is exact
        boxes.push(this.fullBox('stsc', 0, 0, this.u32(1), this.u32(1), this.u32(1), this.u32(1)));

        const stszBuf = new Uint8Array(8 + samples.length * 4);
        const stszView = new DataView(stszBuf.buffer);
        stszView.setUint32(4, samples.length);
        for (let i = 0; i < samples.length; i++) stszView.setUint32(8 + i * 4, samples[i].size);
        boxes.push(this.fullBox('stsz', 0, 0, stszBuf));

        const co64Buf = new Uint8Array(4 + offsets.length * 8);
        const co64View = new DataView(co64Buf.buffer);
        co64View.setUint32(0, offsets.length);
        for (let i = 0; i < offsets.length; i++) {
            co64View.setUint32(4 + i * 8, Math.floor(offsets[i] / 0x100000000));
            co64View.setUint32(8 + i * 8, offsets[i] >>> 0);
        }
        boxes.push(this.fullBox('co64', 0, 0, co64Buf));
        return this.box('stbl', ...boxes);
    },

    // ── Bytes ───────────────────────────────────────────────────────────────

    box(type, ...parts) {
        const body = this.concat(parts);
        return this.concat([this.u32(8 + body.length), this.text(type), body]);
    },

    fullBox(type, version, flags, ...parts) {
        return this.box(type, new Uint8Array([version, flags >> 16, (flags >> 8) & 0xff, flags & 0xff]), ...parts);
    },

    concat(parts) {
        const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
        let pos = 0;
        parts.forEach(p => { out.set(p, pos); pos += p.length; });
        return out;
    },

    text(s) { return new Uint8Array([...s].map(c => c.charCodeAt(0))); },
    u16(n) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n); return b; },
    u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; },
    u64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; },

    /** The normal (not turned) picture matrix. */
    matrix() {
        return this.concat([0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(n => this.u32(n)));
    }
};
