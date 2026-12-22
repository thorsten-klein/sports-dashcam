const { test, expect } = require('./test-config');

// Rare paths of the Developer tools, Clear Data and the editor: browser
// APIs that fail or are missing, made to happen with fakes.

test.describe('Rare paths: developer tools, storage, editor', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    test('error log: numbers, and objects that cannot be written as JSON', async ({ page }) => {
        const out = await page.evaluate(() => {
            const loop = {};
            loop.self = loop; // JSON.stringify fails on this
            const before = DevLog.lines.length;
            DevLog.install(); // a second time: no second hook
            console.warn('once');
            return [DevLog.describe(42), DevLog.describe(loop), DevLog.describe({ a: 1 }), DevLog.lines.length - before];
        });
        expect(out).toEqual(['42', '[object Object]', '{"a":1}', 1]);
    });

    test('measure mode: a frame shown late is a gap (frames fed by hand)', async ({ page }) => {
        const events = await page.evaluate(() => {
            let next;
            const video = { requestVideoFrameCallback: (fn) => { next = fn; } };
            const stats = new LiveStats(video, () => null, document.body);
            stats.start();
            const meta = { width: 160, height: 90 };
            next(1000, meta);
            next(1050, meta); // in time
            next(1500, meta); // 450 ms later: a gap
            stats.stop();
            next(2000, meta); // stopped: not counted
            return stats.events.filter(e => e.includes('GAP'));
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatch(/GAP 450 ms$/);
    });

    test('measure mode: long tasks, no PerformanceObserver, no WebGL, failing pressure, dropped frames', async ({ page }) => {
        const out = await page.evaluate(() => {
            const result = {};
            const RealObserver = window.PerformanceObserver;
            const realContext = HTMLCanvasElement.prototype.getContext;
            try {
                // A long task comes in
                let report;
                window.PerformanceObserver = class { constructor(fn) { report = fn; } observe() {} disconnect() {} };
                const stats = new LiveStats(null, () => null, document.body);
                stats.start();
                report({ getEntries: () => [{ duration: 120 }, { duration: 10 }] });
                result.longTasks = stats.events.filter(e => e.includes('LONG TASK')).length;
                stats.stop();

                // No observer in this browser: the timer still tells
                window.PerformanceObserver = class { constructor() { throw new Error('none'); } };
                const plain = new LiveStats(null, () => null, document.body);
                plain.start();
                result.observer = plain.observer;
                plain.stop();

                // WebGL breaks
                HTMLCanvasElement.prototype.getContext = () => { throw new Error('no gl'); };
                result.gpu = LiveStats.gpuName();

                // The pressure API throws
                const hadPressure = 'PressureObserver' in window;
                const RealPressure = window.PressureObserver;
                window.PressureObserver = class { constructor() { throw new Error('blocked'); } };
                const pressure = new LiveStats(null, () => null, document.body);
                pressure.watchPressure();
                result.pressureObserver = pressure.pressureObserver;
                if (hadPressure) window.PressureObserver = RealPressure;
                else delete window.PressureObserver;

                // The player drops frames
                let dropped = 2;
                const video = { getVideoPlaybackQuality: () => ({ droppedVideoFrames: dropped }) };
                const player = new LiveStats(video, () => null, document.body);
                player.t0 = performance.now();
                player.readDevice();
                dropped = 7;
                player.readDevice();
                result.dropped = player.device.dropped;
                result.droppedLog = player.events.some(e => e.endsWith('PLAYER DROPPED +5'));
            } finally {
                window.PerformanceObserver = RealObserver;
                HTMLCanvasElement.prototype.getContext = realContext;
            }
            return result;
        });
        expect(out).toEqual({ longTasks: 1, observer: null, gpu: '', pressureObserver: null, dropped: 5, droppedLog: true });
    });

    test('storage: a failing read shows "?"; a cursor error rejects', async ({ page }) => {
        const out = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const cache = app.cacheManager;
            // A cursor that fails
            const realDb = cache.db;
            const request = {};
            cache.db = { transaction: () => ({ objectStore: () => ({ openCursor: () => request }) }) };
            const asked = cache.storageStats().then(() => 'ok', (e) => e.message);
            request.error = new Error('cursor broke');
            request.onerror();
            const cursor = await asked;
            cache.db = realDb;

            // Settings → Project: the sizes cannot be read
            const real = cache.storageStats;
            cache.storageStats = () => Promise.reject(new Error('no'));
            await app.settingsController.renderStorage();
            cache.storageStats = real;
            return { cursor, shown: document.getElementById('storageClips').textContent };
        });
        expect(out).toEqual({ cursor: 'cursor broke', shown: '?' });
    });

    test('Copy log without a clipboard: the log is selected to copy by hand', async ({ page }) => {
        await page.evaluate(() => console.warn('select me'));
        await page.locator('#settingsBtn').click();
        await page.locator('#showDeveloperSettings').click();
        await expect(page.locator('#devLogList')).toContainText('select me');
        const selected = await page.evaluate(async () => {
            Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true });
            const settings = window.sportsDashcamApp.settingsController;
            settings.renderLog();
            await settings.copyLog();
            return getSelection().toString();
        });
        expect(selected).toContain('select me');
        await expect(page.locator('#toast')).toContainText('Selected');
    });

    test('video drag preview: one seek at a time, then the newest place', async ({ page }) => {
        const out = await page.evaluate(() => {
            const handlers = [];
            const video = {
                seeking: false, paused: true, currentTime: 0,
                addEventListener: (name, fn) => handlers.push(fn)
            };
            const player = Object.create(VideoEditorPlayer.prototype);
            player.video = video;
            player.blob = new Blob([], { type: 'video/webm' });
            const speeds = [player.speed]; // no rate yet: 1
            video.playbackRate = 2;
            speeds.push(player.speed);
            player.preview(1); // free: seeks at once
            const first = video.currentTime;
            video.seeking = true;
            player.preview(2); // busy: waits
            player.preview(3); // newer: replaces it, no second listener
            const waiting = { time: player.time, listeners: handlers.length, at: video.currentTime };
            video.seeking = false;
            handlers.shift()(); // seeked: goes to the newest
            const after = video.currentTime;
            // A seeked with nothing waiting does nothing
            video.seeking = true;
            player.preview(4);
            player.seek(5); // a real seek drops the waiting one
            handlers.shift()();
            return { speeds, first, waiting, after, last: video.currentTime };
        });
        expect(out).toEqual({ speeds: [1, 2], first: 1, waiting: { time: 3, listeners: 1, at: 1 }, after: 3, last: 5 });
    });
});
