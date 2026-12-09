const { test, expect } = require('./test-config');

// A long recording must never be read into memory all at once.
//
// The bug: the browser crashed during a long recording (every 15 minutes a
// part is saved). The full video was made by reading all its pieces into
// one big buffer, and the joined file was a second copy: twice the size of
// the recording in memory. A tablet runs out of memory and the page dies.
// The part stays "in progress", so at the next start the page makes it
// again from its pieces - and dies again, after a few seconds, each time.
//
// Now the pieces are read in small windows and the new file refers to the
// stored data (Blob slices) instead of copying it.

const MB = 1024 * 1024;
const SECONDS = 24;          // length of the fake recording
const FRAME_BYTES = 32000;   // one frame: 30 frames a second, about 1 MB a second
const MAX_READ = 2 * MB;     // the most that may be read at once

// Watch how many bytes are read from a Blob at once. Jobs run on the page
// (no workers), so this sees the joining too.
async function watchReads(page) {
    await page.addInitScript(() => {
        window.Worker = undefined;
        window.__maxRead = 0;
        window.__readTotal = 0;
        const original = Blob.prototype.arrayBuffer;
        Blob.prototype.arrayBuffer = function () {
            window.__maxRead = Math.max(window.__maxRead, this.size);
            window.__readTotal += this.size;
            return original.call(this);
        };
        // The fake frames cannot be decoded: no thumbnail (before the app starts)
        document.addEventListener('DOMContentLoaded', () => {
            Utils.thumbnailFromVideoBlob = async () => null;
        });
    });
}

// A recording of `seconds` made by StreamMux, like the phone's (H.264: MP4, VP8: WebM).
// Each frame is FRAME_BYTES; a key frame every second. Stored as recording pieces.
async function storeRecording(page, { codec, cameraId, start, seconds }) {
    return page.evaluate(async ({ codec, cameraId, start, seconds, frameBytes }) => {
        const pieces = [];
        const mux = new StreamMux(codec, { width: 64, height: 36 }, false, (out) => pieces.push(out));
        const nal = (type, length) => {
            const unit = new Uint8Array(length + 4).fill(0x55);
            unit.set([0, 0, 1, type], 0);
            return unit;
        };
        const sps = new Uint8Array([0, 0, 1, 0x67, 0x42, 0x00, 0x1e, 0x55]);
        const pps = new Uint8Array([0, 0, 1, 0x68, 0x55]);
        for (let i = 0; i < seconds * 30; i++) {
            const key = i % 30 === 0;
            const data = codec === 'H264'
                ? StreamMux.cat(key ? [sps, pps, nal(0x65, frameBytes)] : [nal(0x41, frameBytes)])
                : new Uint8Array(frameBytes).fill(i & 0xFF);
            mux.addVideo({ data, timestamp: i * 3000, key, arrival: i * 33, wall: start + i * 33 });
        }
        mux.finish();
        const cache = window.sportsDashcamApp.cacheManager;
        let header = null;
        let bytes = 0;
        for (const { header: h, mimeType, piece } of pieces) {
            if (h) header = new Blob([h], { type: mimeType });
            bytes += piece.data.length;
            await cache.storeRecordingChunk(cameraId, new Blob([piece.data], { type: mimeType }), Math.round(start + piece.start), 'video-piece', {
                stream: `${cameraId}_take`, t0: start, mimeType,
                key: piece.key,
                end: Math.round(start + piece.end),
                header: piece.key ? header : undefined
            });
        }
        return bytes;
    }, { codec, cameraId, start, seconds, frameBytes: FRAME_BYTES });
}

for (const codec of ['VP8', 'H264']) {
    test(`${codec}: a long interrupted recording is recovered at the next start without reading it at once`, async ({ page, browserName }) => {
        test.slow();
        await watchReads(page);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);

        // The page died while recording: pieces in the cache, the full video "in progress"
        const cameraId = 'cam_long';
        const start = Date.now() - 60000;
        const bytes = await storeRecording(page, { codec, cameraId, start, seconds: SECONDS });
        expect(bytes).toBeGreaterThan(SECONDS * 0.9 * MB);
        await page.evaluate(({ cameraId, start }) => {
            window.sportsDashcamApp.fullVideoManager.addInProgressRecording(cameraId, 'Long', start);
        }, { cameraId, start });

        // Open the page again: it makes the full video from the pieces
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const id = `fullvideo_${cameraId}_${start}`;
        await expect.poll(() => page.evaluate((i) => {
            const video = window.sportsDashcamApp.fullVideoManager.getAllFullVideos().find(v => v.id === i);
            return video && video.type;
        }, id), { timeout: 30000 }).toBe('full-video');

        const result = await page.evaluate(async (i) => {
            const clip = await window.sportsDashcamApp.cacheManager.getClip(i);
            return { maxRead: window.__maxRead, size: clip.data.size, type: clip.data.type };
        }, id);
        // Before the fix: the whole recording in one read (about 24 MB)
        expect(result.maxRead).toBeLessThanOrEqual(MAX_READ);
        expect(result.size).toBeGreaterThan(bytes);
        expect(result.type).toContain(codec === 'H264' ? 'mp4' : 'webm');

        // The video is whole: it plays to the end of the recording
        if (browserName === 'chromium') {
            const seconds = await page.evaluate(async (i) => {
                const clip = await window.sportsDashcamApp.cacheManager.getClip(i);
                return Utils.videoDuration(clip.data);
            }, id);
            expect(seconds).toBeGreaterThan(SECONDS - 1.5);
        }
    });
}
