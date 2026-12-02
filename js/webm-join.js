/**
 * WebmJoin - joins WebM files into one playable WebM file.
 *
 * The recorder makes a new small WebM file every 2 seconds.
 * Each file has its own header and starts at time 0.
 * Gluing the bytes together plays only the first file.
 *
 * So: copy the header of the first file once. Then copy the clusters
 * (groups of frames) of all files. Shift the time of each cluster,
 * so the files follow each other. Each file starts with a key frame,
 * so no re-encoding is needed.
 *
 * WebM is made of EBML elements: ID, size, data.
 *
 * This file also runs in a worker (js/media-worker.js): no DOM here.
 */
const WebmJoin = {
    ID: {
        EBML: 0x1A45DFA3,
        SEGMENT: 0x18538067,
        INFO: 0x1549A966,
        TRACKS: 0x1654AE6B,
        CLUSTER: 0x1F43B675,
        TIMECODE: 0xE7,
        BLOCK_GROUP: 0xA0,
        BLOCK: 0xA1,
        SIMPLE_BLOCK: 0xA3,
        REFERENCE_BLOCK: 0xFB,
        TRACK_ENTRY: 0xAE,
        TRACK_NUMBER: 0xD7,
        TRACK_TYPE: 0x83,
        DURATION: 0x4489,
        TIMECODE_SCALE: 0x2AD7B1
    },

    // Elements directly in a Segment. One of these ends a cluster of unknown size.
    SEGMENT_CHILDREN: new Set([
        0x114D9B74, // SeekHead
        0x1549A966, // Info
        0x1654AE6B, // Tracks
        0x1C53BB6B, // Cues
        0x1F43B675, // Cluster
        0x1254C367, // Tags
        0x1043A770, // Chapters
        0x1941A469 // Attachments
    ]),

    FRAME_GAP_NS: 33000000, // gap between two files, about one frame at 30 fps

    /** Join WebM blobs into one WebM blob. */
    async join(blobs, type) {
        const buffers = await Promise.all(blobs.map(async b => new Uint8Array(await b.arrayBuffer())));
        return new Blob(this.joinBuffers(buffers), { type });
    },

    /** Join WebM files. Returns the parts of the new file. */
    joinBuffers(buffers) {
        let header = null;
        let offset = 0; // time where the next file starts
        const clusters = [];

        for (const bytes of buffers) {
            const file = this.parse(bytes);
            header = header || file;
            // A piece of a longer recording does not start at 0: start it at `offset`
            const start = file.clusters.reduce((min, c) => Math.min(min, c.time), Infinity);
            const shift = offset - (file.clusters.length ? start : 0);
            for (const cluster of file.clusters) {
                clusters.push({ ...cluster, time: cluster.time + shift });
            }
            offset = file.end + shift + Math.round(this.FRAME_GAP_NS / header.scale);
        }
        return this.build(header, clusters, offset);
    },

    /**
     * Cut the part from `fromSeconds` to `toSeconds` out of a WebM blob.
     * Starts at the last key frame at or before `fromSeconds`, so the clip
     * can be decoded. Returns { blob, start, duration } in seconds.
     */
    async cut(blob, fromSeconds, toSeconds) {
        const file = this.parse(new Uint8Array(await blob.arrayBuffer()));
        const unitsPerSecond = 1e9 / file.scale;
        const from = fromSeconds * unitsPerSecond;
        const to = toSeconds * unitsPerSecond;

        let first = 0;
        file.clusters.forEach((cluster, i) => {
            if (cluster.key && cluster.time <= from) first = i;
        });
        const picked = file.clusters.filter((c, i) => i >= first && (i === first || c.time < to));
        const base = picked[0].time;
        const end = Math.max(...picked.map(c => c.end)) - base + Math.round(this.FRAME_GAP_NS / file.scale);
        const parts = this.build(file, picked.map(c => ({ ...c, time: c.time - base })), end);
        return {
            blob: new Blob(parts, { type: blob.type }),
            start: base / unitsPerSecond,
            duration: end / unitsPerSecond
        };
    },

    /**
     * Read the parts of a WebM file that we need.
     * Clusters: { time, end, key, blocks }. "key" means it starts with a video key frame.
     */
    parse(bytes) {
        const top = this.elements(bytes, 0, bytes.length);
        const segment = top.find(e => e.id === this.ID.SEGMENT);
        const children = this.elements(bytes, segment.dataStart, segment.dataEnd);
        const ebml = top.find(e => e.id === this.ID.EBML);
        const info = children.find(e => e.id === this.ID.INFO);
        const tracks = children.find(e => e.id === this.ID.TRACKS);
        const infoChildren = this.elements(bytes, info.dataStart, info.dataEnd);
        const scaleEl = infoChildren.find(e => e.id === this.ID.TIMECODE_SCALE);
        const videoTrack = this.videoTrackNumber(bytes, tracks);

        let fileEnd = 0;
        const clusters = children.filter(e => e.id === this.ID.CLUSTER).map(cluster => {
            const parts = this.elements(bytes, cluster.dataStart, cluster.dataEnd);
            const timeEl = parts.find(e => e.id === this.ID.TIMECODE);
            const time = timeEl ? this.readUint(bytes, timeEl.dataStart, timeEl.dataEnd) : 0;
            const blocks = parts.filter(e => e.id !== this.ID.TIMECODE);
            let end = time;
            for (const block of blocks) end = Math.max(end, time + this.blockTime(bytes, block));
            fileEnd = Math.max(fileEnd, end);
            const firstVideo = blocks.find(b => videoTrack === null || this.blockTrack(bytes, b) === videoTrack);
            return {
                time,
                end,
                key: Boolean(firstVideo && this.isKeyFrame(bytes, firstVideo)),
                blocks: blocks.map(e => bytes.subarray(e.start, e.dataEnd))
            };
        });

        return {
            ebml: bytes.subarray(ebml.start, ebml.dataEnd),
            // Old duration is wrong for the new file. build() adds a new one.
            info: infoChildren.filter(e => e.id !== this.ID.DURATION).map(e => bytes.subarray(e.start, e.dataEnd)),
            scale: scaleEl ? this.readUint(bytes, scaleEl.dataStart, scaleEl.dataEnd) : 1000000, // ns per unit
            tracks: bytes.subarray(tracks.start, tracks.dataEnd),
            clusters,
            end: fileEnd
        };
    },

    /** Write a WebM file from a parsed header and clusters. */
    build(header, clusters, duration) {
        const info = this.element(this.ID.INFO, [...header.info, this.element(this.ID.DURATION, [this.float(duration)])]);
        const segment = this.element(this.ID.SEGMENT, [
            info,
            header.tracks,
            ...clusters.map(c => this.element(this.ID.CLUSTER, [this.element(this.ID.TIMECODE, [this.uint(c.time)]), ...c.blocks]))
        ]);
        return [header.ebml, ...segment];
    },

    /** Number of the first video track, or null. */
    videoTrackNumber(bytes, tracks) {
        for (const entry of this.elements(bytes, tracks.dataStart, tracks.dataEnd)) {
            if (entry.id !== this.ID.TRACK_ENTRY) continue;
            const fields = this.elements(bytes, entry.dataStart, entry.dataEnd);
            const type = fields.find(e => e.id === this.ID.TRACK_TYPE);
            const number = fields.find(e => e.id === this.ID.TRACK_NUMBER);
            if (type && number && this.readUint(bytes, type.dataStart, type.dataEnd) === 1) {
                return this.readUint(bytes, number.dataStart, number.dataEnd);
            }
        }
        return null;
    },

    /** Start of the block data (inside a BlockGroup: of its Block). */
    blockData(bytes, element) {
        if (element.id !== this.ID.BLOCK_GROUP) return element.dataStart;
        const block = this.elements(bytes, element.dataStart, element.dataEnd).find(e => e.id === this.ID.BLOCK);
        return block ? block.dataStart : null;
    },

    blockTrack(bytes, element) {
        const start = this.blockData(bytes, element);
        return start === null ? null : this.readSize(bytes, start).value;
    },

    /** SimpleBlock: key frame flag. BlockGroup: key frame if it points to no other frame. */
    isKeyFrame(bytes, element) {
        if (element.id === this.ID.BLOCK_GROUP) {
            return !this.elements(bytes, element.dataStart, element.dataEnd).some(e => e.id === this.ID.REFERENCE_BLOCK);
        }
        const track = this.readSize(bytes, element.dataStart);
        return (bytes[element.dataStart + track.length + 2] & 0x80) !== 0;
    },

    /** Time of a block, relative to its cluster. */
    blockTime(bytes, element) {
        const start = this.blockData(bytes, element);
        if (start === null) return 0;
        // Block data: track number (vint), then a signed 16-bit time
        const track = this.readSize(bytes, start);
        const view = new DataView(bytes.buffer, bytes.byteOffset);
        return view.getInt16(start + track.length);
    },

    /** List the elements between `start` and `end`. */
    elements(bytes, start, end) {
        const list = [];
        let pos = start;
        while (pos < end) {
            const id = this.readId(bytes, pos);
            const size = this.readSize(bytes, pos + id.length);
            const dataStart = pos + id.length + size.length;
            const dataEnd = size.unknown
                ? this.unknownEnd(bytes, id.value, dataStart, end)
                : Math.min(dataStart + size.value, end);
            list.push({ id: id.value, start: pos, dataStart, dataEnd });
            pos = dataEnd;
        }
        return list;
    },

    /** End of an element of unknown size (live recordings write those). */
    unknownEnd(bytes, id, dataStart, end) {
        if (id !== this.ID.CLUSTER) return end;
        let pos = dataStart;
        while (pos < end) {
            const child = this.readId(bytes, pos);
            if (this.SEGMENT_CHILDREN.has(child.value)) return pos;
            const size = this.readSize(bytes, pos + child.length);
            pos += child.length + size.length + size.value;
        }
        return end;
    },

    /** Variable length number. Its first byte tells the length. */
    vintLength(first) {
        for (let length = 1; length <= 8; length++) {
            if (first & (0x100 >> length)) return length;
        }
        throw new Error('Not a WebM file');
    },

    /** Element ID: keeps the length marker bits. */
    readId(bytes, pos) {
        const length = this.vintLength(bytes[pos]);
        return { value: this.readUint(bytes, pos, pos + length), length };
    },

    /** Element size: without the length marker. All ones means "unknown". */
    readSize(bytes, pos) {
        const length = this.vintLength(bytes[pos]);
        const mask = 0xFF >> length;
        let value = bytes[pos] & mask;
        let unknown = value === mask;
        for (let i = 1; i < length; i++) {
            value = value * 256 + bytes[pos + i];
            if (bytes[pos + i] !== 0xFF) unknown = false;
        }
        return { value, length, unknown };
    },

    readUint(bytes, start, end) {
        let value = 0;
        for (let i = start; i < end; i++) value = value * 256 + bytes[i];
        return value;
    },

    /** Build an element. Returns a list of byte arrays (no copying). */
    element(id, parts) {
        const flat = parts.flat();
        const size = flat.reduce((sum, p) => sum + p.length, 0);
        return [this.uint(id), this.size(size), ...flat];
    },

    /** Big endian, as few bytes as needed. */
    uint(value) {
        const bytes = [];
        do {
            bytes.unshift(value % 256);
            value = Math.floor(value / 256);
        } while (value > 0);
        return new Uint8Array(bytes);
    },

    /** Size as an 8-byte vint. */
    size(value) {
        const bytes = new Uint8Array(8);
        bytes[0] = 0x01;
        for (let i = 7; i >= 1; i--) {
            bytes[i] = value % 256;
            value = Math.floor(value / 256);
        }
        return bytes;
    },

    float(value) {
        const bytes = new Uint8Array(8);
        new DataView(bytes.buffer).setFloat64(0, value);
        return bytes;
    }
};

/**
 * WebmSplitter - cuts a running WebM recording into pieces that play alone.
 *
 * The recorder sends its file in parts, one each second. A part can end in
 * the middle of a frame. The splitter keeps the rest until the next part.
 *
 * Output of push():
 *   header: start of the file (EBML, Segment, Info, Tracks), once
 *   pieces: [{ start, end, key, data }]: a cluster with the new frames.
 *           start / end: ms since the start of the recording.
 *           key: it starts with a key frame, so it can be played from here.
 * header + pieces from a key piece on make a playable WebM file.
 */
class WebmSplitter {
    constructor() {
        this.buffer = new Uint8Array(0);
        this.header = null;
        this.scale = 1000000;   // ns per time unit
        this.videoTrack = null;
        this.cluster = null;    // open cluster: { time, blocks }
    }

    push(bytes) {
        const buffer = new Uint8Array(this.buffer.length + bytes.length);
        buffer.set(this.buffer);
        buffer.set(bytes, this.buffer.length);
        this.buffer = buffer;

        const out = { header: null, pieces: [] };
        let pos = 0;
        if (!this.header) {
            pos = this.readHeader();
            if (pos === null) return out;
            out.header = this.header;
        }
        pos = this.readClusters(pos, out.pieces);
        this.flush(out.pieces); // the frames so far; the cluster may go on
        this.buffer = this.buffer.slice(pos);
        return out;
    }

    /** ID and size of the element at `pos`, or null if not all there yet. */
    peek(pos) {
        const bytes = this.buffer;
        if (pos >= bytes.length) return null;
        const idLength = WebmJoin.vintLength(bytes[pos]);
        if (pos + idLength >= bytes.length) return null;
        const size = WebmJoin.readSize(bytes, pos + idLength);
        const dataStart = pos + idLength + size.length;
        if (dataStart > bytes.length) return null;
        return {
            id: WebmJoin.readUint(bytes, pos, pos + idLength),
            start: pos,
            dataStart,
            dataEnd: size.unknown ? null : dataStart + size.value
        };
    }

    /** Find the first cluster. Returns its position, or null: more bytes needed. */
    readHeader() {
        const W = WebmJoin;
        const ebml = this.peek(0);
        if (!ebml || ebml.dataEnd > this.buffer.length) return null;
        const segment = this.peek(ebml.dataEnd);
        if (!segment) return null;
        if (segment.id !== W.ID.SEGMENT) throw new Error('Not a WebM file');
        let pos = segment.dataStart;
        for (;;) {
            const el = this.peek(pos);
            if (!el) return null;
            if (el.id === W.ID.CLUSTER) break;
            if (el.dataEnd === null || el.dataEnd > this.buffer.length) return null;
            pos = el.dataEnd;
        }
        const bytes = this.buffer;
        const children = W.elements(bytes, segment.dataStart, pos);
        const info = children.find(e => e.id === W.ID.INFO);
        const scale = info && W.elements(bytes, info.dataStart, info.dataEnd).find(e => e.id === W.ID.TIMECODE_SCALE);
        if (scale) this.scale = W.readUint(bytes, scale.dataStart, scale.dataEnd);
        const tracks = children.find(e => e.id === W.ID.TRACKS);
        if (tracks) this.videoTrack = W.videoTrackNumber(bytes, tracks);
        // The segment size is "unknown": more clusters can follow
        this.header = this.concat([
            bytes.slice(0, ebml.dataEnd),
            W.uint(W.ID.SEGMENT),
            new Uint8Array([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]),
            bytes.slice(segment.dataStart, pos)
        ]);
        return pos;
    }

    /** Read clusters and their frames from `pos` on. Returns where it stopped. */
    readClusters(pos, pieces) {
        const W = WebmJoin;
        for (;;) {
            const el = this.peek(pos);
            if (!el) return pos;
            if (this.cluster) {
                // Inside a cluster of unknown size. A new cluster (or Cues...) ends it.
                if (W.SEGMENT_CHILDREN.has(el.id)) {
                    this.flush(pieces);
                    this.cluster = null;
                    continue;
                }
                if (el.dataEnd === null || el.dataEnd > this.buffer.length) return pos;
                this.addChild(el);
                pos = el.dataEnd;
            } else if (el.id === W.ID.CLUSTER) {
                if (el.dataEnd === null) {
                    this.cluster = { time: 0, blocks: [] };
                    pos = el.dataStart;
                    continue;
                }
                if (el.dataEnd > this.buffer.length) return pos;
                this.cluster = { time: 0, blocks: [] };
                for (const child of W.elements(this.buffer, el.dataStart, el.dataEnd)) this.addChild(child);
                this.flush(pieces);
                this.cluster = null;
                pos = el.dataEnd;
            } else {
                // Cues, Tags...: not needed
                if (el.dataEnd === null || el.dataEnd > this.buffer.length) return pos;
                pos = el.dataEnd;
            }
        }
    }

    addChild(el) {
        const W = WebmJoin;
        const bytes = this.buffer;
        if (el.id === W.ID.TIMECODE) {
            this.cluster.time = W.readUint(bytes, el.dataStart, el.dataEnd);
        } else if (el.id === W.ID.SIMPLE_BLOCK || el.id === W.ID.BLOCK_GROUP) {
            const video = this.videoTrack === null || W.blockTrack(bytes, el) === this.videoTrack;
            // Where its time is written: after the track number (null: no Block in the group)
            const data = W.blockData(bytes, el);
            this.cluster.blocks.push({
                bytes: bytes.slice(el.start, el.dataEnd),
                time: W.blockTime(bytes, el),
                timeAt: data === null ? null : data + W.readSize(bytes, data).length - el.start,
                video,
                key: video && W.isKeyFrame(bytes, el)
            });
        }
    }

    /**
     * Make a piece of the new frames of the open cluster. The piece is its
     * own cluster, with the time of its first frame: Firefox writes one long
     * cluster, and its MediaSource refuses pieces that all start at its time.
     */
    flush(pieces) {
        const cluster = this.cluster;
        if (!cluster || cluster.blocks.length === 0) return;
        const W = WebmJoin;
        const blocks = cluster.blocks;
        cluster.blocks = [];
        const first = Math.min(...blocks.map(b => b.time));
        for (const block of blocks) {
            if (block.timeAt !== null) new DataView(block.bytes.buffer).setInt16(block.timeAt, block.time - first);
        }
        const firstVideo = blocks.find(b => b.video);
        const ms = (units) => (cluster.time + units) * this.scale / 1e6;
        pieces.push({
            start: ms(first),
            end: ms(Math.max(...blocks.map(b => b.time))),
            key: Boolean(firstVideo && firstVideo.key),
            data: this.concat(W.element(W.ID.CLUSTER, [W.element(W.ID.TIMECODE, [W.uint(cluster.time + first)]), ...blocks.map(b => b.bytes)]))
        });
    }

    concat(parts) {
        const flat = parts.flat(Infinity);
        const out = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
        let pos = 0;
        for (const part of flat) {
            out.set(part, pos);
            pos += part.length;
        }
        return out;
    }
}
