const { test, expect } = require('./test-config');

// One MediaRecorder runs the whole time. Its file is cut into pieces that
// play alone from each key frame. Heavy work runs in workers.

test.describe('Continuous recording', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        // Helpers to write WebM bytes by hand
        await page.evaluate(() => {
            const W = WebmJoin;
            const concat = (parts) => {
                const flat = parts.flat(Infinity);
                const out = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
                let pos = 0;
                for (const p of flat) { out.set(p, pos); pos += p.length; }
                return out;
            };
            const el = (id, ...parts) => concat(W.element(id, parts));
            const block = (track, rel, key) => new Uint8Array([0x80 | track, (rel >> 8) & 0xFF, rel & 0xFF, key ? 0x80 : 0, 0xAA]);
            window.__webm = {
                concat,
                el,
                UNKNOWN: new Uint8Array([0x01, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]),
                simple: (track, rel, key) => el(0xA3, block(track, rel, key)),
                group: (track, rel) => el(0xA0, el(0xA1, block(track, rel, false))),
                ebml: el(0x1A45DFA3, new Uint8Array([0x42, 0x86, 0x81, 0x01]))
            };
        });
    });

    test('the splitter cuts a running WebM file into pieces, also when its parts end anywhere', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const W = WebmJoin;
            const { concat, el, UNKNOWN, simple, group, ebml } = window.__webm;
            const info = el(0x1549A966, el(0x2AD7B1, W.uint(1000000)));
            // Track 1: video, track 2: audio
            const tracks = el(0x1654AE6B,
                el(0xAE, el(0xD7, W.uint(1)), el(0x83, W.uint(1))),
                el(0xAE, el(0xD7, W.uint(2)), el(0x83, W.uint(2))));
            const file = concat([
                ebml, W.uint(0x18538067), UNKNOWN, info, tracks,
                // Clusters of unknown size, like live recordings
                W.uint(0x1F43B675), UNKNOWN, el(0xE7, W.uint(0)), simple(2, 0, false), simple(1, 0, true), simple(1, 33, false),
                W.uint(0x1F43B675), UNKNOWN, el(0xE7, W.uint(1000)), el(0xA7, W.uint(0)), simple(1, 0, false), group(1, 33),
                W.uint(0x1F43B675), UNKNOWN, el(0xE7, W.uint(1500)), simple(2, 0, false),
                W.uint(0x1F43B675), UNKNOWN, el(0xE7, W.uint(1800)),
                el(0x1C53BB6B), // Cues end the cluster
                el(0x1F43B675, el(0xE7, W.uint(2000)), simple(1, 0, true), simple(1, 40, false)), // known size
                el(0x1254C367, new Uint8Array([1, 2])) // Scenes: skipped
            ]);

            const run = async (step) => {
                const splitter = new WebmSplitter();
                let header = null;
                const pieces = [];
                for (let pos = 0; pos < file.length; pos += step) {
                    const out = splitter.push(file.subarray(pos, pos + step));
                    if (out.header) header = out.header;
                    pieces.push(...out.pieces);
                }
                // The header and all pieces make a file that parses
                const parsed = await W.read(new Blob([header, ...pieces.map(p => p.data)]));
                return {
                    clusters: parsed.clusters.reduce((n, c) => n + c.frames, 0),
                    pieces: pieces.map(p => [p.start, p.end, p.key])
                };
            };
            return { whole: await run(file.length), bytes: await run(1), sevens: await run(7) };
        });
        // All at once: one piece per cluster with frames
        expect(result.whole.pieces).toEqual([[0, 33, true], [1000, 1033, false], [1500, 1500, false], [2000, 2040, true]]);
        expect(result.whole.clusters).toBe(8);
        // Byte by byte: more, smaller pieces with the same frames
        expect(result.bytes.clusters).toBe(8);
        expect(result.sevens.clusters).toBe(8);
        expect(result.bytes.pieces[0]).toEqual([0, 0, false]); // the audio frame came alone
        // A block group without a reference is a key frame too
        expect(result.bytes.pieces.filter(p => p[2])).toEqual([[0, 0, true], [1033, 1033, true], [2000, 2040, true]]);
    });

    test('the splitter: no time scale, no tracks, not a WebM file', async ({ page }) => {
        const result = await page.evaluate(() => {
            const W = WebmJoin;
            const { concat, el, UNKNOWN, simple, ebml } = window.__webm;
            const cluster = el(0x1F43B675, el(0xE7, W.uint(0)), simple(1, 0, true));
            const noScale = new WebmSplitter();
            const a = noScale.push(concat([ebml, W.uint(0x18538067), UNKNOWN, el(0x1549A966), cluster]));
            const noInfo = new WebmSplitter();
            const b = noInfo.push(concat([ebml, W.uint(0x18538067), UNKNOWN, cluster]));
            let error = null;
            try {
                new WebmSplitter().push(concat([ebml, el(0x1549A966)]));
            } catch (e) {
                error = e.message;
            }
            return { a: [noScale.scale, noScale.videoTrack, a.pieces[0].key], b: [b.pieces.length, b.pieces[0].key], error };
        });
        expect(result).toEqual({ a: [1000000, null, true], b: [1, true], error: 'Not a WebM file' });
    });

    test('a piece of a longer recording starts at 0 when joined', async ({ page }) => {
        const times = await page.evaluate(async () => {
            const W = WebmJoin;
            const { concat, el, UNKNOWN, simple, ebml } = window.__webm;
            const tracks = el(0x1654AE6B, el(0xAE, el(0xD7, W.uint(1)), el(0x83, W.uint(1))));
            const file = concat([ebml, W.uint(0x18538067), UNKNOWN, el(0x1549A966, el(0x2AD7B1, W.uint(1000000))), tracks,
                el(0x1F43B675, el(0xE7, W.uint(60000)), simple(1, 0, true), simple(1, 500, false))]);
            const parsed = await W.read(await W.join([new Blob([file]), new Blob([file])], 'video/webm'));
            return parsed.clusters.map(c => c.time);
        });
        expect(times).toEqual([0, 533]);
    });

    test('worker pool: 75% of the cores and 2 free; runs jobs in workers', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const sizes = [1, 2, 4, 8, 16, 32].map(n => WorkerPool.size(n));
            // The browser does not tell its cores: 4 are assumed
            const cores = Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency');
            Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, get: () => 0 });
            const unknown = WorkerPool.size();
            delete navigator.hardwareConcurrency;
            Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', cores);
            // Without workers the JPEG is made on the page
            const page = document.createElement('canvas');
            page.width = 4;
            page.height = 4;
            const here = await MediaJobs.jpeg({ bitmap: await createImageBitmap(page), quality: 0.8 });
            const pool = new WorkerPool('js/media-worker.js', 2);
            const joined = await pool.run('join', { blobs: [new Blob(['ab']), new Blob(['cd'])], type: 'video/mp4' });
            // A key stays with its worker; others go to the least busy one
            const first = pool.pick('rec-1');
            const again = pool.pick('rec-1');
            const second = pool.pick();
            const third = pool.pick();
            pool.release('rec-1');
            // A picture is encoded as JPEG in a worker
            const canvas = document.createElement('canvas');
            canvas.width = 8;
            canvas.height = 8;
            const bitmap = await createImageBitmap(canvas);
            const jpeg = await pool.run('jpeg', { bitmap, quality: 0.8 }, { transfer: [bitmap] });
            // A failing job rejects with its error
            const { concat, el, ebml } = window.__webm;
            const bad = new Blob([concat([ebml, el(0x1549A966)])]);
            const error = await pool.run('split', { id: 'x', blob: bad }, { key: 'x' }).catch(e => `${e.name}: ${e.message}`);
            const split = await pool.run('splitEnd', { id: 'x' }, { key: 'x' });
            return {
                sizes,
                unknown,
                here: here.type,
                joined: [joined.size, joined.type],
                sticky: first === again,
                spread: second !== first || third !== first,
                workers: pool.workers.length,
                released: pool.byKey.has('rec-1'),
                jpeg: jpeg.type,
                error,
                split: split === undefined,
                transfer: [MediaJobs.transferables(null).length, MediaJobs.transferables({ pieces: [] }).length]
            };
        });
        expect(result).toEqual({
            sizes: [1, 1, 2, 6, 12, 24],
            unknown: 2,
            here: 'image/jpeg',
            joined: [4, 'video/mp4'],
            sticky: true,
            spread: true,
            workers: 2,
            released: false,
            jpeg: 'image/jpeg',
            error: 'Error: Not a WebM file',
            split: true,
            transfer: [0, 0]
        });
    });

    test('worker pool: without workers, or when one fails, jobs run on the page', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const warnings = [];
            console.warn = (...args) => warnings.push(String(args[0]));
            // The worker script does not load
            const broken = new WorkerPool('js/no-such-worker.js', 1);
            const failed = await broken.run('join', { blobs: [new Blob(['a'])], type: 'video/mp4' }).catch(e => e.message);
            const local = await broken.run('join', { blobs: [new Blob(['a'])], type: 'video/mp4' });
            // Workers cannot start
            const Real = window.Worker;
            window.Worker = function () { throw new Error('no workers'); };
            const none = new WorkerPool('js/media-worker.js', 1);
            const here = await none.run('join', { blobs: [new Blob(['ab'])], type: 'video/mp4' });
            window.Worker = Real;
            return { failed, broken: broken.local, local: local.size, none: none.local, here: here.size, warnings };
        });
        expect(result.failed).toBe('Media worker failed');
        expect(result.broken).toBe(true);
        expect(result.local).toBe(1);
        expect(result.none).toBe(true);
        expect(result.here).toBe(2);
        expect(result.warnings).toContain('Media worker failed; media work runs on the page:');
        expect(result.warnings).toContain('No workers; media work runs on the page:');
    });

    test('cache: range queries by camera and time; the start to play from', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const cm = window.sportsDashcamApp.cacheManager;
            const piece = (t, key) => cm.storeRecordingChunk('q', new Blob(['x']), t, 'video-piece', { key });
            await piece(1000, true);
            await piece(2000, false);
            await piece(3000, false);
            await cm.storeRecordingChunk('other', new Blob(['x']), 2500, 'video-piece', { key: true });
            const start = await cm.getRecordingStart('q', 2500);
            const none = await cm.getRecordingStart('q', 2500, 1500);
            const wrongOrder = await cm.getRecordingStart('q', 1000, 2000);
            const range = (await cm.getRecordingChunks('q', 1500, 3500)).map(c => c.timestamp);
            const limited = (await cm.getRecordingChunks('q', 0, 5000, 1)).map(c => c.timestamp);
            const empty = await cm.getRecordingChunks('q', 5000, 1000);
            const db = cm.db;
            cm.db = null;
            const noDb = await cm.getRecordingStart('q', 2500);
            cm.db = db;
            return { start: start.timestamp, none, wrongOrder, range, limited, empty, noDb };
        });
        expect(result).toEqual({ start: 1000, none: null, wrongOrder: null, range: [2000, 3000], limited: [1000], empty: [], noDb: null });
    });

    test('cache: the old 2-second pieces are dropped when the database is updated', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const name = 'UpgradeTestDB';
            await new Promise(r => { const d = indexedDB.deleteDatabase(name); d.onsuccess = r; d.onerror = r; });
            // The database as version 2 made it
            await new Promise((resolve) => {
                const request = indexedDB.open(name, 2);
                request.onupgradeneeded = () => {
                    const store = request.result.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true });
                    store.createIndex('cameraId', 'cameraId');
                    store.createIndex('timestamp', 'timestamp');
                    store.add({ cameraId: 'c', timestamp: 1, type: 'video-chunk', data: new Blob(['old']) });
                };
                request.onsuccess = () => { request.result.close(); resolve(); };
            });
            const cm = new CacheManager();
            cm.dbName = name;
            await cm.init();
            const left = await cm.getRecordingChunks('c', 0, 10);
            const indexes = [...cm.db.transaction('recordings').objectStore('recordings').indexNames];
            cm.db.close();
            return { left: left.length, indexes };
        });
        expect(result.left).toBe(0);
        expect(result.indexes).toContain('cameraTime');
    });

    test('recording type: the GPU codec first, if it can be streamed; asked once', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const rec = new VideoRecorder(document.createElement('video'), 'gpu', app.settings, app.cacheManager);
            const asked = [];
            const real = navigator.mediaCapabilities.encodingInfo;
            navigator.mediaCapabilities.encodingInfo = async (config) => {
                asked.push(config.video.contentType);
                return { supported: true, powerEfficient: config.video.contentType.includes('vp9') };
            };
            const supported = MediaRecorder.isTypeSupported;
            MediaRecorder.isTypeSupported = (t) => t.includes('vp8') || t.includes('vp9');
            // The GPU rule, in any browser: these types can be streamed
            const realCanStream = VideoRecorder.canStream;
            VideoRecorder.canStream = () => true;
            const gpu = await rec._getMediaRecorderOptions(false);
            const again = await rec._getMediaRecorderOptions(false);
            const count = asked.length;
            // The question fails: the CPU type
            VideoRecorder.hardware.clear();
            navigator.mediaCapabilities.encodingInfo = async () => { throw new Error('not supported'); };
            const cpu = await rec._getMediaRecorderOptions(true);
            // Cannot be streamed: not asked
            VideoRecorder.hardware.clear();
            const canStream = VideoRecorder.canStream;
            VideoRecorder.canStream = () => false;
            const noStream = await rec._getMediaRecorderOptions(false);
            VideoRecorder.canStream = realCanStream;
            navigator.mediaCapabilities.encodingInfo = real;
            MediaRecorder.isTypeSupported = supported;
            // Firefox: no WebM streaming (one file instead); MP4 is fine
            const agent = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent');
            Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 Firefox/150.0' });
            const firefox = [VideoRecorder.canStream('video/webm;codecs=vp8'), VideoRecorder.canStream('video/mp4;codecs=avc1.42E01E')];
            delete navigator.userAgent;
            Object.defineProperty(Navigator.prototype, 'userAgent', agent);
            // No MediaSource at all
            const MS = window.MediaSource;
            window.MediaSource = undefined;
            const none = VideoRecorder.canStream('video/webm;codecs=vp8');
            window.MediaSource = MS;
            return { gpu: gpu.mimeType, again: again.mimeType, count, cpu: cpu.mimeType, noStream: noStream.mimeType, none, firefox };
        });
        expect(result).toEqual({
            gpu: 'video/webm;codecs=vp9',
            again: 'video/webm;codecs=vp9',
            count: 2, // vp8 and vp9, only the first time
            cpu: 'video/webm;codecs=vp8,opus',
            noStream: 'video/webm;codecs=vp8',
            none: false,
            firefox: [false, true]
        });
    });

    test('not WebM (Safari: MP4): parts are stored as they come; they play from the first on', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const rec = new VideoRecorder(document.createElement('video'), 'mp4cam', app.settings, app.cacheManager);
            const take = { id: 'm', start: Date.now() - 2000, mimeType: 'video/mp4', format: 'raw', first: true, last: null };
            await rec._queue(() => rec._write(take, new Blob(['ab'], { type: 'video/mp4' })));
            await rec._queue(() => rec._write(take, new Blob(['cd'], { type: 'video/mp4' })));
            const pieces = await app.cacheManager.getRecordingChunks('mp4cam', 0, Date.now());
            const video = await VideoRecorder.buildVideo(pieces);
            // The clip starts at the last key before its start; without one, at its start
            rec.startedAt = 0;
            const from = await rec._clipStart(Date.now());
            const none = await new VideoRecorder(document.createElement('video'), 'nothing', app.settings, app.cacheManager)._clipStart(5);
            return { keys: pieces.map(p => p.key), first: pieces[0].timestamp === take.start, size: video.size, type: video.type, from: from === pieces[0].timestamp, none };
        });
        expect(result).toEqual({ keys: [true, false], first: true, size: 4, type: 'video/mp4', from: true, none: 5 });
    });

    test('H.264 in MP4 first when it can be recorded and streamed; codec names and checks', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const supported = MediaRecorder.isTypeSupported;
            const canStream = VideoRecorder.canStream;
            MediaRecorder.isTypeSupported = () => true;
            VideoRecorder.canStream = () => true;
            const audio = new VideoRecorder(document.createElement('video'), 'h', app.settings, app.cacheManager);
            const withSound = (await audio._getMediaRecorderOptions(true)).mimeType;
            const silent = (await audio._getMediaRecorderOptions(false)).mimeType;
            // The browser says the GPU encodes H.264
            audio._isHardware = async (t) => t.includes('avc1');
            const label = await audio.codecLabel();
            const checks = await audio.codecChecks();
            // No H.264: the next one
            MediaRecorder.isTypeSupported = (t) => !t.includes('avc1');
            const noH264 = await audio.codecLabel();
            MediaRecorder.isTypeSupported = supported;
            VideoRecorder.canStream = canStream;
            // With its own stream: with sound
            const c = document.createElement('canvas');
            const stream = c.captureStream();
            const ac = new AudioContext();
            stream.addTrack(ac.createMediaStreamDestination().stream.getAudioTracks()[0]);
            const phone = new VideoRecorder(document.createElement('video'), 'p', app.settings, app.cacheManager, stream);
            const phoneChecks = await phone.codecChecks();
            const names = ['video/mp4;codecs=avc1.4d401f', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=av01', 'video/webm', ''].map(VideoRecorder.codecName);
            return { withSound, silent, label, checks, noH264, phone: phoneChecks.length, names, mjpeg: await new MjpegRecorder(document.createElement('img'), 'm', {}, app.cacheManager).codecLabel() };
        });
        expect(result.withSound).toBe('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
        expect(result.silent).toBe('video/mp4;codecs=avc1.42E01E');
        expect(result.label).toBe('H.264 (GPU)');
        expect(result.checks).toEqual([
            'H.264: record ✓ · timeshift ✓ · GPU ✓',
            'VP8: record ✓ · timeshift ✓ · GPU ?',
            'VP9: record ✓ · timeshift ✓ · GPU ?'
        ]);
        expect(result.noH264).toBe('VP8');
        expect(result.phone).toBe(3);
        expect(result.names).toEqual(['H.264', 'VP9', 'VP8', 'AV1', 'WEBM', '?']);
        expect(result.mjpeg).toBe('JPEG');
    });

    test('the camera card and Camera Settings show how the camera records', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            // A camera without a stream: only its codec label and picture element
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:1/none');
            const label = document.createElement('span');
            label.id = `codec-${camera.id}`;
            const picture = document.createElement('video');
            picture.id = `video-${camera.id}`;
            document.body.append(label, picture);
            const c = document.createElement('canvas');
            const rec = new VideoRecorder(document.createElement('video'), camera.id, app.settings, app.cacheManager, c.captureStream());
            rec._isHardware = async () => false;
            app.videoRecorders.set(camera.id, rec);
            await app.cameraController.showCodec(camera.id);
            const card = document.getElementById(`codec-${camera.id}`).textContent;
            // Camera Settings: the type and the checks
            app.cameraController.openCameraSettingsDialog(camera.id);
            await new Promise(r => setTimeout(r, 300));
            const settings = document.getElementById('cameraCodecChecks').textContent;
            app.cameraController.closeCameraSettingsDialog();
            // A new recorder came meanwhile (reload): the old answer is not shown
            let release;
            rec.codecLabel = () => new Promise(r => { release = r; });
            const showing = app.cameraController.showCodec(camera.id);
            app.videoRecorders.set(camera.id, new MjpegRecorder(document.createElement('img'), camera.id, {}, app.cacheManager));
            release('OLD');
            await showing;
            const after = document.getElementById(`codec-${camera.id}`).textContent;
            // Settings closed before the checks came: nothing shown
            app.videoRecorders.set(camera.id, rec);
            rec.codecLabel = async () => 'VP8';
            const checks = app.cameraController.showCodecChecks(camera.id);
            app.cameraController.currentCameraId = null;
            await checks;
            // MJPEG and no recorder: no checks, no label
            app.videoRecorders.set(camera.id, new MjpegRecorder(document.createElement('img'), camera.id, {}, app.cacheManager));
            await app.cameraController.showCodecChecks(camera.id);
            const mjpeg = document.getElementById('cameraCodecChecks').textContent;
            app.videoRecorders.delete(camera.id);
            await app.cameraController.showCodec(camera.id);
            return { card, settings: settings.split('\n')[0], after, mjpeg };
        });
        expect(result.card).toMatch(/^(H\.264|VP8)$/);
        expect(result.settings).toBe(`Recording: ${result.card}`);
        expect(result.after).toBe(result.card);
        expect(result.mjpeg).toBe('');
    });

    test('a recorder without a known type records WebM', async ({ page }) => {
        const mimeType = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const Real = window.MediaRecorder;
            class Fake {
                constructor() { this.mimeType = ''; this.state = 'inactive'; }
                start() { this.state = 'recording'; }
                stop() { this.state = 'inactive'; }
                static isTypeSupported() { return false; }
            }
            window.MediaRecorder = Fake;
            const video = document.createElement('video');
            video.captureStream = () => new MediaStream();
            // A plain MP4 (Safari): kept as it comes
            class PlainMp4 extends Fake {
                constructor() { super(); this.mimeType = 'video/mp4'; }
            }
            window.MediaRecorder = PlainMp4;
            const safari = new VideoRecorder(video, 'safari', app.settings, app.cacheManager);
            await safari.start();
            const takes = [];
            const write = safari._write.bind(safari);
            safari._write = async (take) => { takes.push(take.format); };
            safari.mediaRecorder.ondataavailable({ data: new Blob(['x']) });
            await safari.written;
            safari._write = write;
            safari.isRecording = false;
            window.__safariFormat = takes[0];
            window.MediaRecorder = Fake;
            const rec = new VideoRecorder(video, 'fake', app.settings, app.cacheManager);
            await rec.start();
            const blobs = [];
            const run = MediaWorkers.run.bind(MediaWorkers);
            MediaWorkers.run = async (job, args) => { if (job === 'split') blobs.push(args.blob.type); return { header: null, pieces: [] }; };
            rec.mediaRecorder.ondataavailable({ data: new Blob(['x']) });
            rec.mediaRecorder.ondataavailable({ data: new Blob([]) }); // empty: skipped
            await rec.written;
            MediaWorkers.run = run;
            rec.isRecording = false;
            window.MediaRecorder = Real;
            return [blobs.length, window.__safariFormat];
        });
        expect(mimeType).toEqual([1, 'raw']);
    });
});
