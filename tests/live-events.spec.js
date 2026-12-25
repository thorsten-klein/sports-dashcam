const { test, expect } = require('./test-config');

// The red button in the live fullscreen: the Events tab of the Studio over the
// video. An event goes into the full videos being recorded.

let ids;
const event = '.timeshift-event';
const sheet = '.timeshift .player-event-sheet';

async function record(page, cameras = 1) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(() => { TimeshiftPlayer.HIDE_AFTER = 60000; });
    for (let i = 0; i < cameras; i++) {
        await page.locator(i ? '#addCameraCard' : '#addFirstCamera').click();
        await page.locator('#sourceDemoBtn').click();
        await page.locator('#confirmAddCamera').click();
        await expect(page.locator('.camera-card[id^="camera-"]')).toHaveCount(i + 1);
    }
    ids = await page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras().map(c => c.id));
    await page.locator(`#fullscreen-${ids[0]}`).click();
    await expect(page.locator('.timeshift-bar')).toBeVisible();
    await expect(page.locator(event)).toBeHidden(); // it does not record
    await expect(page.locator('.timeshift-record')).toBeEnabled();
    await page.locator('.timeshift-record').click();
    await expect(page.locator(event)).toBeVisible();
}

/** The saved events and lineups of each camera's newest full video. */
const saved = (page) => page.evaluate((ids) => {
    const all = Analysis.readAll();
    const videos = window.sportsDashcamApp.fullVideoManager.getAllFullVideos();
    return ids.map(id => {
        const { events = [], lineups = [] } = all[videos.find(v => v.cameraId === id).id] || {};
        return { events: events.map(e => [e.typeId, e.teamId, e.players]), times: events.map(e => e.time), lineups: lineups.map(l => l.players) };
    });
}, ids);

test('a goal while live: asks who, live goes on; the Studio has it when the video is saved', { tag: '@records' }, async ({ page }) => {
    await record(page);
    await page.waitForTimeout(1500);
    await page.locator(event).click();
    await expect(page.locator(sheet)).toBeVisible();
    expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.live)).toBe(true);
    const at = await page.evaluate(() => window.sportsDashcamApp.liveEvents.at);
    expect(at).toBeGreaterThan(1);
    await page.locator(`${sheet} [data-type="goal"]`).click();
    await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
    await page.keyboard.type('7');
    await page.keyboard.press('Enter');
    await page.locator('#analysisPickerOk').click();
    await expect(page.locator(sheet)).toHaveCount(0);
    await expect(page.locator('#toastMessage')).toHaveText('Added: Goal');
    const [one] = await saved(page);
    expect(one.events).toEqual([['goal', 'team-a', ['team-a:7']]]);
    expect(one.times[0]).toBeCloseTo(at, 3); // the moment the button was pressed

    // Stop: the video is saved; the Studio shows the goal
    await page.locator('.timeshift-record').click();
    await expect(page.locator(event)).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0].isRecording), { timeout: 15000 }).toBe(false);
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        app.cameraController.leaveVideoFullscreen();
        await app.editorUI.open(app.fullVideoUI.playerItem(app.fullVideoManager.getAllFullVideos()[0]), { tab: 'studio' });
        app.editorUI.analysis.openTab('list', true);
    });
    await expect(page.locator('#analysisListRows .analysis-list-item')).toHaveCount(1);
    await expect(page.locator('#analysisListRows')).toContainText('Goal');
});

test('keys, end of a phase, substitution, Undo, Escape', async ({ page }) => {
    await record(page);
    // Escape closes only the tab
    await page.locator(event).click();
    await page.keyboard.press('Escape');
    await expect(page.locator(sheet)).toHaveCount(0);
    await expect(page.locator('.timeshift')).toBeVisible();
    // A key no event has: nothing
    await page.locator(event).click();
    await page.keyboard.press('Control+1');
    await page.keyboard.press('h');
    await expect(page.locator(sheet)).toBeVisible();
    await page.keyboard.press('a');
    await expect(page.locator(sheet)).toHaveCount(0);
    await expect(page.locator('#toastMessage')).toHaveText('Added: Offense');
    await page.waitForTimeout(300);
    await page.locator(event).click();
    await expect(page.locator(`${sheet} [data-type="offense"]`)).toHaveClass(/active/); // it goes on
    await page.keyboard.press('w');
    await expect(page.locator('#toastMessage')).toHaveText('Added: End of the phase');
    expect((await saved(page))[0].events.map(e => e[0])).toEqual(['offense', 'end']);
    // Undo: only the last one
    await page.locator('#toastAction').click();
    expect((await saved(page))[0].events.map(e => e[0])).toEqual(['offense']);
    // A substitution by its key
    await page.locator(event).click();
    await page.keyboard.press(await page.evaluate(() => AnalysisUI.commandKeys().substitution));
    await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
    await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.picker.resolve({ teamId: 'team-a', out: [], into: ['3', '4'] }));
    await expect(page.locator('#toastMessage')).toHaveText('Added: Substitution');
    expect((await saved(page))[0].lineups).toEqual([['3', '4']]);
});

test('two cameras: the event is in both videos, at the same real time; Undo takes it out of both', async ({ page }) => {
    await record(page, 2);
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().length)).toBe(2);
    await page.waitForTimeout(1000);
    await page.locator(event).click();
    await page.locator(`${sheet} [data-type="highlight"]`).click();
    await expect(page.locator('#toastMessage')).toHaveText('Added: Highlight');
    const both = await saved(page);
    expect(both.map(v => v.events)).toEqual([[['highlight', 'team-a', []]], [['highlight', 'team-a', []]]]);
    const starts = await page.evaluate((ids) => ids.map(id => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().find(v => v.cameraId === id).timestamp), ids);
    expect(starts[0] + both[0].times[0] * 1000).toBeCloseTo(starts[1] + both[1].times[0] * 1000, 0);
    await page.locator('#toastAction').click();
    expect((await saved(page)).map(v => v.events)).toEqual([[], []]);
    // Two substitutions at the same moment: one lineup with both, in both videos
    await page.evaluate((id) => {
        const { liveEvents } = window.sportsDashcamApp;
        liveEvents.prepare(id, Date.now());
        liveEvents.change(a => a.substitute('team-a', liveEvents.at, [], ['3', '4']));
        liveEvents.change(a => a.substitute('team-a', liveEvents.at, ['3'], ['5']));
    }, ids[0]);
    expect((await saved(page)).map(v => v.lineups)).toEqual([[['4', '5']], [['4', '5']]]);
});

test('the browser tells the keyboard layout: the names of the keys; a key pressed before is kept', async ({ page }) => {
    await page.addInitScript(() => {
        window.__layout = new Map([['KeyY', 'z'], ['BracketRight', '+']]);
        Object.defineProperty(navigator, 'keyboard', { value: { getLayoutMap: async () => window.__layout }, configurable: true });
    });
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await expect.poll(() => page.evaluate(() => KeyNames.plain.get('BracketRight'))).toBe('+');
    expect(await page.evaluate(async () => {
        KeyNames.plain.set('KeyY', 'y');
        KeyNames.start();
        await new Promise(r => setTimeout(r, 0));
        return KeyNames.plain.get('KeyY');
    })).toBe('y');
});

test('the events are circles on the live bar, like the scenes; a tap jumps to the start; removed, it is gone', async ({ page }) => {
    await record(page);
    await page.waitForTimeout(3000);
    const marks = page.locator('.timeshift-event-marker');
    await expect(marks).toHaveCount(0);
    await page.locator(event).click();
    await page.locator(`${sheet} [data-type="highlight"]`).click();
    await expect(marks).toHaveText(['H']);
    await expect(marks).toHaveAttribute('title', 'Highlight: jump to its start. Long press: menu');
    await expect(marks).toHaveCSS('background-color', 'rgb(236, 72, 153)');
    // At its place on the bar, next to a scene of the same moment
    await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        app.recordingController.addSceneToAllCameras('B', app.cameraController.timeshift.app.liveEvents.marks(app.cameraController.timeshift.cameraId)[0].time);
    });
    const scene = page.locator('.timeshift-marker', { hasText: /^B$/ });
    await expect(scene).toHaveCount(1);
    // Both read at the same moment: the live bar moves on
    await expect.poll(() => page.evaluate(() => {
        const left = (selector, text) => [...document.querySelectorAll(selector)].find(el => el.textContent.trim() === text)?.style.left;
        return left('.timeshift-event-marker', 'H') === left('.timeshift-marker', 'B');
    })).toBe(true);
    // A phase and its end: not shown. A substitution and a goal: shown
    await page.evaluate(() => {
        const { liveEvents, cameraController } = window.sportsDashcamApp;
        const { cameraId } = cameraController.timeshift;
        const at = (ago, fn) => { liveEvents.prepare(cameraId, Date.now() - ago); liveEvents.change(fn); };
        at(2500, a => a.addEvent('offense', 'team-a', liveEvents.at));
        at(2000, a => a.endPhase('phases', liveEvents.at));
        at(1500, a => a.substitute('team-b', liveEvents.at, [], ['3']));
        at(1000, a => a.addEvent('goal', 'team-a', liveEvents.at));
    });
    const sorted = () => marks.evaluateAll(els => els.sort((x, y) => x.dataset.time - y.dataset.time).map(el => [el.textContent, el.style.getPropertyValue('--scene-text')]));
    await expect.poll(async () => (await sorted()).map(m => m[0]).sort()).toEqual(['G', 'H', 'S']);
    expect((await sorted()).map(m => m[0]).filter(m => m !== 'H')).toEqual(['S', 'G']); // in their order
    expect((await sorted()).find(m => m[0] === 'G')[1]).toBe('#1a1a1a'); // dark on yellow
    expect(await page.evaluate(() => ['3 points', 'Kick-off', 'Goal'].map(TimeshiftPlayer.initials))).toEqual(['3P', 'KO', 'G']);
    // A tap: to its start, its name and time show
    const goal = page.locator('.timeshift-event-marker', { hasText: /^G$/ });
    const wanted = await page.evaluate(() => {
        const t = window.sportsDashcamApp.cameraController.timeshift;
        t.seekTo = (time) => { t.wantedStart = time; };
        return window.sportsDashcamApp.liveEvents.marks(t.cameraId).find(m => m.name === 'Goal').start;
    });
    await goal.dispatchEvent('click');
    expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.wantedStart)).toBe(wanted);
    await expect(page.locator('.timeshift-scene-moment')).toHaveText(/^\s*Goal: 0:\d\d/);
    // Taken away: the circle goes too
    await page.evaluate(() => {
        const { liveEvents } = window.sportsDashcamApp;
        liveEvents.change(a => a.events.filter(e => e.typeId === 'goal').forEach(e => a.removeEvent(e.id)));
    });
    await expect(goal).toHaveCount(0);
    await expect(page.locator('.timeshift-scene-moment')).toBeHidden();
});

test('the menu of an event on the live bar: Adjust moves it in the videos of all cameras; Cancel keeps it', { tag: '@records' }, async ({ page }) => {
    await record(page, 2);
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().length)).toBe(2);
    await page.waitForTimeout(5000);
    await page.evaluate((id) => {
        const { liveEvents } = window.sportsDashcamApp;
        const at = (ago, fn) => { liveEvents.prepare(id, Date.now() - ago); liveEvents.change(fn); };
        at(4500, a => a.addEvent('offense', 'team-a', liveEvents.at));
        at(2200, a => a.addEvent('goal', 'team-a', liveEvents.at));
        at(1000, a => a.substitute('team-b', liveEvents.at, [], ['3']));
    }, ids[0]);
    const mark = (text) => page.locator('.timeshift-event-marker', { hasText: new RegExp(`^${text}$`) });
    const times = () => page.evaluate((ids) => ids.map(id => window.sportsDashcamApp.liveEvents.marks(id).map(m => [m.name, m.time])), ids);
    const dialog = page.locator('#analysisAdjustDialog');
    const adjust = async (text) => {
        await mark(text).click({ button: 'right' });
        await expect(page.locator('.context-menu-item')).toHaveText([/Adjust$/]);
        await page.locator('.context-menu-item').click();
        await expect(dialog).toHaveClass(/active/);
    };
    const back = () => page.locator('[data-side="mark"] [data-step="-1"]').click();
    const before = await times();
    const expectMoved = async (name, ms) => {
        const timeOf = (list) => list.map(video => video.find(([n]) => n === name)[1]);
        const now = timeOf(await times());
        timeOf(before).forEach((time, i) => expect(Math.abs(now[i] - time - ms)).toBeLessThan(20));
    };

    // Cancel: nothing changes
    await adjust('G');
    await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Goal · Team A');
    expect(await page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.playing)).toBe(false); // it stands still
    await back();
    await page.locator('#analysisAdjustCancel').click();
    expect(await times()).toEqual(before);
    // Save: 1 s earlier, for both cameras. The recording goes on
    await adjust('G');
    await back();
    await page.locator('#analysisAdjustSave').click();
    await expect(dialog).not.toHaveClass(/active/);
    await expectMoved('Goal', -1000);
    // A substitution
    await adjust('S');
    await back();
    await page.locator('#analysisAdjustSave').click();
    await expectMoved('Substitution', -1000);
    // The rest is as before
    expect((await saved(page)).map(v => v.events.map(e => e[0]).sort())).toEqual([['goal', 'offense'], ['goal', 'offense']]);
    expect(await page.evaluate(() => [...window.sportsDashcamApp.videoRecorders.values()].every(r => r.isRecording))).toBe(true);
});

test('rewound: the shown moment; the video waits and plays on after the event', { tag: '@records' }, async ({ page }) => {
    await record(page);
    await page.waitForTimeout(5000);
    const live = () => page.evaluate(() => { const t = window.sportsDashcamApp.cameraController.timeshift; return { live: t.live, playing: t.playing, at: t.position }; });
    await page.evaluate(() => { const t = window.sportsDashcamApp.cameraController.timeshift; return t.seekTo(t.oldest + 1500); });
    await expect.poll(async () => (await live()).live).toBe(false);
    await page.locator(event).click();
    const waits = await live();
    expect([waits.live, waits.playing]).toEqual([false, false]);
    expect(await page.evaluate(() => window.sportsDashcamApp.liveEvents.at)).toBeLessThan(4);
    await page.locator(`${sheet} [data-type="highlight"]`).click();
    await expect.poll(async () => (await live()).playing).toBe(true);
    // It plays on from there, not live
    await page.waitForTimeout(1000);
    const after = await live();
    expect(after.live).toBe(false);
    expect(after.at).toBeGreaterThan(waits.at);
});

test('the video of another part, open in the Studio, shows the event; the fullscreen closes the tab', async ({ page }) => {
    await record(page);
    await page.evaluate(() => {
        const { studioUI } = window.sportsDashcamApp.liveEvents;
        studioUI.clipId = window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0].id;
        window.__loaded = [];
        studioUI.load = (id) => window.__loaded.push(id);
    });
    await page.locator(event).click();
    await page.locator(`${sheet} [data-type="highlight"]`).click();
    expect(await page.evaluate(() => window.__loaded.length)).toBe(1);
    await page.locator(event).click();
    await expect(page.locator(sheet)).toBeVisible();
    await page.evaluate(() => window.sportsDashcamApp.cameraController.leaveVideoFullscreen());
    await expect(page.locator('.player-event-sheet')).toHaveCount(0);
    await expect(page.locator('#analysisPanel #analysisPanelEvents')).toHaveCount(1); // back in the Studio
});

for (const [tab, list] of [['#editorTab', '#editorRecent'], ['#studioTab', '#studioRecent']]) {
    test(`${tab}: the X next to the name closes the video, also after a reload`, async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async (view) => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            await app.cacheManager.storeClip('fv', 'cam1', Array(20).fill(frame), { type: 'mjpeg-full-video', frameCount: 20, duration: 20 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv', duration: 20, type: 'mjpeg-full-video', frameCount: 20, size: 1 }, Date.now());
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: view });
        }, tab === '#studioTab' ? 'studio' : 'editor');
        const [name, x] = [await page.locator('#editorTitle').boundingBox(), await page.locator('#editorClose').boundingBox()];
        expect(x.x - (name.x + name.width)).toBeLessThan(10);
        await page.locator('#editorClose').click();
        await expect(page.locator('#editorMain')).toBeHidden();
        await expect(page.locator(`${list} .recent-video`)).toHaveCount(1); // to open it again
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect(page.locator('#editorMain')).toBeHidden();
    });
}

for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    test(`"Open in ...": big; closed, the list is at the same place (${size.width} px wide)`, async ({ page }) => {
        await page.setViewportSize(size);
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            await app.cacheManager.storeClip('fv0', 'cam1', Array(20).fill(frame), { type: 'mjpeg-full-video', frameCount: 20, duration: 20 });
            for (let i = 0; i < 25; i++) {
                const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: `fv${i}`, duration: 20, type: 'mjpeg-full-video', frameCount: 20, size: 1 }, Date.now() - i * 60000);
                app.fullVideoUI.renderFullVideo(video);
            }
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        await page.locator('#fullVideosTab').click();
        const button = page.locator('#fullvideo-fv0 .scene-open-in');
        await button.scrollIntoViewIfNeeded();
        // What the user sees: the row is at the same height. (The scroll numbers can change: rows get their real height late.)
        const place = async () => Math.round((await button.boundingBox()).y);
        const scrolled = () => page.evaluate(() => Math.max(...EditorUI.scrollPlaces('fullVideos').map(p => p.top)));
        for (const name of [/Studio$/, /QuickDraw$/]) {
            // In the middle and at rest: else the click scrolls, rows above get their real
            // height, and in WebKit the button jumps away under the click
            await expect.poll(async () => {
                await button.evaluate(el => el.scrollIntoView({ block: 'center' }));
                const y = await place();
                await page.waitForTimeout(300);
                return await place() - y;
            }).toBe(0);
            await button.click();
            const before = await place();
            expect(await scrolled()).toBeGreaterThan(100);
            await page.getByRole('menuitem', { name }).click();
            await expect(page.locator('#editorMain')).toHaveClass(/maximized/);
            await expect.poll(() => page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.player))).toBe(true);
            // Opened again from the big view: still back to the list
            await page.evaluate(() => window.sportsDashcamApp.openIn(window.sportsDashcamApp.editorUI.item, 'studio'));
            await page.locator('#editorFullscreen').click();
            await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
            expect(await scrolled()).toBeGreaterThan(100);
            expect(Math.abs(await place() - before)).toBeLessThanOrEqual(1); // rounded
        }
    });
}

test('keys while recording: only Shift + letter scenes; numbers and plain letters do nothing', async ({ page }) => {
    await record(page);
    await page.waitForTimeout(500);
    const scenes = () => page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().map(t => t.label));
    await page.keyboard.press('1');
    await page.keyboard.press('a');
    await page.keyboard.press('Shift+B');
    await expect.poll(scenes).toEqual(['B']);
    expect((await saved(page))[0].events).toEqual([]);
});

// A video of 20 s, in the Studio at 5 s. window.__item: to open it again
async function openVideo(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fv', 'cam1', Array(20).fill(frame), { type: 'mjpeg-full-video', frameCount: 20, duration: 20, startTime: start, endTime: start + 20000 });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv', duration: 20, type: 'mjpeg-full-video', frameCount: 20, size: 1 }, start);
        window.__item = app.fullVideoUI.playerItem(video);
        // Own keys for two events
        const setup = Analysis.futsal();
        setup.types.forEach(t => { t.key = { goal: '7', highlight: '8' }[t.id] || t.key; });
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
        await app.editorUI.open(window.__item, { tab: 'studio' });
        app.editorUI.seek(5);
    });
}

test('Shift + letter saves a scene in the Studio, QuickDraw and the player; not in the clip of a scene', async ({ page }) => {
    await openVideo(page);
    // The tool keys: only while the Draw tab is open. Else L does nothing
    const tool = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.tool);
    const tab = (name) => page.evaluate((name) => window.sportsDashcamApp.editorUI.analysis.openTab(name, true), name);
    await tab('draw');
    await page.keyboard.press('c');
    expect(await tool()).toBe('circle');
    await page.keyboard.press('s');
    expect(await tool()).toBe('select');
    await tab('list');
    await page.keyboard.press('l');
    expect(await tool()).toBe('select');
    const scenes = () => page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().map(t => t.label).sort().join(''));
    await page.keyboard.press('Shift+A');
    await expect.poll(scenes).toBe('A');
    await page.keyboard.press('Shift+G'); // G is off: no scene
    await page.evaluate(() => window.sportsDashcamApp.switchTab('editor'));
    // Player Detection: its switch and its tools
    const detection = () => page.evaluate(() => window.sportsDashcamApp.editorUI.detection.on);
    expect(await detection()).toBe(false);
    await page.keyboard.press('u');
    await expect(page.locator('#toastMessage')).toHaveText('Switch on Player Detection first');
    expect(await tool()).toBe('select');
    await page.keyboard.press('k');
    expect(await detection()).toBe(true);
    for (const [key, name] of [['u', 'player'], ['i', 'line'], ['o', 'arrow'], ['h', 'polygon']]) {
        await page.keyboard.press(key);
        expect(await tool()).toBe(`follow-${name}`);
    }
    await page.keyboard.press('k');
    expect(await detection()).toBe(false);
    expect(await tool()).toBe('select');
    await page.keyboard.press('Shift+B');
    await expect.poll(scenes).toBe('AB');
    // The player over it, and the player from a list
    await page.evaluate(() => window.sportsDashcamApp.openVideoPlayer(window.__item, { playing: false }));
    await expect(page.locator('#playerSceneButtons .timeshift-scene').first()).toBeVisible();
    await page.keyboard.press('Shift+C');
    await expect.poll(scenes).toBe('ABC');
    await page.evaluate(() => window.sportsDashcamApp.switchTab('fullVideos'));
    await page.keyboard.press('Shift+D');
    await expect.poll(scenes).toBe('ABCD');
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        await app.closeVideoPlayer();
        await app.editorUI.open(app.sceneManager.getAllScenes()[0], { tab: 'studio' });
    });
    await page.keyboard.press('Shift+A');
    await expect(page.locator('#toastMessage')).toHaveText('Only a full video can get scenes');
    expect(await scenes()).toBe('ABCD');
});

test('Settings, Hotkeys: Recording, QuickDraw and Studio; a key can be changed, not used twice', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();
    await expect(page.locator('#hotkeyParts [data-hotkey-part]')).toHaveText(['Recording', 'QuickDraw', 'Studio']);
    await expect(page.locator('#sceneHotkeysList .hotkey-label-text').first()).toHaveText('Shift+A');
    await expect(page.locator('#hotkeyControlsBar')).toBeVisible();
    await expect(page.locator('#eventKeys')).toBeHidden();

    const dialog = page.locator('#keyDialog');
    const apply = page.locator('#keyDialogApply');
    const error = page.locator('#keyDialogError');
    const key = (box, text) => page.locator(`${box} .key-row`, { has: page.getByText(text, { exact: true }) }).locator('button');
    const change = async (box, text, press) => {
        await key(box, text).click();
        await page.keyboard.press(press);
        await apply.click();
        await expect(dialog).not.toHaveClass(/active/);
    };

    // A scene key: the dialog shows it, and a key that is used
    const sceneA = page.locator('#sceneHotkeysList .hotkey-info').first();
    await sceneA.click();
    await expect(page.locator('#keyDialogName')).toHaveText('Scene A');
    await expect(page.locator('#keyDialogNone')).toBeHidden();
    await expect(apply).toBeDisabled();
    await page.keyboard.press('Shift+B');
    await expect(error).toHaveText('The key Shift+B is used already: Scene B');
    await expect(apply).toBeDisabled();
    await page.keyboard.press('Control+Space');
    await expect(page.locator('#keyDialogKey')).toHaveText('Ctrl+Space');
    await expect(error).toHaveText('');
    await expect(sceneA).toContainText('Shift+A'); // nothing changes before Apply
    await apply.click();
    await expect(sceneA).toContainText('Ctrl+Space');

    await page.locator('[data-hotkey-part="studio"]').click();
    await expect(page.locator('#hotkeyControlsBar')).toBeHidden();
    await expect(key('#eventKeys', 'Offense (Phases)')).toHaveText('A');
    await expect(key('#eventKeys', 'Goal (Events)')).toHaveText('—'); // events have none
    await key('#eventKeys', 'Corner-kick (Events)').click();
    await page.keyboard.press('a');
    await expect(error).toHaveText('The key A is used twice: Offense and Corner-kick.');
    await expect(apply).toBeDisabled();
    await page.keyboard.press('F5'); // not one character
    await expect(error).toHaveText('This key cannot be used here.');
    await page.keyboard.press('k');
    await apply.click();
    await expect(key('#eventKeys', 'Corner-kick (Events)')).toHaveText('K');
    await key('#eventKeys', 'End the Phases phase').click();
    await page.locator('#keyDialogNone').click();
    expect(await page.evaluate(() => { const a = new Analysis({}); return [a.type('corner-kick').key, a.group('phases').endKey]; })).toEqual(['k', null]);
    await key('#studioKeys', 'Substitution: players out and in').click();
    await page.keyboard.press('a');
    await expect(error).toContainText('is used twice');
    await page.keyboard.press('b');
    await apply.click();
    expect(await page.evaluate(() => AnalysisUI.commandKeys().substitution)).toBe('b');

    // Escape, Cancel and a click beside it: nothing changes; the settings stay open
    for (const close of [() => page.keyboard.press('Escape'), () => page.locator('#keyDialogCancel').click(), () => dialog.click({ position: { x: 5, y: 5 } })]) {
        await key('#studioKeys', 'Substitution: players out and in').click();
        await page.keyboard.press('q');
        await close();
        await expect(dialog).not.toHaveClass(/active/);
    }
    await expect(page.locator('#settingsDialog')).toHaveClass(/active/);
    expect(await page.evaluate(() => AnalysisUI.commandKeys().substitution)).toBe('b');

    // The drawing tools: the Studio as QuickDraw, or its own
    await expect(page.locator('#quickdrawKeys .key-group')).toHaveText(['General', 'Shapes', 'Player Detection']);
    await expect(page.locator('#quickdrawKeys .key-row')).toHaveCount(15); // each tool is in a group
    expect(await page.evaluate(() => EditorDrawing.TOOLS.length)).toBe(15);
    const toolKeys = () => page.evaluate(() => [false, true].map(studio => EditorDrawing.toolKeys(studio).arrow));
    await expect(page.locator('#studioDrawKeysSame')).toBeChecked();
    await expect(page.locator('#studioDrawKeys')).toBeHidden();
    await page.locator('[data-hotkey-part="quickdraw"]').click();
    await key('#quickdrawKeys', 'Arrow').click();
    await page.keyboard.press('t');
    await expect(error).toHaveText('The key T is used already: Text');
    await page.keyboard.press('x');
    await apply.click();
    expect(await toolKeys()).toEqual(['x', 'x']);
    await expect(page.locator('.editor-tool[data-tool="arrow"]')).toHaveAttribute('title', 'Arrow (X)');
    await page.locator('[data-hotkey-part="studio"]').click();
    await page.locator('#studioDrawKeysSame').uncheck();
    await change('#studioDrawKeys', 'Arrow', 'y');
    expect(await toolKeys()).toEqual(['x', 'y']);
    await page.locator('#studioDrawKeysSame').check();
    await expect(page.locator('#studioDrawKeys')).toBeHidden();
    expect(await toolKeys()).toEqual(['x', 'x']);
    await page.locator('[data-hotkey-part="quickdraw"]').click();
    await key('#quickdrawKeys', 'Arrow').click();
    await page.locator('#keyDialogNone').click();
    await expect(page.locator('.editor-tool[data-tool="arrow"]')).toHaveAttribute('title', 'Arrow');
    await page.locator('#appSettingsTab').click();
    await expect(page.locator('#hotkeyParts')).toBeHidden();
});

test('the old default keys become Shift + letter; own keys stay', async ({ page }) => {
    const keys = await page.goto('/').then(() => page.evaluate(() => {
        const key = (key, code, tagLabel, more) => ({ type: 'keyboard', label: key, key, code, tagLabel, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...more });
        return SettingsController.newDefaultKeys([key('1', 'Digit1', 'A'), key('a', 'KeyA', 'A'), key('0', 'Digit0', 'J'), key('1', 'Digit1', 'B', { keyCode: 49 }), key('PageDown', 'PageDown', 'C')])
            .map(h => `${h.label}:${h.tagLabel}`);
    }));
    expect(keys).toEqual(['1:B', 'PageDown:C', 'Shift+A:A', 'Shift+J:J']);
});

test('Escape in the big Studio: first the tool, then the selection, then back to the list', async ({ page }) => {
    await openVideo(page);
    await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        app.switchTab('fullVideos');
        return app.editorUI.openFrom(window.__item, 'fullVideos', null, 'studio');
    });
    await page.keyboard.press('a');
    const state = () => page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        return [ui.board.tool, Boolean(ui.analysis.selected), ui.maximized];
    });
    await page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        ui.analysis.select({ eventId: ui.analysis.analysis.events[0].id });
        ui.board.setTool('arrow');
    });
    expect(await state()).toEqual(['arrow', true, true]);
    await page.keyboard.press('Escape');
    expect(await state()).toEqual(['select', true, true]);
    await page.keyboard.press('Escape');
    expect(await state()).toEqual(['select', false, true]);
    await page.keyboard.press('Escape');
    expect(await state()).toEqual(['select', false, false]);
    await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
});

test('a key with Shift shows as its key: "Shift + +", not "*" (German keyboard)', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const press = (key, code, shiftKey = true) => page.evaluate(init => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
    }, { key, code, shiftKey });
    const shown = page.locator('#keyDialogKey');
    const apply = page.locator('#keyDialogApply');
    await page.locator('#settingsBtn').click();
    await page.locator('#hotkeySettingsTab').click();
    await press('+', 'BracketRight', false); // the app learns the key
    const sceneA = page.locator('#sceneHotkeysList .hotkey-info').first();
    await sceneA.click();
    await press('*', 'BracketRight');
    await expect(shown).toHaveText('Shift + +');
    await apply.click();
    await expect(sceneA).toContainText('Shift + +');

    // QuickDraw: only the character is stored, the name shows the key
    await page.locator('[data-hotkey-part="quickdraw"]').click();
    const arrow = page.locator('#quickdrawKeys .key-row', { has: page.getByText('Arrow', { exact: true }) }).locator('button');
    await arrow.click();
    await press('*', 'BracketRight');
    await expect(shown).toHaveText('Shift + +');
    await apply.click();
    await expect(arrow).toHaveText('Shift + +');
    expect(await page.evaluate(() => EditorDrawing.toolKeys(false).arrow)).toBe('*');
    await arrow.click();
    await press('*', 'NumpadMultiply', false); // the real * key
    await expect(shown).toHaveText('*');
    await apply.click();
    await expect(arrow).toHaveText('*');

    // The layout is not known (Firefox): German keys and digits; else the character
    expect(await page.evaluate(() => {
        KeyNames.plain.clear();
        return [['*', 'BracketRight'], ['/', 'Digit7'], ['|', 'Other'], ['A', 'KeyA']].map(([key, code]) => HotkeyController.label({ key, code, shiftKey: true }));
    })).toEqual(['Shift + +', 'Shift+7', 'Shift+|', 'Shift+A']);
});

test('old default keys of the Studio become the new ones, once; own keys stay; a used key is not taken', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const move = (saved, eventKey = null) => page.evaluate(([k, event]) => {
        const setup = Analysis.futsal();
        setup.types[0].key = event;
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
        localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify(k));
        localStorage.removeItem('sportsDashcam_studioKeysMoved');
        AnalysisUI.newKeys();
        const { faster, slower, substitution } = AnalysisUI.commandKeys();
        return [faster, slower, substitution];
    }, [saved, eventKey]);
    expect(await move({})).toEqual(['shift++', 'shift+-', 'c']);
    expect(await move({ faster: '+', slower: '-', substitution: 's' })).toEqual(['shift++', 'shift+-', 'c']);
    expect(await move({ faster: 'h', slower: null, substitution: 'b' })).toEqual(['h', null, 'b']);
    expect(await move({ note: 'r' }, 'c')).toEqual(['shift++', 'shift+-', 'u']);
    expect(await move({ substitution: null })).toEqual(['shift++', 'shift+-', null]);
    // The zoom was one key
    await move({ zoom: 'b' });
    expect(await page.evaluate(() => { const k = AnalysisUI.commandKeys(); return [k.zoomIn, k.zoomOut]; })).toEqual(['b', 'ctrl+-']);
    // Done: not again
    expect(await page.evaluate(() => {
        localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify({ substitution: 's' }));
        AnalysisUI.newKeys();
        return AnalysisUI.commandKeys().substitution;
    })).toBe('s');
});

test('arrow keys in the Studio: Shift one frame, Ctrl 1 s, Alt 5 s', async ({ page }) => {
    await openVideo(page);
    const time = () => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time);
    const frame = await page.evaluate(() => {
        const { player } = window.sportsDashcamApp.editorUI;
        player.step(1);
        const one = player.time - 5;
        player.step(-1);
        return one;
    });
    expect(frame).toBeGreaterThan(0);
    for (const [key, by] of [['Shift', frame], ['Control', 1], ['Alt', 5]]) {
        await page.keyboard.press(`${key}+ArrowRight`);
        await expect.poll(time).toBeCloseTo(5 + by, 2);
        await page.keyboard.press(`${key}+ArrowLeft`);
        await expect.poll(time).toBeCloseTo(5, 2);
    }
});

test('Create event (Ctrl+E) and phase (Ctrl+D): arrow keys, Enter, Space, Shift, the key of an event, Escape', async ({ page }) => {
    await openVideo(page);
    const dialog = page.locator('#createEventDialog');
    const focused = () => page.evaluate(() => document.activeElement.lastChild?.textContent);
    const events = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events.map(e => `${e.typeId}/${e.teamId}@${e.time}`));
    const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };

    // Left, right (around), down and up
    await press('Control+d');
    await expect(dialog).toHaveClass(/active/);
    await expect(page.locator('#createEventTitle')).toHaveText('Create phase');
    expect(await focused()).toBe('Offense');
    await press('ArrowRight');
    expect(await focused()).toBe('Defense');
    await press('ArrowLeft', 'ArrowLeft'); // around: the last team
    expect(await focused()).toBe('Team B');
    await press('ArrowDown'); // the last line: stays
    expect(await focused()).toBe('Team B');
    await press('ArrowRight', 'ArrowDown');
    expect(await focused()).not.toBe('Offense');
    await press('ArrowUp');
    expect(await focused()).toBe('Offense');
    await press('Enter');
    await expect(dialog).not.toHaveClass(/active/);
    expect(await events()).toEqual(['offense/team-a@5']);

    // Space adds, and does not play. With Shift: the other team
    await press('Control+d', 'ArrowRight', 'Shift+Space');
    await expect(dialog).not.toHaveClass(/active/);
    expect(await events()).toContain('defense/team-b@5');
    expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.player.playing)).toBe(false);

    // The key of an event; other keys and keys with Ctrl do nothing. A goal asks who
    await press('Control+e', 'k', 'a', 'Control+z');
    await expect(page.locator('#createEventTitle')).toHaveText('Create event');
    await expect(dialog.locator('h3')).toHaveText(['Events', 'On the court', 'Team']); // no phases here: A did nothing
    await press('7');
    await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
    await press('Escape');
    expect(await events()).toContain('goal/team-a@5');

    // A phase goes on now: it can be ended
    await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(9));
    await press('Control+d');
    await dialog.getByRole('button', { name: 'End' }).click();
    expect((await events()).some(e => e.startsWith('end/') && e.endsWith('@9'))).toBe(true);

    // Closed without an event: Escape, X, a click beside it
    const count = (await events()).length;
    for (const close of [() => press('Escape'), () => page.locator('#createEventClose').click(), () => dialog.click({ position: { x: 5, y: 5 } })]) {
        await press('Control+e');
        await expect(dialog).toHaveClass(/active/);
        await close();
        await expect(dialog).not.toHaveClass(/active/);
    }
    // The focus is lost: an arrow key goes on from the one picked last
    await press('Control+e', 'ArrowRight');
    const second = await focused();
    await page.evaluate(() => document.activeElement.blur());
    await press('ArrowLeft');
    expect(await focused()).toBe('Kick-in');
    await press('ArrowRight');
    expect(await focused()).toBe(second);
    // From the X: the first one
    await page.locator('#createEventClose').focus();
    await press('ArrowDown');
    expect(await focused()).toBe('Kick-in');
    // The X with the keyboard
    await page.locator('#createEventClose').focus();
    await press('Enter');
    await expect(dialog).not.toHaveClass(/active/);
    expect((await events()).length).toBe(count);
});

test('Tab in the Studio: opens the sidebar, then goes through its tabs; not those in their own window', async ({ page }) => {
    await openVideo(page);
    const state = () => page.evaluate(() => {
        const { main, analysis } = window.sportsDashcamApp.editorUI;
        return main.classList.contains('panel-closed') ? 'closed' : analysis.panelTab;
    });
    expect(await state()).toBe('tag');
    await page.locator('#analysisOpeners [data-panel-tab="tag"]').click(); // hides the sidebar
    expect(await state()).toBe('closed');
    const seen = [];
    for (let i = 0; i < 7; i++) {
        await page.keyboard.press('Tab');
        seen.push(await state());
        await expect(page.locator('.analysis-opener:focus')).toHaveCount(0); // no ring around the clicked one
    }
    expect(seen).toEqual(['tag', 'list', 'collections', 'settings', 'info', 'draw', 'tag']);
    await page.keyboard.press('Shift+Tab');
    expect(await state()).toBe('draw');
    // Info in its own window: left out
    await page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI.analysis;
        ui.float.detach('info');
        ui.openTab('settings', true);
    });
    await page.keyboard.press('Tab');
    expect(await state()).toBe('draw');
    // All in their own window: nothing
    await page.evaluate(() => AnalysisUI.PANEL_TABS.forEach(tab => window.sportsDashcamApp.editorUI.analysis.float.detach(tab)));
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.panelTab)).toBeNull();
});

test('Create event: the team below, by arrow keys, T or a click', async ({ page }) => {
    await openVideo(page);
    const press = async (...keys) => { for (const key of keys) await page.keyboard.press(key); };
    const team = page.locator('#createEventTeams .active');
    const focused = () => page.evaluate(() => document.activeElement.lastChild?.textContent);
    const last = () => page.evaluate(() => { const e = window.sportsDashcamApp.editorUI.analysis.analysis.events.at(-1); return `${e.typeId}/${e.teamId}`; });
    const clear = () => page.evaluate(() => { window.sportsDashcamApp.editorUI.analysis.analysis.events.length = 0; });

    // The arrow keys: to Team B, Enter picks it, the focus is back on the event
    await press('Control+e');
    await expect(team).toHaveText('Team A');
    await press('ArrowLeft', 'Enter');
    await expect(team).toHaveText('Team B');
    await expect(page.locator('#createEventDialog')).toHaveClass(/active/);
    expect(await focused()).toBe('Kick-in');
    await press('Enter');
    expect(await last()).toBe('kick-in/team-b');

    // T there and back; opened again it is the first team. Shift: the one not picked
    await clear();
    await press('Control+e');
    await expect(team).toHaveText('Team A');
    await press('t', 't', 't');
    await expect(team).toHaveText('Team B');
    await press('Shift+Enter');
    expect(await last()).toBe('kick-in/team-a');

    // A click, then the key of an event
    await clear();
    await press('Control+e');
    await page.locator('#createEventTeams button', { hasText: 'Team B' }).click();
    await press('8');
    expect(await last()).toBe('highlight/team-b');

    // A substitution for the picked team, at the time when the dialog opened
    await press('Control+e', 't');
    await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(9));
    await page.locator('#createEventList button', { hasText: 'Substitution' }).click();
    await expect(page.locator('#analysisPickerTitle')).toHaveText('Substitution at 0:05.00');
    await expect(page.locator('#analysisPickerTeams .active')).toHaveText('Team B');
    await press('Escape');
    // Its key works too. No substitution among the phases
    await press('Control+e', 'c');
    await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
    await press('Escape', 'Control+d');
    await expect(page.locator('#createEventList h3')).toHaveText(['Phases']);
    await press('Escape');

    // No teams: nothing to pick
    await clear();
    await page.evaluate(() => { window.sportsDashcamApp.editorUI.analysis.analysis.teams = []; });
    await press('Control+e');
    await expect(page.locator('#createEventTeamTitle')).toBeHidden();
    await press('t', 'Escape');
});

test('Jump to: always there; lists events, phases and scenes in one list; a tap goes there', async ({ page }) => {
    test.setTimeout(60000); // WebKit in CI needs almost 30 s
    await record(page);
    const jump = page.locator('.timeshift-jump');
    const dialog = page.locator('#editorJumpDialog');
    const rows = page.locator('#analysisJump .analysis-jump-list > .analysis-result');
    // Below the red button
    const [below, red] = [await jump.boundingBox(), await page.locator(event).boundingBox()];
    expect(red.y + red.height).toBeLessThanOrEqual(below.y);
    await page.waitForTimeout(5000);
    await page.evaluate((id) => {
        const app = window.sportsDashcamApp;
        app.liveEvents.prepare(id, Date.now() - 4000);
        app.liveEvents.change(a => a.addEvent('offense', 'team-a', app.liveEvents.at));
        app.liveEvents.prepare(id, Date.now() - 2000);
        app.liveEvents.change(a => a.addEvent('goal', 'team-a', app.liveEvents.at));
    }, ids[0]);
    await jump.click();
    await expect(dialog).toHaveClass(/active/);
    await expect(rows).toHaveText([/Offense/, /Goal/]);
    await expect(page.locator('#analysisJumpTabs button', { hasText: 'Overlays' })).toHaveCount(0);
    // Escape closes only the dialog
    await page.keyboard.press('Escape');
    await expect(dialog).not.toHaveClass(/active/);
    await expect(page.locator('.timeshift')).toBeVisible();
    await jump.click();
    await rows.nth(1).click();
    await expect(dialog).not.toHaveClass(/active/);
    await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.cameraController.timeshift.live)).toBe(false);
    await expect(page.locator('.timeshift-moment-name')).toHaveText('Goal');
    // A saved scene is in the list too
    await page.evaluate(() => { window.sportsDashcamApp.recordingController.addSceneToAllCameras('B', Date.now() - 1000); });
    await expect(page.locator('.timeshift-marker', { hasText: /^B$/ })).toHaveCount(1);
    await jump.click();
    await expect(rows).toHaveCount(3);
    // A filter: the list is made again
    await page.locator('#editorJumpDialog .analysis-jump-fold').click();
    const team = page.locator('#editorJumpDialog [data-team="team-b"]');
    await team.click();
    await expect(rows.filter({ hasText: 'Goal' })).toHaveCount(0);
    await team.click();
    await expect(rows.filter({ hasText: 'Goal' })).toHaveCount(1);
    await rows.last().click();
    await expect(dialog).not.toHaveClass(/active/);
    expect(await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        return app.cameraController.timeshift.momentId === app.sceneManager.getAllScenes()[0].id;
    })).toBe(true);
    // Not recording: still there, with an empty list
    await page.locator('.timeshift-record').click();
    await expect(page.locator(event)).toBeHidden();
    await expect(jump).toBeVisible();
    await jump.click();
    await expect(page.locator('#analysisJump')).toContainText('Nothing is recorded yet.');
});
