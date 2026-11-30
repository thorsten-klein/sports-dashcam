const { test, expect } = require('./test-config');

// Video player: a tap or click anywhere on the video plays or pauses it.
// The browser's own control bar at the bottom works as before.

test.describe('Player: tap on the video', () => {
    test.use({ hasTouch: true });

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
            const x = c.getContext('2d');
            let n = 0;
            const timer = setInterval(() => { x.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; x.fillRect(0, 0, 320, 180); }, 33);
            const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
            const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data);
            rec.start();
            await new Promise(r => setTimeout(r, 3000));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            clearInterval(timer);
            const data = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
            await app.cacheManager.storeClip('clip_tap', 'cam1', data, { type: 'video' });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Tap', clipId: 'clip_tap', label: 'A', duration: 3 });
            await app.openVideoPlayer(tag);
        });
        await expect.poll(() => page.evaluate(() => document.getElementById('videoPlayer').paused)).toBe(false);
    });

    const paused = (page) => page.evaluate(() => document.getElementById('videoPlayer').paused);
    const point = async (page, y) => {
        const box = await page.locator('#videoPlayer').boundingBox();
        return { x: box.width / 2, y: y === 'bar' ? box.height - 10 : box.height * 0.3 };
    };

    test('a click pauses, another plays: only once each', async ({ page }) => {
        await page.locator('#videoPlayer').click({ position: await point(page) });
        await expect.poll(() => paused(page)).toBe(true);
        await page.waitForTimeout(200);
        expect(await paused(page)).toBe(true); // not toggled back by the browser
        await page.locator('#videoPlayer').click({ position: await point(page) });
        await expect.poll(() => paused(page)).toBe(false);
    });

    test('a tap closes the browser\'s own ⋮ menu: its controls are built again', async ({ page, browserName }) => {
        // The ⋮ menu is Chrome's; Firefox's video controls have none
        test.skip(browserName === 'firefox', 'only Chrome has the ⋮ menu');
        // The menu itself cannot be opened from a test: watch the controls being rebuilt
        await page.evaluate(() => {
            window.__controls = [];
            const video = document.getElementById('videoPlayer');
            const real = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'controls');
            Object.defineProperty(video, 'controls', {
                configurable: true,
                get() { return real.get.call(this); },
                set(value) { window.__controls.push(value); real.set.call(this, value); }
            });
        });
        await page.locator('#videoPlayer').tap({ position: await point(page) });
        await expect.poll(() => paused(page)).toBe(true);
        await expect.poll(() => page.evaluate(() => window.__controls)).toEqual([false, true]);
        expect(await page.evaluate(() => document.getElementById('videoPlayer').controls)).toBe(true);
    });

    test('a tap (touch) pauses and plays', async ({ page }) => {
        await page.evaluate(() => {
            window.__ev = [];
            const v = document.getElementById('videoPlayer');
            const t0 = performance.now();
            for (const n of ['play', 'pause', 'click', 'pointerup', 'touchend', 'dblclick']) v.addEventListener(n, (e) => window.__ev.push(`${Math.round(performance.now() - t0)} ${n} ${e.defaultPrevented || ''}`));
        });
        page.on('console', m => { if (m.text().startsWith('EV')) console.log(m.text()); });
        await page.locator('#videoPlayer').tap({ position: await point(page) });
        await expect.poll(() => paused(page)).toBe(true);
        await page.waitForTimeout(200);
        expect(await paused(page)).toBe(true);
        await page.locator('#videoPlayer').tap({ position: await point(page) });
        await page.waitForTimeout(500);
        console.log((await page.evaluate(() => window.__ev)).join('\n'));
        await expect.poll(() => paused(page)).toBe(false);
    });

    // Pointer down and up on the video (`y` from the top, or from the bottom if < 0); `move`: px between them
    const press = (page, { y = 20, move = 0 } = {}) => page.evaluate(async ({ y, move }) => {
        const video = document.getElementById('videoPlayer');
        const box = video.getBoundingClientRect();
        const at = (dy) => ({ bubbles: true, clientX: box.x + 20, clientY: (y < 0 ? box.bottom + y : box.y + y) + dy, pointerType: 'touch' });
        video.dispatchEvent(new PointerEvent('pointerdown', at(0)));
        video.dispatchEvent(new PointerEvent('pointerup', at(move)));
        await new Promise(r => setTimeout(r, 30));
        return video.paused;
    }, { y, move });

    test('the control bar at the bottom, a swipe, or an up without down: nothing', async ({ page }) => {
        expect(await press(page, { y: -10 })).toBe(false); // the control bar
        expect(await press(page, { move: 40 })).toBe(false); // scrolling
        const alone = await page.evaluate(async () => {
            const video = document.getElementById('videoPlayer');
            video.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }));
            await new Promise(r => setTimeout(r, 30));
            return video.paused;
        });
        expect(alone).toBe(false);
    });

    test('the browser toggled already: no second toggle; a failed play is ignored', async ({ page }) => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        // The browser pauses by itself right after the tap: we leave it so
        const leftAlone = await page.evaluate(async () => {
            const video = document.getElementById('videoPlayer');
            const box = video.getBoundingClientRect();
            const at = { bubbles: true, clientX: box.x + 20, clientY: box.y + 20, pointerType: 'mouse' };
            video.dispatchEvent(new PointerEvent('pointerdown', at));
            video.dispatchEvent(new PointerEvent('pointerup', at));
            video.pause();
            await new Promise(r => setTimeout(r, 30));
            return video.paused;
        });
        expect(leftAlone).toBe(true);
        // Our play fails: nothing breaks
        await page.evaluate(() => { document.getElementById('videoPlayer').play = () => Promise.reject(new Error('not allowed')); });
        expect(await press(page)).toBe(true);
        expect(errors).toEqual([]);
    });
});
