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
            for (const cluster of file.clusters) {
                clusters.push({ ...cluster, time: cluster.time + offset });
            }
            offset += file.end + Math.round(this.FRAME_GAP_NS / header.scale);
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
