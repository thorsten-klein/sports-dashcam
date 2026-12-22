const { test, expect } = require('./test-config');

// Studio export (js/analysis-export.js): every way to make the files.
// Some video tools are replaced by small fakes, so each path can be reached.

test.describe('Studio export', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        // Helpers: a short WebM, an MJPEG clip, ranges of scenes
        await page.evaluate(() => {
            window.__webm = async (ms = 1200) => {
                const c = document.createElement('canvas');
                c.width = 160;
                c.height = 90;
                const x = c.getContext('2d');
                let n = 0;
                const t = setInterval(() => { x.fillStyle = `hsl(${n++ * 9},80%,50%)`; x.fillRect(0, 0, 160, 90); }, 33);
                const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
                const chunks = [];
                rec.ondataavailable = e => chunks.push(e.data);
                rec.start(200);
                await new Promise(r => setTimeout(r, ms));
                await new Promise(r => { rec.onstop = r; rec.stop(); });
                clearInterval(t);
                return { data: await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm'), metadata: {} };
            };
            window.__mjpeg = async () => {
                const c = document.createElement('canvas');
                c.width = 64;
                c.height = 36;
                const x = c.getContext('2d');
                const list = [];
                for (let i = 0; i < 10; i++) {
                    x.fillStyle = `hsl(${i * 30}, 80%, 50%)`;
                    x.fillRect(0, 0, 64, 36);
                    list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
                }
                return { data: list, metadata: { duration: 1 } };
            };
            const scene = { type: { name: 'Goal' }, event: { note: '' } };
            window.__ranges = (...pairs) => pairs.map(([from, to]) => ({ from, to, scenes: [scene] }));
        });
    });

    test('no options: the defaults; nothing to export: an error', { tag: '@records' }, async ({ page }) => {
        const r = await page.evaluate(async () => {
            const clip = await window.__webm();
            const job = { name: 'all', title: 'T', ranges: window.__ranges([0.1, 0.4]) };
            const fast = await AnalysisExport.run(clip, [job], 'fast');
            const recorded = await AnalysisExport.run(clip, [job], 'recorded');
            const pack = await AnalysisExport.run(clip, [job], 'package');
            let error = null;
            try {
                await AnalysisExport.run(clip, [{ name: 'x', ranges: [] }], 'fast');
            } catch (e) {
                error = e.message;
            }
            return [fast.extension, recorded.extension, pack.extension, error];
        });
        expect(r).toEqual(['webm', 'webm', 'zip', 'No scene matches the filter']);
    });

    test('fragmented MP4: cut and joined; cancelled: nothing', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const blob = new Blob(['mp4'], { type: 'video/mp4' });
            Mp4Frag.cut = async () => ({ blob: new Blob(['part'], { type: 'video/mp4' }) });
            Mp4Frag.join = async (parts) => new Blob(parts, { type: 'video/mp4' });
            const ranges = window.__ranges([0, 1], [3, 4]);
            const done = await AnalysisExport.run({ data: blob, metadata: {} }, [{ name: 'a', ranges }], 'fast');
            let calls = 0;
            const cancelled = await AnalysisExport.run({ data: blob, metadata: {} }, [{ name: 'a', ranges }], 'fast', { cancelled: () => ++calls > 1 });
            // One scene of a fragmented MP4 in a package
            const pack = await AnalysisExport.cutOne(blob, 'video/mp4', 0, 1);
            return [done.extension, done.blob.size, cancelled, pack.blob.size];
        });
        expect(r).toEqual(['mp4', 8, null, 4]);
    });

    test('a normal MP4: recorded (no sound device: muted); one scene: cut or recorded', { tag: '@records' }, async ({ page }) => {
        test.setTimeout(60000);
        const r = await page.evaluate(async () => {
            const data = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            const clip = { data, metadata: {} };
            const audio = SceneRecorder.audioContext;
            SceneRecorder.audioContext = async () => null;
            const job = { name: 'a', ranges: window.__ranges([0.2, 0.6]) };
            const recorded = await AnalysisExport.run(clip, [job], 'fast');
            SceneRecorder.audioContext = audio;
            const withSound = await AnalysisExport.run(clip, [job], 'recorded');
            // One scene: Mp4Cut; it fails: recorded by the SceneRecorder
            const cut = await AnalysisExport.cutOne(data, 'video/mp4', 0.2, 0.6);
            Mp4Cut.cut = async () => { throw new Error('no'); };
            SceneRecorder.record = async () => ({ blob: new Blob(['r'], { type: 'video/webm' }) });
            const fallback = await AnalysisExport.cutOne(data, 'video/mp4', 0.2, 0.6);
            return [recorded.extension, withSound.extension, cut.blob.size > 0, fallback.blob.size];
        });
        expect(r).toEqual(['webm', 'webm', true, 1]);
    });

    test('recording: cancelled before and while playing; the WebM fix fails: the raw recording', { tag: '@records' }, async ({ page }) => {
        test.setTimeout(60000);
        const r = await page.evaluate(async () => {
            const clip = await window.__mjpeg();
            const ranges = window.__ranges([0, 0.3], [0.5, 0.8]);
            const before = await AnalysisExport.record(clip, ranges, () => {}, () => true, () => {});
            let frames = 0;
            const during = await AnalysisExport.record(clip, ranges, () => {}, () => frames > 3, () => { frames++; });
            const join = WebmJoin.join;
            WebmJoin.join = () => Promise.reject(new Error('bad'));
            const raw = await AnalysisExport.record(clip, ranges, () => {}, () => false, () => {});
            WebmJoin.join = join;
            // A package of an MJPEG video: each scene recorded; cancelled while recording
            const pack = await AnalysisExport.run(clip, [{ name: 'p', title: 'P', ranges }], 'package');
            let n = 0;
            const stopped = await AnalysisExport.run(clip, [{ name: 'p', title: 'P', ranges }], 'package', { cancelled: () => ++n > 1 });
            return [before, during, raw.blob.size > 0, pack.extension, stopped];
        });
        expect(r).toEqual([null, null, true, 'zip', null]);
    });
});
