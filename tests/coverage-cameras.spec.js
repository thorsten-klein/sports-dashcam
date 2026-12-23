const { test, expect } = require('./test-config');

// Camera paths that depend on timing: the MJPEG wait loops, a failed first
// check, a reload that fails, and errors after a disconnect.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(() => {
        window.__logs = [];
        for (const level of ['error', 'warn']) console[level] = (...args) => window.__logs.push(String(args[0]));
    });
}

const addCamera = (page, url) => page.evaluate((u) => {
    const app = window.sportsDashcamApp;
    const camera = app.cameraManager.addCamera('Cam', u);
    app.cameraController.renderCamera(camera);
    return camera.id;
}, url);
const status = (page, id) => page.locator(`#stream-status-${id}`);
const STREAM = 'http://localhost:8900/stream';

test.describe('Cameras: timing paths', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    test('first check fails: the MJPEG probe finds the stream', async ({ page }) => {
        // Only the first request (the format check) fails
        await page.evaluate(() => {
            const real = window.fetch;
            let first = true;
            window.fetch = (...args) => {
                if (first) {
                    first = false;
                    return Promise.reject(new Error('first check fails'));
                }
                return real(...args);
            };
        });
        const id = await addCamera(page, STREAM);
        // The format is unknown: video first, then MJPEG with the probe
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 15000 });
    });

    // The first request (format check) fails; all later ones never answer.
    // Then only the wait loop (picture width) can find the MJPEG stream.
    const onlyTheLoop = (page) => page.evaluate(() => {
        let first = true;
        window.fetch = () => {
            if (first) {
                first = false;
                return Promise.reject(new Error('first check fails'));
            }
            return new Promise(() => {});
        };
    });
    const pictureShown = (page, id) => page.waitForFunction((cid) => {
        const el = document.getElementById(`video-${cid}`);
        return el && el.tagName === 'IMG';
    }, id, { timeout: 15000 });

    // Like browsers without a "load" event for MJPEG: the picture's onload is never set
    const noLoadEvent = (page) => page.evaluate(() => {
        Object.defineProperty(HTMLImageElement.prototype, 'onload', { configurable: true, get: () => null, set() {} });
    });

    test('MJPEG picture fails before it is ready: the stream is tried as a video', async ({ page }) => {
        const id = await addCamera(page, STREAM);
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
        const result = await page.evaluate((i) => {
            const app = window.sportsDashcamApp;
            const img = document.getElementById(`video-${i}`);
            const fail = () => { img.onerror(); return document.getElementById(`video-${i}`).tagName; };
            app.cameraConnections.set(i, false);
            const disconnected = fail(); // nothing: not connected
            app.cameraConnections.set(i, true);
            const ready = fail(); // nothing: already ready
            app.cameraReady.set(i, false);
            const notReady = fail(); // a video now
            return { disconnected, ready, notReady };
        }, id);
        expect(result).toEqual({ disconnected: 'IMG', ready: 'IMG', notReady: 'VIDEO' });
    });

    test('MJPEG wait loop: the picture width marks the camera ready', async ({ page, browserName }) => {
        test.skip(browserName === 'webkit', 'WebKit has no MJPEG picture width');
        await noLoadEvent(page);
        await onlyTheLoop(page);
        const id = await addCamera(page, STREAM);
        await pictureShown(page, id);
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
    });

    test('MJPEG wait loop stops when disconnected', async ({ page }) => {
        // The video request fails at once (so MJPEG is tried); the picture never comes
        await page.route('http://cam.test/never', route => {
            if (route.request().resourceType() !== 'image') route.abort(); // WebKit does not call it 'media'
        });
        await onlyTheLoop(page);
        const id = await addCamera(page, 'http://cam.test/never');
        await pictureShown(page, id);
        await page.evaluate((cid) => window.sportsDashcamApp.cameraConnections.set(cid, false), id);
        await page.waitForTimeout(300);
        expect(await page.evaluate((cid) => window.sportsDashcamApp.cameraReady.get(cid), id)).toBe(false);
    });

    test('reconnect: the wait loop marks the camera ready when the probe hangs', async ({ page, browserName }) => {
        // Only Chromium reports a picture width for MJPEG streams; coverage is measured there
        test.skip(browserName !== 'chromium', 'Firefox and WebKit have no MJPEG picture width');
        const id = await addCamera(page, STREAM);
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
        await noLoadEvent(page);
        await page.evaluate((cid) => {
            const app = window.sportsDashcamApp;
            window.fetch = () => new Promise(() => {}); // the probe hangs
            app.cameraController.disconnectCamera(cid);
            app.cameraController.reconnectCamera(cid);
        }, id);
        await expect.poll(() => page.evaluate((cid) => window.sportsDashcamApp.cameraReady.get(cid), id), { timeout: 10000 }).toBe(true);
    });

    test('render error after the card was added: the card is removed again', async ({ page }) => {
        const left = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const grid = app.cameraGrid;
            const insert = grid.insertBefore.bind(grid);
            grid.insertBefore = (card, ref) => {
                insert(card, ref);
                throw new Error('after insert');
            };
            const camera = app.cameraManager.addCamera('P', 'http://example.invalid/p');
            app.cameraController.renderCamera(camera);
            grid.insertBefore = insert;
            return Boolean(document.getElementById(`camera-${camera.id}`));
        });
        expect(left).toBe(false);
        expect(await page.evaluate(() => window.__logs)).toEqual(expect.arrayContaining([expect.stringContaining('Error rendering camera')]));
    });

    test('a video error after disconnect is ignored', async ({ page }) => {
        const mp4 = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/camera.mp4'));
        await page.route('http://cam.test/v', route => route.fulfill({ body: mp4, contentType: 'video/mp4' }));
        const id = await addCamera(page, 'http://cam.test/v');
        await expect(status(page, id)).toHaveText('Connected', { timeout: 10000 });
        await page.evaluate((cid) => {
            const app = window.sportsDashcamApp;
            app.cameraConnections.set(cid, false);
            document.getElementById(`video-${cid}`).dispatchEvent(new Event('error'));
        }, id);
        await expect(status(page, id)).toHaveText('Connected');
    });

    test('reconnect: the wait loop stops when disconnected, and when already ready', async ({ page }) => {
        const id = await addCamera(page, STREAM);
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
        await page.evaluate(async (cid) => {
            const app = window.sportsDashcamApp;
            const real = window.fetch;
            window.fetch = () => new Promise(() => {}); // the probe hangs
            app.cameraController.disconnectCamera(cid);
            app.cameraController.reconnectCamera(cid);
            await new Promise(r => setTimeout(r, 150));
            app.cameraConnections.set(cid, false); // loop: disconnected
            await new Promise(r => setTimeout(r, 150));
            app.cameraConnections.set(cid, true);
            app.cameraController.disconnectCamera(cid);
            app.cameraController.reconnectCamera(cid);
            app.cameraReady.set(cid, true); // loop: already ready
            await new Promise(r => setTimeout(r, 150));
            window.fetch = real;
        }, id);
    });

    test('reconnect: the wait loop stops when already ready (called directly, no timing)', async ({ page }) => {
        const id = await addCamera(page, STREAM);
        await expect(status(page, id)).toHaveText('Connected (MJPEG)', { timeout: 10000 });
        const result = await page.evaluate((cid) => {
            const app = window.sportsDashcamApp;
            const { fetch, setInterval, clearInterval } = window;
            const loops = [];
            const stopped = [];
            window.fetch = () => new Promise(() => {}); // the probe hangs
            window.setInterval = (fn, ms) => {
                const timer = setInterval(fn, ms);
                if (String(fn).includes('naturalWidth')) loops.push({ fn, timer });
                return timer;
            };
            window.clearInterval = (timer) => {
                stopped.push(timer);
                clearInterval(timer);
            };
            app.cameraController.disconnectCamera(cid);
            app.cameraController.reconnectCamera(cid);
            app.cameraReady.set(cid, true);
            loops[0].fn();
            Object.assign(window, { fetch, setInterval, clearInterval });
            return { loops: loops.length, stopped: stopped.includes(loops[0].timer) };
        }, id);
        expect(result).toEqual({ loops: 1, stopped: true });
    });
});
