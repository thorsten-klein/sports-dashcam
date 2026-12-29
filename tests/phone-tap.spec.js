const { test, expect } = require('./test-config');

// A phone camera is recorded as the phone encoded it: a worker taps the
// frames of the call and writes them into pieces. No second encoding.

test.describe('Recording the phone frames as they come', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    // A call inside the page: a canvas with sound is sent, the tap is on the receiver
    const call = (page, codec, { audio = true, turned = false } = {}) => page.evaluate(async ({ codec, audio, turned }) => {
        const canvas = document.createElement('canvas');
        window.__canvas = canvas;
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext('2d');
        let n = 0;
        window.__draw = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 7}, 80%, 50%)`; ctx.fillRect(0, 0, canvas.width, canvas.height); }, 33);
        const stream = canvas.captureStream(30);
        if (audio) {
            const ac = new AudioContext();
            const osc = ac.createOscillator();
            const dest = ac.createMediaStreamDestination();
            osc.connect(dest);
            osc.start();
            stream.addTrack(dest.stream.getAudioTracks()[0]);
        }
        const a = new RTCPeerConnection();
        const b = new RTCPeerConnection();
        a.onicecandidate = e => e.candidate && b.addIceCandidate(e.candidate);
        b.onicecandidate = e => e.candidate && a.addIceCandidate(e.candidate);
        stream.getTracks().forEach(t => a.addTrack(t, stream));
        const tap = new PhoneTap(b);
        const remote = new Promise(r => { b.ontrack = (e) => { tap.add(e.receiver); r(e.streams[0]); }; });
        const offer = await a.createOffer();
        offer.sdp = PhoneCamera.preferCodec(offer.sdp, codec);
        await a.setLocalDescription(offer);
        await b.setRemoteDescription(offer);
        const answer = await b.createAnswer();
        answer.sdp = PhoneCamera.preferCodec(answer.sdp, codec);
        await b.setLocalDescription(answer);
        await a.setRemoteDescription(answer);
        const received = await remote;
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = received;
        await video.play();
        await new Promise(r => setTimeout(r, 800));
        const app = window.sportsDashcamApp;
        window.__rec = new TapRecorder(video, 'tapcam', app.settings, app.cacheManager, received, tap);
        if (turned) window.__rec.updateRotation(90, false);
        window.__start = Date.now();
    }, { codec, audio, turned });

    const record = (page, ms) => page.evaluate(async (ms) => {
        const rec = window.__rec;
        window.__before = await rec.codecLabel(); // before recording: from the call
        await rec.start();
        const during = rec.needsElement;
        await new Promise(r => setTimeout(r, ms));
        rec.stop();
        await rec.stopped;
        await rec.written;
        clearInterval(window.__draw);
        const app = window.sportsDashcamApp;
        const pieces = await app.cacheManager.getRecordingChunks('tapcam', 0, Date.now());
        const full = await rec.createFullVideo('tap_full', window.__start);
        const blob = (await app.cacheManager.getClip('tap_full')).data;
        const v = document.createElement('video');
        v.muted = true;
        v.src = URL.createObjectURL(blob);
        await new Promise(r => { v.onloadedmetadata = r; });
        v.currentTime = 1e9;
        await new Promise(r => { v.onseeked = r; setTimeout(r, 3000); });
        return {
            label: await rec.codecLabel(),
            before: window.__before,
            during,
            type: pieces[0].mimeType,
            pieces: pieces.length,
            keys: pieces.filter(p => p.key).length,
            headers: pieces.filter(p => p.header).length,
            stream: VideoRecorder.canStream(pieces[0].mimeType),
            full: full.success,
            duration: v.duration,
            size: [v.videoWidth, v.videoHeight]
        };
    }, ms);

    test('H.264 from the phone: MP4 pieces with sound, no encoding here', { tag: '@records' }, async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'This Firefox has no H.264: the call uses VP8');
        await call(page, 'H264');
        const r = await record(page, 3000);
        expect(r.label).toBe('H.264');
        expect(r.during).toBe(false);
        expect(r.type).toMatch(/^video\/mp4;codecs=avc1\.[0-9a-f]{6},opus$/);
        expect(r.keys).toBeGreaterThan(0);
        expect(r.headers).toBe(r.keys);
        expect(r.stream).toBe(true);
        expect(r.full).toBe(true);
        expect(r.duration).toBeGreaterThan(2);
        expect(r.size).toEqual([320, 180]);
    });

    test('VP8 from the phone: WebM pieces', { tag: '@records' }, async ({ page, browserName }) => {
        await call(page, 'VP8', { audio: false });
        const r = await record(page, 3000);
        expect(r.label).toBe('VP8');
        expect(r.before).toBe(r.label);
        expect(r.type).toBe('video/webm;codecs=vp8');
        expect(r.stream).toBe(browserName !== 'firefox'); // Firefox: one file (see VideoRecorder.canStream)
        expect(r.duration).toBeGreaterThan(2);
    });

    test('the writer: start codes, new picture settings, RTP times, long pieces, sound', async ({ page }) => {
        const r = await page.evaluate(() => {
            const sps = [0x67, 0x42, 0xC0, 0x1F, 0xAA];
            const sps2 = [0x67, 0x4D, 0x40, 0x28, 0xBB];
            const pps = [0x68, 0xCE];
            const idr = [0x65, 1, 2, 3];
            const p = [0x41, 9, 9];
            const frame = (parts) => new Uint8Array(parts.flatMap(part => [0, 0, 0, 1, ...part]));
            const out = [];
            const mux = new StreamMux('H264', { width: 64, height: 36 }, true, (o) => out.push(o));
            const at = (ms) => ({ arrival: ms, wall: 1000000 + ms });
            mux.addAudio({ data: new Uint8Array([1]), timestamp: 0, ...at(0) }); // before the first key frame: dropped
            mux.addVideo({ data: frame([p]), timestamp: 0, key: false, ...at(0) }); // no key frame yet: dropped
            // Key frame with SPS, PPS and an access unit marker; 3-byte start code for the PPS
            const first = new Uint8Array([0, 0, 0, 1, ...sps, 0, 0, 1, ...pps, 0, 0, 0, 1, 0x09, 0xF0, 0, 0, 0, 1, ...idr]);
            mux.addVideo({ data: first, timestamp: 0xFFFFF000, key: true, ...at(10) });
            mux.addAudio({ data: new Uint8Array([2]), timestamp: 100, ...at(20) });
            mux.addVideo({ data: frame([p]), timestamp: 0xFFFFF000, key: false, ...at(30) }); // the same time: skipped
            mux.addVideo({ data: frame([p]), timestamp: 3000, key: false, ...at(40) }); // past 2^32: counts on
            mux.addAudio({ data: new Uint8Array([3]), timestamp: 1060, ...at(50) });
            // Over a second: a piece without a key frame
            mux.addVideo({ data: frame([p]), timestamp: 0xFFFFF000 + 99000, key: false, ...at(1100) });
            // New picture settings: a new file start, a new part
            mux.addVideo({ data: frame([sps2, pps, idr]), timestamp: 0xFFFFF000 + 102000, key: true, ...at(1140) });
            mux.addVideo({ data: frame([p]), timestamp: 0xFFFFF000 + 105000, key: false, ...at(1170) });
            mux.finish();
            new StreamMux('H264', { width: 1, height: 1 }, false, () => {}).finish(); // nothing recorded
            // Back in time over the wrap
            const clock = {};
            const times = [10, 0xFFFFFFF0, 20].map(t => StreamMux.unwrap(clock, t));
            const noStart = StreamMux.annexB(new Uint8Array([1, 2, 3]));

            const pieces = out.map(o => ({ index: o.index, key: o.piece.key, start: Math.round(o.piece.start), end: Math.round(o.piece.end), header: Boolean(o.header), t0: o.t0, type: o.mimeType }));
            // The header and the first piece parse as fragmented MP4
            const splitter = new Mp4Splitter();
            const parsed = splitter.push(Mp4Frag.concat([out[0].header, out[0].piece.data]));
            return {
                pieces, times, noStart: noStart.samples.length,
                tracks: [...splitter.tracks.values()].map(t => [t.timescale, t.video]),
                parsed: parsed.pieces.map(x => [Math.round(x.start), Math.round(x.end), x.key])
            };
        });
        // 1: from the key frame until a second has passed. 2: no key frame, until
        // the new picture settings. 3: a new file start, until the end (+1/30 s).
        expect(r.pieces).toEqual([
            { index: 0, key: true, start: 0, end: 1100, header: true, t0: 1000010, type: 'video/mp4;codecs=avc1.42c01f,opus' },
            { index: 0, key: false, start: 1100, end: 1133, header: false, t0: 1000010, type: 'video/mp4;codecs=avc1.42c01f,opus' },
            { index: 1, key: true, start: 1133, end: 1200, header: true, t0: 1000010, type: 'video/mp4;codecs=avc1.4d4028,opus' }
        ]);
        expect(r.times).toEqual([0, -26, 10]);
        expect(r.noStart).toBe(0);
        expect(r.tracks).toEqual([[90000, true], [48000, false]]);
        expect(r.parsed).toEqual([[0, 1100, true]]);
    });

    test('the size of the picture from its settings (SPS)', async ({ page }) => {
        const sizes = await page.evaluate(() => {
            const size = (hex) => StreamMux.spsSize(new Uint8Array(hex.match(/../g).map(h => parseInt(h, 16))));
            return [
                '6742c0158c68141979e01e1108d4', '6742c01e8c681e08fea01e1108d4', '6742c01f8c680c037a01e1108d40', // from Chrome
                '67640028acd94078044fde0220000003002000000643e2c5b2c0', // x264: two fields, cut at the edge
                '67f4001e919b281806fdde0220000003002000000641e2c5b2c0', // x264: 4:4:4
                '677a0028bcd940780227a8bc0440000003004000000c83c60c6580', // x264: 4:2:2
                '6764001eada4924924924948150ffffffffffffffffba0280bfe54', // by hand: scaling lists
                '6742001ed1a642a0280bfe54', // by hand: pictures in another order (type 1)
                '6742c01f' // cut short
            ].map(hex => { const r = size(hex); return r && `${r.width}x${r.height}`; });
        });
        expect(sizes).toEqual(['320x180', '480x270', '768x432', '1920x1080', '766x430', '1918x1078', '640x360', '640x360', null]);
    });

    test('the phone changes the picture size: the scene plays to its end', { tag: '@records' }, async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'This Firefox has no H.264: the call uses VP8');
        await call(page, 'H264', { audio: false });
        const r = await page.evaluate(async () => {
            const rec = window.__rec;
            const wait = (ms) => new Promise(done => setTimeout(done, ms));
            await rec.start();
            await wait(2500);
            const canvas = window.__canvas;
            canvas.width = 640;
            canvas.height = 360;
            await wait(3500);
            rec.stop();
            await rec.stopped;
            await rec.written;
            clearInterval(window.__draw);
            const app = window.sportsDashcamApp;
            const pieces = await app.cacheManager.getRecordingChunks('tapcam', 0, Date.now());
            await rec.createFullVideo('tap_sizes', window.__start);
            const blob = (await app.cacheManager.getClip('tap_sizes')).data;
            const file = await Mp4Frag.read(blob);
            const v = document.createElement('video');
            v.muted = true;
            v.src = URL.createObjectURL(blob);
            await new Promise(done => { v.onloadeddata = done; });
            const widthAt = async (time) => {
                v.currentTime = time;
                await Promise.race([new Promise(done => { v.onseeked = done; }), wait(5000)]);
                await wait(200);
                return v.videoWidth;
            };
            // After a seek: before it, Chrome says the size in the file's header
            const first = await widthAt(0.3);
            const last = await widthAt(v.duration - 0.3);
            return {
                starts: new Set(pieces.map(p => p.stream)).size,
                entries: Mp4Frag.videoEntries(file.header).entries.length,
                used: new Set(file.pieces.map(p => p.fragment.parts[0].entry)).size,
                error: v.error && v.error.message, seeking: v.seeking, first, last
            };
        });
        expect(r.starts).toBeGreaterThan(1);
        expect(r.entries).toBeGreaterThan(1);
        expect(r.used).toBe(r.entries);
        expect(r.error).toBeNull();
        expect(r.seeking).toBe(false);
        expect(r.last).toBeGreaterThan(r.first);
    });

    test('the writer: WebM with sound in time order; VP9 without sound', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const out = [];
            const mux = new StreamMux('VP8', { width: 64, height: 36 }, true, (o) => out.push(o));
            mux.addVideo({ data: new Uint8Array([1]), timestamp: 0, key: true, arrival: 0, wall: 5000 });
            mux.addAudio({ data: new Uint8Array([2]), timestamp: 0, arrival: 10, wall: 5010 });
            mux.addVideo({ data: new Uint8Array([3]), timestamp: 3000, key: false, arrival: 33, wall: 5033 });
            mux.finish();
            const file = await WebmJoin.read(new Blob([out[0].header, out[0].piece.data]));
            const vp9 = new StreamMux('VP9', { width: 1, height: 1 }, false, () => {});
            vp9.addAudio({ data: new Uint8Array([1]), timestamp: 0, arrival: 0, wall: 0 }); // no sound track: dropped
            return { type: out[0].mimeType, blocks: file.clusters[0].frames, vp9: vp9.mimeType() };
        });
        expect(r).toEqual({ type: 'video/webm;codecs=vp8,opus', blocks: 3, vp9: 'video/webm;codecs=vp9' });
    });

    test('a picture this device must turn is encoded here, like before', { tag: '@records' }, async ({ page }) => {
        await call(page, 'H264', { turned: true });
        const r = await record(page, 2000);
        // Recorded here: from the video element
        expect(r.during).toBe(true);
        expect(r.full).toBe(true);
    });
});
