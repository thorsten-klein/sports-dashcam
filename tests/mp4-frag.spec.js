const { test, expect } = require('./test-config');

// Fragmented MP4, as Chrome records H.264 with the GPU: cut into pieces,
// joined so the video starts at 0, and cut into scenes.
// The files are built by hand from boxes, so every field can be tested.

test.describe('Fragmented MP4', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready); // the database is open
        await page.evaluate(() => {
            const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
            const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };
            const text = (s) => new Uint8Array([...s].map(c => c.charCodeAt(0)));
            const cat = (...parts) => Mp4Frag.concat(parts.flat(Infinity));
            const box = (type, ...parts) => { const data = cat(...parts); return cat(u32(8 + data.length), text(type), data); };
            const full = (type, version, flags, ...parts) => box(type, u32((version << 24) | flags), ...parts);
            const zeros = (n) => new Uint8Array(n);

            const tkhd = (id, v1) => v1 ? full('tkhd', 1, 0, zeros(16), u32(id), zeros(4)) : full('tkhd', 0, 0, zeros(8), u32(id), zeros(4));
            const mdhd = (scale, v1) => v1 ? full('mdhd', 1, 0, zeros(16), u32(scale), u64(0)) : full('mdhd', 0, 0, zeros(8), u32(scale), u32(0));
            const hdlr = (kind) => full('hdlr', 0, 0, zeros(4), text(kind), zeros(12));
            const trak = (id, scale, kind, v1) => box('trak', tkhd(id, v1), box('mdia', mdhd(scale, v1), hdlr(kind)));
            const trex = (id, duration, flags) => full('trex', 0, 0, u32(id), u32(1), u32(duration), u32(0), u32(flags));
            const mvhd = (v1) => v1 ? full('mvhd', 1, 0, zeros(16), u32(1000), u64(0), zeros(8)) : full('mvhd', 0, 0, zeros(8), u32(1000), u32(0), zeros(8));

            // Track 1: video, 30000 per second; track 2: sound, 48000 per second
            const header = (opts = {}) => cat(
                box('ftyp', text('isom'), zeros(4)),
                box('moov',
                    opts.noMvhd ? [] : mvhd(opts.mvhdV1),
                    trak(1, 30000, 'vide', false),
                    opts.noSound ? [] : trak(2, 48000, 'soun', true),
                    opts.noMvex ? [] : box('mvex', trex(1, 1000, Mp4Frag.NON_SYNC), trex(2, 1024, 0), trex(9, 1, 0)))
            );
            const tfdt = (base, v1) => v1 ? full('tfdt', 1, 0, u64(base)) : full('tfdt', 0, 0, u32(base));
            window.__mp4 = { u32, u64, text, cat, box, full, zeros, header, tfdt };
        });
    });

    // Fragments with many kinds of fields
    const build = (page, opts = {}) => page.evaluate((opts) => {
        const { u32, cat, box, full, zeros, header, tfdt } = window.__mp4;
        const mdat = (n) => box('mdat', zeros(n));
        // 1: all tfhd fields; trun with first sample flags (a key frame) and durations
        const f1 = box('moof', full('mfhd', 0, 0, u32(7)),
            box('traf', full('tfhd', 0, 0x3B, u32(1), zeros(8), u32(1), u32(1000), u32(10), u32(Mp4Frag.NON_SYNC)),
                tfdt(0, true),
                full('trun', 0, 0xB05, u32(2), u32(0), u32(0), u32(1000), u32(5), u32(0), u32(1000), u32(5), u32(0))),
            box('traf', full('tfhd', 0, 0, u32(2)), tfdt(0, false), full('trun', 0, 0x200, u32(2), u32(5), u32(5))));
        // 2: defaults from trex; per-sample flags: not a key frame
        const f2 = box('moof', full('mfhd', 0, 0, u32(8)),
            box('traf', full('tfhd', 0, 0, u32(1)), tfdt(2000, true), full('trun', 0, 0x400, u32(1), u32(Mp4Frag.NON_SYNC))),
            box('traf', full('tfhd', 0, 0, u32(2)), tfdt(2048, false), full('trun', 0, 0, u32(1))));
        // 3: per-sample flags: a key frame again
        const f3 = box('moof', full('mfhd', 0, 0, u32(9)),
            box('traf', full('tfhd', 0, 0, u32(1)), tfdt(3000, true), full('trun', 0, 0x400, u32(2), u32(0), u32(Mp4Frag.NON_SYNC))));
        // 4: no mfhd, a track not in moov, no tfdt, no trun
        const f4 = box('moof',
            box('traf', full('tfhd', 0, 0, u32(1)), tfdt(5000, true), full('trun', 0, 0x4, u32(1), u32(0))),
            box('traf', full('tfhd', 0, 0, u32(7)), full('trun', 0, 0, u32(1))),
            box('traf', full('tfhd', 0, 0, u32(2))));
        const big = cat(u32(1), window.__mp4.text('free'), window.__mp4.u64(20), zeros(4)); // 64-bit size
        const file = cat(header(opts), f1, mdat(30), box('styp', zeros(4)), f2, mdat(10), big, f3, mdat(20), f4, mdat(5));
        window.__file = file;
        return file.length;
    }, opts);

    test('the splitter: header once, one piece per fragment, also byte by byte', async ({ page }) => {
        await build(page);
        const result = await page.evaluate(() => {
            const file = window.__file;
            const run = (step) => {
                const splitter = new Mp4Splitter();
                let header = null;
                const pieces = [];
                for (let pos = 0; pos < file.length; pos += step) {
                    const out = splitter.push(file.subarray(pos, pos + step));
                    if (out.header) header = out.header;
                    pieces.push(...out.pieces.map(p => [Math.round(p.start), Math.round(p.end), p.key, p.data.length]));
                }
                return { header: header.length, pieces, tracks: [...splitter.tracks.entries()].map(([id, t]) => [id, t.timescale, t.video, t.duration, t.flags]) };
            };
            return { whole: run(file.length), bytes: run(1), fives: run(5) };
        });
        expect(result.whole.tracks).toEqual([[1, 30000, true, 1000, 0x10000], [2, 48000, false, 1024, 0]]);
        expect(result.whole.pieces.map(p => p.slice(0, 3))).toEqual([
            [0, 67, true],      // 2 × 1000 / 30000 s
            [67, 100, false],
            [100, 167, true],
            [167, 200, true]
        ]);
        expect(result.bytes).toEqual(result.whole);
        expect(result.fives).toEqual(result.whole);
    });

    test('join: the video starts at 0, the next file follows, fragments are numbered again', async ({ page }) => {
        await build(page);
        const result = await page.evaluate(async () => {
            const file = window.__file;
            // The pieces from the 2nd fragment on: a recording that did not start at 0
            const splitter = new Mp4Splitter();
            const { pieces } = splitter.push(file);
            const later = Mp4Frag.concat([splitter.header, ...pieces.slice(2).map(p => p.data)]);
            const joined = new Uint8Array(await (await Mp4Frag.join([new Blob([later]), new Blob([later])], 'video/mp4')).arrayBuffer());
            const again = new Mp4Splitter();
            const out = again.push(joined);
            const view = new DataView(joined.buffer);
            const moov = Mp4Frag.boxes(joined, 0, joined.length).find(b => b.type === 'moov');
            const mvhd = Mp4Frag.child(joined, moov, 'mvhd');
            const sequences = Mp4Frag.boxes(joined, 0, joined.length).filter(b => b.type === 'moof').map(moof => {
                const mfhd = Mp4Frag.child(joined, moof, 'mfhd');
                return mfhd ? view.getUint32(mfhd.dataStart + 4) : null;
            });
            // The index (sidx) before the first fragment: the size, length and key frame of each
            const top = Mp4Frag.boxes(joined, 0, joined.length);
            const sidx = top.find(b => b.type === 'sidx');
            const count = view.getUint16(sidx.dataStart + 30);
            const entries = Array.from({ length: count }, (_, i) => {
                const pos = sidx.dataStart + 32 + 12 * i;
                return [view.getUint32(pos), view.getUint32(pos + 4), view.getUint32(pos + 8) >>> 28];
            });
            const sizes = top.filter(b => b.type === 'moof').map(moof => {
                const mdat = top[top.indexOf(moof) + 1];
                return mdat.end - moof.start;
            });
            // A joined file cut again: one new index, not the old one too
            const cut = await Mp4Frag.cut(new Blob([joined]), 0, 1);
            const cutBytes = new Uint8Array(await cut.blob.arrayBuffer());
            return {
                starts: out.pieces.map(p => Math.round(p.start)),
                duration: view.getUint32(mvhd.dataStart + 16),
                sequences,
                order: top.map(b => b.type).slice(0, 4),
                index: { track: view.getUint32(sidx.dataStart + 4), scale: view.getUint32(sidx.dataStart + 8), entries, sizes },
                cutIndexes: Mp4Frag.boxes(cutBytes, 0, cutBytes.length).filter(b => b.type === 'sidx').length
            };
        });
        // File 1 from 0 to 100 ms (with the second fragment of 2 frames), file 2 right after
        expect(result.starts).toEqual([0, 67, 100, 167]);
        expect(result.duration).toBe(200);
        expect(result.sequences).toEqual([1, null, 2, null]);
        expect(result.order).toEqual(['ftyp', 'moov', 'sidx', 'moof']);
        // Video track 1, 30000 per second: 2 frames (2000), 1 frame (1000) each; key: 9 (SAP, type 1), else 0
        expect(result.index.track).toBe(1);
        expect(result.index.scale).toBe(30000);
        expect(result.index.entries.map(e => e[0])).toEqual(result.index.sizes);
        expect(result.index.entries.map(e => e[1])).toEqual([2000, 1000, 2000, 1000]);
        expect(result.index.entries.map(e => e[2])).toEqual([9, 9, 9, 9]);
        expect(result.cutIndexes).toBe(1);
    });

    test('join: files with other picture sizes keep the settings of each', async ({ page }) => {
        const r = await page.evaluate(async () => {
            // A recording with sound: a key frame and one more. `mark` is in its first frame
            const small = [0x67, 0x42, 0xC0, 0x15, 0x8C, 0x68, 0x14, 0x19, 0x79, 0xE0, 0x1E, 0x11, 0x08, 0xD4]; // 320x180
            const big = [0x67, 0x42, 0xC0, 0x1F, 0x8C, 0x68, 0x0C, 0x03, 0x7A, 0x01, 0xE1, 0x10, 0x8D, 0x40]; // 768x432
            const make = (sps, mark) => {
                const out = [];
                const mux = new StreamMux('H264', { width: 64, height: 36 }, true, (o) => out.push(o));
                const frame = (...units) => new Uint8Array(units.flatMap(u => [0, 0, 0, 1, ...u]));
                mux.addVideo({ data: frame(sps, [0x68, 0xCE], [0x65, mark]), timestamp: 0, key: true, arrival: 0, wall: 0 });
                mux.addAudio({ data: new Uint8Array([200 + mark]), timestamp: 0, arrival: 1, wall: 1 });
                mux.addVideo({ data: frame([0x41, 9]), timestamp: 3000, key: false, arrival: 33, wall: 33 });
                mux.finish();
                return new Blob([out[0].header, out[0].piece.data], { type: 'video/mp4' });
            };
            // For each fragment: its settings, the mark in its first frame and its sound
            const look = async (blob) => {
                const file = await Mp4Frag.read(blob);
                const { entries, size } = Mp4Frag.videoEntries(file.header);
                const pieces = [];
                for (const piece of file.pieces) {
                    const bytes = new Uint8Array(await blob.slice(piece.pos, piece.pos + piece.moof.length + piece.mdat.size).arrayBuffer());
                    const view = new DataView(bytes.buffer);
                    const starts = Mp4Frag.boxes(bytes, 8, piece.moof.length).filter(b => b.type === 'traf').map(traf => {
                        const trun = Mp4Frag.child(bytes, traf, 'trun');
                        return { at: view.getInt32(trun.dataStart + 8), size: view.getUint32(trun.dataStart + 16) };
                    });
                    pieces.push([piece.fragment.parts[0].entry, bytes[starts[0].at + starts[0].size - 1], bytes[starts[1].at]]);
                }
                return { entries: entries.length, size: size.map(n => n / 65536), pieces };
            };
            const join = (...blobs) => Mp4Frag.join(blobs, 'video/mp4');
            const mixed = await join(make(small, 1), make(big, 2), make(small, 3));
            const other = await join(make(big, 4), make(small, 5));
            return {
                mixed: await look(mixed),
                same: await look(await join(make(small, 6), make(small, 7))),
                again: await look(await join(mixed, other)), // the same settings in another order
                bigger: await look(await join(make(small, 8), mixed)) // named already, and not yet
            };
        });
        expect(r.mixed).toEqual({ entries: 2, size: [768, 432], pieces: [[1, 1, 201], [2, 2, 202], [1, 3, 203]] });
        expect(r.same).toEqual({ entries: 1, size: [320, 180], pieces: [[1, 6, 206], [1, 7, 207]] });
        expect(r.again).toEqual({ entries: 2, size: [768, 432], pieces: [[1, 1, 201], [2, 2, 202], [1, 3, 203], [2, 4, 204], [1, 5, 205]] });
        expect(r.bigger).toEqual({ entries: 2, size: [768, 432], pieces: [[1, 8, 208], [1, 1, 201], [2, 2, 202], [1, 3, 203]] });
    });

    test('cut: from the key frame before the start; a wide mvhd; errors', async ({ page }) => {
        await build(page, { mvhdV1: true });
        const result = await page.evaluate(async () => {
            const blob = new Blob([window.__file], { type: 'video/mp4' });
            const cut = await Mp4Frag.cut(blob, 0.12, 0.17);
            const bytes = new Uint8Array(await cut.blob.arrayBuffer());
            const moov = Mp4Frag.boxes(bytes, 0, bytes.length).find(b => b.type === 'moov');
            const mvhd = Mp4Frag.child(bytes, moov, 'mvhd');
            const duration = Number(new DataView(bytes.buffer).getBigUint64(mvhd.dataStart + 24));
            const { cat, box, header, zeros, u32, text } = window.__mp4;
            const error = (fn) => { try { fn(); return 'no error'; } catch (e) { return e.message; } };
            const errors = [
                await Mp4Frag.cut(new Blob([header()]), 0, 1).catch(e => e.message),
                await Mp4Frag.join([new Blob([header()])], 'video/mp4').catch(e => e.message),
                error(() => new Mp4Splitter().push(cat(box('moof'), box('free')))),
                error(() => new Mp4Splitter().push(cat(header(), box('moof'), box('free')))),
                error(() => Mp4Frag.box(cat(u32(4), text('free')), 0, 8))
            ];
            // A last box of size 0 runs to the end of the file
            const tail = new Mp4Splitter().push(cat(header(), box('moof'), u32(0), text('mdat'), zeros(9)));
            return {
                start: Math.round(cut.start * 1000),
                length: Math.round(cut.duration * 1000),
                type: cut.blob.type,
                duration,
                errors,
                tail: tail.pieces.length
            };
        });
        expect(result).toEqual({
            start: 100, length: 100, type: 'video/mp4', duration: 100,
            errors: [
                'Not a fragmented MP4 file',
                'Not a fragmented MP4 file',
                'Not a fragmented MP4 file',
                'No media data after a fragment',
                'Not an MP4 file'
            ],
            tail: 1
        });
    });

    test('a file with sound only, without mvex or mvhd', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { u32, cat, box, full, zeros, header, tfdt } = window.__mp4;
            const moov = header({ noMvex: true, noMvhd: true });
            const frag = box('moof', box('traf', full('tfhd', 0, 0x8, u32(2), u32(480)), tfdt(4800, false), full('trun', 0, 0x4, u32(1), u32(0))));
            const soundOnly = cat(moov, frag, box('mdat', zeros(3)));
            // Only track 2: the sound track counts
            const out = new Mp4Splitter().push(soundOnly);
            const joined = Mp4Frag.joinFiles([await Mp4Frag.read(new Blob([soundOnly]))]);
            return { piece: [out.pieces[0].start, out.pieces[0].end, out.pieces[0].key], parts: joined.length };
        });
        // The file start, the index, the moof and its media data
        expect(result).toEqual({ piece: [100, 110, true], parts: 4 });
    });

    test('a scene of a recorded full video is cut from the MP4; the jobs join MP4', async ({ page }) => {
        await build(page);
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const blob = new Blob([window.__file], { type: 'video/mp4' });
            const cut = await app.cutOrRecordScene(blob, 0.12, 0.17, 'A');
            const joined = await MediaJobs.join({ blobs: [blob], type: 'video/mp4' });
            const split = await MediaJobs.split({ id: 'mp4-job', blob, format: 'mp4' });
            await MediaJobs.splitEnd({ id: 'mp4-job' });
            return { start: Math.round(cut.start * 1000), joined: joined.size > 0, pieces: split.pieces.length };
        });
        expect(result).toEqual({ start: 100, joined: true, pieces: 4 });
    });

    test('head: only the first seconds, for a quick thumbnail', async ({ page }) => {
        await build(page);
        const result = await page.evaluate(async () => {
            const blob = new Blob([window.__file], { type: 'video/mp4' });
            const head = await Mp4Frag.head(blob, 0.07); // the 2nd piece reaches 0.07 s
            const read = await Mp4Frag.read(head);
            // A thumbnail takes only the start (here it cannot be shown: no picture in it)
            const taken = [];
            const real = Mp4Frag.head.bind(Mp4Frag);
            Mp4Frag.head = (b, s) => { taken.push(s); return real(b, s); };
            const none = await Utils.thumbnailFromVideoBlob(blob);
            // Not a fragmented MP4: the whole file, as it is
            const other = await Utils.thumbnailFromVideoBlob(new Blob(['x'], { type: 'video/mp4' }));
            Mp4Frag.head = real;
            return { pieces: read.pieces.length, all: (await Mp4Frag.read(blob)).pieces.length, smaller: head.size < blob.size, taken, none, other };
        });
        expect(result).toEqual({ pieces: 2, all: 4, smaller: true, taken: [3, 3], none: null, other: null });
    });

    test('an old MP4 without an index: indexed once in a sidecar cache, reused on reopen', async ({ page }) => {
        await build(page);
        const result = await page.evaluate(async () => {
            const cache = window.sportsDashcamApp.cacheManager;
            const store = (id, data) => cache.storeClip(id, 'cam1', data, { type: 'mp4' });
            await store('old', new Blob([window.__file], { type: 'video/mp4' }));
            await store('broken', new Blob(['xxxxxxxxxxxxxxxxxxxx'], { type: 'video/mp4' }));
            await store('webm', new Blob(['x'], { type: 'video/webm' }));
            await store('mjpeg', [new Blob(['x'])]);
            await store('empty', new Blob([], { type: 'video/mp4' }));
            await store('plain', new Blob([window.__mp4.box('ftyp', window.__mp4.zeros(8)), window.__mp4.box('mdat', window.__mp4.zeros(8))], { type: 'video/mp4' }));
            let firstProgress = 0;
            const opened = (await cache.getPlayableClip('old', () => firstProgress++)).data;
            const cachedIndex = await cache.getIndex('old');
            // Reopening uses the cached sidecar without rescanning
            let secondProgress = 0;
            const again = (await cache.getPlayableClip('old', () => secondProgress++)).data;
            const entries = await Mp4Frag.index(again);
            // Clearing the cache removes the sidecar while keeping the video
            await cache.clearCache();
            const afterClear = await cache.getIndex('old');
            const rebuilt = (await cache.getPlayableClip('old')).data;
            // Already indexed MP4: returned as-is without creating a sidecar
            await store('indexed', opened);
            const already = (await cache.getPlayableClip('indexed')).data;
            const alreadySidecar = await cache.getIndex('indexed');
            // The others: as they are
            const same = async (id) => (await cache.getPlayableClip(id)).data.size === (await cache.getClip(id)).data.size;
            const result = {
                opened: await Mp4Frag.hasIndex(opened),
                pieces: (await Mp4Frag.read(opened)).pieces.length,
                savedOnClip: await Mp4Frag.hasIndex((await cache.getClip('indexed')).data),
                hasSidecar: Boolean(cachedIndex),
                firstProgress: firstProgress > 0,
                secondProgress,
                again: await Mp4Frag.hasIndex(again),
                entryCount: entries.length,
                afterClear: Boolean(afterClear),
                rebuilt: await Mp4Frag.hasIndex(rebuilt),
                alreadySame: already.size === opened.size,
                alreadySidecar: Boolean(alreadySidecar),
                others: await Promise.all(['broken', 'webm', 'mjpeg', 'empty', 'plain'].map(same)),
                missing: await cache.getPlayableClip('nothing')
            };
            // Deleting the clip removes its sidecar too (last: in WebKit the videos above are gone with it)
            await cache.deleteClip('old');
            return { ...result, afterDelete: Boolean(await cache.getIndex('old')) };
        });
        expect(result).toEqual({
            opened: true, pieces: 4, savedOnClip: true, hasSidecar: true,
            firstProgress: true, secondProgress: 0, again: true, entryCount: 4,
            afterClear: false, rebuilt: true, afterDelete: false,
            alreadySame: true, alreadySidecar: false,
            others: [true, true, true, true, true], missing: undefined
        });
    });

    test('the video player shows how far an old MP4 is prepared', async ({ page }) => {
        await build(page);
        const texts = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.cacheManager.storeClip('old_p', 'cam1', new Blob([window.__file], { type: 'video/mp4' }), { type: 'mp4' });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'old', clipId: 'old_p', label: 'A' });
            const seen = [];
            const observer = new MutationObserver(() => {
                const text = document.querySelector('.player-loading-text')?.textContent;
                if (text && !seen.includes(text)) seen.push(text);
            });
            observer.observe(app.playerContent, { subtree: true, childList: true, characterData: true });
            await app.openVideoPlayer(scene);
            observer.disconnect();
            await app.closeVideoPlayer();
            return seen;
        });
        expect(texts.length).toBeGreaterThan(1);
        expect(texts.every(t => /^Preparing the video \d+%$/.test(t))).toBe(true);
        expect(texts[texts.length - 1]).toBe('Preparing the video 100%');
    });

    test('QuickDraw and the Studio show how far an old MP4 is prepared', async ({ page }) => {
        await build(page);
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const cache = app.cacheManager;
            const preparing = document.getElementById('editorPreparing');
            const watch = async (open) => {
                const seen = [];
                const observer = new MutationObserver(() => {
                    if (!preparing.classList.contains('hidden') && !seen.includes(preparing.textContent)) seen.push(preparing.textContent);
                });
                observer.observe(preparing, { subtree: true, childList: true, characterData: true, attributes: true });
                await open();
                observer.disconnect();
                return { seen, hidden: preparing.classList.contains('hidden') };
            };
            const old = () => cache.storeClip('old_e', 'cam1', new Blob([window.__file], { type: 'video/mp4' }), { type: 'mp4' });
            await old();
            const quick = await watch(() => app.editorUI.open({ clipId: 'old_e', filename: 'old' }));
            const tabQuick = app.activeTab;
            await old();
            const studio = await watch(() => app.editorUI.open({ clipId: 'old_e', filename: 'old' }, { tab: 'studio' }));
            const tabStudio = app.activeTab;
            // Not shown: opened in the background
            await old();
            app.switchTab('scenes');
            const hidden = await watch(() => app.editorUI.open({ clipId: 'old_e', filename: 'old' }, { show: false }));
            return { quick, studio, tabQuick, tabStudio, hidden, tab: app.activeTab };
        });
        for (const { seen, hidden } of [result.quick, result.studio]) {
            expect(seen.length).toBeGreaterThan(1);
            expect(seen.every(t => /^Preparing the video \d+%$/.test(t))).toBe(true);
            expect(seen[seen.length - 1]).toBe('Preparing the video 100%');
            expect(hidden).toBe(true);
        }
        expect(result).toMatchObject({ tabQuick: 'editor', tabStudio: 'studio', tab: 'scenes' });
        expect(result.hidden.hidden).toBe(true);
    });

    test('reading the boxes reads little of a big file', async ({ page }) => {
        const read = await page.evaluate(async () => {
            const { box, header, full, u32, tfdt, zeros } = window.__mp4;
            // 20 fragments of 1 MB
            const parts = [header()];
            for (let i = 0; i < 20; i++) {
                parts.push(box('moof', full('mfhd', 0, 0, u32(i + 1)), box('traf', full('tfhd', 0, 0, u32(1)), tfdt(i * 30000, true), full('trun', 0, 0x100, u32(1), u32(30000)))));
                parts.push(box('mdat', zeros(1024 * 1024)));
            }
            const blob = new Blob(parts, { type: 'video/mp4' });
            let bytes = 0;
            const slice = Blob.prototype.slice;
            Blob.prototype.slice = function (...args) {
                const part = slice.apply(this, args);
                const buffer = part.arrayBuffer.bind(part);
                part.arrayBuffer = () => { bytes += part.size; return buffer(); };
                return part;
            };
            const file = await Mp4Frag.read(blob);
            Blob.prototype.slice = slice;
            return { pieces: file.pieces.length, share: bytes / blob.size };
        });
        expect(read.pieces).toBe(20);
        expect(read.share).toBeLessThan(0.1); // was all of it
    });
});
