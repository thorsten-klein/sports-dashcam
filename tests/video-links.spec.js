const { test, expect } = require('./test-config');

// One long video (12 s) and its three parts (4 s each) in sync: each part has its
// own offset. Stop sync: keep or drop the metadata.

const START = Date.UTC(2026, 11, 20, 15, 0, 0);
const KINDS = ['events', 'phases', 'lineups', 'collections'];

const ready = async (page) => {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
};

const setup = async (page) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ready(page);
    await page.evaluate(async (START) => {
        const app = window.sportsDashcamApp;
        const picture = window.__jpeg(Object.assign(document.createElement('canvas'), { width: 64, height: 36 }), 0.5);
        for (const [i, [id, duration]] of [['long', 12], ['p1', 4], ['p2', 4], ['p3', 4]].entries()) {
            const frameCount = duration * 10;
            const meta = { type: 'mjpeg-full-video', duration, frameCount };
            await app.cacheManager.storeClip(id, `cam_${id}`, Array.from({ length: frameCount }, () => picture), { ...meta, startTime: START + i * 1000 });
            const video = app.fullVideoManager.addFullVideo(`cam_${id}`, id, { sessionId: id, ...meta }, START + i * 1000);
            video.filename = `Video ${id}`;
            app.fullVideoManager.saveToStorage();
            app.fullVideoUI.renderFullVideo(video);
        }
        app.fullVideoUI.updateFullVideosEmptyState();
    }, START);
    await page.locator('#fullVideosTab').click();
};

/** Add events: { video: [[type, time], ...] }. */
const add = (page, list) => page.evaluate((all) => Object.entries(all).forEach(([id, events]) => {
    const a = Analysis.load(id);
    events.forEach(([type, time]) => a.addEvent(type, 'team-a', time));
    a.save(id);
}), list);

const connect = (page, source, target, offset) => page.evaluate(([from, to, by, kinds]) => (
    window.sportsDashcamApp.videoLinks.connect(from, to, by, { kinds, skip: [] })), [source, target, offset, KINDS]);

const setOffset = (page, source, offset) => page.evaluate(([id, by]) => {
    const { videoLinks } = window.sportsDashcamApp;
    return videoLinks.setOffset(videoLinks.links.find(l => l.source === id), by);
}, [source, offset]);

/** The events of all videos, as text: "goal 1". */
const all = (page) => page.evaluate(() => Object.fromEntries(['long', 'p1', 'p2', 'p3'].map(id => [
    id, Analysis.load(id).events.sort((a, b) => a.time - b.time).map(e => `${e.typeId} ${e.time}`)])));
const expectAll = (page, wanted) => expect.poll(() => all(page)).toMatchObject(wanted);

const openSettings = (page, id) => page.locator(`#fullvideo-${id} .scene-settings`).click();
const closeSettings = (page) => page.locator('#cancelItemSettings').click();
const row = (page, name) => page.locator('#itemVideoLinks .video-link').filter({ hasText: name });

const PARTS = { p1: [['goal', 1], ['offense', 3]], p2: [['defense', 0], ['goal', 2]], p3: [['goal', 1]] };
const LINKED = {
    long: ['goal 1', 'offense 3', 'defense 4', 'goal 6', 'goal 9'],
    p1: ['goal 1', 'offense 3'],
    p2: ['defense 0', 'goal 2'],
    p3: ['defense 0', 'goal 1'] // the phase of the part before runs on
};
const linkParts = async (page) => {
    await add(page, PARTS);
    await connect(page, 'p1', 'long', 0);
    await connect(page, 'p2', 'long', 4);
    await connect(page, 'p3', 'long', 8);
};

test.describe('A long video in sync with its parts', () => {
    test.beforeEach(async ({ page }) => setup(page));

    test('the parts have the data: the long video gets all; later changes go both ways, also after a reload', async ({ page }) => {
        await linkParts(page);
        await expectAll(page, LINKED);
        await add(page, { long: [['foul', 7]], p3: [['foul', 3]] });
        const more = {
            long: ['goal 1', 'offense 3', 'defense 4', 'goal 6', 'foul 7', 'goal 9', 'foul 11'],
            p1: LINKED.p1, p2: ['defense 0', 'goal 2', 'foul 3'], p3: ['defense 0', 'goal 1', 'foul 3']
        };
        await expectAll(page, more);
        await page.reload();
        await ready(page);
        expect(await page.evaluate(() => window.sportsDashcamApp.videoLinks.links.length)).toBe(3);
        await add(page, { p1: [['foul', 2]] });
        await expectAll(page, { ...more, long: ['goal 1', 'foul 2', ...more.long.slice(1)], p1: ['goal 1', 'foul 2', 'offense 3'] });
    });

    test('the long video has the data: each part gets its own piece', async ({ page }) => {
        await add(page, { long: [['goal', 1], ['offense', 3], ['defense', 4], ['goal', 6], ['goal', 9]] });
        await connect(page, 'long', 'p1', 0);
        await connect(page, 'long', 'p2', -4);
        await connect(page, 'long', 'p3', -8);
        await expectAll(page, LINKED);
        await add(page, { p2: [['foul', 1]] });
        await expectAll(page, { ...LINKED, long: ['goal 1', 'offense 3', 'defense 4', 'foul 5', 'goal 6', 'goal 9'], p2: ['defense 0', 'foul 1', 'goal 2'] });
    });

    test('a phase that runs on into the next part: changed or deleted there, it keeps its start', async ({ page }) => {
        await linkParts(page);
        await expectAll(page, LINKED);
        const change = (run) => page.evaluate((code) => {
            const a = Analysis.load('p3');
            new Function('a', code)(a);
            a.save('p3');
            window.sportsDashcamApp.videoLinks.look();
        }, run);
        await change("a.events.find(e => e.typeId === 'defense').time = 0.5");
        await expectAll(page, LINKED);
        await change("a.events = a.events.filter(e => e.typeId !== 'defense')");
        await expectAll(page, LINKED);
        // An own phase at the start of the part takes its place
        await change("a.addEvent('offense', 'team-a', 0)");
        await expectAll(page, { ...LINKED, long: ['goal 1', 'offense 3', 'defense 4', 'goal 6', 'offense 8', 'goal 9'], p3: ['offense 0', 'goal 1'] });
    });

    test('a wrong offset of one part: each event keeps its time in the video it was made in', async ({ page }) => {
        await add(page, { p1: [['goal', 1], ['goal', 3.5]], p2: [['foul', 0.5]] });
        await connect(page, 'p1', 'long', 0);
        await connect(page, 'p2', 'long', 2); // wrong: it is 4
        await add(page, { long: [['penalty', 5]] });
        await expectAll(page, { long: ['goal 1', 'foul 2.5', 'goal 3.5', 'penalty 5'], p1: ['goal 1', 'foul 2.5', 'goal 3.5'], p2: ['foul 0.5', 'goal 1.5', 'penalty 3'] });
        await setOffset(page, 'p2', 4);
        await expectAll(page, { long: ['goal 1', 'goal 3.5', 'foul 4.5', 'penalty 5'], p1: ['goal 1', 'goal 3.5'], p2: ['foul 0.5', 'penalty 1'] });
        // Imported again with another offset: the same link
        await connect(page, 'p2', 'long', 5);
        await expectAll(page, { long: ['goal 1', 'goal 3.5', 'penalty 5', 'foul 5.5'], p2: ['penalty 0', 'foul 0.5'] });
        expect(await page.evaluate(() => window.sportsDashcamApp.videoLinks.links.length)).toBe(2);
        // No circle: the part is linked over the long video already, that link ends
        await connect(page, 'p1', 'p2', -4);
        expect(await page.evaluate(() => window.sportsDashcamApp.videoLinks.links.map(l => `${l.source} ${l.target}`))).toEqual(['p1 long', 'p1 p2']);
    });

    test('linked before the first event: an empty video is offered, later events are synced', async ({ page }) => {
        await openSettings(page, 'long');
        await page.locator('#importMetadata').click();
        await expect(page.locator('#metadataSourceList')).toHaveText('No other video has metadata yet.');
        await page.locator('#metadataModeSync').check();
        await expect(page.locator('#metadataSourceList .phone-import-row')).toHaveCount(3);
        await page.locator('#metadataSourceList .phone-import-row', { hasText: 'Video p2' }).locator('button').click();
        await expect(page.locator('#importTree')).toHaveText('Nothing here yet. What you add later is synced.');
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importOffsetDialog')).toHaveClass(/active/);
        await expect(page.locator('#importItems')).toHaveText('Nothing here yet. What you add later is synced.');
        await page.locator('#importOffset').fill('4');
        await page.locator('#importOffset').press('Tab');
        await page.locator('#importOffsetOk').click();
        await expect(row(page, 'Video p2')).toContainText('Offset +00:04.00');
        await closeSettings(page);
        await add(page, { p2: [['goal', 1]], long: [['foul', 6]] });
        await expectAll(page, { long: ['goal 5', 'foul 6'], p2: ['goal 1', 'foul 2'] });
        // The other one is empty, this one has data: it goes there
        await connect(page, 'p3', 'p2', 0);
        await expectAll(page, { p3: ['goal 1', 'foul 2'] });
    });

    test('a kind that is left out is not synced, a kind that comes later is', async ({ page }) => {
        await add(page, { p1: [['goal', 1], ['offense', 2]] });
        await openSettings(page, 'long');
        await page.locator('#importMetadata').click();
        await page.locator('#metadataModeSync').check();
        await page.locator('#metadataSourceList .phone-import-row', { hasText: 'Video p1' }).locator('button').click();
        await page.locator('#importTree .import-line', { hasText: 'Phases' }).locator('input').uncheck();
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importOffsetDialog')).toHaveClass(/active/);
        await page.locator('#importOffsetOk').click();
        await expect(page.locator('#toast')).toContainText('Imported from Video p1');
        await closeSettings(page);
        await page.evaluate(() => {
            const a = Analysis.load('p1');
            a.addEvent('defense', 'team-a', 3);
            a.substitute('team-a', 1.5, [], ['3']);
            a.save('p1');
        });
        await expect.poll(() => page.evaluate(() => Analysis.load('long').lineups.map(l => l.time))).toEqual([1.5]);
        await expectAll(page, { long: ['goal 1'], p1: ['goal 1', 'offense 2', 'defense 3'] });
    });

    test('Stop sync: Cancel, keep, drop; from the long video and from a part', async ({ page }) => {
        await linkParts(page);
        await expectAll(page, LINKED);
        await add(page, { long: [['foul', 7], ['foul', 10]] });
        await page.evaluate(() => {
            const a = Analysis.load('long');
            a.collect(a.addCollection('Best'), a.events.filter(e => ['goal', 'foul'].includes(e.typeId)).map(e => e.id));
            a.save('long');
        });
        const long = ['goal 1', 'offense 3', 'defense 4', 'goal 6', 'foul 7', 'goal 9', 'foul 10'];
        await expectAll(page, { long, p2: ['defense 0', 'goal 2', 'foul 3'], p3: ['defense 0', 'goal 1', 'foul 2'] });
        await openSettings(page, 'long');
        await expect(page.locator('#itemVideoLinks .video-link')).toHaveCount(3);
        const stop = async (name, answer) => {
            await row(page, name).getByText('Stop sync').click();
            await expect(page.locator('#stopSyncOther')).toHaveText(name);
            await page.locator(answer).click();
            await expect(page.locator('#stopSyncDialog')).not.toHaveClass(/active/);
        };
        await stop('Video p1', '#cancelStopSync');
        await expect(row(page, 'Video p1')).toContainText('In sync with');
        // Keep: a copy from now on
        await stop('Video p1', '#stopSyncKeep');
        await expect(row(page, 'Video p1')).toContainText('Imported from');
        expect((await all(page)).long).toEqual(long);
        // Drop: what is from part 2 goes, the own foul stays. Part 2 does not change
        await stop('Video p2', '#stopSyncDrop');
        await expect(row(page, 'Video p2')).toHaveCount(0);
        const left = ['goal 1', 'offense 3', 'foul 7', 'goal 9', 'foul 10'];
        expect(await all(page)).toMatchObject({ long: left, p2: ['defense 0', 'goal 2', 'foul 3'] });
        expect(await page.evaluate(() => {
            const a = Analysis.load('long');
            return a.collections.find(c => c.name === 'Best').events.map(id => a.event(id)?.time).sort((x, y) => x - y);
        })).toEqual([1, 7, 9, 10]);
        await closeSettings(page);
        // From the part: what is from the long video goes
        await expectAll(page, { p3: ['offense 0', 'goal 1', 'foul 2'] });
        await openSettings(page, 'p3');
        await stop('Video long', '#stopSyncDrop');
        await expect(page.locator('#itemVideoLinks .video-link')).toHaveCount(0);
        await closeSettings(page);
        await add(page, { p1: [['penalty', 2]], p3: [['penalty', 3]] });
        await page.waitForTimeout(1500);
        expect(await all(page)).toMatchObject({ long: left, p3: ['goal 1', 'penalty 3'] });
    });

    test('Drop also deletes what was copied with the sync; an error is told', async ({ page }) => {
        await add(page, { p1: [['goal', 1]] });
        await page.evaluate(() => {
            const drawings = EditorDrawing.readStored();
            drawings.p1 = { freezes: [{ id: 'f1', time: 2, duration: 1 }], drawings: [{ id: 'd1', tool: 'arrow', time: 2, color: '#FFFFFF', width: 4, points: [[0.1, 0.1], [0.5, 0.5]] }], calibration: null };
            localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(drawings));
        });
        await openSettings(page, 'long');
        await page.locator('#importMetadata').click();
        await page.locator('#metadataModeSync').check();
        await page.locator('#metadataSourceList .phone-import-row', { hasText: 'Video p1' }).locator('button').click();
        await page.locator('#importPickNext').click();
        await expect(page.locator('#importOffsetDialog')).toHaveClass(/active/);
        await page.locator('#importOffsetOk').click();
        await expect(row(page, 'Video p1')).toHaveCount(1); // the link and the copy: one line
        const drawings = () => page.evaluate(() => (EditorDrawing.readStored().long?.drawings || []).length);
        expect(await drawings()).toBe(1);
        const drop = async () => {
            await row(page, 'Video p1').getByText('Stop sync').click();
            await page.locator('#stopSyncDrop').click();
        };
        await page.evaluate(() => {
            const { videoLinks } = window.sportsDashcamApp;
            videoLinks.unlink = () => Promise.reject(new Error('Disk full'));
        });
        await drop();
        await expect(page.locator('#modalMessage')).toHaveText('Disk full');
        await page.locator('#modalOk').click();
        expect((await all(page)).long).toEqual(['goal 1']);
        await page.evaluate(() => { delete window.sportsDashcamApp.videoLinks.unlink; });
        await drop();
        await expect(page.locator('#toast')).toContainText('Sync stopped');
        expect(await drawings()).toBe(0);
        expect(await all(page)).toMatchObject({ long: [], p1: ['goal 1'] });
    });
});
