const { test, expect } = require('./test-config');

// Video Settings → "Import metadata from other video": pick what to take, then
// the offset with a preview. Copied once, or kept in sync. And "Reset metadata".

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

    // Open the list of what to import
    const pick = async (page, { sync = false } = {}) => {
        await openSettings(page, 'fv_b');
        await page.locator('#importMetadata').click();
        if (sync) await page.locator('#metadataModeSync').check();
        await page.locator('#metadataSourceList button').click();
        await expect(page.locator('#importPickDialog')).toHaveClass(/active/);
    };
    // "Next", the offset, "Import"
    const finish = async (page, offset) => {
        await page.locator('#importPickNext').click();
        await page.locator('#importOffset').fill(offset);
        await page.locator('#importOffset').press('Tab');
        await page.locator('#importOffsetOk').click();
        await expect(page.locator('#toast')).toContainText('Imported from Match');
    };
    const line = (page, name) => page.locator('#importTree .import-line').filter({ hasText: name }).first();
    const editOffset = async (page, offset) => {
        await page.locator('#itemVideoLinks').getByText('Edit offset').click();
        await page.locator('#importOffset').fill(offset);
        await page.locator('#importOffset').press('Tab');
        await page.locator('#importOffsetOk').click();
        // An error of the app is shown in the result
        await expect.poll(async () => `${await page.locator('#toast').textContent()} ${await page.locator('#modalMessage').textContent()}`).toContain('New offset');
    };
    const events = async (page, video) => (await state(page))[video].events.sort();
    // Add or remove events of a video, as the Studio does
    const change = (page, id, run) => page.evaluate(([clip, code]) => {
        const a = Analysis.load(clip);
        new Function('a', code)(a);
        a.save(clip);
    }, [id, run]);
    const ADD = (time) => `a.addEvent(a.types.find(t => a.group(t.groupId).kind !== 'phase').id, a.teams[0].id, ${time})`;

    test('copy all: its Studio, voices and notes come, the name stays, the other video too', async ({ page }) => {
        const before = await state(page);
        await pick(page);
        await expect(page.locator('#importTree input:not(:checked)')).toHaveCount(0);
        await finish(page, '0');
        const after = await state(page);
        expect(after.to).toEqual({ name: 'Second camera', notes: 'Final', events: [2], voices: [1] });
        expect(after.from).toEqual(before.from);
        await expect(page.locator('#itemSettingsNotes')).toHaveValue('Final');
        // A copy: a change stays in its video
        await page.locator('#cancelItemSettings').click();
        await change(page, 'fv_a', ADD(3));
        await page.waitForTimeout(1500);
        expect(await events(page, 'to')).toEqual([2]);
    });

    test('the list: unfold it down to one event, select and deselect all', async ({ page }) => {
        await change(page, 'fv_a', ADD(3));
        await pick(page);
        await page.locator('#importPickNone').click();
        await expect(page.locator('#importTree input:checked')).toHaveCount(0);
        await expect(page.locator('#importPickNext')).toBeDisabled();
        await page.locator('#importPickAll').click();
        await expect(page.locator('#importPickNext')).toBeEnabled();
        await page.locator('#importPickNone').click();
        await line(page, 'Events').locator('.import-fold').click();
        await page.locator('#importTree .import-children .import-fold').first().click();
        const single = page.locator('#importTree .import-children .import-children input');
        await expect(single).toHaveCount(2);
        await single.last().check();
        await expect(line(page, 'Events').locator('small')).toHaveText('1 / 2');
        await finish(page, '0');
        expect((await state(page)).to).toEqual({ name: 'Second camera', notes: '', events: [3], voices: [] });
    });

    test('the preview: click on an event, move it; Cancel changes nothing', async ({ page }) => {
        await pick(page);
        await page.locator('#importPickNext').click();
        const mark = page.locator('#importLanes .analysis-moment[title^="0:02.00"]'); // not the voice
        await expect(page.locator('#importImage')).toBeVisible();
        await mark.click();
        await expect(page.locator('#importSelectedAt')).toContainText('0:02.00');
        await page.locator('#importOffsetDialog [data-by="1"]').click();
        await expect(page.locator('#importOffset')).toHaveValue('+00:01.00');
        await expect(page.locator('#importSelectedAt')).toContainText('0:03.00');
        await expect(mark).toHaveAttribute('style', /left: 75%/);
        await page.locator('#importSeek').fill('1');
        await page.locator('#importOffsetHere').click();
        await expect(page.locator('#importOffset')).toHaveValue('-00:01.00');
        await page.locator('#importOffset').fill('abc');
        await expect(page.locator('#importOffset')).toHaveClass(/invalid/);
        await page.locator('#importOffset').press('Tab');
        await expect(page.locator('#importOffset')).toHaveValue('-00:01.00');
        await page.locator('#cancelImportOffset').click();
        expect((await state(page)).to.events).toEqual([]);
    });

    test('Edit offset of a copy: own events stay, what was outside comes back, also after a reload', async ({ page }) => {
        await change(page, 'fv_b', ADD(0.5));
        await pick(page);
        await finish(page, '-3'); // 2 s is outside
        expect((await state(page)).to).toMatchObject({ events: [0.5], voices: [] });
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.locator('#fullVideosTab').click();
        await openSettings(page, 'fv_b');
        await editOffset(page, '1');
        expect((await state(page)).to).toMatchObject({ events: [0.5, 3], voices: [2] });
    });

    test('in sync: changes go both ways with the offset; a new offset; Stop sync', async ({ page }) => {
        await change(page, 'fv_b', ADD(0.5)); // before the start of the other video
        await pick(page, { sync: true });
        await finish(page, '1');
        await expect(page.locator('#itemVideoLinks')).toContainText('In sync with');
        expect(await events(page, 'to')).toEqual([0.5, 3]);
        expect(await events(page, 'from')).toEqual([2]);
        await page.locator('#cancelItemSettings').click(); // a video with open settings waits
        await change(page, 'fv_a', ADD(1));
        await expect.poll(() => events(page, 'to')).toEqual([0.5, 2, 3]);
        await change(page, 'fv_b', ADD(3.5));
        await expect.poll(() => events(page, 'from')).toEqual([1, 2, 2.5]);
        await change(page, 'fv_b', 'a.events = a.events.filter(e => e.time !== 3)');
        await expect.poll(() => events(page, 'from')).toEqual([1, 2.5]);
        await openSettings(page, 'fv_b');
        await editOffset(page, '0');
        expect(await events(page, 'to')).toEqual([0.5, 1, 2.5]);
        await page.locator('#itemVideoLinks').getByText('Stop sync').click();
        await expect(page.locator('#itemVideoLinks')).toContainText('Imported from');
        await page.locator('#cancelItemSettings').click();
        await change(page, 'fv_a', ADD(3));
        await page.waitForTimeout(1500);
        expect(await events(page, 'to')).toEqual([0.5, 1, 2.5]);
    });

    test('Reset metadata: only what is picked is deleted', async ({ page }) => {
        await openSettings(page, 'fv_a');
        await page.locator('#resetMetadata').click();
        await expect(page.locator('#importPickNext')).toBeDisabled(); // nothing is picked
        await line(page, 'Events').locator('input').check();
        await page.locator('#importPickNext').click();
        await page.locator('#modalCancel').click();
        expect((await state(page)).from.events).toEqual([2]);
        await page.locator('#importPickNext').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#toast')).toContainText('Metadata deleted');
        expect((await state(page)).from).toEqual({ name: 'Match', notes: 'Final', events: [], voices: [1] });
        await page.locator('#resetMetadata').click();
        await page.locator('#importPickAll').click();
        await page.locator('#importPickNext').click();
        await page.locator('#modalOk').click();
        await expect.poll(async () => (await state(page)).from).toEqual({ name: 'Match', notes: '', events: [], voices: [] });
    });

    test('search; nothing to import', async ({ page }) => {
        await openSettings(page, 'fv_b');
        await page.locator('#importMetadata').click();
        await page.locator('#metadataSourceSearch').fill('xyz');
        await expect(page.locator('#metadataSourceList')).toHaveText('No video with this name.');
        await page.locator('#metadataSourceSearch').fill('MAT');
        await expect(page.locator('#metadataSourceList .phone-import-row')).toHaveCount(1);
        await page.locator('#cancelMetadataSource').click();
        await expect(page.locator('#metadataSourceDialog')).not.toHaveClass(/active/);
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
