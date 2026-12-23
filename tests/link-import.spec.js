const { test, expect } = require('./test-config');

// "Import ..." → "From file (link)": the video stays where it is (e.g. an
// external drive). Only a link to the file is kept. A file that is gone
// shows a clear message; Video Settings can choose it again.
// The file picker is replaced: it gives files of the browser's own storage.

const setup = async (page) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async () => {
        const dir = await navigator.storage.getDirectory();
        for await (const name of dir.keys()) await dir.removeEntry(name);
        const make = async (seconds) => {
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const x = c.getContext('2d');
            let n = 0;
            const t = setInterval(() => { x.fillStyle = `hsl(${n++ * 9},80%,50%)`; x.fillRect(0, 0, 160, 90); }, 33);
            const recorder = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
            const chunks = [];
            recorder.ondataavailable = e => chunks.push(e.data);
            recorder.start(250);
            await new Promise(r => setTimeout(r, seconds * 1000));
            await new Promise(r => { recorder.onstop = r; recorder.stop(); });
            clearInterval(t);
            return WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
        };
        const write = async (name, blob) => {
            const handle = await dir.getFileHandle(name, { create: true });
            const writer = await handle.createWritable();
            await writer.write(blob);
            await writer.close();
        };
        const short = await make(1);
        await write('match.webm', short);
        await write('moved.webm', short);
        await write('other.webm', await make(3));
        window.__pick = ['match.webm'];
        window.showOpenFilePicker = async () => Promise.all(window.__pick.map(n => dir.getFileHandle(n)));
    });
};

const importAsLink = async (page) => {
    await page.locator('#fullVideosTab').click();
    await page.locator('#importFullVideosBtn').click();
    await expect(page.locator('.context-menu-item')).toHaveText([/From file \(copy\)/, /From file \(link\)/, /Recordings from Phone Camera/, /From linked device/]);
    await page.locator('.context-menu-item', { hasText: 'From file (link)' }).click();
    await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(1);
    return page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0].sessionId);
};

const stored = (page, id) => page.evaluate((id) => new Promise(resolve => {
    const db = window.sportsDashcamApp.cacheManager.db;
    const request = db.transaction(['clips']).objectStore('clips').get(id);
    request.onsuccess = () => resolve({ data: request.result.data, handle: request.result.handle?.name, linked: request.result.metadata.linked });
}), id);

const settings = (page) => page.evaluate(() => {
    const app = window.sportsDashcamApp;
    app.itemSettings.open(app.fullVideoManager.getAllFullVideos()[0], true);
});

const remove = (page, name) => page.evaluate(async (name) => (await navigator.storage.getDirectory()).removeEntry(name), name);

test.describe('From file (link)', () => {
    test.beforeEach(async ({ page }) => setup(page));

    test('only a link is kept; the video plays from its file', { tag: '@records' }, async ({ page }) => {
        const id = await importAsLink(page);
        expect(await stored(page, id)).toEqual({ data: null, handle: 'match.webm', linked: true });
        const length = await page.evaluate(async (id) => Utils.videoDuration((await window.sportsDashcamApp.cacheManager.getClip(id)).data), id);
        expect(length).toBeGreaterThan(0.5);
        // Stored again (e.g. its type changed): still only the link
        await page.evaluate(async (id) => {
            const cache = window.sportsDashcamApp.cacheManager;
            await cache.putClip(await cache.getClip(id));
        }, id);
        expect((await stored(page, id)).data).toBeNull();
        // Video Settings: the file is there
        await settings(page);
        await expect(page.locator('#itemSettingsLink')).toBeVisible();
        await expect(page.locator('#itemLinkName')).toHaveText('match.webm');
        await expect(page.locator('#itemLinkState')).toHaveText(/^Found \(/);
    });

    test('the file is gone: a clear message in the player, the Studio and Video Settings', { tag: '@records' }, async ({ page }) => {
        const id = await importAsLink(page);
        await remove(page, 'match.webm');
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.openVideoPlayer(app.fullVideoUI.playerItem(app.fullVideoManager.getAllFullVideos()[0]));
        });
        await expect(page.locator('#playerContent')).toContainText('The video file "match.webm" was not found. Is its drive connected?');
        await page.keyboard.press('Escape');
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.open(app.fullVideoUI.playerItem(app.fullVideoManager.getAllFullVideos()[0]), { tab: 'studio' });
        });
        await expect(page.locator('#editorEmptyText')).toContainText('Choose it again in the Video Settings.');
        await settings(page);
        await page.locator('#itemLinkCheck').click();
        await expect(page.locator('#itemLinkState')).toHaveText('Not found. Is its drive connected?');
        await expect(page.locator('#itemLinkIcon')).toHaveText('link_off');

        // Chosen again (moved): found, the same length, no question
        await page.evaluate(() => { window.__pick = ['moved.webm']; });
        await page.locator('#itemLinkChoose').click();
        await expect(page.locator('#itemLinkName')).toHaveText('moved.webm');
        await expect(page.locator('#itemLinkState')).toHaveText(/^Found/);
        await expect(page.locator('#toast')).toHaveText('Linked to "moved.webm"');
        expect((await stored(page, id)).handle).toBe('moved.webm');

        // The video was deleted meanwhile: it says so
        await page.evaluate(() => { window.sportsDashcamApp.cacheManager.relinkClip = async () => { throw new Error('The video was not found'); }; });
        await page.locator('#itemLinkChoose').click();
        await expect(page.locator('#toast')).toHaveText('The video was not found');
    });

    test('another file of another length: asked first; Cancel keeps the old link', { tag: '@records' }, async ({ page }) => {
        const id = await importAsLink(page);
        await settings(page);
        await page.evaluate(() => { window.__pick = ['other.webm']; });
        await page.locator('#itemLinkChoose').click();
        await expect(page.locator('#modalMessage')).toContainText('"other.webm" is');
        await page.locator('#modalCancel').click();
        expect((await stored(page, id)).handle).toBe('match.webm');
        await page.locator('#itemLinkChoose').click();
        await page.locator('#modalOk').click();
        await expect.poll(async () => (await stored(page, id)).handle).toBe('other.webm');
        // The picker closed without a file: nothing
        await page.evaluate(() => { window.showOpenFilePicker = async () => { throw new DOMException('closed', 'AbortError'); }; });
        await page.locator('#itemLinkChoose').click();
        expect((await stored(page, id)).handle).toBe('other.webm');
    });

    test('not allowed to read it: it says so', { tag: '@records' }, async ({ page }) => {
        const id = await importAsLink(page);
        const message = await page.evaluate(async (id) => {
            const app = window.sportsDashcamApp;
            const handle = await app.cacheManager.linkOf(id);
            const proto = Object.getPrototypeOf(handle);
            proto.queryPermission = async () => 'prompt';
            proto.requestPermission = async () => 'denied';
            try {
                await app.cacheManager.getClip(id);
                return null;
            } catch (error) {
                return [error.name, error.reason, error.message];
            }
        }, id);
        expect(message).toEqual(['LinkedVideoError', 'permission', 'The app may not read "match.webm" yet. Open the video again and allow it.']);
        await settings(page);
        await page.locator('#itemLinkCheck').click();
        await expect(page.locator('#itemLinkState')).toHaveText('Not allowed to read it');
    });

    test('a video copied into the app has no file section; a project takes linked videos that are there', { tag: '@records' }, async ({ page }) => {
        await importAsLink(page);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.fullVideoUI.importVideos([new File(['x'], 'copy.webm', { type: 'video/webm' })]);
        });
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.itemSettings.open(app.fullVideoManager.getAllFullVideos().find(v => v.filename.includes('copy')), true);
        });
        await expect(page.locator('#itemSettingsLink')).toBeHidden();
        const project = await page.evaluate(async () => {
            const { clips } = await ProjectFile.export(window.sportsDashcamApp.cacheManager);
            const dir = await navigator.storage.getDirectory();
            await dir.removeEntry('match.webm');
            const gone = await ProjectFile.export(window.sportsDashcamApp.cacheManager);
            return [clips, gone.clips];
        });
        expect(project).toEqual([2, 1]);
    });

    test('a browser that cannot link: it says so; From file (copy) opens the file input', { tag: '@records' }, async ({ page }) => {
        await page.evaluate(() => { delete window.showOpenFilePicker; });
        await page.locator('#fullVideosTab').click();
        await page.locator('#importFullVideosBtn').click();
        await page.locator('.context-menu-item', { hasText: 'From file (link)' }).click();
        await expect(page.locator('#modalMessage')).toContainText('This browser cannot link to files.');
        await page.locator('#modalOk').click();
        await page.locator('#scenesTab').click();
        await page.locator('#importScenesBtn').click();
        // Its file input is clicked (Firefox may not show a chooser in tests)
        await page.evaluate(() => {
            const input = document.getElementById('importScenesInput');
            input.click = () => { window.__picked = input.multiple; };
        });
        await page.locator('.context-menu-item', { hasText: 'From file (copy)' }).click();
        await expect.poll(() => page.evaluate(() => window.__picked)).toBe(true);
    });

    test('the picker fails: a message; closed without a file: nothing', { tag: '@records' }, async ({ page }) => {
        await page.evaluate(() => { window.showOpenFilePicker = async () => { throw new Error('broken'); }; });
        await page.locator('#fullVideosTab').click();
        await page.locator('#importFullVideosBtn').click();
        await page.locator('.context-menu-item', { hasText: 'From file (link)' }).click();
        await expect(page.locator('#toast')).toHaveText('Import failed: broken');
        await page.evaluate(() => { window.showOpenFilePicker = async () => { throw new DOMException('closed', 'AbortError'); }; });
        await page.locator('#importFullVideosBtn').click();
        await page.locator('.context-menu-item', { hasText: 'From file (link)' }).click();
        await page.waitForTimeout(300);
        await expect(page.locator('#fullVideosList .scene-item')).toHaveCount(0);
    });
});
