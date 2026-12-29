/**
 * StreamMux - writes already encoded frames (from WebRTC) into pieces,
 * like the recorder's pieces: a file start (header) and pieces that play
 * from it. No new encoding: the frames stay as the phone sent them.
 *
 * H.264 + Opus: fragmented MP4. VP8 / VP9 + Opus: WebM.
 * A piece starts at a video key frame, or after PIECE ms (then it is no key).
 *
 * Times: video in 90 kHz (RTP), sound in 48 kHz (RTP). Each track starts
 * at 0 at the first key frame; the sound is placed by its arrival time.
 *
 * No DOM here: this file runs in a worker (js/rtc-tap-worker.js).
 */
class StreamMux {
    static PIECE = 1000; // ms: a piece is at most this long, unless it waits for a key frame
    static VIDEO_RATE = 90000;
    static AUDIO_RATE = 48000;

    /**
     * `codec`: 'H264', 'VP8' or 'VP9'. `size`: { width, height } of the picture.
     * `audio`: there is a sound track (known before the first piece).
     * `emit({ header, mimeType, piece })` gets each new piece (header: when it changes).
     */
    constructor(codec, size, audio, emit) {
        this.codec = codec;
        this.size = size;
        this.emit = emit;
        this.mp4 = codec === 'H264';
        this.video = [];   // samples of the open piece: { data, time, key }
        this.audio = [];   // { data, time }
        this.started = false;
        this.sps = null;
        this.pps = null;
        this.sequence = 1;
        this.index = 0; // part of the recording: each has its own file start
        this.hasAudio = audio;
    }

    /** RTP times wrap at 2^32: count on. */
    static unwrap(state, timestamp) {
        if (state.last !== undefined) {
            let delta = timestamp - state.last;
            if (delta < -0x80000000) delta += 0x100000000;
            else if (delta > 0x80000000) delta -= 0x100000000;
            state.total += delta;
        } else {
            state.total = 0;
        }
        state.last = timestamp;
        return state.total;
    }

    /** A video frame: { data (Uint8Array), timestamp (RTP), key, arrival (ms, steady clock), wall (ms, real time) }. */
    addVideo(frame) {
        if (!this.started) {
            if (!frame.key) return; // the recording starts at a key frame
            this.started = true;
            this.videoClock = {};
            this.lastVideoTime = -1;
            this.firstArrival = frame.arrival;
            this.t0 = frame.wall; // real time of the first frame (ms)
        }
        const time = StreamMux.unwrap(this.videoClock, frame.timestamp);
        // The same time again (a key frame sent once more): keep only the first
        if (time <= this.lastVideoTime) return;
        this.lastVideoTime = time;
        let data = frame.data;
        if (this.mp4) {
            const { samples, sps, pps } = StreamMux.annexB(frame.data);
            if (sps && pps && (!this.sps || !StreamMux.same(sps, this.sps) || !StreamMux.same(pps, this.pps))) {
                // New picture settings (or the first): a new file start from here
                this.flush(time);
                if (this.sps) this.index++; // a new file start: a new part of the recording
                this.sps = sps;
                this.pps = pps;
                this.size = StreamMux.spsSize(sps) || this.size;
                this.header = null;
            }
            if (!this.sps) return; // no parameters yet: cannot be played
            data = samples;
        }
        const open = this.video.length ? this.video[0].time : null;
        const long = open !== null && (time - open) / StreamMux.VIDEO_RATE * 1000 >= StreamMux.PIECE;
        if (open !== null && (frame.key || long)) this.flush(time);
        this.video.push({ data, time, key: frame.key });
    }

    /** A sound frame: { data, timestamp (RTP), arrival (ms) }. Before the first key frame: dropped. */
    addAudio(frame) {
        if (!this.started) return;
        if (!this.hasAudio) return;
        if (!this.audioClock) {
            this.audioClock = {};
            // Placed by its arrival, after the first video frame
            this.audioStart = Math.max(0, Math.round((frame.arrival - this.firstArrival) * StreamMux.AUDIO_RATE / 1000));
        }
        const time = this.audioStart + StreamMux.unwrap(this.audioClock, frame.timestamp);
        this.audio.push({ data: frame.data, time });
    }

    /** End the open piece at video time `until` (90 kHz). */
    flush(until) {
        if (this.video.length === 0) return;
        const video = this.video;
        this.video = [];
        // Sound up to the same time (in its own clock)
        const limit = until * StreamMux.AUDIO_RATE / StreamMux.VIDEO_RATE;
        const audio = this.audio.filter(a => a.time < limit);
        this.audio = this.audio.filter(a => a.time >= limit);
        // Each frame lasts until the next one
        video.forEach((s, i) => { s.duration = (i + 1 < video.length ? video[i + 1].time : until) - s.time; });
        audio.forEach((s, i) => { s.duration = i + 1 < audio.length ? audio[i + 1].time - s.time : 960; });

        let header = null;
        if (!this.header) {
            this.header = this.mp4 ? this.mp4Header() : this.webmHeader();
            header = this.header;
        }
        const ms = (t) => (t / StreamMux.VIDEO_RATE) * 1000;
        this.emit({
            header,
            index: this.index,
            t0: this.t0,
            mimeType: this.mimeType(),
            piece: {
                start: ms(video[0].time),
                end: ms(until),
                key: video[0].key,
                data: this.mp4 ? this.mp4Fragment(video, audio) : this.webmCluster(video, audio)
            }
        });
    }

    /** The end of the recording: the last piece. */
    finish() {
        const last = this.video[this.video.length - 1];
        if (last) this.flush(last.time + StreamMux.VIDEO_RATE / 30); // the last frame: about 1/30 s
    }

    mimeType() {
        const audio = this.hasAudio ? ',opus' : '';
        if (!this.mp4) return `video/webm;codecs=${this.codec.toLowerCase()}${audio}`;
        const hex = (b) => b.toString(16).padStart(2, '0');
        return `video/mp4;codecs=avc1.${hex(this.sps[1])}${hex(this.sps[2])}${hex(this.sps[3])}${audio}`;
    }

    static same(a, b) {
        return a.length === b.length && a.every((v, i) => v === b[i]);
    }

    /**
     * H.264 from WebRTC: NAL units with start codes (00 00 01). MP4 wants each
     * with its length in front, and the picture settings (SPS, PPS) in its header.
     * They stay in the key frames too: Chrome does not see a change in a joined
     * file's header.
     */
    static annexB(bytes) {
        const units = [];
        let start = -1;
        for (let i = 0; i + 2 < bytes.length; i++) {
            if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
                if (start >= 0) units.push(bytes.subarray(start, i > 0 && bytes[i - 1] === 0 ? i - 1 : i));
                start = i + 3;
                i += 2;
            }
        }
        if (start >= 0) units.push(bytes.subarray(start));
        let sps = null;
        let pps = null;
        const parts = [];
        for (const unit of units) {
            const type = unit[0] & 0x1F;
            if (type === 7) sps = unit.slice();
            else if (type === 8) pps = unit.slice();
            if (type !== 9) parts.push(StreamMux.u32(unit.length), unit); // 9: access unit marker, not needed
        }
        return { samples: StreamMux.cat(parts), sps, pps };
    }

    /**
     * The size of the picture from its settings (SPS), or null. The phone changes
     * it while it sends: smaller on weak Wi-Fi, other sides when it is turned.
     */
    static spsSize(sps) {
        const reader = new BitReader(sps, 32); // after the type, profile and level
        reader.ue(); // id
        const chroma = StreamMux.HIGH_PROFILES.has(sps[1]) ? StreamMux.spsChroma(reader) : 1; // 1: 4:2:0
        reader.ue();
        StreamMux.skipOrder(reader);
        reader.ue();
        reader.bit();
        let width = (reader.ue() + 1) * 16;
        const rows = reader.ue() + 1;
        const fields = reader.bit() ? 1 : 2; // 2: two fields for a picture
        let height = rows * 16 * fields;
        if (fields === 2) reader.bit();
        reader.bit();
        if (reader.bit()) { // cut off at the edges: 1080 is stored as 1088
            const [left, right, top, bottom] = [reader.ue(), reader.ue(), reader.ue(), reader.ue()];
            width -= (left + right) * (chroma === 1 || chroma === 2 ? 2 : 1);
            height -= (top + bottom) * (chroma === 1 ? 2 : 1) * fields;
        }
        const fits = (n) => n > 0 && n <= 16384;
        return !reader.ended && fits(width) && fits(height) ? { width, height } : null;
    }

    static HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128]); // they tell the color format

    /** The color format (0: gray, 1: 4:2:0, 2: 4:2:2, 3: 4:4:4), and past the scaling lists. */
    static spsChroma(reader) {
        const chroma = reader.ue();
        const planes = chroma === 3 && reader.bit(); // three gray pictures
        reader.ue();
        reader.ue();
        reader.bit();
        if (reader.bit()) {
            const lists = chroma === 3 ? 12 : 8;
            for (let i = 0; i < lists; i++) {
                if (reader.bit()) StreamMux.skipScaling(reader, i < 6 ? 16 : 64);
            }
        }
        return planes ? 0 : chroma;
    }

    static skipScaling(reader, size) {
        let last = 8;
        for (let i = 0; i < size; i++) {
            const next = (last + reader.se() + 256) % 256;
            if (next === 0) return; // the rest is like the last one
            last = next;
        }
    }

    /** Past the fields about the order of the pictures. */
    static skipOrder(reader) {
        const type = reader.ue();
        if (type === 0) {
            reader.ue();
        } else if (type === 1) {
            reader.bit();
            reader.se();
            reader.se();
            const count = Math.min(reader.ue(), 255);
            for (let i = 0; i < count; i++) reader.se();
        }
    }

    // ── Bytes ───────────────────────────────────────────────────────────────

    static cat(parts) {
        const flat = parts.flat(Infinity);
        const out = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
        let pos = 0;
        for (const part of flat) {
            out.set(part, pos);
            pos += part.length;
        }
        return out;
    }

    static u8(n) { return new Uint8Array([n]); }
    static u16(n) { return new Uint8Array([(n >> 8) & 0xFF, n & 0xFF]); }
    static u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; }
    static u64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; }
    static text(s) { return new Uint8Array([...s].map(c => c.charCodeAt(0))); }

    static box(type, ...parts) {
        const data = StreamMux.cat(parts);
        return StreamMux.cat([StreamMux.u32(8 + data.length), StreamMux.text(type), data]);
    }

    static full(type, version, flags, ...parts) {
        return StreamMux.box(type, StreamMux.u32((version << 24) | flags), ...parts);
    }

    // ── MP4 ─────────────────────────────────────────────────────────────────

    static MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

    mp4Header() {
        const S = StreamMux;
        const { width, height } = this.size;
        const matrix = S.MATRIX.map(S.u32);
        const zeros = (n) => new Uint8Array(n);
        const tables = [
            S.full('stts', 0, 0, S.u32(0)), S.full('stsc', 0, 0, S.u32(0)),
            S.full('stsz', 0, 0, S.u32(0), S.u32(0)), S.full('stco', 0, 0, S.u32(0))
        ];
        const dinf = S.box('dinf', S.full('dref', 0, 0, S.u32(1), S.full('url ', 0, 1)));
        const trak = (id, kind, rate, entry, header) => S.box('trak',
            S.full('tkhd', 0, 3, zeros(8), S.u32(id), zeros(4), S.u32(0), zeros(8), S.u16(0), S.u16(0),
                S.u16(kind === 'vide' ? 0 : 0x0100), S.u16(0), matrix,
                S.u32(kind === 'vide' ? width << 16 : 0), S.u32(kind === 'vide' ? height << 16 : 0)),
            S.box('mdia',
                S.full('mdhd', 0, 0, zeros(8), S.u32(rate), S.u32(0), S.u16(0x55C4), S.u16(0)), // language "und"
                S.full('hdlr', 0, 0, zeros(4), S.text(kind), zeros(12), S.u8(0)),
                S.box('minf', header, dinf, S.box('stbl', S.full('stsd', 0, 0, S.u32(1), entry), ...tables))));

        const avcC = S.box('avcC', S.u8(1), this.sps.subarray(1, 4), S.u8(0xFF), S.u8(0xE1),
            S.u16(this.sps.length), this.sps, S.u8(1), S.u16(this.pps.length), this.pps);
        const avc1 = S.box('avc1', zeros(6), S.u16(1), zeros(16), S.u16(width), S.u16(height),
            S.u32(0x480000), S.u32(0x480000), zeros(4), S.u16(1), zeros(32), S.u16(0x18), S.u16(0xFFFF), avcC);
        const tracks = [trak(1, 'vide', S.VIDEO_RATE, avc1, S.full('vmhd', 0, 1, zeros(8)))];
        const trex = [S.full('trex', 0, 0, S.u32(1), S.u32(1), S.u32(0), S.u32(0), S.u32(0))];
        if (this.hasAudio) {
            const dOps = S.box('dOps', S.u8(0), S.u8(2), S.u16(0), S.u32(S.AUDIO_RATE), S.u16(0), S.u8(0));
            const opus = S.box('Opus', zeros(6), S.u16(1), zeros(8), S.u16(2), S.u16(16), zeros(4), S.u32(S.AUDIO_RATE << 16), dOps);
            tracks.push(trak(2, 'soun', S.AUDIO_RATE, opus, S.full('smhd', 0, 0, zeros(4))));
            trex.push(S.full('trex', 0, 0, S.u32(2), S.u32(1), S.u32(0), S.u32(0), S.u32(0)));
        }
        return S.cat([
            S.box('ftyp', S.text('isom'), S.u32(0x200), S.text('isom'), S.text('iso6'), S.text('avc1'), S.text('mp41')),
            S.box('moov',
                S.full('mvhd', 0, 0, zeros(8), S.u32(1000), S.u32(0), S.u32(0x10000), S.u16(0x100), zeros(10), matrix, zeros(24), S.u32(3)),
                ...tracks,
                S.box('mvex', ...trex))
        ]);
    }

    /** One moof + mdat: the video samples, then the sound samples. */
    mp4Fragment(video, audio) {
        const S = StreamMux;
        const traf = (id, samples, withFlags, offset) => S.box('traf',
            S.full('tfhd', 0, 0x20000, S.u32(id)), // the data starts at the moof
            S.full('tfdt', 1, 0, S.u64(samples[0].time)),
            S.full('trun', 0, withFlags ? 0x701 : 0x301, S.u32(samples.length), S.u32(offset),
                samples.map(s => [S.u32(s.duration), S.u32(s.data.length),
                    withFlags ? [S.u32(s.key ? 0x02000000 : 0x01010000)] : []])));
        const build = (videoOffset, audioOffset) => S.box('moof',
            S.full('mfhd', 0, 0, S.u32(this.sequence)),
            traf(1, video, true, videoOffset),
            audio.length ? traf(2, audio, false, audioOffset) : []);
        // The offsets depend on the size of the moof itself: build it once to measure
        const size = build(0, 0).length;
        const videoBytes = video.reduce((n, s) => n + s.data.length, 0);
        const moof = build(size + 8, size + 8 + videoBytes);
        this.sequence++;
        return S.cat([moof, S.box('mdat', video.map(s => s.data), audio.map(s => s.data))]);
    }

    // ── WebM ────────────────────────────────────────────────────────────────

    webmHeader() {
        const W = WebmJoin;
        const el = (id, ...parts) => W.element(id, parts);
        const S = StreamMux;
        const tracks = [el(0xAE,
            el(0xD7, W.uint(1)), el(0x73C5, W.uint(1)), el(0x83, W.uint(1)),
            el(0x86, S.text(`V_${this.codec}`)),
            el(0xE0, el(0xB0, W.uint(this.size.width)), el(0xBA, W.uint(this.size.height))))];
        if (this.hasAudio) {
            const opusHead = S.cat([S.text('OpusHead'), S.u8(1), S.u8(2), new Uint8Array([0, 0]), new Uint8Array([0x80, 0xBB, 0, 0]), new Uint8Array([0, 0]), S.u8(0)]);
            tracks.push(el(0xAE,
                el(0xD7, W.uint(2)), el(0x73C5, W.uint(2)), el(0x83, W.uint(2)),
                el(0x86, S.text('A_OPUS')), el(0x63A2, opusHead),
                el(0xE1, el(0xB5, W.float(S.AUDIO_RATE)), el(0x9F, W.uint(2)))));
        }
        return S.cat([
            el(0x1A45DFA3, el(0x4282, S.text('webm')), el(0x4287, W.uint(4)), el(0x4285, W.uint(2))),
            W.uint(0x18538067), new Uint8Array([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]),
            el(0x1549A966, el(0x2AD7B1, W.uint(1000000)), el(0x4D80, S.text('sports-dashcam'))),
            el(0x1654AE6B, ...tracks)
        ]);
    }

    /** One cluster (times in ms): the frames of both tracks, in time order. */
    webmCluster(video, audio) {
        const W = WebmJoin;
        const ms = (t, rate) => Math.round((t / rate) * 1000);
        const base = ms(video[0].time, StreamMux.VIDEO_RATE);
        const block = (track, time, key, data) => W.element(0xA3, [
            new Uint8Array([0x80 | track, ((time - base) >> 8) & 0xFF, (time - base) & 0xFF, key ? 0x80 : 0]), data]);
        const blocks = [
            ...video.map(s => ({ time: ms(s.time, StreamMux.VIDEO_RATE), make: (t) => block(1, t, s.key, s.data) })),
            ...audio.map(s => ({ time: ms(s.time, StreamMux.AUDIO_RATE), make: (t) => block(2, t, true, s.data) }))
        ].sort((a, b) => a.time - b.time);
        return StreamMux.cat(W.element(W.ID.CLUSTER, [W.element(W.ID.TIMECODE, [W.uint(base)]), ...blocks.map(b => b.make(b.time))]));
    }
}

/** Reads the bits of H.264 settings. After the end it gives 1, and `ended` is true. */
class BitReader {
    constructor(bytes, start) {
        // Without the 03 of 00 00 03: it is not part of the data
        this.bytes = bytes.filter((b, i) => !(b === 3 && i > 1 && bytes[i - 1] === 0 && bytes[i - 2] === 0));
        this.pos = start;
        this.ended = false;
    }

    bit() {
        if (this.pos >= this.bytes.length * 8) {
            this.ended = true;
            return 1;
        }
        const value = (this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
        this.pos++;
        return value;
    }

    /** A number: as many zeros in front as it has bits after the first 1. */
    ue() {
        let zeros = 0;
        while (!this.bit()) zeros++;
        let value = 1;
        for (let i = 0; i < zeros; i++) value = value * 2 + this.bit();
        return value - 1;
    }

    /** A number with a sign: 1, -1, 2, -2 ... */
    se() {
        const value = this.ue();
        return value % 2 ? (value + 1) / 2 : -value / 2;
    }
}
