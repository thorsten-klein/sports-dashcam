const { test, expect } = require('./test-config');

// The recording goes on when the browser pauses the video (Android: not
// visible) or the MediaRecorder breaks. Before, it stopped after a few
// seconds, and a tag clip showed one frame.

test.describe('Recorder keeps recording', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => {
            window.__logs = [];
            console.warn = (...args) => window.__logs.push(String(args[0]));
            // A playing video of a moving canvas
            const canvas = document.createElement('canvas');
            canvas.width = 64; canvas.height = 36;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => { ctx.fillStyle = `hsl(${n++ * 20}, 80%, 50%)`; ctx.fillRect(0, 0, 64, 36); }, 30);
            const video = document.createElement('video');
            video.muted = true;
            video.srcObject = canvas.captureStream(30);
            document.body.appendChild(video);
            window.__video = video;
            return video.play();
        });
    });

    const wait = (page, ms) => page.evaluate((t) => new Promise(r => setTimeout(r, t)), ms);

    test('a paused video plays again while recording', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            window.__rec = new VideoRecorder(window.__video, 'keep', app.settings, app.cacheManager);
            await window.__rec.start();
            window.__video.pause();
        });
        await expect.poll(() => page.evaluate(() => window.__video.paused)).toBe(false);

        // Restarting adds no second listener; a failed play is ignored
        await page.evaluate(() => {
            window.__rec._keepPlaying();
            window.__plays = 0;
            window.__video.play = () => { window.__plays++; return Promise.reject(new Error('no')); };
            window.__video.pause();
        });
        await wait(page, 50);
        expect(await page.evaluate(() => window.__plays)).toBe(1);

        // After stop: a pause stays
        await page.evaluate(() => {
            window.__rec.stop();
            window.__plays = 0;
            window.__video.dispatchEvent(new Event('pause'));
        });
        await wait(page, 50);
        expect(await page.evaluate(() => window.__plays)).toBe(0);
    });

    test('after a recorder error the next piece starts', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const rec = new VideoRecorder(window.__video, 'error', app.settings, app.cacheManager);
            rec.segmentDuration = 400;
            window.__rec = rec;
            await rec.start();
            rec.mediaRecorder.onerror({ error: new Error('encoder lost') });
            // The browser stops the recorder after an error
            rec.mediaRecorder.stop();
        });
        // A new piece runs with the same recorder; pieces keep coming
        await expect.poll(() => page.evaluate(() => window.__rec.mediaRecorder.state)).toBe('recording');
        await expect.poll(() => page.evaluate(() => window.__rec.segments.length), { timeout: 5000 }).toBeGreaterThan(2);
        await page.evaluate(() => window.__rec.stop());
        expect(await page.evaluate(() => window.__logs)).toContain('MediaRecorder error:');
    });

    test('a recorder that cannot start or stays stopped is made new', async ({ page }) => {
        // Start fails: a new recorder after 1 s
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const rec = new VideoRecorder(window.__video, 'restart', app.settings, app.cacheManager);
            rec.segmentDuration = 300;
            window.__rec = rec;
            await rec.start();
            window.__old = rec.mediaRecorder;
            clearTimeout(rec.segmentTimer);
            window.__old.stop();
            await new Promise(r => setTimeout(r, 50));
            clearTimeout(rec.segmentTimer);
            window.__old.start = () => { throw new Error('cannot start'); };
            rec._startSegmentRecording();
        });
        expect(await page.evaluate(() => window.__rec.mediaRecorder)).toBe(null);
        await expect.poll(() => page.evaluate(() => {
            const r = window.__rec.mediaRecorder;
            return Boolean(r && r !== window.__old && r.state === 'recording');
        })).toBe(true);
        // The old recorder's stop is ignored
        await page.evaluate(() => window.__old.onstop());
        expect(await page.evaluate(() => window.__logs)).toContain('MediaRecorder stopped working; starting a new one');

        // The recorder is inactive when its piece should end: made new too
        await page.evaluate(() => {
            const rec = window.__rec;
            clearTimeout(rec.segmentTimer);
            rec.mediaRecorder.onstop = null;
            rec.mediaRecorder.stop();
            window.__inactive = { state: 'inactive', start() {} };
            rec.mediaRecorder = window.__inactive;
            rec._startSegmentRecording();
        });
        await expect.poll(() => page.evaluate(() => {
            const r = window.__rec.mediaRecorder;
            return Boolean(r && r !== window.__inactive && r.state === 'recording');
        }), { timeout: 5000 }).toBe(true);

        // Stopped while waiting for the new recorder: none is made
        await page.evaluate(() => {
            const rec = window.__rec;
            rec.stop();
            rec.isRecording = true;
            rec._restart();
            rec.isRecording = false;
        });
        await wait(page, 1200);
        expect(await page.evaluate(() => window.__rec.mediaRecorder)).toBe(null);
    });
});
