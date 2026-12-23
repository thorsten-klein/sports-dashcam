const { test, expect } = require('./test-config');

// Thumbnails are kept in IndexedDB, not in localStorage (it is small:
// when full, new scenes were lost after a reload).

const KEY = 'sportsDashcam_tags';
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test.describe('Thumbnails in IndexedDB', () => {
    const start = async (page) => {
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    };
    const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_tags') || '[]'));
    const inDb = (page, list = KEY) => page.evaluate(async (list) =>
        Object.fromEntries(await window.sportsDashcamApp.cacheManager.getThumbnails(list)), list);

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(async () => {
            localStorage.clear();
            await window.sportsDashcamApp.ready;
            const db = window.sportsDashcamApp.cacheManager.db;
            await new Promise(r => { const t = db.transaction(['thumbnails'], 'readwrite'); t.objectStore('thumbnails').clear(); t.oncomplete = r; });
        });
    });

    test('a new scene: thumbnail in IndexedDB, not in localStorage; shown after reload', async ({ page }) => {
        await page.reload();
        await start(page);
        const id = await page.evaluate((thumbnail) => {
            const app = window.sportsDashcamApp;
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'T', clipId: 'c1', label: 'A', thumbnail });
            return scene.id;
        }, PIXEL);
        expect((await stored(page))[0].thumbnail).toBeUndefined();
        await expect.poll(() => inDb(page)).toEqual({ [id]: PIXEL });

        await page.reload();
        await start(page);
        expect(await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()[0].thumbnail)).toBe(PIXEL);
        await page.locator('#scenesTab').click();
        await expect(page.locator(`#scene-${id} .scene-thumbnail img`)).toHaveAttribute('src', PIXEL);

        // A new thumbnail replaces the old one; deleting the scene deletes it
        const other = PIXEL.replace('AAAAA', 'BBBBB');
        await page.evaluate(({ id, other }) => window.sportsDashcamApp.sceneManager.updateScene(id, { thumbnail: other }), { id, other });
        await expect.poll(() => inDb(page)).toEqual({ [id]: other });
        await page.evaluate((id) => window.sportsDashcamApp.sceneManager.removeScene(id), id);
        await expect.poll(() => inDb(page)).toEqual({});
    });

    test('old data: thumbnails move from localStorage to IndexedDB; leftovers are removed', async ({ page }) => {
        await page.evaluate(async ({ KEY, PIXEL }) => {
            localStorage.setItem(KEY, JSON.stringify([
                { id: 'tag_old', cameraId: 'cam1', cameraName: 'Cam', filename: 'Old', timestamp: Date.now(), label: 'A', thumbnail: PIXEL },
                { id: 'tag_none', cameraId: 'cam1', cameraName: 'Cam', filename: 'None', timestamp: Date.now(), label: 'A' }
            ]));
            // A thumbnail of a scene that no longer exists
            await window.sportsDashcamApp.cacheManager.putThumbnail(KEY, 'tag_gone', PIXEL);
        }, { KEY, PIXEL });
        await page.reload();
        await start(page);
        expect((await stored(page)).map(t => t.thumbnail)).toEqual([undefined, undefined]);
        await expect.poll(() => inDb(page)).toEqual({ scene_old: PIXEL });
        await page.locator('#scenesTab').click();
        await expect(page.locator('#scene-scene_old .scene-thumbnail img')).toHaveAttribute('src', PIXEL);
    });

    test('full videos too', async ({ page }) => {
        await page.reload();
        await start(page);
        await page.evaluate((thumbnail) => {
            window.sportsDashcamApp.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv1', duration: 3, thumbnail }, Date.now());
        }, PIXEL);
        expect(JSON.parse(await page.evaluate(() => localStorage.getItem('sportsDashcam_fullVideos')))[0].thumbnail).toBeUndefined();
        await expect.poll(() => inDb(page, 'sportsDashcam_fullVideos')).toEqual({ fv1: PIXEL });
        await page.reload();
        await start(page);
        await page.locator('#fullVideosTab').click();
        await expect(page.locator('#fullvideo-fv1 .scene-thumbnail img')).toHaveAttribute('src', PIXEL);
    });

    test('without the store (database not ready): kept in localStorage; a failed write only warns', async ({ page }) => {
        await page.reload();
        await start(page);
        const result = await page.evaluate((thumbnail) => {
            const manager = new SceneManager();
            manager.scenes = [{ id: 'a', thumbnail }];
            manager.saveToStorage();
            const plain = JSON.parse(localStorage.getItem('sportsDashcam_tags'))[0].thumbnail;

            window.__warnings = [];
            console.warn = (...args) => window.__warnings.push(String(args[0]));
            const failing = {
                putThumbnail: () => Promise.reject(new Error('full')),
                deleteThumbnail: () => Promise.reject(new Error('gone'))
            };
            manager.thumbnailStore = failing;
            manager.savedThumbnails = new Map([['b', thumbnail]]);
            manager.saveToStorage(); // puts "a", deletes "b"
            return plain;
        }, PIXEL);
        expect(result).toBe(PIXEL);
        await expect.poll(() => page.evaluate(() => window.__warnings.length)).toBe(2);
        expect(await page.evaluate(() => window.__warnings)).toEqual(['Could not save thumbnail:', 'Could not save thumbnail:']);
    });
});
