const { test, expect } = require('./test-config');

// Video Settings → "Import metadata from other video": take over all the
// Studio has for another video of this app. The own name stays.

const START = Date.UTC(2026, 11, 20, 15, 0, 0);

// Two MJPEG full videos of 4 s: "Match" (with a Studio) and "Second camera" (empty)
const setup = async (page) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async (START) => {
        const app = window.sportsDashcamApp;
        const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
        const picture = window.__jpeg(canvas, 0.5);
        const add = async (id, cameraId, name, start) => {
            const frames = Array.from({ length: 40 }, () => picture);
            await app.cacheManager.storeClip(id, cameraId, frames, { type: 'mjpeg-full-video', startTime: start, duration: 4, frameCount: 40 });
            const video = app.fullVideoManager.addFullVideo(cameraId, name, { sessionId: id, type: 'mjpeg-full-video', duration: 4, frameCount: 40 }, start);
            video.filename = name;
            app.fullVideoManager.saveToStorage();
            app.fullVideoUI.renderFullVideo(video);
            return video;
        };
        const match = await add('fv_a', 'cam_a', 'Match', START);
        await add('fv_b', 'cam_b', 'Second camera', START + 1000);
        match.notes = 'Final';
        app.fullVideoManager.saveToStorage();
        const a = Analysis.load('fv_a');
        const type = a.types.find(t => a.group(t.groupId).kind !== 'phase');
        a.addEvent(type.id, a.teams[0].id, 2);
        a.save('fv_a');
        await app.cacheManager.putVoice({ id: 'v1', clipId: 'fv_a', time: 1, duration: 1, blob: new Blob(['voice'], { type: 'audio/webm' }) });
        app.fullVideoUI.updateFullVideosEmptyState();
    }, START);
    await page.locator('#fullVideosTab').click();
};

const openSettings = (page, id) => page.locator(`#fullvideo-${id} .scene-settings`).click();
const state = (page) => page.evaluate(async () => {
    const app = window.sportsDashcamApp;
    const read = async (id) => {
        const video = app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === id);
        return { name: video.filename, notes: video.notes || '', events: Analysis.load(id).events.map(e => e.time), voices: (await app.cacheManager.getVoices(id)).map(v => v.time) };
    };
    return { from: await read('fv_a'), to: await read('fv_b') };
});

test.describe('Import metadata from other video', () => {
    test.beforeEach(async ({ page }) => setup(page));

    test('pick the other video: its Studio, voices and notes come, the name stays, the other video too', async ({ page }) => {
        const before = await state(page);
        await openSettings(page, 'fv_b');
        await page.locator('#importMetadata').click();
        const rows = page.locator('#metadataSourceList .phone-import-row');
        await expect(rows).toHaveCount(1); // not this video itself
        await expect(rows).toContainText('Match');
        await expect(rows.locator('small')).toContainText('Full video');
        await expect(rows.locator('small')).toContainText('1 event');
        await rows.locator('button').click();
        await expect(page.locator('#modalDialog')).toContainText('Import it from "Match" into "Second camera"?');
        await page.locator('#modalOk').click();
        await expect(page.locator('#toast')).toContainText('Imported from Match');
        const after = await state(page);
        expect(after.to).toEqual({ name: 'Second camera', notes: 'Final', events: [2], voices: [1] });
        expect(after.from).toEqual(before.from);
        await expect(page.locator('#itemSettingsNotes')).toHaveValue('Final');
    });

    test('with an offset: all times move; Cancel in the question: nothing changes', async ({ page }) => {
        await openSettings(page, 'fv_b');
        await page.locator('#metadataOffset').fill('-1');
        const pick = async () => {
            await page.locator('#importMetadata').click();
            await page.locator('#metadataSourceList button').click();
        };
        await pick();
        await page.locator('#modalCancel').click();
        expect((await state(page)).to.events).toEqual([]);
        await pick();
        await page.locator('#modalOk').click();
        await expect(page.locator('#toast')).toContainText('Imported from Match');
        expect((await state(page)).to).toMatchObject({ events: [1], voices: [0] });
    });

    test('search; an offset that is no time; nothing to import', async ({ page }) => {
        await openSettings(page, 'fv_b');
        await page.locator('#importMetadata').click();
        await page.locator('#metadataSourceSearch').fill('xyz');
        await expect(page.locator('#metadataSourceList')).toHaveText('No video with this name.');
        await page.locator('#metadataSourceSearch').fill('MAT');
        await expect(page.locator('#metadataSourceList .phone-import-row')).toHaveCount(1);
        await page.locator('#cancelMetadataSource').click();
        await expect(page.locator('#metadataSourceDialog')).not.toHaveClass(/active/);
        // No time: the click on the button brings back the last good one
        await page.locator('#metadataOffset').fill('abc');
        await page.locator('#importMetadata').click();
        await expect(page.locator('#metadataOffset')).toHaveValue('00:00.00');
        await page.locator('#closeMetadataSource').click();
        await page.locator('#cancelItemSettings').click();
        // The only video with metadata: no other one to take it from
        await openSettings(page, 'fv_a');
        await page.locator('#importMetadata').click();
        await expect(page.locator('#metadataSourceList')).toHaveText('No other video has metadata yet.');
        await expect(page.locator('#metadataSourceSearch')).toBeHidden();
    });

    test('more than one other video: the newest is first', async ({ page }) => {
        await page.evaluate((START) => {
            const { fullVideoManager } = window.sportsDashcamApp;
            for (const [name, start] of [['Older', START - 60000], ['Newer', START + 60000]]) {
                Object.assign(fullVideoManager.addFullVideo('cam_c', name, { sessionId: name, type: 'mjpeg-full-video', duration: 4 }, start), { filename: name, notes: 'x' });
            }
            fullVideoManager.saveToStorage();
        }, START);
        await openSettings(page, 'fv_b');
        await page.locator('#importMetadata').click();
        await expect(page.locator('#metadataSourceList strong')).toHaveText(['Newer', 'Match', 'Older']);
    });
});
