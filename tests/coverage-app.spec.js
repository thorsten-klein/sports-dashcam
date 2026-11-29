const { test, expect } = require('./test-config');

// app.js: paths the other tests do not reach. Actions that reload the page
// are kept from reloading: a reload would throw away the coverage of the page.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(() => {
        // Count delayed reloads instead of reloading
        window.__reloads = 0;
        const later = window.setTimeout;
        window.__realSetTimeout = later;
        window.setTimeout = (fn, ms, ...args) => {
            if (String(fn).includes('location.reload')) {
                window.__reloads++;
                return 0;
            }
            return later(fn, ms, ...args);
        };
        window.__logs = [];
        for (const level of ['error', 'warn']) console[level] = (...args) => window.__logs.push(String(args[0]));
    });
}

const reloads = (page) => page.evaluate(() => window.__reloads);
const logs = (page) => page.evaluate(() => window.__logs);
const toast = (page) => page.locator('.toast');

// A tag (or full video) with a stored WebM clip, open in the player
async function openClip(page, { fullVideo = false } = {}) {
    return page.evaluate(async (full) => {
        const app = window.sportsDashcamApp;
        const file = await (await fetch('/tests/fixtures/camera.mp4')).blob();
        if (full) {
            await app.cacheManager.storeClip('fv', 'cam1', file, { type: 'imported' });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Match', { sessionId: 'fv', duration: 6, type: 'imported' }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
            await app.fullVideoUI.openFullVideoPlayer(video);
            return video.id;
        }
        await app.cacheManager.storeClip('tc', 'cam1', file, { type: 'video' });
        const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Scene', clipId: 'tc', label: 'A', duration: 6 });
        app.tagUI.renderTag(tag);
        await app.openVideoPlayer(tag);
        return tag.id;
    }, fullVideo);
}

test.describe('App: project, settings and start', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    test('new project: Cancel keeps everything; OK resets and reloads', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.tagManager.addTag('cam1', 'Cam', { filename: 'x', clipId: 'c' }));
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await page.locator('#newProject').click();
        await page.locator('#modalCancel').click();
        expect(await reloads(page)).toBe(0);
        await page.locator('#newProject').click();
        await page.locator('#modalOk').click();
        await expect(toast(page)).toContainText('New project');
        expect(await reloads(page)).toBe(1);
    });

    test('export and open a project (no reload in the test)', async ({ page }) => {
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportProject').click()]);
        await expect(toast(page)).toContainText('Exported 0 videos');
        const path = await download.path();
        await page.locator('#openProjectInput').setInputFiles(path);
        await page.locator('#modalOk').click();
        await expect(toast(page)).toContainText('Opened project with 0 videos');
        expect(await reloads(page)).toBe(1);
    });

    test('restore settings from a backup file, then the page reloads', async ({ page }) => {
        const backup = { version: 1, cameras: [{ id: 'c1', name: 'Restored', url: 'http://example.invalid' }], settings: { preTagDuration: 7, postTagDuration: 2 }, tags: [] };
        await page.evaluate(() => { window.setTimeout = window.__realSetTimeout; }); // this one really reloads
        await page.locator('#restoreFileInput').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
        const reloaded = page.waitForEvent('load');
        await page.locator('#modalOk').click();
        await expect(toast(page)).toContainText('Settings restored');
        await reloaded;
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.preTagDuration)).toBe(7);
    });

    test('a failing start is logged', async ({ page }) => {
        await page.evaluate(async () => {
            const original = CacheManager.prototype.init;
            CacheManager.prototype.init = () => Promise.reject(new Error('no storage'));
            await new SportsDashcamApp().ready;
            CacheManager.prototype.init = original;
        });
        expect(await logs(page)).toContain('Error initializing app:');
    });

    test('wake lock: kept, asked again when visible, errors logged, missing API noted', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const requests = [];
            let fail = false;
            Object.defineProperty(navigator, 'wakeLock', {
                configurable: true,
                value: { request: async (type) => { requests.push(type); if (fail) throw new Error('denied'); return { addEventListener() {} }; } }
            });
            await app.requestWakeLock();
            document.dispatchEvent(new Event('visibilitychange'));
            await new Promise(r => setTimeout(r, 20));
            fail = true;
            document.dispatchEvent(new Event('visibilitychange'));
            await new Promise(r => setTimeout(r, 20));
            app.wakeLock = null;
            await app.requestWakeLock(); // the request fails
            delete navigator.wakeLock; // the fake
            delete Navigator.prototype.wakeLock; // the browser's
            await app.requestWakeLock(); // no API
            return requests.length;
        });
        expect(result).toBeGreaterThanOrEqual(3);
        expect(await logs(page)).toEqual(expect.arrayContaining(['Failed to re-acquire wake lock:', 'Wake Lock error:', 'Wake Lock API not supported']));
    });

    test('hotkeys are shown by kind', async ({ page }) => {
        const texts = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return [
                { type: 'gesture', gestureType: 'swipe', direction: 'left' },
                { type: 'gesture', gestureType: 'multitap', taps: 3 },
                { type: 'gesture', gestureType: 'longpress' },
                { type: 'gesture', gestureType: 'other' },
                { type: 'other' }
            ].map(h => app.formatHotkeyDisplay(h));
        });
        expect(texts).toEqual(['Swipe left', '3 Taps', 'Long Press', 'Unknown', 'Unknown']);
    });

    test('app fullscreen: on and off; an error is logged', async ({ page }) => {
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
        await page.evaluate(async () => {
            const el = document.documentElement;
            el.requestFullscreen = () => Promise.reject(new Error('no'));
            await window.sportsDashcamApp.toggleFullscreen();
        });
        expect(await logs(page)).toContain('Fullscreen error:');
    });
});

test.describe('App: player', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    test('Open in Editor from the player; no clip ID; a clip that fails to load', async ({ page }) => {
        await openClip(page);
        await page.locator('#openInEditor').click();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);

        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.openVideoPlayer({ filename: 'none' });
            app.cacheManager.getClip = async () => { throw new Error('broken'); };
            await app.openVideoPlayer({ clipId: 'x', filename: 'x', timestamp: new Date().toISOString() });
        });
        expect(await logs(page)).toEqual(expect.arrayContaining(['No clip ID available for this tag', 'Error loading clip:']));
        await expect(page.locator('.video-player-content')).toContainText('Error loading clip: broken');
    });

    test('labels of a full video; delete a full video from the player', async ({ page }) => {
        const id = await openClip(page, { fullVideo: true });
        await page.locator('#playerLabelInput').fill('Final');
        await page.locator('#playerLabelInput').press('Enter');
        expect(await page.evaluate((vid) => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().find(v => v.id === vid).labels, id)).toEqual(['Final']);

        await page.locator('#deleteVideoPlayer').click();
        await page.locator('#modalOk').click();
        await expect(toast(page)).toContainText('Video deleted');
        expect(await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().length)).toBe(0);
    });

    test('delete: nothing open does nothing; an error shows a message', async ({ page }) => {
        await openClip(page);
        await page.evaluate(() => {
            window.sportsDashcamApp.tagUI.removeTag = async () => { throw new Error('locked'); };
        });
        await page.locator('#deleteVideoPlayer').click();
        await page.locator('#modalOk').click();
        await expect(toast(page)).toContainText('Failed to delete video');
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            app.closeVideoPlayer();
            await app.deleteCurrentVideo();
        });
        await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    });

    test('play in fullscreen without fullscreen: the dialog shows', async ({ page }) => {
        const tag = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const file = await (await fetch('/tests/fixtures/camera.mp4')).blob();
            await app.cacheManager.storeClip('pf', 'cam1', file, { type: 'video' });
            return app.tagManager.addTag('cam1', 'Cam', { filename: 'P', clipId: 'pf', label: 'A', duration: 6 });
        });
        await page.evaluate(async (t) => {
            Element.prototype.requestFullscreen = () => Promise.reject(new Error('no'));
            await window.sportsDashcamApp.playInFullscreen(t);
        }, tag);
        await expect(page.locator('#videoPlayerDialog')).toHaveClass(/active/);
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/fullscreen-only/);
    });

    test('a scene that cannot be recorded shows a message', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            SceneRecorder.record = async () => { throw new Error('no'); };
            const result = await app.recordScene(new Blob(['x']), 0, 1, 'A');
            window.__result = result;
        });
        expect(await page.evaluate(() => window.__result)).toBeNull();
        await expect(toast(page)).toContainText('Could not tag this scene');
    });

    test('making a WebM from frames: a recorder error rejects', async ({ page }) => {
        const message = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 8;
            c.height = 8;
            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            const Real = window.MediaRecorder;
            window.MediaRecorder = class {
                constructor() { this.state = 'inactive'; }
                start() { setTimeout(() => this.onerror({ error: new Error('recorder broke') }), 0); }
                stop() {}
            };
            try {
                await app.createVideoFromFrames([frame], 'x');
                return 'no error';
            } catch (error) {
                return error.message;
            } finally {
                window.MediaRecorder = Real;
            }
        });
        expect(message).toBe('recorder broke');
    });
});
