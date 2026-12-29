/**
 * Mp4Frag - fragmented MP4, as Chrome records H.264 with the GPU:
 * the file start (ftyp, moov) once, then pairs of moof + mdat.
 * Each pair holds some frames and starts with a key frame.
 *
 * Mp4Splitter cuts a running recording into these pairs. Mp4Frag joins
 * them into a file that starts at 0, and cuts scenes out of one.
 *
 * MP4 is made of boxes: size (4 bytes), type (4 letters), data.
 * No DOM here: this file also runs in a worker.
 */
const Mp4Frag = {
    NON_SYNC: 0x10000, // sample flag: not a key frame
    READ_WINDOW: 16 * 1024, // bytes: enough for a fragment's moof. Its mdat is skipped, not read.

    /** The box at `pos`: { type, start, dataStart, end }, or null if not all there yet. */
    box(bytes, pos, end) {
        if (pos + 8 > end) return null;
        const view = new DataView(bytes.buffer, bytes.byteOffset);
        let size = view.getUint32(pos);
        const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
        let header = 8;
        if (size === 1) {
            if (pos + 16 > end) return null;
            size = Number(view.getBigUint64(pos + 8));
            header = 16;
        } else if (size === 0) {
            size = end - pos; // to the end of the file
        }
        if (size < header) throw new Error('Not an MP4 file');
        return { type, start: pos, dataStart: pos + header, end: pos + size };
    },

    /** The complete boxes from `start` to `end`. */
    boxes(bytes, start, end) {
        const list = [];
        for (let pos = start; ;) {
            const box = this.box(bytes, pos, end);
            if (!box || box.end > end) return list;
            list.push(box);
            pos = box.end;
        }
    },

    child(bytes, box, type) {
        return this.boxes(bytes, box.dataStart, box.end).find(b => b.type === type);
    },

    view(bytes) {
        return new DataView(bytes.buffer, bytes.byteOffset);
    },

    /** Tracks of the moov box: Map id -> { timescale, video, duration, flags } (defaults from trex). */
    tracks(bytes, moov) {
        const view = this.view(bytes);
        const tracks = new Map();
        for (const trak of this.boxes(bytes, moov.dataStart, moov.end).filter(b => b.type === 'trak')) {
            const tkhd = this.child(bytes, trak, 'tkhd');
            const id = view.getUint32(tkhd.dataStart + (bytes[tkhd.dataStart] === 1 ? 20 : 12));
            const mdia = this.child(bytes, trak, 'mdia');
            const mdhd = this.child(bytes, mdia, 'mdhd');
            const timescale = view.getUint32(mdhd.dataStart + (bytes[mdhd.dataStart] === 1 ? 20 : 12));
            const hdlr = this.child(bytes, mdia, 'hdlr');
            const handler = String.fromCharCode(...bytes.subarray(hdlr.dataStart + 8, hdlr.dataStart + 12));
            tracks.set(id, { timescale, video: handler === 'vide', duration: 0, flags: 0, entry: 1 });
        }
        const mvex = this.child(bytes, moov, 'mvex');
        for (const trex of mvex ? this.boxes(bytes, mvex.dataStart, mvex.end).filter(b => b.type === 'trex') : []) {
            const track = tracks.get(view.getUint32(trex.dataStart + 4));
            if (!track) continue;
            track.entry = view.getUint32(trex.dataStart + 8);
            track.duration = view.getUint32(trex.dataStart + 12);
            track.flags = view.getUint32(trex.dataStart + 20);
        }
        return tracks;
    },

    /**
     * One moof box: for each track its start time (base), its length and
     * whether its first frame is a key frame. `times`: where the start
     * times are written, to change them when joining.
     */
    fragment(bytes, moof, tracks) {
        const view = this.view(bytes);
        const parts = [];
        const mfhd = this.child(bytes, moof, 'mfhd');
        for (const traf of this.boxes(bytes, moof.dataStart, moof.end).filter(b => b.type === 'traf')) {
            const tfhd = this.child(bytes, traf, 'tfhd');
            const flags = view.getUint32(tfhd.dataStart) & 0xFFFFFF;
            const id = view.getUint32(tfhd.dataStart + 4);
            const track = tracks.get(id) || { timescale: 1000, video: false, duration: 0, flags: 0 };
            let pos = tfhd.dataStart + 8;
            if (flags & 0x1) pos += 8; // base data offset
            const entryAt = pos; // which picture settings (stsd) it uses: written here, or goes here
            const entry = flags & 0x2 ? view.getUint32(pos) : track.entry || 1;
            if (flags & 0x2) pos += 4;
            let duration = track.duration;
            let sampleFlags = track.flags;
            if (flags & 0x8) { duration = view.getUint32(pos); pos += 4; }
            if (flags & 0x10) pos += 4; // sample size
            if (flags & 0x20) sampleFlags = view.getUint32(pos);

            const tfdt = this.child(bytes, traf, 'tfdt');
            const wide = tfdt && bytes[tfdt.dataStart] === 1;
            const base = !tfdt ? 0 : wide ? Number(view.getBigUint64(tfdt.dataStart + 4)) : view.getUint32(tfdt.dataStart + 4);

            let length = 0;
            let firstFlags = null;
            for (const trun of this.boxes(bytes, traf.dataStart, traf.end).filter(b => b.type === 'trun')) {
                const runFlags = view.getUint32(trun.dataStart) & 0xFFFFFF;
                const count = view.getUint32(trun.dataStart + 4);
                let at = trun.dataStart + 8;
                if (runFlags & 0x1) at += 4; // data offset
                let first = null;
                if (runFlags & 0x4) { first = view.getUint32(at); at += 4; }
                for (let k = 0; k < count; k++) {
                    let sampleDuration = duration;
                    if (runFlags & 0x100) { sampleDuration = view.getUint32(at); at += 4; }
                    if (runFlags & 0x200) at += 4; // size
                    let own = sampleFlags;
                    if (runFlags & 0x400) { own = view.getUint32(at); at += 4; }
                    if (runFlags & 0x800) at += 4; // composition offset
                    if (firstFlags === null && k === 0) firstFlags = first ?? own;
                    length += sampleDuration;
                }
            }
            parts.push({
                id, track, base, length,
                key: firstFlags !== null && !(firstFlags & this.NON_SYNC),
                time: tfdt ? { pos: tfdt.dataStart + 4, wide } : null,
                entry, entryAt, hasEntry: Boolean(flags & 0x2), traf: traf.start, tfhd: tfhd.start
            });
        }
        return { parts, sequence: mfhd ? mfhd.dataStart + 4 : null };
    },

    /** Video track part of a fragment, else its first part. */
    mainPart(fragment) {
        return fragment.parts.find(p => p.track.video) || fragment.parts[0];
    },

    /** Start, end (ms) and key of a fragment: from its video track, else its first track. */
    timing(fragment) {
        const main = this.mainPart(fragment);
        if (!main) return { start: 0, end: 0, key: false }; // no frames
        const ms = (units) => (units / main.track.timescale) * 1000;
        return { start: ms(main.base), end: ms(main.base + main.length), key: main.key };
    },

    /**
     * Join fragmented MP4 files (each: file start + fragments) into one that
     * starts at 0. The files are read a little at a time and the new file
     * refers to their media data: a long recording is never all in memory.
     */
    async join(blobs, type, onProgress) {
        const total = blobs.reduce((sum, blob) => sum + blob.size, 0);
        let before = 0; // bytes of the files already read
        const files = [];
        for (const blob of blobs) {
            files.push(await this.read(blob, (pos) => onProgress?.((before + pos) / total)));
            before += blob.size;
        }
        return new Blob(this.joinFiles(files), { type });
    },

    /**
     * The fragments of a fragmented MP4, read a little at a time:
     * { header, tracks, pieces: [{ start, end, key, moof, fragment, mdat }] }.
     * moof: its bytes (small). mdat: a slice of the blob (not read).
     * `untilMs`: stop once the pieces reach it.
     */
    async read(blob, onProgress, untilMs = Infinity, skipTo = 0) {
        const reader = new BlobReader(blob, this.READ_WINDOW);
        const size = blob.size;
        // The box at `pos`, from its first bytes; positions in the blob
        const boxAt = async (pos) => {
            const box = this.box(await reader.view(pos, pos + 16), 0, size - pos);
            return box && { type: box.type, start: pos, end: pos + box.end };
        };
        const file = { header: null, tracks: null, pieces: [] };
        for (let pos = 0; pos < size;) {
            const box = await boxAt(pos);
            if (!box || box.end > size) break;
            if (box.type !== 'moof') {
                pos = box.end; // ftyp, moov (read with the first moof), styp, sidx, free, mfra
                continue;
            }
            if (!file.header) {
                // All boxes before the first moof
                file.header = await reader.copy(0, pos);
                const moov = this.boxes(file.header, 0, file.header.length).find(b => b.type === 'moov');
                if (!moov) throw new Error('Not a fragmented MP4 file');
                file.tracks = this.tracks(file.header, moov);
                if (skipTo > pos) {
                    pos = skipTo; // the fragments before it are not needed
                    continue;
                }
            }
            const mdat = await boxAt(box.end);
            if (!mdat || mdat.end > size) break;
            if (mdat.type !== 'mdat') throw new Error('No media data after a fragment');
            const moof = await reader.copy(box.start, box.end);
            const fragment = this.fragment(moof, this.box(moof, 0, moof.length), file.tracks);
            file.pieces.push({ ...this.timing(fragment), pos: box.start, moof, fragment, mdat: blob.slice(mdat.start, mdat.end) });
            pos = mdat.end;
            onProgress?.(pos);
            if (file.pieces[file.pieces.length - 1].end >= untilMs) break;
        }
        if (!file.header) throw new Error('Not a fragmented MP4 file');
        return file;
    },

    /** Has the file an index (sidx) before its first fragment? */
    async hasIndex(blob) {
        const reader = new BlobReader(blob);
        for (let pos = 0; pos < blob.size;) {
            const box = this.box(await reader.view(pos, pos + 16), 0, blob.size - pos);
            if (!box || box.type === 'moof') return false;
            if (box.type === 'sidx') return true;
            pos += box.end;
        }
        return false;
    },

    /**
     * The fragments from the index (sidx): [{ pos (byte), time (s), key }].
     * A few small reads, not one per fragment. No index: null.
     */
    async index(blob) {
        const reader = new BlobReader(blob);
        for (let pos = 0; pos < blob.size;) {
            const box = this.box(await reader.view(pos, pos + 16), 0, blob.size - pos);
            if (!box || box.type === 'moof') return null;
            if (box.type === 'sidx') return this.sidxEntries(new Uint8Array(await blob.slice(pos, pos + box.end).arrayBuffer()), pos);
            pos += box.end;
        }
        return null;
    },

    /** The times (s) of the fragments that start with a key frame. No index: null. */
    async keys(blob) {
        const entries = await this.index(blob);
        return entries && entries.filter(e => e.key).map(e => e.time);
    },

    /** The fragments in a sidx box (version 0 or 1) at byte `at` of the file. */
    sidxEntries(bytes, at = 0) {
        const view = this.view(bytes);
        const wide = bytes[8] === 1;
        const timescale = view.getUint32(16);
        let time = Number(wide ? view.getBigUint64(20) : view.getUint32(20));
        const head = wide ? 36 : 28; // after the earliest time
        let pos = at + bytes.length + Number(wide ? view.getBigUint64(28) : view.getUint32(24)); // the first fragment
        const count = view.getUint16(head + 2);
        const entries = [];
        for (let i = 0; i < count; i++) {
            const ref = head + 4 + 12 * i;
            entries.push({ pos, time: time / timescale, key: Boolean(view.getUint32(ref + 8) & 0x80000000) });
            pos += view.getUint32(ref) & 0x7FFFFFFF;
            time += view.getUint32(ref + 4);
        }
        return entries;
    },

    /** The picture settings of a file (the entries of the video's stsd) and the picture size in its tkhd. */
    videoEntries(header) {
        const moov = this.boxes(header, 0, header.length).find(b => b.type === 'moov');
        for (const trak of moov ? this.boxes(header, moov.dataStart, moov.end).filter(b => b.type === 'trak') : []) {
            const path = [moov, trak];
            for (const type of ['mdia', 'minf', 'stbl', 'stsd']) {
                const box = path.at(-1) && this.child(header, path.at(-1), type);
                path.push(box);
            }
            const stsd = path.at(-1);
            const entries = stsd ? this.boxes(header, stsd.dataStart + 8, stsd.end) : [];
            const tkhd = this.child(header, trak, 'tkhd');
            const hdlr = path[2] && this.child(header, path[2], 'hdlr');
            if (!entries.length || !hdlr || String.fromCharCode(...header.subarray(hdlr.dataStart + 8, hdlr.dataStart + 12)) !== 'vide') continue;
            const view = this.view(header);
            return {
                path, sizeAt: tkhd.end - 8, // width and height are its last 8 bytes
                size: [view.getUint32(tkhd.end - 8), view.getUint32(tkhd.end - 4)],
                entries: entries.map(e => header.slice(e.start, e.end))
            };
        }
        return null;
    },

    /**
     * Files with other picture settings (H.264: the phone changed the size): the
     * new file start needs all of them, and each fragment names its own. With
     * only the first ones, the video broke at the first change.
     * Returns { header, maps }: maps[i][n]: the new number of entry n of file i.
     * maps null: all have the same settings, nothing to change.
     */
    joinHeaders(files) {
        const same = { header: files[0].header, maps: null };
        const infos = files.map(f => this.videoEntries(f.header));
        if (files.length < 2 || infos.some(info => !info)) return same;
        const all = [];
        const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
        const maps = infos.map(info => [0, ...info.entries.map(entry => {
            const found = all.findIndex(e => equal(e, entry));
            return found >= 0 ? found + 1 : all.push(entry);
        })]);
        if (all.length === infos[0].entries.length) return { ...same, maps: maps.some(map => map.some((n, i) => n !== i)) ? maps : null };

        const [{ path, sizeAt }] = infos;
        const old = files[0].header;
        const stsd = path.at(-1);
        const added = this.concat(all.slice(infos[0].entries.length));
        const header = this.concat([old.subarray(0, stsd.end), added, old.subarray(stsd.end)]);
        const view = this.view(header);
        path.forEach(box => view.setUint32(box.start, box.end - box.start + added.length));
        view.setUint32(stsd.dataStart + 4, all.length);
        // Shown as big as the biggest one
        const { size } = infos.reduce((a, b) => (b.size[0] * b.size[1] > a.size[0] * a.size[1] ? b : a));
        size.forEach((n, i) => view.setUint32(sizeAt + 4 * i, n));
        return { header, maps };
    },

    /**
     * A copy of a moof whose video uses the picture settings `map[entry]`. The
     * number may need 4 bytes more: then all after it moves.
     * Returns { moof, shift(pos) }: where a place of the old one is now.
     */
    withEntry(piece, map) {
        const main = this.mainPart(piece.fragment);
        if (!map || !main?.track.video) return { moof: piece.moof.slice(), shift: pos => pos };
        const { entryAt, hasEntry, traf, tfhd, entry } = main;
        const number = new Uint8Array(4);
        this.view(number).setUint32(0, map[entry] ?? entry);
        const old = piece.moof;
        const moof = this.concat([old.subarray(0, entryAt), number, old.subarray(hasEntry ? entryAt + 4 : entryAt)]);
        if (hasEntry) return { moof, shift: pos => pos };
        const view = this.view(moof);
        [0, traf, tfhd].forEach(start => view.setUint32(start, view.getUint32(start) + 4));
        view.setUint32(tfhd + 8, view.getUint32(tfhd + 8) | 0x2);
        // The media data comes 4 bytes later
        for (const part of this.boxes(moof, 8, moof.length).filter(b => b.type === 'traf')) {
            for (const trun of this.boxes(moof, part.dataStart, part.end).filter(b => b.type === 'trun')) {
                if (view.getUint32(trun.dataStart) & 0x1) view.setInt32(trun.dataStart + 8, view.getInt32(trun.dataStart + 8) + 4);
            }
        }
        return { moof, shift: pos => (pos >= entryAt ? pos + 4 : pos) };
    },

    /** Join files from read(). Returns the parts of the new file (bytes and Blobs). */
    joinFiles(files) {
        const { header, maps } = this.joinHeaders(files);
        let sequence = 1;
        let offset = 0; // seconds: where the next file starts
        const parts = [];
        const index = []; // for the sidx: { size, start (s), end (s), key, track } of each fragment
        for (const [n, file] of files.entries()) {
            // Each track of this file starts at `offset`
            const first = new Map();
            let end = offset;
            for (const piece of file.pieces) {
                const { moof, shift } = this.withEntry(piece, maps?.[n]);
                const view = this.view(moof);
                for (const part of piece.fragment.parts) {
                    if (!first.has(part.id)) first.set(part.id, part.base);
                    const base = part.base - first.get(part.id) + Math.round(offset * part.track.timescale);
                    if (part.time) {
                        if (part.time.wide) view.setBigUint64(shift(part.time.pos), BigInt(base));
                        else view.setUint32(shift(part.time.pos), base);
                    }
                    end = Math.max(end, (base + part.length) / part.track.timescale);
                }
                if (piece.fragment.sequence !== null) view.setUint32(piece.fragment.sequence, sequence++);
                parts.push(moof, piece.mdat);
                const main = this.mainPart(piece.fragment);
                const start = main ? (main.base - first.get(main.id)) / main.track.timescale + offset : (index.at(-1)?.end ?? offset);
                index.push({
                    size: moof.length + piece.mdat.size,
                    start,
                    end: main ? start + main.length / main.track.timescale : start,
                    key: Boolean(main?.key),
                    track: main && { id: main.id, timescale: main.track.timescale }
                });
            }
            offset = end;
        }
        return [this.withDuration(header, offset), ...this.sidx(index), ...parts];
    },

    /**
     * Build just the header and fragment index (sidx) of an old MP4 without
     * rewriting its fragments, so the tiny sidecar (~12 KB) can be cached
     * separately from the large video blob.
     */
    async buildIndex(blob, onProgress) {
        const file = await this.read(blob, (pos) => onProgress?.(pos / blob.size));
        const index = file.pieces.map((piece, i) => {
            const main = this.mainPart(piece.fragment);
            const endPos = i + 1 < file.pieces.length ? file.pieces[i + 1].pos : blob.size;
            return {
                size: endPos - piece.pos,
                start: piece.start / 1000,
                end: piece.end / 1000,
                key: piece.key,
                track: { id: main.id, timescale: main.track.timescale }
            };
        });
        const duration = Math.max(...index.map(f => f.end)) - index[0].start;
        return {
            header: this.withDuration(file.header, duration),
            sidx: this.sidx(index),
            moofStart: file.header.length
        };
    },

    /** Wrap an unindexed MP4 blob with its cached sidecar index (zero copy of media data). */
    applyIndex(blob, { header, sidx, moofStart }) {
        return new Blob([header, ...sidx, blob.slice(moofStart)], { type: blob.type });
    },

    /**
     * An index of all fragments (sidx box), right before the first one.
     * Without it, Chrome reads every fragment before the video can play:
     * a 15 minute part took 15 s to open on a tablet. With it: at once.
     * Empty if there is nothing to index or too much for one box.
     */
    sidx(index) {
        const track = index.find(f => f.track)?.track;
        if (!track || index.length > 0xFFFF) return [];
        const units = (seconds) => Math.max(0, Math.round(seconds * track.timescale));
        const out = new Uint8Array(40 + 12 * index.length);
        const view = this.view(out);
        view.setUint32(0, out.length);
        out.set([0x73, 0x69, 0x64, 0x78], 4); // 'sidx'
        view.setUint32(8, 0x01000000); // version 1: 64-bit times
        view.setUint32(12, track.id);
        view.setUint32(16, track.timescale);
        view.setBigUint64(20, BigInt(units(index[0].start))); // earliest time
        view.setBigUint64(28, 0n); // the first fragment comes right after this box
        view.setUint16(38, index.length);
        index.forEach((f, i) => {
            const pos = 40 + 12 * i;
            const next = i + 1 < index.length ? index[i + 1].start : f.end;
            view.setUint32(pos, f.size); // reference type 0: media
            view.setUint32(pos + 4, Math.max(0, units(next) - units(f.start)));
            view.setUint32(pos + 8, f.key ? 0x90000000 : 0); // starts with a key frame (SAP type 1)
        });
        return [out];
    },

    /** The file start with the length of the whole video in mvhd. */
    withDuration(header, seconds) {
        // Without an old index: joinFiles() writes a new one
        const data = this.concat(this.boxes(header, 0, header.length).filter(b => b.type !== 'sidx').map(b => header.subarray(b.start, b.end)));
        const view = this.view(data);
        const moov = this.boxes(data, 0, data.length).find(b => b.type === 'moov');
        const mvhd = moov && this.child(data, moov, 'mvhd');
        if (mvhd) {
            const wide = data[mvhd.dataStart] === 1;
            const timescale = view.getUint32(mvhd.dataStart + (wide ? 20 : 12));
            const units = Math.round(seconds * timescale);
            if (wide) view.setBigUint64(mvhd.dataStart + 24, BigInt(units));
            else view.setUint32(mvhd.dataStart + 16, units);
        }
        return data;
    },

    /**
     * Cut the part from `fromSeconds` to `toSeconds` out of a fragmented MP4.
     * Starts at the last key frame at or before `fromSeconds`.
     * Returns { blob, start, duration } in seconds, like WebmJoin.cut.
     */
    async cut(blob, fromSeconds, toSeconds) {
        // With an index: read from the key frame before the scene to its end.
        // Not all fragments of a long video (thousands of reads on a tablet).
        const entries = await this.index(blob);
        const key = entries?.filter(e => e.key && e.time <= fromSeconds).at(-1);
        const file = await this.read(blob, null, toSeconds * 1000, key?.pos);
        const pieces = file.pieces;
        if (pieces.length === 0) throw new Error('Not a fragmented MP4 file');
        const from = fromSeconds * 1000;
        const to = toSeconds * 1000;
        let first = 0;
        pieces.forEach((p, i) => { if (p.key && p.start <= from) first = i; });
        const picked = pieces.filter((p, i) => i >= first && (i === first || p.start < to));
        const parts = this.joinFiles([{ ...file, pieces: picked }]);
        const start = picked[0].start / 1000;
        return {
            blob: new Blob(parts, { type: blob.type }),
            start,
            duration: Math.max(...picked.map(p => p.end)) / 1000 - start
        };
    },

    /**
     * Only the first `seconds` of a fragmented MP4, as a small file. For a
     * thumbnail: a long file without an index loads slowly (15 s on tablets).
     */
    async head(blob, seconds) {
        const file = await this.read(blob, null, seconds * 1000);
        return new Blob(this.joinFiles([file]), { type: blob.type });
    },

    concat(parts) {
        const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let pos = 0;
        for (const part of parts) {
            out.set(part, pos);
            pos += part.length;
        }
        return out;
    }
};

/**
 * Mp4Splitter - cuts a running fragmented MP4 recording into pieces,
 * like WebmSplitter: push() returns { header, pieces: [{ start, end, key, data }] }.
 * A piece is one moof + mdat pair. start / end: ms since the recording start.
 */
class Mp4Splitter {
    constructor() {
        this.buffer = new Uint8Array(0);
        this.header = null;
        this.tracks = null;
    }

    push(bytes) {
        this.buffer = Mp4Frag.concat([this.buffer, bytes]);
        const out = { header: null, pieces: [] };
        const data = this.buffer;
        let pos = 0;
        if (!this.header) {
            pos = this.readHeader();
            if (pos === null) return out;
            out.header = this.header;
        }
        for (;;) {
            const box = Mp4Frag.box(data, pos, data.length);
            if (!box || box.end > data.length) break;
            if (box.type !== 'moof') {
                pos = box.end; // styp, sidx, free, mfra: not needed
                continue;
            }
            const mdat = Mp4Frag.box(data, box.end, data.length);
            if (!mdat || mdat.end > data.length) break;
            if (mdat.type !== 'mdat') throw new Error('No media data after a fragment');
            const fragment = Mp4Frag.fragment(data, box, this.tracks);
            out.pieces.push({ ...Mp4Frag.timing(fragment), data: data.slice(box.start, mdat.end) });
            pos = mdat.end;
        }
        this.buffer = data.slice(pos);
        return out;
    }

    /** All boxes before the first moof. Returns where the moof starts, or null: more bytes needed. */
    readHeader() {
        const data = this.buffer;
        for (let pos = 0; ;) {
            const box = Mp4Frag.box(data, pos, data.length);
            if (!box || box.end > data.length) return null;
            if (box.type === 'moof') {
                const moov = Mp4Frag.boxes(data, 0, pos).find(b => b.type === 'moov');
                if (!moov) throw new Error('Not a fragmented MP4 file');
                this.header = data.slice(0, pos);
                this.tracks = Mp4Frag.tracks(data, moov);
                return pos;
            }
            pos = box.end;
        }
    }
}
