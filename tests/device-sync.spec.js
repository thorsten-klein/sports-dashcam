const { test, expect } = require('./test-config');
const { DeviceNet } = require('./device-net');

// Two devices, each with its own storage: link them, copy a video, edit it on
// both, also at the same time and without a connection, and solve conflicts.

const START = Date.UTC(2026, 11, 20, 15, 0, 0);

// `id`: the device with the smaller one leads the merge
const open = async (net, page, name, id) => {
    await net.add(page);
    await page.addInitScript(([n, i]) => {
        if (!localStorage.getItem('sportsDashcam_devices')) localStorage.setItem('sportsDashcam_devices', JSON.stringify({ name: n, id: `sdc-${i.repeat(16)}` }));
        document.addEventListener('DOMContentLoaded', () => { DeviceLinks.CALL_MS = 200; DeviceSync.LOOK_MS = 150; });
    }, [name, id]);
    await page.goto('/');
    await ready(page);
};
const ready = async (page) => {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
};

// An MJPEG full video of 10 s with an event, a drawing with a shape, a voice and a live scene
const addMatch = (page) => page.evaluate(async (START) => {
    const app = window.sportsDashcamApp;
    const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
    const picture = window.__jpeg(canvas, 0.5);
    const store = (id, type, seconds, start) => app.cacheManager.storeClip(id, 'cam', Array.from({ length: seconds * 10 }, () => picture), { type, startTime: start, duration: seconds, frameCount: seconds * 10 });
    await store('fv', 'mjpeg-full-video', 10, START);
    const video = app.fullVideoManager.addFullVideo('cam', 'Cam', { sessionId: 'fv', type: 'mjpeg-full-video', duration: 10, frameCount: 100, size: 1000, thumbnail: canvas.toDataURL() }, START);
    video.filename = 'Match';
    video.notes = 'Final';
    app.fullVideoManager.saveToStorage();
    TeamLibrary.save([{ id: 'lib_e', name: 'Eagles', color: '#1e88e5', squad: [{ id: 'p7', number: '7', name: 'Ann' }, { id: 'p9', number: '9', name: 'Tom' }] }]);
    const a = Analysis.load('fv');
    Analysis.takeTeam(a.teams[0], TeamLibrary.team('lib_e'));
    a.addEvent('goal', a.teams[0].id, 5).id = 'ev-goal';
    a.save('fv');
    const all = EditorDrawing.readStored();
    all.fv = { freezes: [{ time: 3, duration: 1 }], drawings: [{ tool: 'arrow', time: 3, color: '#FFFFFF', width: 4, points: [[0.1, 0.1], [0.5, 0.5]] }], calibration: null };
    localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(all));
    await app.cacheManager.putVoice({ id: 'v1', clipId: 'fv', time: 1, duration: 1, freeze: true, blob: new Blob(['voice'], { type: 'audio/webm' }) });
    await store('clip_t', 'tag', 2, START + 6000);
    const scene = app.sceneManager.addScene('cam', 'Cam', { filename: 'Save', clipId: 'clip_t', duration: 2, preTagDuration: 1, postTagDuration: 1, isMjpeg: true, label: 'B' });
    Object.assign(scene, { id: 'tag_1', timestamp: new Date(START + 6000).toISOString() });
    app.sceneManager.saveToStorage();
    app.fullVideoUI.loadFullVideos();
    app.fullVideoUI.updateFullVideosEmptyState();
}, START);

const openDevices = async (page) => {
    await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
    await page.locator('#devicesSettingsTab').click();
};
// `shows` shows the QR code, `scans` scans it in the app
const link = async (shows, scans) => {
    await openDevices(shows);
    await shows.locator('#showLinkCode').click();
    const code = await shows.locator('#deviceLink').getAttribute('href');
    await expect(shows.locator('#deviceQr svg')).toHaveAttribute('data-text', code);
    await openDevices(scans);
    await scans.evaluate((text) => { window.sportsDashcamApp.qrScanner.scan = async (options) => { window.__scanOptions = options; return text; }; }, code);
    await scans.locator('#scanLinkCode').click();
    await expect(scans.locator('#modalMessage')).toContainText('Link this device');
    await scans.locator('#modalOk').click();
    await expect(shows.locator('#modalMessage')).toContainText('Link with');
    await shows.locator('#modalOk').click();
    for (const page of [shows, scans]) {
        await expect(page.locator('#toast')).toContainText('Linked with');
        await expect(page.locator('.device-row')).toHaveCount(1);
        await expect(page.locator('.device-row .remote-state')).toHaveText('Connected');
        await page.locator('#closeSettings').click();
    }
};
const connected = (page) => expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size), { timeout: 10000 }).toBeGreaterThan(0);
const importMatch = async (page) => {
    await connected(page);
    await page.locator('#fullVideosTab').click();
    await page.locator('#importFullVideosBtn').click();
    await page.locator('.context-menu').getByText('From linked device').click({ timeout: 5000 });
    await page.locator('#deviceImportList [data-import]').click();
    await expect(page.locator('#deviceImportList [data-import]')).toHaveText(/Done/);
    await page.locator('#cancelDeviceImport').click();
};
const records = (page) => page.evaluate(() => window.sportsDashcamApp.deviceSync.records('fv'));
// With the first device
const status = (page) => page.evaluate(async () => {
    const { deviceSync } = window.sportsDashcamApp;
    return (await deviceSync.status('fv', deviceSync.links.list()[0].id))?.text;
});
const conflicts = (page) => page.evaluate(() => window.sportsDashcamApp.deviceSync.pairs('fv')[0]?.conflicts.length);
// Video Settings → Sync with: the button of a device
const syncButton = (page, name) => page.locator('.sync-device', { hasText: name });
// Both have the same: the list of what differs is empty
const equal = async (pc, tablet) => {
    await expect.poll(async () => {
        const [a, b] = [await records(pc), await records(tablet)];
        return pc.evaluate(([x, y]) => [...new Set([...Object.keys(x), ...Object.keys(y)])].filter(k => !SyncMerge.same(x[k], y[k]))
            .flatMap(k => (x[k] && y[k] ? Object.keys({ ...x[k], ...y[k] }).filter(f => !SyncMerge.same(x[k][f], y[k][f])).map(f => `${k} ${f}: ${SyncMerge.text(x[k][f])} / ${SyncMerge.text(y[k][f])}`) : [`${k}: only on ${x[k] ? 'the first' : 'the second'}`])), [a, b]);
    }, { timeout: 10000 }).toEqual([]);
};
// Change an event as the Studio saves it
const edit = (page, change) => page.evaluate((c) => {
    const a = Analysis.load('fv');
    if (c.remove) a.removeEvent(c.remove);
    if (c.add) a.addEvent(c.add.type, null, c.add.time).id = c.add.id;
    if (c.update) a.updateEvent('ev-goal', c.update);
    a.save('fv');
}, change);
const apart = async (net, ...pages) => {
    net.cut();
    for (const page of pages) await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(0);
};

for (const leader of ['PC', 'Tablet']) test.describe(`Linked devices, the ${leader} leads the merge`, () => {
    let net;
    test.beforeEach(async ({ page, tablet }) => {
        test.slow();
        net = new DeviceNet();
        await open(net, page, 'PC', leader === 'PC' ? '1' : '2');
        await open(net, tablet, 'Tablet', leader === 'PC' ? '2' : '1');
    });

    for (const [title, order] of [['the PC shows the code, the tablet scans it', (pc, tablet) => [pc, tablet]], ['the tablet shows the code, the PC scans it', (pc, tablet) => [tablet, pc]]]) {
        test(`${title}: linked, also after a reload`, async ({ page, tablet }) => {
            const [shows, scans] = order(page, tablet);
            await link(shows, scans);
            expect(await scans.evaluate(() => window.__scanOptions)).toEqual({ facingMode: 'environment' });
            const names = (p) => p.evaluate(() => window.sportsDashcamApp.deviceSync.links.list().map(d => d.name));
            expect([await names(page), await names(tablet)]).toEqual([['Tablet'], ['PC']]);
            await page.reload();
            await ready(page);
            await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.list()[0].connected)).toBe(true);
        });
    }

    test('import: the video comes with all its data; then both stay the same, live', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await importMatch(tablet);
        await equal(page, tablet);
        const got = await tablet.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const clip = await app.cacheManager.getClip('fv');
            const [voice] = await app.cacheManager.getVoices('fv');
            return { frames: clip.data.length, voice: await voice.blob.text(), scenes: app.sceneManager.getAllScenes().map(t => t.id), team: TeamLibrary.load().map(t => t.name), pieces: (await app.cacheManager.getPieces('fv')).length };
        });
        expect(got).toEqual({ frames: 100, voice: 'voice', scenes: ['tag_1'], team: ['Eagles'], pieces: 0 });
        await expect(tablet.locator('.sync-state')).toHaveText(/In sync with PC/);
        // Also what is stored is the same, not only what is compared
        const stored = (p) => p.evaluate(() => {
            const app = window.sportsDashcamApp;
            const { id, thumbnail, ...video } = app.deviceSync.video('fv');
            return { video, analysis: Analysis.readAll().fv, editor: EditorDrawing.readStored().fv, scene: { ...app.sceneManager.getScene('tag_1'), durationKnown: true } };
        });
        expect(await stored(tablet)).toEqual(await stored(page));

        await edit(page, { add: { type: 'foul', time: 7, id: 'ev-pc' } });
        await expect.poll(async () => Boolean((await records(tablet))['events/ev-pc'])).toBe(true);
        await edit(tablet, { update: { time: 6 } });
        await expect.poll(async () => (await records(page))['events/ev-goal'].time).toBe(6);
        await equal(page, tablet);
    });

    test('apart: different things merge without a question', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await importMatch(tablet);
        await equal(page, tablet);
        await apart(net, page, tablet);
        await edit(page, { add: { type: 'foul', time: 7, id: 'ev-pc' }, update: { time: 5.5 } });
        await edit(tablet, { add: { type: 'corner-kick', time: 8, id: 'ev-tab' }, update: { note: 'left foot' } });
        await expect.poll(() => status(tablet)).toMatch(/PC not connected · 2 changes waiting/);
        net.join();
        await expect.poll(async () => { const r = await records(page); return [Boolean(r['events/ev-tab']), r['events/ev-goal'].note, r['events/ev-goal'].time]; }).toEqual([true, 'left foot', 5.5]);
        await equal(page, tablet);
        expect([await conflicts(page), await conflicts(tablet)]).toEqual([0, 0]);
    });

    for (const [title, solver, mine, time] of [['on the PC, its own', 0, true, 6], ['on the PC, the one of the tablet', 0, false, 7], ['on the tablet, its own', 1, true, 7], ['on the tablet, the one of the PC', 1, false, 6]]) {
        test(`the same field changed on both: a conflict; solved ${title}`, async ({ page, tablet }) => {
            await addMatch(page);
            await link(page, tablet);
            await importMatch(tablet);
            await equal(page, tablet);
            await apart(net, page, tablet);
            await edit(page, { update: { time: 6 } });
            await edit(tablet, { update: { time: 7 } });
            net.join();
            for (const p of [page, tablet]) await expect.poll(() => conflicts(p), { timeout: 10000 }).toBe(1);
            // Nothing is lost until then
            expect([(await records(page))['events/ev-goal'].time, (await records(tablet))['events/ev-goal'].time]).toEqual([6, 7]);
            const at = [page, tablet][solver];
            await at.locator('#fullVideosTab').click();
            await at.locator('button.sync-state').click();
            const box = at.locator('.sync-conflict');
            await expect(box.locator('strong')).toHaveText(/Event Goal · .* · Time/);
            await expect(box.locator('.sync-before')).toHaveText('Before: 0:05.00');
            await box.locator(`[data-side="${mine ? 'mine' : 'other'}"]`).click();
            await expect(at.locator('#syncDialog')).not.toHaveClass(/active/);
            await equal(page, tablet);
            expect((await records(page))['events/ev-goal'].time).toBe(time);
            expect([await conflicts(page), await conflicts(tablet)]).toEqual([0, 0]);
        });
    }

    const linked = async (page, tablet) => {
        await addMatch(page);
        await link(page, tablet);
        await importMatch(tablet);
        await equal(page, tablet);
    };

    test('the line breaks during the copy: it goes on where it stopped', async ({ page, tablet }) => {
        await addMatch(page);
        await page.evaluate(() => { DeviceSync.PIECE_BYTES = 2000; });
        await tablet.evaluate(() => { DeviceSync.PIECE_BYTES = 2000; DeviceSync.AT_ONCE = 1; });
        await link(page, tablet);
        const asked = [];
        net.onData = (m) => {
            if (m.t !== 'ask' || m.type !== 'piece') return true;
            asked.push(m.data.offset);
            return asked.length !== 5;
        };
        await tablet.locator('#fullVideosTab').click();
        await tablet.locator('#importFullVideosBtn').click();
        await tablet.locator('.context-menu').getByText('From linked device').click();
        const button = tablet.locator('#deviceImportList [data-import]');
        await button.click();
        await expect(button).toHaveText(/Go on/);
        await expect(tablet.locator('#toast')).toContainText('Copy failed: The connection was lost');
        expect(await tablet.evaluate(() => window.sportsDashcamApp.fullVideoManager.getCount())).toBe(0);
        net.join();
        const again = [];
        net.onData = (m) => { if (m.type === 'piece') again.push(m.data.offset); return true; };
        await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(1);
        await button.click();
        await expect(button).toHaveText(/Done/);
        expect(again[0]).toBe(8000); // the first four are here
        await equal(page, tablet);
        expect(await tablet.evaluate(async () => (await window.sportsDashcamApp.cacheManager.getClip('fv')).data.length)).toBe(100);
    });

    test('Import: thumbnails; Abort leaves nothing behind; closed and opened again it still shows the copy', async ({ page, tablet }) => {
        await addMatch(page);
        for (const p of [page, tablet]) await p.evaluate(() => { DeviceSync.PIECE_BYTES = 2000; });
        await link(page, tablet);
        await page.evaluate(() => { // slow: each piece waits until the test lets it go
            const { handlers } = window.sportsDashcamApp.deviceSync.links;
            const { piece } = handlers;
            window.__go = false;
            handlers.piece = async (data) => {
                while (!window.__go && data.offset >= 4000) await new Promise(r => setTimeout(r, 20));
                return piece(data);
            };
        });
        const openImport = () => tablet.evaluate(() => { window.sportsDashcamApp.deviceUI.openImport(); });
        const button = tablet.locator('#deviceImportList [data-import]');
        const abort = tablet.locator('#deviceImportList [data-abort]');
        await openImport();
        await expect(tablet.locator('.device-import-thumbnail')).toHaveAttribute('src', /^data:image\//);
        await expect(abort).toBeHidden();
        await button.click();
        await expect(button).toHaveText(/[1-9]\d* %/);
        await expect(button).toBeDisabled();
        await tablet.locator('#cancelDeviceImport').click();
        await openImport();
        await expect(button).toHaveText(/[1-9]\d* %/);
        await abort.click();
        await expect(abort).toBeDisabled(); // the pieces on their way still come
        await page.evaluate(() => { window.__go = true; });
        await expect(tablet.locator('#toast')).toContainText('Copy aborted');
        await expect(button).toHaveText(/Import/);
        await expect(abort).toBeHidden();
        const left = await tablet.evaluate(async () => {
            const { cacheManager, fullVideoManager, deviceSync } = window.sportsDashcamApp;
            return [(await cacheManager.getPieces('fv')).length, Boolean(await cacheManager.getClip('fv')), fullVideoManager.getCount(), deviceSync.syncs.size];
        });
        expect(left).toEqual([0, false, 0, 0]);
        await button.click(); // and once more, to the end
        await expect(button).toHaveText(/Done/);
        await equal(page, tablet);
    });

    test('Import: no thumbnail there, or an older app without them: the row works', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        const openImport = () => tablet.evaluate(() => window.sportsDashcamApp.deviceUI.openImport());
        await page.evaluate(() => { window.sportsDashcamApp.deviceSync.video('fv').thumbnail = null; });
        await openImport();
        await expect(tablet.locator('.device-import-thumbnail')).not.toHaveAttribute('src', /./);
        await page.evaluate(() => { delete window.sportsDashcamApp.deviceSync.links.handlers.thumbnail; });
        await openImport();
        await expect(tablet.locator('.device-import-thumbnail')).not.toHaveAttribute('src', /./);
        await expect(tablet.locator('#deviceImportList [data-import]')).toBeEnabled();
    });

    test('the line breaks during a merge, at each message: the next one is right', async ({ page, tablet }) => {
        await linked(page, tablet);
        for (let n = 1; n <= 4; n++) {
            await apart(net, page, tablet);
            await edit(page, { add: { type: 'foul', time: 7 + n / 10, id: `pc-${n}` } });
            await edit(tablet, { add: { type: 'corner-kick', time: 8 + n / 10, id: `tab-${n}` }, update: { note: `note ${n}` } });
            net.join();
            let seen = 0;
            net.onData = (m) => (['ask', 'answer', 'tell'].includes(m.t) ? ++seen !== n : true);
            await expect.poll(() => net.up, { timeout: 10000 }).toBe(false);
            net.join();
            await expect.poll(async () => Object.keys(await records(page)).includes(`events/tab-${n}`), { timeout: 10000 }).toBe(true);
            await equal(page, tablet);
            const now = await records(tablet);
            expect([Boolean(now[`events/pc-${n}`]), now['events/ev-goal'].note, await conflicts(page), await conflicts(tablet)]).toEqual([true, `note ${n}`, 0, 0]);
        }
    });

    test('deleted here, changed there: a conflict; a reload keeps it; all from one side', async ({ page, tablet }) => {
        await linked(page, tablet);
        await apart(net, page, tablet);
        await edit(page, { remove: 'ev-goal' });
        await edit(tablet, { update: { note: 'left foot' } });
        await page.evaluate(() => window.sportsDashcamApp.deviceSync.putVideo('fv', { filename: 'PC name', notes: 'Final' }));
        await tablet.evaluate(() => window.sportsDashcamApp.deviceSync.putVideo('fv', { filename: 'Tablet name', notes: 'Final' }));
        net.join();
        for (const p of [page, tablet]) await expect.poll(() => conflicts(p), { timeout: 10000 }).toBe(2);
        await page.reload();
        await ready(page);
        expect(await conflicts(page)).toBe(2);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(1);
        await page.locator('#fullVideosTab').click();
        await page.locator('button.sync-state').click();
        await expect(page.locator('.sync-conflict')).toHaveCount(2);
        await expect(page.locator('.sync-conflict', { hasText: 'Goal' }).locator('.sync-pick > span')).toHaveText(['Delete it', 'Keep it']);
        await expect(page.locator('.sync-conflict', { hasText: 'Video' }).locator('.sync-pick > span')).toHaveText(['PC name', 'Tablet name']);
        await page.locator('#syncAllOther').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#syncDialog')).not.toHaveClass(/active/);
        await equal(page, tablet);
        const now = await records(page);
        expect([now['events/ev-goal'].note, now['video/main'].filename]).toEqual(['left foot', 'Tablet name']);
    });

    test('Studio open on both: changes show at once; Undo takes back only the own step', async ({ page, tablet }) => {
        await linked(page, tablet);
        for (const p of [page, tablet]) {
            await p.evaluate(async () => { const app = window.sportsDashcamApp; await app.editorUI.open(app.fullVideoUI.playerItem(app.deviceSync.video('fv')), { tab: 'studio' }); });
        }
        const events = (p) => p.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events.map(e => e.id).sort());
        const add = (p, id, time) => p.evaluate(([i, t]) => window.sportsDashcamApp.editorUI.analysis.change(a => { a.addEvent('foul', null, t).id = i; }), [id, time]);
        await add(page, 'by-pc', 7);
        await expect.poll(() => events(tablet)).toEqual(['by-pc', 'ev-goal']);
        await add(tablet, 'by-tab', 8);
        await expect.poll(() => events(page)).toEqual(['by-pc', 'by-tab', 'ev-goal']);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.undo());
        expect(await events(page)).toEqual(['by-tab', 'ev-goal']);
        await expect.poll(() => events(tablet)).toEqual(['by-tab', 'ev-goal']);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.redo());
        await expect.poll(() => events(tablet)).toEqual(['by-pc', 'by-tab', 'ev-goal']);
        // Drawings too
        await page.evaluate(() => { const { board } = window.sportsDashcamApp.editorUI; board.addDrawing(9); });
        await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings.map(d => d.time))).toEqual([3, 9]);
        await tablet.evaluate(() => { const { board } = window.sportsDashcamApp.editorUI; board.addDrawing(1); });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings.map(d => d.time))).toEqual([1, 3, 9]);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.undo());
        await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings.map(d => d.time))).toEqual([1, 3]);
        await equal(page, tablet);
    });

    test('voices and live scenes: new, changed and deleted ones go over', async ({ page, tablet }) => {
        await linked(page, tablet);
        await tablet.evaluate(async () => {
            const { cacheManager } = window.sportsDashcamApp;
            await cacheManager.putVoice({ id: 'v2', clipId: 'fv', time: 4, duration: 1, freeze: false, blob: new Blob(['second'], { type: 'audio/webm' }) });
            await cacheManager.deleteVoice('v1');
        });
        // Safari cannot read a sound that the sync replaces right now: ask again
        await expect.poll(() => page.evaluate(async () => Promise.all((await window.sportsDashcamApp.cacheManager.getVoices('fv')).map(async v => [v.id, await v.blob.text().catch(() => null)])))).toEqual([['v2', 'second']]);
        await page.evaluate(() => window.sportsDashcamApp.sceneManager.updateScene('tag_1', { notes: 'Header', filename: 'Big save' }));
        await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.sceneManager.getScene('tag_1').notes)).toBe('Header');
        await tablet.evaluate(() => window.sportsDashcamApp.sceneManager.updateScene('tag_1', { notes: undefined }));
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.sceneManager.getScene('tag_1').notes ?? null)).toBe(null);
        await page.evaluate(() => window.sportsDashcamApp.sceneUI.removeScene('tag_1'));
        await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.sceneManager.getCount())).toBe(0);
        await equal(page, tablet);
    });

    test('Video Settings: sync off and on again merges what happened meanwhile; undo the last merge', async ({ page, tablet }) => {
        await linked(page, tablet);
        const settings = (p) => p.evaluate(() => { const app = window.sportsDashcamApp; app.itemSettings.open(app.deviceSync.video('fv'), true); });
        await settings(tablet);
        await expect(syncButton(tablet, 'PC')).toContainText('In sync with PC');
        await expect(syncButton(tablet, 'PC')).toHaveAttribute('aria-pressed', 'true');
        await syncButton(tablet, 'PC').click();
        await expect(syncButton(tablet, 'PC')).toHaveAttribute('aria-pressed', 'false');
        await expect(syncButton(tablet, 'PC')).toContainText('Off');
        await tablet.locator('#cancelItemSettings').click();
        await edit(page, { add: { type: 'foul', time: 7, id: 'ev-pc' } });
        await edit(tablet, { remove: 'ev-goal' });
        await tablet.waitForTimeout(600);
        expect(Object.keys(await records(tablet))).not.toContain('events/ev-pc');
        await settings(tablet);
        await syncButton(tablet, 'PC').click();
        await expect(syncButton(tablet, 'PC')).toHaveAttribute('aria-pressed', 'true');
        await tablet.locator('#cancelItemSettings').click();
        await expect.poll(async () => Object.keys(await records(tablet)).includes('events/ev-pc'), { timeout: 10000 }).toBe(true);
        await equal(page, tablet);
        expect(Object.keys(await records(page))).not.toContain('events/ev-goal');
        // The PC wants its state from before back
        await expect.poll(() => page.evaluate(() => Boolean(window.sportsDashcamApp.deviceSync.lastMerge('fv')))).toBe(true);
        await settings(page);
        await page.locator('#itemSyncBack').click();
        await page.locator('#modalOk').click();
        await expect.poll(async () => Object.keys(await records(tablet)).includes('events/ev-goal'), { timeout: 10000 }).toBe(true);
        await equal(page, tablet);
    });

    test('Video Settings on the PC: a video the tablet does not have is offered there', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await page.evaluate(() => { const app = window.sportsDashcamApp; app.itemSettings.open(app.deviceSync.video('fv'), true); });
        await syncButton(page, 'Tablet').click();
        await expect(tablet.locator('#modalMessage')).toContainText('"PC" wants to sync the video "Match"');
        await tablet.locator('#modalOk').click();
        await expect(tablet.locator('#toast')).toContainText('is copied');
        await page.locator('#cancelItemSettings').click();
        await equal(page, tablet);
    });

    test('the link of the code, opened with the camera app: asks, then links', async ({ page, tablet }) => {
        await openDevices(page);
        await page.locator('#showLinkCode').click();
        await tablet.goto(await page.locator('#deviceLink').getAttribute('href'));
        await expect(tablet.locator('#modalMessage')).toContainText('Link this device');
        expect(new URL(tablet.url()).search).toBe('');
        await expect(tablet.locator('#modalInput')).toHaveValue('Tablet');
        await tablet.locator('#modalInput').fill(' ');
        await expect(tablet.locator('#modalOk')).toBeDisabled();
        await tablet.locator('#modalInput').fill('My tablet');
        await tablet.locator('#modalOk').click();
        await expect(page.locator('#modalMessage')).toContainText('Link with "My tablet"?');
        await page.locator('#modalOk').click();
        await expect(page.locator('.device-row .remote-model')).toHaveText('My tablet');
        await expect(tablet.locator('#toast')).toContainText('Linked with "PC"');
        await expect(page.locator('#linkDeviceDialog')).not.toHaveClass(/active/);
    });

    test('codes that do not work: not a code, the own one, an old one, "no", app closed there', async ({ page, tablet }) => {
        await openDevices(page);
        await openDevices(tablet);
        const show = async () => {
            await page.locator('#showLinkCode').click();
            return page.locator('#deviceLink').getAttribute('href');
        };
        const scan = async (text, message) => {
            await tablet.evaluate((t) => { window.sportsDashcamApp.qrScanner.scan = async () => t; }, text);
            await tablet.locator('#scanLinkCode').click();
            if (/link=sdc/.test(text)) {
                await expect(tablet.locator('#modalMessage')).toContainText('Link this device');
                await tablet.locator('#modalOk').click();
            }
            if (!message) return;
            await expect(tablet.locator('#modalMessage')).toContainText(message);
            await tablet.locator('#modalOk').click();
        };
        await scan(null); // closed
        await scan('hello', 'not the code of a device');
        await scan('http://localhost:8000/?link=abc', 'not the code of a device');
        await scan(await tablet.evaluate(() => window.sportsDashcamApp.deviceSync.links.newLink()), 'the code of this device');
        const old = await show();
        await page.locator('#doneLinkDevice').click();
        await scan(old, 'did not agree, or its code is too old');
        const code = await show();
        await scan(code);
        await page.locator('#modalCancel').click();
        await expect(tablet.locator('#modalMessage')).toContainText('did not agree');
        await tablet.locator('#modalOk').click();
        net.up = false;
        await scan(code, 'The other device was not found');
        expect(await page.evaluate(() => window.sportsDashcamApp.deviceSync.links.list())).toEqual([]);
    });

    test('Remove: unlinked on both, no sync any more, the videos stay', async ({ page, tablet }) => {
        await linked(page, tablet);
        await openDevices(page);
        await page.locator('#deviceName').fill('Office');
        await page.locator('#deviceName').press('Tab');
        await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.deviceSync.links.list()[0].name)).toBe('Office');
        await page.locator('.device-row button').click();
        await page.locator('#modalOk').click();
        await expect(tablet.locator('#modalMessage')).toContainText('"Office" removed the link with this device');
        await tablet.locator('#modalOk').click();
        await expect(page.locator('#modalDialog')).not.toHaveClass(/active/); // the one who removes needs no message
        for (const p of [page, tablet]) {
            await expect.poll(() => p.evaluate(() => window.sportsDashcamApp.deviceSync.links.list().length)).toBe(0);
            await expect(p.locator('.sync-state')).toHaveCount(0);
            expect(await p.evaluate(() => window.sportsDashcamApp.fullVideoManager.getCount())).toBe(1);
        }
        await expect(page.locator('#deviceEmpty')).toBeVisible();
    });

    // Either device may be the one that calls
    for (const remover of ['PC', 'tablet']) {
        test(`Remove on the ${remover} while the other device is away: it says so when it is back`, async ({ page, tablet }) => {
            await linked(page, tablet);
            const [here, away] = remover === 'PC' ? [page, tablet] : [tablet, page];
            await away.goto('about:blank'); // it does not say so: it still looks connected
            await openDevices(here);
            await here.locator('.device-row button').click();
            await here.locator('#modalOk').click();
            await expect(here.locator('.device-row')).toHaveCount(0);
            await here.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { DeviceLinks.ANSWER_MS = 1500; })); // the next try comes soon
            await here.reload(); // it does not forget to tell it
            await ready(here);
            await away.goto('/');
            await ready(away);
            await expect(away.locator('#modalMessage')).toContainText('removed the link with this device', { timeout: 15000 });
            await away.locator('#modalOk').click();
            const left = (p) => p.evaluate(() => { const { devices, removed } = window.sportsDashcamApp.deviceSync.links.state; return [devices, removed]; });
            for (const p of [here, away]) await expect.poll(() => left(p)).toEqual([{}, {}]);
            expect(await away.evaluate(() => window.sportsDashcamApp.fullVideoManager.getCount())).toBe(1);
        });
    }

    test('a "bye" from a device that is not linked, or with a wrong secret, does nothing', async ({ page, tablet }) => {
        await linked(page, tablet);
        const left = await page.evaluate(async () => {
            const { links } = window.sportsDashcamApp.deviceSync;
            const [id] = Object.keys(links.state.devices);
            const handlers = {};
            links.accept({ on: (name, run) => { handlers[name] = run; }, send() {}, close() {} });
            await handlers.data({ t: 'bye', id, secret: 'wrong' });
            await handlers.data({ t: 'bye', id: 'sdc-0000000000000000' });
            links.removedThere('sdc-0000000000000000');
            return links.list().length;
        });
        expect(left).toBe(1);
        await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
    });

    test('a video deleted on one device stays on the other; it can be copied again', async ({ page, tablet }) => {
        await linked(page, tablet);
        await tablet.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const video = app.deviceSync.video('fv');
            await app.cacheManager.deleteClip('fv');
            app.fullVideoManager.removeFullVideo(video.id);
            app.fullVideoUI.loadFullVideos();
        });
        await edit(page, { update: { time: 6 } });
        await expect(page.locator('.sync-state')).toHaveText(/Sync is off for this video on the other device/);
        await importMatch(tablet);
        await equal(page, tablet);
        await expect(page.locator('.sync-state')).toHaveText(/In sync with Tablet/);
        expect((await records(tablet))['events/ev-goal'].time).toBe(6);
    });

    test('a video that comes back without its data deletes nothing on the other device', async ({ page, tablet }) => {
        const all = async (p) => Object.keys(await records(p)).sort();
        const deleteVideo = () => tablet.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const video = app.deviceSync.video('fv');
            await app.cacheManager.deleteClip('fv');
            app.fullVideoManager.removeFullVideo(video.id);
            return video;
        });
        await linked(page, tablet);
        const before = await all(page);
        // Copied again: the PC syncs before the copy has its data
        await deleteVideo();
        await tablet.evaluate(() => {
            const { deviceSync } = window.sportsDashcamApp;
            deviceSync.firstState = async () => {};
        });
        await tablet.locator('#fullVideosTab').click();
        await importMatch(tablet);
        await page.evaluate(() => { const { deviceSync } = window.sportsDashcamApp; return deviceSync.sync('fv', deviceSync.links.list()[0].id); });
        await equal(page, tablet);
        expect(await all(page)).toEqual(before);
        expect(await conflicts(page)).toBe(0);

        // Comes back in another way (e.g. a restored project), then sync is turned on; on either device
        for (const p of [tablet, page]) {
            const video = await deleteVideo();
            // The app sees that it is gone
            await expect.poll(() => tablet.evaluate(() => window.sportsDashcamApp.deviceSync.pairs('fv').length), { timeout: 10000 }).toBe(0);
            await tablet.evaluate((v) => {
                const { fullVideoManager } = window.sportsDashcamApp;
                fullVideoManager.fullVideos.push(v);
                fullVideoManager.saveToStorage();
            }, video);
            await p.evaluate(async () => {
                const { deviceSync } = window.sportsDashcamApp;
                await deviceSync.enable('fv', deviceSync.links.list()[0].id);
            });
            await expect.poll(() => all(tablet), { timeout: 10000 }).toEqual(before);
            await equal(page, tablet);
            expect(await all(page)).toEqual(before);
        }
    });

    test('a video that is deleted slowly: a sync in between deletes nothing on the other device', async ({ page, tablet }) => {
        await linked(page, tablet);
        const before = await records(page);
        await tablet.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const { cacheManager, deviceSync } = app;
            const { deleteVoices } = cacheManager;
            // The events are gone, the video is still in the list
            cacheManager.deleteVoices = async function (clipId) {
                if (clipId === 'fv') {
                    window.__half = !Analysis.has('fv') && Boolean(deviceSync.video('fv'));
                    await deviceSync.sync('fv', deviceSync.links.list()[0].id);
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
                return deleteVoices.call(this, clipId);
            };
            await app.fullVideoUI.removeFullVideo(deviceSync.video('fv').id);
        });
        expect(await tablet.evaluate(() => window.__half)).toBe(true);
        await page.evaluate(() => { const { deviceSync } = window.sportsDashcamApp; return deviceSync.sync('fv', deviceSync.links.list()[0].id); });
        expect(await records(page)).toEqual(before);
        // Copied again: all is there
        await importMatch(tablet);
        await equal(page, tablet);
        expect(Object.keys(await records(page)).sort()).toEqual(Object.keys(before).sort());
    });

    test('a video that is deleted while a change comes in: its sync does not come back', async ({ page, tablet }) => {
        await linked(page, tablet);
        const left = await tablet.evaluate(async () => {
            const { deviceSync } = window.sportsDashcamApp;
            const [pair] = deviceSync.pairs('fv');
            deviceSync.apply = async () => { deviceSync.forget('fv'); return null; };
            await deviceSync.finish(pair, {}, {}, { base: {}, conflicts: [] }, [], 1);
            return deviceSync.syncs.size;
        });
        expect(left).toBe(0);
    });

    test('turned off and on while a sync runs: the sync starts again', async ({ page, tablet }) => {
        await linked(page, tablet);
        const leads = leader === 'PC' ? page : tablet;
        await leads.evaluate(async () => {
            const { deviceSync } = window.sportsDashcamApp;
            // A sync that runs already would take the change without the ask() below
            while (deviceSync.running.size) await Promise.all([...deviceSync.running.values()].map(r => r.done));
            const { ask } = deviceSync.links;
            deviceSync.links.ask = async function (id, type, data) {
                const answer = await ask.call(this, id, type, data);
                if (type === 'state' && !window.__again) {
                    window.__again = true;
                    await deviceSync.store({ ...deviceSync.pairs('fv')[0] });
                }
                return answer;
            };
        });
        await edit(page, { add: { type: 'foul', time: 7, id: 'ev-pc' } });
        await expect.poll(async () => Boolean((await records(tablet))['events/ev-pc'])).toBe(true);
        await equal(page, tablet);
        expect(await leads.evaluate(() => window.__again)).toBe(true);
    });

    test('not enough space: says so, nothing is half there', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await tablet.evaluate(() => { Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ quota: window.__quota, usage: 900 }) } }); });
        // Enough for the video, but not for its pieces too
        const size = await page.evaluate(async () => (await window.sportsDashcamApp.deviceSync.clipInfo('fv')).size);
        await tablet.evaluate((s) => { window.__quota = 900 + s * 1.5; }, size);
        await tablet.locator('#fullVideosTab').click();
        await tablet.locator('#importFullVideosBtn').click();
        await tablet.locator('.context-menu').getByText('From linked device').click();
        await tablet.locator('#deviceImportList [data-import]').click();
        await expect(tablet.locator('#toast')).toContainText('Not enough space on this device');
        expect(await tablet.evaluate(() => window.sportsDashcamApp.fullVideoManager.getCount())).toBe(0);
    });

    test('in German: linking, import and conflicts have no English text', async ({ page, tablet }) => {
        await linked(page, tablet);
        await tablet.evaluate(() => localStorage.setItem('sportsDashcam_language', 'de'));
        await tablet.reload();
        await ready(tablet);
        await tablet.locator('#fullVideosTab').click();
        await expect(tablet.locator('.sync-state')).toHaveText(/Abgeglichen mit PC/);
        await apart(net, page, tablet);
        await edit(page, { update: { time: 6 } });
        await edit(tablet, { update: { time: 7 } });
        await expect(tablet.locator('.sync-state')).toHaveText(/PC nicht verbunden · 1 Änderung wartet/);
        net.join();
        await expect(tablet.locator('.sync-state')).toHaveText(/1 Konflikt mit PC/, { timeout: 10000 });
        await tablet.locator('.sync-state').click();
        await expect(tablet.locator('.sync-conflict strong')).toHaveText(/^Ereignis .* · 0:07.00 · Zeit$/);
        await tablet.locator('#doneSyncDialog').click();
        await openDevices(tablet);
        await tablet.locator('#showLinkCode').click();
        const texts = await tablet.evaluate(() => [...I18n.missing].filter(t => !/^[\d:]+ |^(Match|Cam|PC|Tablet|Eagles|Final|Save)$/.test(t))); // names and numbers
        expect(texts).toEqual([]);
    });

    test('a conflict in words, for each kind of data', async ({ page }) => {
        const words = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.deviceUI;
            const records = {
                'types/goal': { name: 'Goal' }, 'teams/A': { name: 'Eagles' }, 'players/A:7': { teamId: 'A', number: '7', name: 'Ann' },
                'events/e': { typeId: 'goal', time: 5 }, 'events/x': { typeId: 'lost', time: 5 }, 'lineups/l': { teamId: 'A', time: 0, players: ['7'] },
                'freezes/f': { time: 3 }, 'shapes/s': { freezeId: 'f' }, 'field/main': { calibration: {} }
            };
            const say = (key, field, a, b, more = {}) => {
                const c = ui.describe({ key, field, base: null, a, b, ...more }, records);
                return `${c.title} | ${c.before} | ${c.a} | ${c.b}`;
            };
            return [
                say('events/e', 'players', ['A:7'], ['A:9']),
                say('events/e', 'typeId', 'goal', Analysis.END),
                say('events/e', 'teamId', 'A', 'gone'),
                say('events/x', 'note', 'left', ''),
                say('events/e', 'unknown', 1, [1]),
                say('lineups/l', 'players', ['7'], []),
                say('shapes/s', 'points', [[0, 0]], [[1, 1]]),
                say('voices/v', 'freeze', true, false),
                say('field/main', 'calibration', { x: 1 }, { x: 2 }),
                say('players/A:7', null, { teamId: 'A', number: '7' }, null),
                say('tag_1|events/e', null, null, { name: 'Corner', time: 1 }),
                say('lineups/l', null, { teamId: 'A', time: 4, players: ['7'] }, { teamId: 'A', time: 4, players: [] }, { other: 'lineups/k' })
            ];
        });
        expect(words).toEqual([
            'Event Goal · 0:05.00 · Players | none | #7 Ann | #9',
            'Event Goal · 0:05.00 · Event | none | Goal | End of the phase',
            'Event Goal · 0:05.00 · Team | none | Eagles | ',
            'Event · 0:05.00 · Note | none | left | none',
            'Event Goal · 0:05.00 · Other | none | 1 | changed',
            'Players on the court Eagles: #7 Ann · 0:00.00 · Players | none | #7 Ann | none',
            'Shape · 0:03.00 · Position | none | changed | changed',
            'Voice overlay · Freeze | none | on | off',
            'Field · Field | none | changed | changed',
            'Player #7 | null | Keep it | Delete it',
            'Event Corner · 0:01.00 | null | Delete it | Keep it',
            'Two at the same moment · 0:04.00 | null | Eagles: #7 Ann | Eagles: nobody'
        ]);
    });

    test('Import when no device is linked, not connected, fails, or has nothing', async ({ page, tablet }) => {
        const openImport = async () => {
            await tablet.evaluate(() => window.sportsDashcamApp.deviceUI.openImport());
            return tablet.locator('#deviceImportList');
        };
        // Import ...: grey until a device is connected
        const entry = async () => {
            await tablet.locator('#fullVideosTab').click();
            await tablet.locator('#importFullVideosBtn').click();
            return tablet.locator('.context-menu-item', { hasText: 'From linked device' });
        };
        await expect(await entry()).toBeDisabled();
        await tablet.keyboard.press('ArrowUp'); // the keys skip it
        await expect(tablet.locator('.context-menu-item:focus')).toContainText('From file (link)');
        await tablet.keyboard.press('Escape');
        await expect(await openImport()).toContainText('No device is linked');
        await expect(tablet.locator('#deviceImportPick')).toBeHidden();
        await tablet.locator('#closeDeviceImport').click();
        await link(page, tablet);
        await expect(await entry()).toBeEnabled();
        await tablet.keyboard.press('Escape');
        await expect(await openImport()).toContainText('PC has no full videos');
        await page.evaluate(() => { window.sportsDashcamApp.deviceSync.links.handlers.videos = () => { throw new Error('Broken there'); }; });
        await expect(await openImport()).toContainText('PC: Broken there');
        await apart(net, page, tablet);
        await expect(await openImport()).toContainText('PC is not connected. Open the app there.');
    });

    test('Import again: a video that is here cannot be copied twice; pieces of an older version are dropped', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await tablet.evaluate(() => window.sportsDashcamApp.cacheManager.putPiece('fv', 0, 5, new Blob(['wrong'])));
        await importMatch(tablet);
        await equal(page, tablet);
        expect(await tablet.evaluate(async () => (await window.sportsDashcamApp.cacheManager.getClip('fv')).data[0].size === 5)).toBe(false);
        await tablet.evaluate(() => window.sportsDashcamApp.deviceUI.openImport());
        await expect(tablet.locator('#deviceImportList [data-import]')).toHaveText(/Here already/);
        await expect(tablet.locator('#deviceImportList [data-import]')).toBeDisabled();
    });

    test('Sync with a device that is not connected: says so, stays off', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await apart(net, page, tablet);
        await page.evaluate(() => { const app = window.sportsDashcamApp; app.itemSettings.open(app.deviceSync.video('fv'), true); });
        await syncButton(page, 'Tablet').click();
        await expect(page.locator('#modalMessage')).toHaveText('Tablet is not connected');
        await page.locator('#modalOk').click();
        await expect(syncButton(page, 'Tablet')).toHaveAttribute('aria-pressed', 'false');
        expect(await status(page)).toBeUndefined();
    });

    test('an offered video whose copy fails: says so', async ({ page, tablet }) => {
        await addMatch(page);
        await link(page, tablet);
        await page.evaluate(() => { window.sportsDashcamApp.deviceSync.links.handlers.clip = () => { throw new Error('Broken there'); }; });
        await page.evaluate(() => window.sportsDashcamApp.deviceSync.enable('fv', window.sportsDashcamApp.deviceSync.links.list()[0].id));
        await tablet.locator('#modalCancel').click(); // no: nothing happens
        await page.evaluate(() => window.sportsDashcamApp.deviceSync.enable('fv', window.sportsDashcamApp.deviceSync.links.list()[0].id));
        await tablet.locator('#modalOk').click();
        await expect(tablet.locator('#toast')).toContainText('Copy failed: Broken there');
        expect(await tablet.evaluate(() => window.sportsDashcamApp.fullVideoManager.getCount())).toBe(0);
    });

    test('Show jumps to the moment; a video that is edited there right now cannot be decided', async ({ page, tablet }) => {
        await linked(page, tablet);
        await apart(net, page, tablet);
        await edit(page, { update: { time: 6 } });
        await edit(tablet, { update: { time: 7 } });
        net.join();
        await expect.poll(() => conflicts(page), { timeout: 10000 }).toBe(1);
        const openConflicts = () => page.evaluate(() => window.sportsDashcamApp.deviceUI.openConflicts('fv', window.sportsDashcamApp.deviceSync.links.list()[0].id));
        const editorTime = () => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time);
        await openConflicts();
        await page.locator('.sync-show').click();
        await expect(page.locator('#syncDialog')).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.item?.clipId)).toBe('fv');
        await expect.poll(async () => Math.round(await editorTime())).toBe(6);
        // Open already
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(1));
        await openConflicts();
        await page.locator('.sync-show').click();
        await expect.poll(async () => Math.round(await editorTime())).toBe(6);
        await page.evaluate(() => { window.sportsDashcamApp.deviceSync.busy = () => false; });
        await tablet.evaluate(() => { const { deviceSync } = window.sportsDashcamApp; deviceSync.busy = () => true; });
        await openConflicts();
        await page.locator('[data-side="mine"]').click();
        await expect(page.locator('#toast')).toContainText('The other device is editing this video right now');
        expect(await conflicts(page)).toBe(1);
        await tablet.evaluate(() => { window.sportsDashcamApp.deviceSync.busy = () => false; });
        await page.locator('[data-side="mine"]').click();
        await equal(page, tablet);
    });

    test('all drawings and all of the Studio removed: removed there too', async ({ page, tablet }) => {
        await linked(page, tablet);
        await page.evaluate(() => {
            const drawings = EditorDrawing.readStored();
            delete drawings.fv;
            localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(drawings));
            Analysis.remove('fv');
        });
        await expect.poll(() => tablet.evaluate(() => [Boolean(EditorDrawing.readStored().fv), Analysis.has('fv')])).toEqual([false, false]);
        await equal(page, tablet);
    });

    test('the network has an error: it starts again by itself; nobody answers: the linking ends', async ({ page, tablet }) => {
        await link(page, tablet);
        await page.evaluate(() => { PhoneCamera.RETRY_MS = 100; });
        await net.send(page, { t: 'error', type: 'network', message: 'gone' });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(0);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(1);
        // Never opens (e.g. a firewall)
        const text = await page.evaluate(async () => {
            DeviceLinks.ANSWER_MS = 200;
            const { links } = window.sportsDashcamApp.deviceSync;
            links.peer.connect = () => ({ open: false, on() {}, close() { window.__closed = true; } });
            const result = await links.link({ id: 'sdc-00000000000000ff', code: '0' }).catch(e => e.message);
            links.connections.clear();
            links.state.id = 'sdc-0000000000000000'; // the smaller id calls
            links.calling.clear();
            links.callAll();
            await new Promise(r => setTimeout(r, 400));
            return result;
        });
        expect(text).toContain('The other device was not found');
        expect(await page.evaluate(() => window.__closed)).toBe(true);
    });

    test('broken saved links: a new start', async ({ page }) => {
        const got = await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_devices', '{broken');
            const links = new DeviceLinks(window.sportsDashcamApp);
            return { devices: links.list(), names: [['iPad', 0], ['Macintosh', 5], ['Android 14', 5], ['Android Mobile', 5], ['Windows', 0]].map(a => DeviceLinks.defaultName(...a)) };
        });
        expect(got).toEqual({ devices: [], names: ['Tablet', 'Tablet', 'Tablet', 'Phone', 'Computer'] });
    });

    test('a video without Studio data: the copy gets the same bars and teams, so no needless conflicts', async ({ page, tablet }) => {
        await addMatch(page);
        await page.evaluate(() => Analysis.remove('fv'));
        // Its own teams: they would differ
        await tablet.evaluate(() => TeamLibrary.save([{ id: 'other', name: 'Tigers', color: '#ff0000', squad: [] }]));
        await link(page, tablet);
        await importMatch(tablet);
        await equal(page, tablet);
        await apart(net, page, tablet);
        await edit(page, { add: { type: 'foul', time: 7, id: 'ev-pc' } });
        await edit(tablet, { add: { type: 'goal', time: 8, id: 'ev-tab' } });
        await expect.poll(() => status(tablet)).toMatch(/· 1 change waiting/);
        net.join();
        await expect.poll(async () => Object.keys(await records(page)).filter(k => k.startsWith('events/')).sort(), { timeout: 10000 }).toEqual(['events/ev-pc', 'events/ev-tab']);
        await equal(page, tablet);
        expect(await conflicts(page)).toBe(0);
    });

    test('no internet: the settings say so', async ({ page }) => {
        await page.route(/peerjs@/, route => route.abort());
        await openDevices(page);
        await expect(page.locator('#linkDeviceStatus')).toContainText('Could not load PeerJS');
    });
});

test('Scan QR code: the dialog is above the settings', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { throw new Error('denied'); }, enumerateDevices: async () => [], addEventListener() {} } });
    });
    await page.goto('/');
    await ready(page);
    await openDevices(page);
    await page.locator('#scanLinkCode').click();
    await expect(page.locator('#qrScanStatus')).toContainText('No camera access');
    await page.locator('#cancelQrScan').click({ timeout: 3000 }); // fails when something covers it
    await expect(page.locator('#qrScanDialog')).not.toHaveClass(/active/);
    await expect(page.locator('#settingsDialog')).toHaveClass(/active/);
});

test('German on a phone: the Import menu is inside of the window', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.addInitScript(() => localStorage.setItem('sportsDashcam_language', 'de'));
    await page.goto('/');
    await ready(page);
    await page.locator('#fullVideosTab').click();
    await page.locator('#importFullVideosBtn').click();
    await expect(page.locator('.context-menu')).toContainText('Von verknüpftem Gerät');
    const { x, width } = await page.locator('.context-menu').boundingBox();
    expect(x + width).toBeLessThanOrEqual(390);
});

test.describe('Three devices', () => {
    test.describe.configure({ timeout: 120000 });
    const id = (page, name) => page.evaluate((n) => window.sportsDashcamApp.deviceSync.links.list().find(d => d.name === n).id, name);
    const openSettings = (page) => page.evaluate(() => { const app = window.sportsDashcamApp; app.itemSettings.open(app.deviceSync.video('fv'), true); });
    const linkTwo = async (shows, scans, name) => {
        const link = await shows.evaluate(() => { const { links } = window.sportsDashcamApp.deviceSync; links.start(); return links.newLink(); });
        await expect.poll(() => shows.evaluate(() => window.sportsDashcamApp.deviceSync.links.ready), { timeout: 15000 }).toBe(true); // it can be called
        await scans.evaluate((l) => { window.sportsDashcamApp.deviceUI.link(DeviceLinks.parse(l)); }, link);
        await expect(shows.locator('#modalMessage')).toContainText(`Link with "${name}"`);
        await shows.locator('#modalOk').click();
        for (const p of [shows, scans]) await expect(p.locator('#toast')).toContainText('Linked with');
    };
    const setUp = async (page, tablet, phone) => {
        const net = new DeviceNet();
        await open(net, page, 'PC', '2');
        await open(net, tablet, 'Tablet', '1');
        await open(net, phone, 'Phone', '3');
        await addMatch(page);
        await linkTwo(page, tablet, 'Tablet');
        await linkTwo(page, phone, 'Phone');
        // Video Settings on the PC: a button for each device, one after the other on
        await openSettings(page);
        for (const [name, p] of [['Tablet', tablet], ['Phone', phone]]) {
            await expect(syncButton(page, name)).toHaveAttribute('aria-pressed', 'false');
            await syncButton(page, name).click();
            await p.locator('#modalOk').click();
            await expect(p.locator('#toast')).toContainText('is copied');
        }
        for (const name of ['Tablet', 'Phone']) await expect(syncButton(page, name)).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#cancelItemSettings').click();
        await equal(page, tablet);
        await equal(page, phone);
        return net;
    };
    const has = (page, key) => expect.poll(async () => Object.keys(await records(page)).includes(key), { timeout: 15000 });

    test('one video with two devices at once: a change of one goes to all; one can be switched off alone', async ({ page, tablet, phone }) => {
        await setUp(page, tablet, phone);
        await expect(page.locator('.sync-state')).toHaveText([/In sync with Tablet/, /In sync with Phone/]);
        await edit(tablet, { add: { type: 'foul', time: 7, id: 'ev-tablet' } });
        await has(phone, 'events/ev-tablet').toBe(true); // over the PC
        // All three at the same moment
        await Promise.all([[page, 'ev-1', 1], [tablet, 'ev-2', 2], [phone, 'ev-3', 3]].map(([p, event, time]) => edit(p, { add: { type: 'foul', time, id: event } })));
        for (const p of [page, tablet, phone]) for (const event of ['ev-1', 'ev-2', 'ev-3']) await has(p, `events/${event}`).toBe(true);
        await equal(page, tablet);
        await equal(page, phone);
        expect(await page.evaluate(() => window.sportsDashcamApp.deviceSync.pairs('fv').map(s => s.conflicts.length))).toEqual([0, 0]);
        // Only the phone off
        await openSettings(page);
        await syncButton(page, 'Phone').click();
        await expect(syncButton(page, 'Phone')).toHaveAttribute('aria-pressed', 'false');
        await expect(syncButton(page, 'Tablet')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#cancelItemSettings').click();
        await expect(page.locator('.sync-state')).toHaveText([/In sync with Tablet/]);
        await edit(page, { add: { type: 'foul', time: 8, id: 'ev-pc' } });
        await has(tablet, 'events/ev-pc').toBe(true);
        await phone.waitForTimeout(500);
        expect(Object.keys(await records(phone))).not.toContain('events/ev-pc');
        // Kept after a reload, and on again
        await page.reload();
        await ready(page);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size), { timeout: 15000 }).toBe(2);
        await openSettings(page);
        await syncButton(page, 'Phone').click();
        await expect(syncButton(page, 'Phone')).toHaveAttribute('aria-pressed', 'true');
        await page.locator('#cancelItemSettings').click();
        await has(phone, 'events/ev-pc').toBe(true);
        await equal(page, phone);
    });

    test('Import: a dropdown picks the device, the last one is picked again', async ({ page, tablet, phone }) => {
        const net = await setUp(page, tablet, phone);
        await phone.evaluate(() => { window.sportsDashcamApp.deviceSync.links.handlers.videos = () => []; });
        const openImport = () => page.evaluate(() => { window.sportsDashcamApp.deviceUI.openImport(); });
        const pick = page.locator('#deviceImportDevice');
        const list = page.locator('#deviceImportList');
        await openImport();
        await expect(pick.locator('option')).toHaveText(['Tablet', 'Phone']);
        await expect(list.locator('strong')).toHaveText(['Match']);
        await pick.selectOption({ label: 'Phone' });
        await expect(list).toHaveText('Phone has no full videos.');
        await page.locator('#cancelDeviceImport').click();
        await openImport();
        await expect(pick.locator('option:checked')).toHaveText('Phone');
        // The answer of the first one comes late: it does not show under the other one
        await tablet.evaluate(() => {
            const { handlers } = window.sportsDashcamApp.deviceSync.links;
            const { videos } = handlers;
            handlers.videos = async () => { await new Promise(r => { window.__answer = r; }); return videos(); };
        });
        await pick.selectOption({ label: 'Tablet' });
        await expect.poll(() => tablet.evaluate(() => Boolean(window.__answer))).toBe(true);
        await pick.selectOption({ label: 'Phone' });
        await tablet.evaluate(() => window.__answer());
        await page.waitForTimeout(300);
        await expect(list).toHaveText('Phone has no full videos.');
        // Rows of a device that is not shown any more get no thumbnails
        const asked = await page.evaluate(async () => {
            const { deviceUI } = window.sportsDashcamApp;
            const row = document.createElement('div');
            let n = 0;
            deviceUI.links.ask = async () => { n++; };
            await deviceUI.loadThumbnails('x', [row]);
            return n;
        });
        expect(asked).toBe(0);
        net.cut();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(0);
        await pick.selectOption({ label: 'Tablet' });
        await expect(list).toHaveText('Tablet is not connected. Open the app there.');
    });

    test('conflicts with two devices: solved one after the other, all have the same at the end', async ({ page, tablet, phone }) => {
        const net = await setUp(page, tablet, phone);
        net.cut();
        for (const p of [page, tablet, phone]) await expect.poll(() => p.evaluate(() => window.sportsDashcamApp.deviceSync.links.connections.size)).toBe(0);
        await edit(page, { update: { time: 6 } });
        await edit(tablet, { update: { time: 7 } });
        await edit(phone, { update: { time: 8 } });
        net.join();
        const open = (name) => page.evaluate((d) => window.sportsDashcamApp.deviceSync.pair('fv', d).conflicts.length, name);
        const [t, p] = [await id(page, 'Tablet'), await id(page, 'Phone')];
        for (const device of [t, p]) await expect.poll(() => open(device), { timeout: 15000 }).toBe(1);
        await openSettings(page);
        await page.locator('.sync-device-row', { hasText: 'Phone' }).locator('[data-conflicts]').click();
        await expect(page.locator('.sync-pick[data-side="other"] small')).toHaveText('Phone');
        await page.locator('.sync-pick[data-side="mine"]').click();
        await expect(page.locator('.sync-pick[data-side="other"] small')).toHaveText('Tablet'); // the next one
        await page.locator('.sync-pick[data-side="mine"]').click();
        await expect(page.locator('#toast')).toContainText('All conflicts are solved');
        await equal(page, tablet);
        await equal(page, phone);
        expect((await records(phone))['events/ev-goal'].time).toBe(6);
    });

    test('all three linked with each other: nothing goes round in circles', async ({ page, tablet, phone }) => {
        const net = await setUp(page, tablet, phone);
        await linkTwo(tablet, phone, 'Phone');
        await openSettings(tablet);
        await syncButton(tablet, 'Phone').click();
        await expect(syncButton(tablet, 'Phone')).toHaveAttribute('aria-pressed', 'true');
        await tablet.locator('#cancelItemSettings').click(); // open settings hold the sync
        await expect(tablet.locator('.sync-state')).toHaveText([/In sync with PC/, /In sync with Phone/], { timeout: 15000 });
        await edit(phone, { add: { type: 'foul', time: 7, id: 'ev-phone' } });
        for (const p of [page, tablet]) await has(p, 'events/ev-phone').toBe(true);
        await equal(page, tablet);
        await equal(page, phone);
        await page.waitForTimeout(1500);
        const before = net.count;
        await page.waitForTimeout(1500);
        expect(net.count - before).toBe(0); // quiet
        // A live scene with a clip: it comes from two sides at once, and is whole
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const picture = window.__jpeg(document.createElement('canvas'), 0.5);
            await app.cacheManager.storeClip('clip_n', 'cam', Array.from({ length: 20 }, () => picture), { type: 'tag', startTime: Date.UTC(2026, 11, 20, 15, 0, 2), duration: 2, frameCount: 20 });
            const scene = app.sceneManager.addScene('cam', 'Cam', { filename: 'New', clipId: 'clip_n', duration: 2, preTagDuration: 1, postTagDuration: 1, isMjpeg: true, label: 'B' });
            Object.assign(scene, { id: 'tag_n', timestamp: new Date(Date.UTC(2026, 11, 20, 15, 0, 2)).toISOString() });
            app.sceneManager.saveToStorage();
        });
        for (const p of [tablet, phone]) {
            await has(p, 'tags/tag_n').toBe(true);
            expect(await p.evaluate(async () => (await window.sportsDashcamApp.cacheManager.getClip('clip_n')).data.length)).toBe(20);
        }
    });
});
