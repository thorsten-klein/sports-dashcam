const { test, expect } = require('./test-config');

// The recording goes on when the browser pauses the video (Android: not
// visible) or the MediaRecorder breaks.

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

    test('a paused video plays again while recording', { tag: '@records' }, async ({ page }) => {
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

    test('a recorder that stops by itself (after an error) is made new', { tag: '@records' }, async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            // With its own stream, like a phone camera
            const rec = new VideoRecorder(window.__video, 'error', app.settings, app.cacheManager, window.__video.srcObject);
            window.__rec = rec;
            await rec.start();
            await new Promise(r => setTimeout(r, 500));
            window.__old = rec.mediaRecorder;
            rec.mediaRecorder.onerror({ error: new Error('encoder lost') });
            // The browser stops the recorder after an error
            rec.mediaRecorder.stop();
        });
        // A new recorder runs; pieces of both are stored
        await expect.poll(() => page.evaluate(() => {
            const r = window.__rec.mediaRecorder;
            return Boolean(r && r !== window.__old && r.state === 'recording');
        }), { timeout: 5000 }).toBe(true);
        await page.waitForTimeout(1500);
        const streams = await page.evaluate(async () => {
            window.__rec.stop();
            await window.__rec.stopped;
            await window.__rec.written;
            const pieces = await window.sportsDashcamApp.cacheManager.getRecordingChunks('error', 0, Date.now());
            return new Set(pieces.map(p => p.stream)).size;
        });
        expect(streams).toBe(2);
        expect(await page.evaluate(() => window.__logs)).toContain('MediaRecorder error:');
        expect(await page.evaluate(() => window.__logs)).toContain('MediaRecorder stopped working; starting a new one');
    });

    test('the capture of the video is kept for a new recorder while it is live', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const rec = new VideoRecorder(window.__video, 'cap', app.settings, app.cacheManager);
            const first = rec._capture();
            const same = rec._capture() === first;
            first.getTracks().forEach(t => t.stop());
            const fresh = rec._capture() !== first;
            return { same, fresh };
        });
        expect(result).toEqual({ same: true, fresh: true });
    });

    test('a recorder that cannot start is made new; not after stop', { tag: '@records' }, async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const start = MediaRecorder.prototype.start;
            MediaRecorder.prototype.start = function () {
                MediaRecorder.prototype.start = start; // only once
                throw new Error('cannot start');
            };
            const rec = new VideoRecorder(window.__video, 'restart', app.settings, app.cacheManager);
            window.__rec = rec;
            await rec.start();
        });
        expect(await page.evaluate(() => window.__rec.mediaRecorder)).toBe(null);
        await expect.poll(() => page.evaluate(() => window.__rec.mediaRecorder?.state), { timeout: 5000 }).toBe('recording');

        // The stop of an old recorder is ignored
        await page.evaluate(() => {
            window.__old = window.__rec.mediaRecorder;
            window.__rec.mediaRecorder = null;
            window.__old.onstop();
            window.__rec.mediaRecorder = window.__old;
        });
        expect(await page.evaluate(() => window.__rec.mediaRecorder === window.__old)).toBe(true);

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
