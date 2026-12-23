const { test, expect } = require('./test-config');

// Clips and full videos are made of 2-second WebM files.
// They must play in full, not only the first file.

test.describe('WebM join', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    // Records a changing canvas for some seconds with the real recorder.
    async function record(page, seconds) {
        await page.evaluate(async (ms) => {
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => {
                ctx.fillStyle = `hsl(${(n++ * 7) % 360}, 80%, 50%)`;
                ctx.fillRect(0, 0, 160, 90);
            }, 33);
            const stream = canvas.captureStream(30);
            const video = document.createElement('video');
            video.muted = true;
            video.srcObject = stream;
            document.body.appendChild(video);
            await video.play();
            const app = window.sportsDashcamApp;
            window.__rec = new VideoRecorder(video, 'join-test', { preTagDuration: 6, postTagDuration: 1 }, app.cacheManager, stream);
            window.__recStart = Date.now();
            await window.__rec.start();
            await new Promise(r => setTimeout(r, ms));
            window.__rec.stop();
            await window.__rec.stopped;
            await window.__rec.written;
        }, seconds * 1000);
    }

    // Length the browser can really play, in seconds.
    async function playableSeconds(page, expression) {
        return page.evaluate(async (expr) => {
            const blob = await eval(expr);
            const video = document.createElement('video');
            video.muted = true;
            video.src = URL.createObjectURL(blob);
            await new Promise(r => { video.onloadedmetadata = r; });
            video.currentTime = 1e9;
            await new Promise(r => { video.onseeked = r; setTimeout(r, 3000); });
            return video.duration;
        }, expression);
    }

    test('scene clips, full videos and downloads play all segments', { tag: '@records' }, async ({ page }) => {
        await record(page, 7);

        const clip = await page.evaluate(async () => {
            const sceneTime = Date.now() - 1500;
            const result = await window.__rec.createClipFromCache(sceneTime, 'join_clip');
            const stored = await window.sportsDashcamApp.cacheManager.getClip('join_clip');
            window.__clipBlob = stored.blob || stored.data || stored;
            return result.success;
        });
        expect(clip).toBe(true);
        // Before the fix: about 2 s (only the first file)
        expect(await playableSeconds(page, 'window.__clipBlob')).toBeGreaterThan(3.5);

        const full = await page.evaluate(async () => {
            const result = await window.__rec.createFullVideo('join_full', window.__recStart);
            const stored = await window.sportsDashcamApp.cacheManager.getClip('join_full');
            window.__fullBlob = stored.blob || stored.data || stored;
            return result.success;
        });
        expect(full).toBe(true);
        expect(await playableSeconds(page, 'window.__fullBlob')).toBeGreaterThan(5);

        // The recording is one file in pieces: no frame is lost between them.
        // Each piece is about 1 s; key pieces carry the file start.
        const pieces = await page.evaluate(async () => {
            const all = await window.sportsDashcamApp.cacheManager.getRecordingChunks('join-test', 0, Date.now());
            return all.map(p => ({ type: p.type, key: p.key, header: Boolean(p.header), t: p.timestamp, end: p.end, stream: p.stream }));
        });
        expect(pieces.length).toBeGreaterThan(4);
        expect(pieces.every(p => p.type === 'video-piece' && p.stream === pieces[0].stream)).toBe(true);
        expect(pieces[0].key).toBe(true);
        expect(pieces.every(p => p.header === p.key)).toBe(true);
        for (let i = 1; i < pieces.length; i++) {
            // The next piece starts right after the last one: no gap
            expect(pieces[i].t - pieces[i - 1].end).toBeLessThan(100);
        }
    });

    test('joins hand-made WebM files and shifts cluster times', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const W = WebmJoin;
            const concat = (parts) => {
                const flat = parts.flat(Infinity);
                const out = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
                let pos = 0;
                for (const p of flat) { out.set(p, pos); pos += p.length; }
                return out;
            };
            const el = (id, ...parts) => concat(W.element(id, parts));
            const UNKNOWN = new Uint8Array([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);
            const block = (rel) => new Uint8Array([0x81, (rel >> 8) & 0xFF, rel & 0xFF, 0x80, 0xAA]);
            const simpleBlock = (rel) => el(0xA3, block(rel));
            const blockGroup = (rel) => el(0xA0, el(0xA1, block(rel)));
            const ebml = el(0x1A45DFA3, new Uint8Array([0x42, 0x86, 0x81, 0x01]));
            const tracks = el(0x1654AE6B, new Uint8Array([0xAE, 0x80]));

            // File 1: segment and second cluster of unknown size (like live recordings)
            const file1 = concat([
                ebml,
                W.uint(0x18538067), UNKNOWN,
                el(0x1549A966, el(0x2AD7B1, W.uint(1000000)), el(0x4489, W.float(999))),
                tracks,
                el(0x1F43B675, el(0xE7, W.uint(0)), simpleBlock(0), blockGroup(500)),
                W.uint(0x1F43B675), UNKNOWN, el(0xE7, W.uint(1000)), simpleBlock(200),
                el(0x1C53BB6B) // Cues end the unknown cluster
            ]);
            // File 2: known sizes, cluster without time, block group without block
            const file2 = concat([
                ebml,
                el(0x18538067, el(0x1549A966), tracks,
                    el(0x1F43B675, simpleBlock(100), el(0xA0, el(0xFB, new Uint8Array([0])))))
            ]);

            const read = (bytes) => {
                const top = W.elements(bytes, 0, bytes.length);
                const seg = top.find(e => e.id === W.ID.SEGMENT);
                const kids = W.elements(bytes, seg.dataStart, seg.dataEnd);
                const info = kids.find(e => e.id === W.ID.INFO);
                const infoKids = W.elements(bytes, info.dataStart, info.dataEnd);
                const dur = infoKids.filter(e => e.id === W.ID.DURATION);
                const scale = infoKids.find(e => e.id === W.ID.TIMECODE_SCALE);
                return {
                    durations: dur.map(e => new DataView(bytes.buffer, e.dataStart, 8).getFloat64(0)),
                    scale: scale ? W.readUint(bytes, scale.dataStart, scale.dataEnd) : null,
                    clusterTimes: kids.filter(e => e.id === W.ID.CLUSTER).map(c => {
                        const t = W.elements(bytes, c.dataStart, c.dataEnd).find(e => e.id === W.ID.TIMECODE);
                        return W.readUint(bytes, t.dataStart, t.dataEnd);
                    })
                };
            };

            const join = async (files) => new Uint8Array(await (await W.join(files.map(f => new Blob([f])), 'video/webm')).arrayBuffer());
            const joined = await join([file1, file2]);
            // First file without a time scale: 1 ms is used
            const noScale = await join([file2, file2]);
            // Last cluster of unknown size runs to the end of the file
            const tail = concat([
                ebml, W.uint(0x18538067), UNKNOWN, el(0x1549A966), tracks,
                W.uint(0x1F43B675), UNKNOWN, el(0xE7, W.uint(0)), simpleBlock(50)
            ]);
            const tailJoined = await join([tail]);
            return { joined: read(joined), noScale: read(noScale), tail: read(tailJoined) };
        });

        // File 1 ends at 1000 + 200 = 1200, then a 33 ms gap
        expect(result.joined).toEqual({ durations: [1366], scale: 1000000, clusterTimes: [0, 1000, 1233] });
        expect(result.noScale).toEqual({ durations: [266], scale: null, clusterTimes: [0, 133] });
        expect(result.tail).toEqual({ durations: [83], scale: null, clusterTimes: [0] });
    });

    test('the joined file has an index: each entry is the place of a key frame; a jump while it plays lands there', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(async () => {
            const W = WebmJoin;
            // Raw WebM of the browser: Firefox makes only the first frame a key frame
            const canvas = document.createElement('canvas');
            canvas.width = 160;
            canvas.height = 90;
            const ctx = canvas.getContext('2d');
            let n = 0;
            const timer = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
            const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
            const raw = [];
            recorder.ondataavailable = e => raw.push(e.data);
            recorder.start(1000);
            await new Promise(r => setTimeout(r, 4000));
            await new Promise(r => { recorder.onstop = r; recorder.stop(); });
            clearInterval(timer);
            const blob = await W.join([new Blob(raw)], 'video/webm');
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const [, segment] = W.elements(bytes, 0, bytes.length);
            const parts = W.elements(bytes, segment.dataStart, segment.dataEnd);
            const inside = (e) => W.elements(bytes, e.dataStart, e.dataEnd);
            const number = (e) => W.readUint(bytes, e.dataStart, e.dataEnd);
            const clusters = parts.filter(e => e.id === W.ID.CLUSTER);
            const index = inside(parts.find(e => e.id === W.ID.CUES)).map(point => {
                const [time, positions] = inside(point);
                const place = segment.dataStart + number(inside(positions)[1]);
                const cluster = clusters.find(c => c.start === place);
                return { time: number(time), clusterTime: cluster && number(inside(cluster)[0]) };
            });
            const video = document.createElement('video');
            video.muted = true;
            video.src = URL.createObjectURL(blob);
            await video.play();
            await new Promise(r => { video.onseeked = r; video.currentTime = 1.5; });
            await new Promise(r => setTimeout(r, 300));
            return { index, ended: video.ended, at: video.currentTime };
        });
        expect(result.index.length).toBeGreaterThan(0);
        result.index.forEach(({ time, clusterTime }) => expect(clusterTime).toBe(time));
        expect(result.index[0].time).toBe(0);
        expect(result.ended).toBe(false);
        expect(result.at).toBeGreaterThanOrEqual(1.5);
        expect(result.at).toBeLessThan(2.5);
    });

    test('falls back to plain joining for MP4 and broken files', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const mp4 = await MediaJobs.join({ blobs: [new Blob(['ab'], { type: 'video/mp4' }), new Blob(['cd'], { type: 'video/mp4' })], type: 'video/mp4' });
            const broken = await MediaJobs.join({ blobs: [new Blob([new Uint8Array([0, 1])], { type: 'video/webm' })], type: 'video/webm' });
            return { mp4: [mp4.type, mp4.size], broken: [broken.type, broken.size] };
        });
        expect(result).toEqual({ mp4: ['video/mp4', 4], broken: ['video/webm', 2] });
    });
});
