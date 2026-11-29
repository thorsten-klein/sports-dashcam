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
        let scale = 1000000; // ns per time unit (default 1 ms)
        let offset = 0; // time where the next file starts
        const clusters = [];

        for (const bytes of buffers) {
            const top = this.elements(bytes, 0, bytes.length);
            const segment = top.find(e => e.id === this.ID.SEGMENT);
            const children = this.elements(bytes, segment.dataStart, segment.dataEnd);

            if (!header) {
                const ebml = top.find(e => e.id === this.ID.EBML);
                const info = children.find(e => e.id === this.ID.INFO);
                const tracks = children.find(e => e.id === this.ID.TRACKS);
                const infoChildren = this.elements(bytes, info.dataStart, info.dataEnd);
                const scaleEl = infoChildren.find(e => e.id === this.ID.TIMECODE_SCALE);
                if (scaleEl) scale = this.readUint(bytes, scaleEl.dataStart, scaleEl.dataEnd);
                header = {
                    ebml: bytes.subarray(ebml.start, ebml.dataEnd),
                    // Old duration is wrong for the joined file. A new one is added below.
                    info: infoChildren.filter(e => e.id !== this.ID.DURATION).map(e => bytes.subarray(e.start, e.dataEnd)),
                    tracks: bytes.subarray(tracks.start, tracks.dataEnd)
                };
            }

            let fileEnd = 0;
            for (const cluster of children.filter(e => e.id === this.ID.CLUSTER)) {
                const parts = this.elements(bytes, cluster.dataStart, cluster.dataEnd);
                const timeEl = parts.find(e => e.id === this.ID.TIMECODE);
                const time = timeEl ? this.readUint(bytes, timeEl.dataStart, timeEl.dataEnd) : 0;
                const blocks = parts.filter(e => e.id !== this.ID.TIMECODE);
                for (const block of blocks) {
                    fileEnd = Math.max(fileEnd, time + this.blockTime(bytes, block));
                }
                clusters.push(this.element(this.ID.CLUSTER, [
                    this.element(this.ID.TIMECODE, [this.uint(time + offset)]),
                    ...blocks.map(e => bytes.subarray(e.start, e.dataEnd))
                ]));
            }
            offset += fileEnd + Math.round(this.FRAME_GAP_NS / scale);
        }

        const info = this.element(this.ID.INFO, [...header.info, this.element(this.ID.DURATION, [this.float(offset)])]);
        const segment = this.element(this.ID.SEGMENT, [info, header.tracks, ...clusters]);
        return [header.ebml, ...segment];
    },

    /** Time of a block, relative to its cluster. */
    blockTime(bytes, element) {
        let start = element.dataStart;
        if (element.id === this.ID.BLOCK_GROUP) {
            const block = this.elements(bytes, element.dataStart, element.dataEnd).find(e => e.id === this.ID.BLOCK);
            if (!block) return 0;
            start = block.dataStart;
        }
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
