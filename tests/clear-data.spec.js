const { test, expect } = require('./test-config');

// Settings → Project → Clear Data: shows what is stored, clears the cache or all.

test.describe('Clear Data', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.cacheManager.clearCache();
            await app.cacheManager.clearClips();
            await app.cacheManager.clearThumbnails();
            // 3 recorded pieces of 1000 bytes, 1 scrub preview, 1 sidecar index, 1 saved video of 5000 bytes
            for (let i = 0; i < 3; i++) {
                await app.cacheManager.storeRecordingChunk('cam1', new Blob([new Uint8Array(1000)]), Date.now() + i, 'blob');
            }
            await app.cacheManager.storeClip('clip_cd', 'cam1', new Blob([new Uint8Array(5000)]), { duration: 1 });
            await app.cacheManager.putFrames('clip_cd', [{ time: 0, blob: new Blob([new Uint8Array(500)]) }]);
            await app.cacheManager.putIndex('clip_cd', { header: new Uint8Array(100), sidx: [new Uint8Array(52)], moofStart: 100 });
            window.__reloads = 0;
            app.reloadPage = () => { window.__reloads++; };
        });
    });

    const openProject = async (page) => {
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await expect(page.locator('#projectSettingsContent')).toBeVisible();
    };

    test('shows how much is stored', async ({ page }) => {
        await openProject(page);
        await expect(page.locator('#storageRecordings')).toHaveText(/^\d.* · 5 items$/);
        await expect(page.locator('#storageClips')).toHaveText(/^\d.* · 1 video$/);
        await expect(page.locator('#storageThumbnails')).toHaveText('0 B · 0');
        await expect(page.locator('#storageSettings')).toHaveText(/\d+(\.\d)? (B|KB)/);
        // WebKit for Linux does not tell the size
        const told = await page.evaluate(() => Boolean(navigator.storage?.estimate));
        await expect(page.locator('#storageTotal')).toHaveText(told ? / used of / : '?');
        const sizes = await page.evaluate(() => ({
            kb: SettingsController.formatBytes(2048),
            mb: SettingsController.formatBytes(5 * 1048576),
            gb: SettingsController.formatBytes(3 * 1073741824),
            b: SettingsController.formatBytes(12),
            nested: CacheManager.sizeOf({ a: 'xy', b: [new Uint8Array(3), new ArrayBuffer(4)], c: 5, d: null })
        }));
        expect(sizes).toEqual({ kb: '2.0 KB', mb: '5.0 MB', gb: '3.00 GB', b: '12 B', nested: 4 + 3 + 4 + 8 });
        // At least the bytes stored (records may hold more than the blob)
        const stats = await page.evaluate(() => window.sportsDashcamApp.cacheManager.storageStats());
        expect(stats.recordings.bytes).toBeGreaterThanOrEqual(3000);
        expect(stats.frames.bytes).toBeGreaterThanOrEqual(500);
        expect(stats.indices.bytes).toBeGreaterThanOrEqual(152);
        expect(stats.clips.bytes).toBeGreaterThanOrEqual(5000);
    });

    test('Clear cache: removes recordings, scrub previews and indices; videos stay; not while recording', async ({ page }) => {
        await openProject(page);
        await expect(page.locator('#clearRecordingCache')).toContainText('Clear cache');
        await expect(page.locator('#storageRecordings')).toHaveText(/5 items/);

        // While recording: refused
        await page.evaluate(() => window.sportsDashcamApp.videoRecorders.set('x', { isRecording: true, stop() {} }));
        await page.locator('#clearRecordingCache').click();
        await expect(page.locator('#toast')).toContainText('Stop recording first');
        await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
        await page.evaluate(() => window.sportsDashcamApp.videoRecorders.delete('x'));

        // Cancel
        await page.locator('#clearRecordingCache').click();
        await page.locator('#modalCancel').click();
        await expect(page.locator('#storageRecordings')).toHaveText(/5 items/);

        await page.locator('#clearRecordingCache').click();
        await expect(page.locator('#modalOk')).toHaveClass(/btn-danger/);
        await page.locator('#modalOk').click();
        await expect(page.locator('#toast')).toContainText('Cache cleared');
        await expect(page.locator('#storageRecordings')).toHaveText('0 B · 0 items');
        await expect(page.locator('#storageClips')).toHaveText(/1 video$/);
        const stats = await page.evaluate(() => window.sportsDashcamApp.cacheManager.storageStats());
        expect([stats.recordings.count, stats.frames.count, stats.indices.count, stats.clips.count]).toEqual([0, 0, 0, 1]);
        expect(await page.evaluate(() => window.__reloads)).toBe(0);
    });

    test('Clear all data: removes every store and setting, then reloads', async ({ page }) => {
        await page.evaluate(async () => {
            localStorage.setItem('sportsDashcam_settings', '{"debug":true}');
            localStorage.setItem('sportsDashcam_timeshiftPinned', '1');
            localStorage.setItem('otherApp', 'keep');
            await window.sportsDashcamApp.cacheManager._req(window.sportsDashcamApp.cacheManager.db
                .transaction(['thumbnails'], 'readwrite').objectStore('thumbnails').put({ key: 't1', data: new Blob(['x']) }));
        });
        await openProject(page);
        await expect(page.locator('#storageThumbnails')).toHaveText(/ · 1$/);

        await page.locator('#clearAllData').click();
        await page.locator('#modalCancel').click();
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_settings'))).not.toBeNull();

        await page.locator('#clearAllData').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#toast')).toContainText('All data cleared');
        await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
        const left = await page.evaluate(async () => ({
            stats: await window.sportsDashcamApp.cacheManager.storageStats(),
            keys: Object.keys(localStorage)
        }));
        expect([left.stats.recordings.count, left.stats.clips.count, left.stats.thumbnails.count]).toEqual([0, 0, 0]);
        expect(left.keys).toEqual(['otherApp']); // only this app's keys go
    });
});
