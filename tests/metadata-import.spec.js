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
        await expect(page.locator('#importOffsetDialog')).toHaveClass(/active/);
        await page.locator('#importOffset').fill(offset);
        await page.locator('#importOffset').press('Tab');
        await page.locator('#importOffsetOk').click();
        await expect(page.locator('#toast')).toContainText('Imported from Match');
    };
    const line = (page, name) => page.locator('#importTree .import-line').filter({ hasText: name }).first();
    const editOffset = async (page, offset) => {
        await page.locator('#itemVideoLinks').getByText('Edit offset').click();
        await expect(page.locator('#importOffsetDialog')).toHaveClass(/active/); // the one before may still fade out
        await page.locator('#importOffset').fill(offset);
        await page.locator('#importOffset').press('Tab');
        await page.locator('#importOffsetOk').click();
        // An error of the app is shown in the result
        const text = await page.evaluate((o) => VideoMetadata.clock(VideoMetadata.parseOffset(o)), offset);
        await expect.poll(async () => `${await page.locator('#toast').textContent()} ${await page.locator('#modalMessage').textContent()}`).toContain(`New offset: ${text}`);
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
        // 3.5 was made in this video: it stays, and moves in the other one
        expect(await events(page, 'to')).toEqual([0.5, 1, 3.5]);
        expect(await events(page, 'from')).toEqual([0.5, 1, 3.5]);
        await page.locator('#itemVideoLinks').getByText('Stop sync').click();
        await page.locator('#stopSyncKeep').click();
        await expect(page.locator('#itemVideoLinks')).toContainText('Imported from');
        await page.locator('#cancelItemSettings').click();
        await change(page, 'fv_a', ADD(3));
        await page.waitForTimeout(1500);
        expect(await events(page, 'to')).toEqual([0.5, 1, 3.5]);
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

    // More in "Match": phases, a substitution, a collection, a drawing and a shape without one
    const fill = (page) => page.evaluate(() => {
        const a = Analysis.load('fv_a');
        const [first] = a.events;
        a.addEvent('offense', 'team-a', 0.5);
        a.addEvent('defense', 'team-a', 1.5);
        a.endPhase('phases', 3);
        a.substitute('team-b', 1, [], ['3']);
        a.collect(a.addCollection('Best'), [first.id]);
        a.save('fv_a');
        const all = EditorDrawing.readStored();
        const shape = (id, time) => ({ id, tool: 'arrow', time, color: '#FFFFFF', width: 4, points: [[0.1, 0.1], [0.5, 0.5]] });
        all.fv_a = { freezes: [{ id: 'f1', time: 2.5, duration: 1 }], drawings: [shape('d1', 2.5), shape('d2', 3.2)], calibration: null };
        localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(all));
    });
    const studio = (page, id) => page.evaluate((clip) => {
        const a = Analysis.load(clip);
        return {
            events: a.events.map(e => [e.typeId, e.time]).sort((x, y) => x[1] - y[1]),
            lineups: a.lineups.map(l => l.time),
            best: a.collections.find(c => c.name === 'Best')?.events.map(e => a.event(e)?.time) ?? null,
            drawings: (EditorDrawing.readStored()[clip]?.drawings || []).map(d => d.time)
        };
    }, id);

    test('the list in the preview: each item with its time in both videos; its button sets the offset', async ({ page }) => {
        await pick(page);
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importImage')).toBeVisible();
        const rows = page.locator('#importItems .import-item');
        const times = (row) => row.locator('time').allTextContents();
        await expect(rows).toHaveCount(2); // the voice and the event
        expect(await times(rows.first())).toEqual(['0:01.00', '0:01.00']);
        expect(await times(rows.last())).toEqual(['0:02.00', '0:02.00']);
        // The event happens at 0:00.50 here: the voice is then outside
        await page.locator('#importSeek').fill('0.5');
        await rows.last().locator('.icon-button').click();
        await expect(page.locator('#importOffset')).toHaveValue('-00:01.50');
        await expect(rows.last()).toHaveClass(/selected/);
        expect(await times(rows.last())).toEqual(['0:02.00', '0:00.50']);
        expect(await times(rows.first())).toEqual(['0:01.00', '−0:00.50']);
        // Still in its bar, at the start
        const voice = page.locator('#importLanes .analysis-moment[title^="0:01.00"]');
        await expect(voice).toBeVisible();
        await expect(voice).toHaveClass(/outside/);
        await expect(rows.first()).toHaveClass(/outside/);
        // After the end: at the end of the bar
        await page.locator('#importOffset').fill('10');
        await page.locator('#importOffset').press('Tab');
        await expect(voice).toBeVisible();
        expect(await times(rows.first())).toEqual(['0:01.00', '0:11.00']);
        // A click on a row: the video goes there
        await page.locator('#importOffset').fill('1');
        await page.locator('#importOffset').press('Tab');
        await rows.first().locator('.import-item-go').click();
        await expect(page.locator('#importTime')).toContainText('0:02.00 /');
        // A click in the bars selects the row
        await page.locator('#importLanes .analysis-moment[title^="0:02.00"]').click();
        await expect(rows.last()).toHaveClass(/selected/);
        await expect(rows.first()).not.toHaveClass(/selected/);
    });

    test('phases, substitutions, collections and drawings: a phase left out leaves a gap; Back, wheel and play', async ({ page }) => {
        await fill(page);
        await pick(page);
        for (const name of ['Phases', 'Substitutions', 'Collections', 'Drawings']) await line(page, name).locator('.import-fold').click();
        await expect(page.locator('#importTree')).toContainText('0:01.00 Substitution');
        await expect(page.locator('#importTree')).toContainText('0:03.20 Drawing');
        await line(page, 'Collections').locator('.import-fold').click(); // folded again
        await expect(page.locator('#importTree').getByText('Best')).toBeHidden();
        await line(page, 'Defense').locator('input').uncheck();
        await expect(line(page, 'Phases').locator('small')).toHaveText('1 / 2');
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importLanes .analysis-phase')).toHaveText(['Offense']);
        await expect(page.locator('#importImage')).toBeVisible();
        await page.locator('#importOffsetBack').click();
        await expect(line(page, 'Defense').locator('input')).not.toBeChecked();
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importImage')).toBeVisible();
        const icon = page.locator('#importPlay .material-icons');
        await page.locator('#importPlay').click();
        await expect(icon).toHaveText('pause');
        await page.locator('#importPlay').click();
        await expect(icon).toHaveText('play_arrow');
        await page.locator('#importSeek').fill('1');
        await page.locator('#importOffsetDialog [data-step="1"]').click();
        await expect(page.locator('#importTime')).toContainText('0:01.10');
        await page.locator('#importOffset').hover();
        await page.mouse.wheel(0, -100);
        await expect(page.locator('#importOffset')).toHaveValue('+00:01.00');
        await page.mouse.wheel(0, 100);
        await expect(page.locator('#importOffset')).toHaveValue('00:00.00');
        await page.locator('#importOffsetOk').click();
        await expect(page.locator('#toast')).toContainText('Imported from Match');
        const { events: got, ...rest } = await studio(page, 'fv_b');
        expect(got.map(e => e[1])).toEqual([0.5, 1.5, 2]);
        expect(got[0][0]).toBe('offense');
        expect(await page.evaluate(() => Analysis.load('fv_b').events.filter(e => e.typeId === Analysis.END).length)).toBe(1);
        expect(rest).toEqual({ lineups: [1], best: [2], drawings: [2.5, 3.2] });
    });

    test('a phase from before the start begins at 0:00; with another offset it is whole again', async ({ page }) => {
        await fill(page);
        await pick(page);
        await finish(page, '-1');
        const phases = async () => (await studio(page, 'fv_b')).events.filter(e => ['offense', 'defense'].includes(e[0]));
        expect(await phases()).toEqual([['offense', 0], ['defense', 0.5]]);
        await editOffset(page, '0');
        expect(await phases()).toEqual([['offense', 0.5], ['defense', 1.5]]);
    });

    test('only the notes: no offset is asked', async ({ page }) => {
        await pick(page);
        await page.locator('#importPickNone').click();
        await line(page, 'Notes').locator('input').check();
        await page.locator('#importPickNext').click();
        await expect(page.locator('#toast')).toContainText('Imported from Match');
        await expect(page.locator('#importOffsetDialog')).not.toHaveClass(/active/);
        expect((await state(page)).to).toEqual({ name: 'Second camera', notes: 'Final', events: [], voices: [] });
    });

    test('Reset takes deleted events out of the collections', async ({ page }) => {
        await fill(page);
        await openSettings(page, 'fv_a');
        await page.locator('#resetMetadata').click();
        await line(page, 'Events').locator('input').check();
        await page.locator('#importPickNext').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#toast')).toContainText('Metadata deleted');
        const left = await studio(page, 'fv_a');
        expect(left.best).toEqual([]);
        expect(left.events.map(e => e[1])).toEqual([0.5, 1.5, 3]);
    });

    test('Edit offset: an event waits while its event type is gone', async ({ page }) => {
        await pick(page);
        await finish(page, '-3');
        const id = await page.evaluate(() => Analysis.load('fv_a').events[0].typeId);
        await change(page, 'fv_b', `a.types = a.types.filter(t => t.id !== '${id}')`);
        await editOffset(page, '0');
        expect((await state(page)).to).toMatchObject({ events: [], voices: [1] });
        await change(page, 'fv_b', `a.types.push(Analysis.load('fv_a').type('${id}'))`);
        await editOffset(page, '1');
        expect((await state(page)).to).toMatchObject({ events: [3], voices: [2] });
        // Outside again: the voice waits with its sound
        await editOffset(page, '-3');
        expect((await state(page)).to).toMatchObject({ events: [], voices: [] });
        await editOffset(page, '0');
        expect((await state(page)).to).toMatchObject({ events: [2], voices: [1] });
    });

    // Both videos in sync, all settings closed
    const connect = (page, source, target, offset) => page.evaluate(([from, to, by]) => (
        window.sportsDashcamApp.videoLinks.connect(from, to, by, { kinds: ['events', 'phases', 'lineups', 'collections'], skip: [] })
    ), [source, target, offset]);

    test('in sync: collections keep what is outside of the other video; a type still in use stays', async ({ page }) => {
        await fill(page);
        await change(page, 'fv_a', "a.collect(a.collections.find(c => c.name === 'Best').id, [a.addEvent('goal', 'team-a', 3.5).id])");
        await change(page, 'fv_b', "a.addEvent('highlight', 'team-a', 0.5)"); // before the start of "Match"
        await connect(page, 'fv_a', 'fv_b', 1);
        expect((await studio(page, 'fv_b')).best).toEqual([3]); // the goal is after its end
        await change(page, 'fv_b', "a.collect(a.collections.find(c => c.name === 'Best').id, [a.addEvent('foul', 'team-a', 2).id])");
        await expect.poll(async () => (await studio(page, 'fv_a')).best.sort()).toEqual([1, 2, 3.5]);
        const kept = await page.evaluate(() => {
            const a = Analysis.load('fv_a');
            a.types = a.types.filter(t => t.id !== 'highlight');
            a.save('fv_a');
            window.sportsDashcamApp.videoLinks.look();
            const b = Analysis.load('fv_b');
            return b.types.some(t => t.id === 'highlight') && b.events.some(e => e.typeId === 'highlight');
        });
        expect(kept).toBe(true);
    });

    test('in sync: both changed the same event, the first video wins; one is deleted, the other keeps its data', async ({ page }) => {
        await connect(page, 'fv_a', 'fv_b', 0);
        const times = await page.evaluate(() => {
            const move = (id, time) => {
                const a = Analysis.load(id);
                a.events[0].time = time;
                a.save(id);
            };
            move('fv_a', 1.5);
            move('fv_b', 2.5);
            window.sportsDashcamApp.videoLinks.look();
            return ['fv_a', 'fv_b'].map(id => Analysis.load(id).events[0].time);
        });
        expect(times).toEqual([1.5, 1.5]);
        // The other way round: no circle, the old link ends
        await connect(page, 'fv_b', 'fv_a', 0);
        expect(await page.evaluate(() => window.sportsDashcamApp.videoLinks.links.map(l => l.source))).toEqual(['fv_b']);
        // Reset says that the other video changes too
        await openSettings(page, 'fv_a');
        await page.locator('#resetMetadata').click();
        await page.locator('#importPickAll').click();
        await page.locator('#importPickNext').click();
        await expect(page.locator('#modalMessage')).toContainText('What is in sync is also deleted in "Second camera".');
        await page.locator('#modalCancel').click();
        await page.locator('#cancelImportPick').click();
        await page.locator('#cancelItemSettings').click();
        // It is being deleted, and the sync looks just now: the data does not come back
        expect(await page.evaluate(() => {
            const all = Analysis.readAll();
            delete all.fv_b;
            localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
            window.sportsDashcamApp.videoLinks.look();
            return Analysis.has('fv_b');
        })).toBe(false);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.fullVideoUI.removeFullVideo(app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === 'fv_b').id);
        });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.videoLinks.links.length)).toBe(0);
        expect(await page.evaluate(() => Analysis.load('fv_a').events.map(e => e.time))).toEqual([1.5]);
    });

    test('something fails: the app says so', async ({ page }) => {
        const fail = (on) => page.evaluate((broken) => {
            const { deviceSync } = window.sportsDashcamApp;
            if (broken) deviceSync.putOwn = () => Promise.reject(new Error('Disk full'));
            else delete deviceSync.putOwn;
        }, on);
        const told = async () => {
            await expect(page.locator('#modalMessage')).toHaveText('Disk full');
            await page.locator('#modalOk').click();
        };
        // The import, also without a picture of the video
        await page.evaluate(() => { window.sportsDashcamApp.cacheManager.getPlayableClip = () => Promise.reject(new Error('gone')); });
        await fail(true);
        await pick(page);
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importVideoMessage')).toContainText('The video could not be loaded.');
        await page.locator('#importOffsetOk').click();
        await told();
        await fail(false);
        await page.locator('#cancelItemSettings').click();
        await pick(page);
        await finish(page, '0');
        // Edit offset
        await fail(true);
        await page.locator('#itemVideoLinks').getByText('Edit offset').click();
        await expect(page.locator('#importOffsetDialog')).toHaveClass(/active/); // the one before may still fade out
        await page.locator('#importOffsetDialog [data-by="1"]').click();
        await page.locator('#importOffsetOk').click();
        await told();
        // Reset
        await page.locator('#resetMetadata').click();
        await page.locator('#importPickAll').click();
        await page.locator('#importPickNext').click();
        await page.locator('#modalOk').click();
        await told();
        expect(await events(page, 'to')).toEqual([2]);
        await page.locator('#cancelItemSettings').click();
        // A link that cannot be saved: only a note in the console, the videos stay the same
        await connect(page, 'fv_a', 'fv_b', 0);
        const warned = page.waitForEvent('console', m => m.text().includes('A link of two videos was not saved'));
        await page.evaluate(() => { window.sportsDashcamApp.cacheManager.putSync = () => Promise.reject(new Error('Disk full')); });
        await change(page, 'fv_a', ADD(3));
        await warned;
        expect(await events(page, 'to')).toEqual([2, 3]);
    });

    test('the own data of a live scene: only a voice, no drawings', async ({ page }) => {
        const got = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await VideoMetadata.putOwn(app, { analysis: null, editor: null, voices: [{ time: 1, duration: 1, type: 'audio/webm', data: btoa('voice') }] }, 'clip_x', 0.5);
            const [voice] = await app.cacheManager.getVoices('clip_x');
            return [voice.time, await voice.blob.text(), EditorDrawing.readStored().clip_x ?? null];
        });
        expect(got).toEqual([1.5, 'voice', null]);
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
