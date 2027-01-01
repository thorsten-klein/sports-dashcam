const { test, expect } = require('./test-config');

// Studio tab: mark events by keyboard and touch, pick players, setup,
// filter, export, play scenes, files, join the parts of a match.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// An MJPEG full video: `frames` frames over `duration` seconds. Returns its clip ID.
function addMjpegVideo(page, { id = 'fv_m', frames = 40, duration = 40, start = Date.now(), camera = 'cam1' } = {}) {
    return page.evaluate(async ({ id, frames, duration, start, camera }) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        const list = [];
        for (let i = 0; i < frames; i++) {
            x.fillStyle = `hsl(${i * 17}, 80%, 50%)`;
            x.fillRect(0, 0, 160, 90);
            list.push(window.__jpeg(c));
        }
        await app.cacheManager.storeClip(id, camera, list, { type: 'mjpeg-sequence', frameCount: frames, duration });
        const video = app.fullVideoManager.addFullVideo(camera, 'Cam', { sessionId: id, duration, type: 'mjpeg-full-video', frameCount: frames, size: 1 }, start);
        app.fullVideoUI.renderFullVideo(video);
        app.fullVideoUI.updateFullVideosEmptyState();
        return id;
    }, { id, frames, duration, start, camera });
}

// Own keys for events, for the next videos: { id: key }
function eventKeys(page, keys) {
    return page.evaluate(keys => {
        const setup = Analysis.futsal();
        setup.types.forEach(t => { t.key = keys[t.id] || t.key; });
        localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(setup));
    }, keys);
}

// A WebM full video of about `ms` milliseconds, no sound.
function addWebmVideo(page, { id = 'fv_w', ms = 2500, start = Date.now() } = {}) {
    return page.evaluate(async ({ id, ms, start }) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        let n = 0;
        const t = setInterval(() => { x.fillStyle = `hsl(${n++ * 9},80%,50%)`; x.fillRect(0, 0, 160, 90); }, 33);
        const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
        const chunks = [];
        rec.ondataavailable = e => chunks.push(e.data);
        rec.start(250);
        await new Promise(r => setTimeout(r, ms));
        await new Promise(r => { rec.onstop = r; rec.stop(); });
        clearInterval(t);
        const blob = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
        await app.cacheManager.storeClip(id, 'cam2', blob, { type: 'video' });
        const video = app.fullVideoManager.addFullVideo('cam2', 'Cam 2', { sessionId: id, duration: ms / 1000, type: 'full-video', size: blob.size }, start);
        app.fullVideoUI.renderFullVideo(video);
        return id;
    }, { id, ms, start });
}

const openStudio = (page, clipId) => page.evaluate(async (id) => {
    const app = window.sportsDashcamApp;
    const video = app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === id);
    await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
}, clipId);

// "Edit" in the menu of a row of the List
const editItem = async (page, row) => {
    await row.locator('xpath=..').locator('.analysis-list-menu').click();
    await page.locator('.context-menu-item', { hasText: 'Edit' }).click();
};

const seek = (page, t) => page.evaluate((t) => window.sportsDashcamApp.editorUI.seek(t), t);
const time = (page) => page.evaluate(() => Math.round(window.sportsDashcamApp.editorUI.player.time * 100) / 100);
const events = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events
    .map(e => `${e.typeId}${e.teamId ? `/${e.teamId}` : ''}@${Math.round(e.time * 10) / 10}${e.players.length ? `[${e.players}]` : ''}${e.note ? `"${e.note}"` : ''}`));
const lineups = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.lineups
    .map(l => `${l.teamId}@${Math.round(l.time * 10) / 10}:${l.players}`));
const toast = (page, text) => expect(page.locator('.toast').filter({ hasText: text }).last()).toBeVisible();
const ensurePanelTab = (page, name) => page.evaluate((name) => {
    const btn = document.querySelector(`#analysisOpeners [data-panel-tab="${name}"]`);
    const closed = document.getElementById('editorMain').classList.contains('panel-closed');
    if (closed || !btn.classList.contains('active')) btn.click();
}, name);
// A button in the Settings tab of the sidebar. The Scene tab is open again after it.
const clickSetting = async (page, button) => {
    await ensurePanelTab(page, 'settings');
    await page.locator(button).click();
    await ensurePanelTab(page, 'tag');
};
// Filter and Play scenes are in the List tab. The Scene tab is open again after it.
// The export of the scenes of the List (it has no button of its own)
const exportList = (page) => page.evaluate(() => {
    const ui = window.sportsDashcamApp.editorUI.analysis;
    ui.openFilter({ name: 'List', ids: ui.listScenes().map(s => s.event.id) });
});
// List: "More" shows the other filters and lists
const showMore = async (page) => {
    if (!await page.locator('#analysisListMore').isVisible()) await page.locator('#analysisListMoreBtn').click();
};
const clickScenes = async (page, button) => {
    await ensurePanelTab(page, 'list');
    await showMore(page);
    await page.locator(button).click();
    await ensurePanelTab(page, 'tag');
};
// Type a number in the open player picker and press Enter
async function pick(page, ...numbers) {
    for (const n of numbers) {
        await page.keyboard.type(String(n));
        await page.keyboard.press('Enter');
    }
}

test.describe('Studio', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    for (const [name, viewport] of [['wide', { width: 1700, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
        test(`the player buttons are centered, directly below the video (${name})`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await openStudio(page, await addMjpegVideo(page));
            await expect(page.locator('#analysisPanel')).toBeVisible();
            const layout = () => page.evaluate(() => {
                const box = (sel) => document.querySelector(sel).getBoundingClientRect();
                const stage = box('#editorStage');
                const controls = box('.editor-controls');
                const buttons = box('.editor-transport');
                const play = box('#editorPlay');
                const overlays = box('#editorOverlays');
                const more = box('#analysisRateMore');
                const center = stage.left + stage.width / 2;
                return {
                    gap: controls.top - stage.bottom,
                    // No empty space above the video; its name and the toolbar share a line
                    above: stage.top - box('#editorTools').bottom,
                    sameLine: box('#editorTitle').bottom > box('#editorTools').top && box('#editorTitle').right <= box('#editorTools').left,
                    timeLeft: box('#editorTime').right <= buttons.left + 1,
                    off: Math.abs((buttons.left + buttons.right) / 2 - center),
                    playOff: Math.abs((play.left + play.right) / 2 - center),
                    // Jump to, overlays, then "…", at the right end
                    moreRight: controls.right - more.right,
                    inOrder: box('#editorJumpTo').right <= overlays.left && overlays.right <= more.left,
                    sameRow: Math.abs((more.top + more.bottom) - (buttons.top + buttons.bottom)) < 4,
                    sizes: [...document.querySelectorAll('.editor-transport [data-jump], #editorBack, #editorForward')]
                        .map(b => `${b.offsetWidth}x${b.offsetHeight}`),
                    timelineBelow: box('#editorSeek').top >= controls.bottom - 1,
                    lanesBelow: box('#analysisLanes').top > box('#editorSeek').top, // they overlap a little
                    panelBelow: box('#analysisPanel').top >= box('#analysisLanes').bottom - 1,
                    // Portrait: docked above the openers, over the page
                    panelDocked: Math.abs(box('#analysisPanel').bottom - box('#analysisOpeners').top) <= 1
                };
            });
            await expect.poll(async () => (await layout()).gap).toBeLessThanOrEqual(8);
            const l = await layout();
            expect(l.gap).toBeGreaterThanOrEqual(0);
            expect(l.above).toBeLessThanOrEqual(12);
            expect(l.sameLine).toBe(true);
            expect(l.timeLeft).toBe(true); // time is always left of transport, even when narrow
            expect(l.playOff).toBeLessThanOrEqual(2); // play button is always perfectly centered below the video
            expect(l.off).toBeLessThanOrEqual(2);
            expect(Math.abs(l.moreRight)).toBeLessThanOrEqual(1);
            // Outside of the menu: Jump to and drawings. A phone has no room: all are in it
            // Export frame and Export video are always in it
            const inMenu = ['Export frame', 'Export video ...', 'Loop: Off', 'Court setting'];
            if (name === 'wide') {
                expect(l.inOrder).toBe(true);
                expect(l.sameRow).toBe(true);
            } else {
                inMenu.unshift('Jump to…');
                inMenu.splice(3, 0, 'Overlays: On');
            }
            for (const id of ['#editorJumpTo', '#editorOverlays']) await expect(page.locator(id)).toBeVisible({ visible: name === 'wide' });
            for (const id of ['#editorLoop', '#editorSettingsBtn']) await expect(page.locator(id)).toBeHidden();
            await page.locator('#analysisRateMore').click();
            await expect(page.locator('.context-menu-item')).toContainText(inMenu);
            await expect(page.locator('.context-menu-item')).toHaveCount(inMenu.length);
            const speedRow = page.locator('.context-menu-speed');
            await expect(speedRow).toBeVisible();
            await expect(speedRow.locator('.context-menu-speed-value')).toHaveText('1.0×');
            await speedRow.locator('button', { hasText: '+' }).click();
            await expect(speedRow.locator('.context-menu-speed-value')).toHaveText('1.1×');
            await speedRow.locator('button', { hasText: '−' }).click();
            await expect(speedRow.locator('.context-menu-speed-value')).toHaveText('1.0×');
            await page.keyboard.press('Escape');
            await expect(page.locator('.context-menu')).toBeHidden();
            expect(l.sizes).toEqual(Array(6).fill('36x36'));
            expect(l.timelineBelow).toBe(true);
            expect(l.lanesBelow).toBe(true);
            expect(l.panelDocked).toBe(name === 'phone'); // wide: the panel is at the right
            if (name !== 'phone') expect(l.panelBelow).toBe(false);
            // −5s −1s −frame play +frame +1s +5s, then Jump to
            expect(await page.locator('.editor-controls button').evaluateAll(list => list.slice(0, 8).map(b => b.dataset.jump || b.id)))
                .toEqual(['-5', '-1', 'editorBack', 'editorPlay', 'editorForward', '1', '5', 'editorJumpTo']);
            await expect(page.locator('.editor-transport [data-jump]')).toHaveText(['−5s', '−1s', '+1s', '+5s']);
            // The zoom is in the line of "Hide bars"
            const line = await page.locator('#analysisLanesToggle').boundingBox();
            const zoom = await page.locator('.analysis-lanes-head #analysisZoomIn').boundingBox();
            expect(Math.abs(zoom.y + zoom.height / 2 - line.y - line.height / 2)).toBeLessThan(3);
            expect(zoom.x).toBeGreaterThan(line.x + line.width);
            // "Export frame" and "Export video ..." are in the menu of "…", not in the row
            for (const id of ['#editorExport', '#editorExportFrame']) await expect(page.locator(id)).toBeHidden();
            expect(await page.locator('.editor-tools-actions button:visible').evaluateAll(list => list.map(b => b.id)))
                .toEqual(['editorUndo', 'editorRedo', 'editorFullscreen']);
            // In the Editor they are only in the menu of "…"
            await page.locator('#editorTab').click();
            await expect(page.locator('#editorExport')).toBeHidden();
            await page.locator('#analysisRateMore').click();
            await expect(page.locator('.context-menu-item', { hasText: 'Export video ...' })).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(page.locator('#analysisZoomIn')).toBeHidden();
        });
    }

    test('keyboard only: lineup, phases, goal with scorer, note, change, undo, keys', async ({ page }) => {
        test.setTimeout(60000);
        await eventKeys(page, { 'kick-in': '5', foul: '6', goal: '7' });
        await addMjpegVideo(page);
        // From the list of full videos
        await page.locator('#fullVideosTab').click();
        const item = page.locator('#fullVideosList .scene-item').first();
        await item.locator('.scene-open-in').click();
        await page.getByRole('menuitem', { name: /Studio$/ }).click();
        await expect(page.locator('#studioTab')).toHaveClass(/active/);
        await expect(page.locator('#analysisPanel')).toBeVisible();
        // The Studio speeds: 0.5x to 3x
        expect(await page.locator('#editorSpeed option').count()).toBe(26);

        // Starting players on the court via Substitution: S, numbers, Enter alone: done
        await page.keyboard.press('c');
        await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
        await pick(page, 1, 4, 7, 9, 10, 99);
        await expect(page.locator('#analysisPickerInfo')).toHaveText('No player #99 in Team A.');
        await page.keyboard.press('Enter');
        await expect(page.locator('#analysisPickerDialog')).not.toHaveClass(/active/);
        expect(await lineups(page)).toEqual(['team-a@0:1,4,7,9,10']);
        await expect(page.locator('#analysisCourt [data-team="team-a"] .analysis-player')).toHaveCount(5);

        // Offense now, the same again: nothing new
        await page.keyboard.press('a');
        await page.keyboard.press('a');
        await toast(page, 'Already Offense');
        // → 1 s, Shift+→ 5 s, ← back
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Alt+ArrowRight');
        await page.keyboard.press('ArrowLeft');
        expect(await time(page)).toBe(5);
        // Goal: asks who. Type the number, Enter, Enter
        await page.keyboard.press('7');
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Who? Goal at 0:05.00');
        await pick(page, 10);
        await expect(page.locator('#analysisPickerInfo .analysis-picked')).toHaveText(['10']);
        await expect(page.locator('#analysisPickerInfo .analysis-picked')).toHaveAttribute('title', '#10 (Team A)');
        await page.keyboard.press('Enter');
        // A note
        await page.keyboard.press('n');
        await page.locator('#modalInput').fill('Great finish');
        await page.keyboard.press('Enter');
        expect(await events(page)).toEqual(['offense/team-a@0', 'goal/team-a@5[team-a:10]"Great finish"']);

        // A change: 7 out, 8 in (the picker sorts them)
        await seek(page, 12);
        await page.keyboard.press('c');
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Substitution at 0:12.00');
        await pick(page, 7);
        await expect(page.locator('#analysisPickerInfo .analysis-picked')).toHaveText(['7']);
        await expect(page.locator('#analysisPickerInfo')).toContainText('1 out, 0 in: not the same number.');
        // Not as many out as in: no Done, also not by Enter
        await expect(page.locator('#analysisPickerOk')).toBeDisabled();
        await page.keyboard.press('Enter');
        await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
        await pick(page, 8);
        await expect(page.locator('#analysisPickerOk')).toBeEnabled();
        await page.keyboard.press('Enter');
        expect(await lineups(page)).toEqual(['team-a@0:1,4,7,9,10', 'team-a@12:1,4,9,10,8']);
        // A substitution with nobody picked: nothing
        await page.keyboard.press('c');
        await page.keyboard.press('Enter');
        expect((await lineups(page)).length).toBe(2);

        // Shift + key: for the other team (Team B); a key alone: Team A
        for (const key of ['Control+d', 'ArrowRight', 'Shift+Enter']) await page.keyboard.press(key); // Shift + D is the scene D
        await seek(page, 20);
        await page.keyboard.press('5');
        await page.keyboard.press('Shift+Digit6');
        await page.keyboard.press('Escape');
        expect((await events(page)).filter(e => e.startsWith('foul'))).toEqual(['foul/team-b@20']);
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Shift+KeyK'); // no event: nothing
        // A letter key of an event: Shift + it, as typed (any keyboard layout)
        const added = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.types.find(t => t.id === 'kick-in').key = 'y';
            const before = ui.analysis.events.length;
            ui.handleKey(new KeyboardEvent('keydown', { key: 'Y', code: 'KeyZ', shiftKey: true })); // German Z key
            const count = ui.analysis.events.length - before;
            ui.undo();
            ui.analysis.types.find(t => t.id === 'kick-in').key = '5';
            return count;
        });
        expect(added).toBe(1);
        await page.keyboard.press('w'); // End of the phase
        await page.keyboard.press('w'); // no phase now: nothing
        expect(await events(page)).toEqual(['offense/team-a@0', 'goal/team-a@5[team-a:10]"Great finish"', 'defense/team-b@12', 'kick-in/team-a@20', 'end@20']);
        await expect(page.locator('#analysisLanes .analysis-end')).toHaveCount(1);
        await expect(page.locator('#analysisLanes .analysis-substitution')).toHaveCount(2);

        // Shift + ↑ ↓ select the phases, ↑ ↓ the events; Delete; Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y
        await page.keyboard.press('Shift+ArrowUp');
        await expect(page.locator('#analysisSelected .analysis-selected-time')).toHaveText('0:12.00');
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('kick-in');
        await page.keyboard.press('Delete');
        await page.keyboard.press('Control+z');
        await toast(page, 'Undone');
        await page.keyboard.press('Control+Shift+Z');
        await toast(page, 'Redone');
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Control+y');
        await page.keyboard.press('Control+y');
        await toast(page, 'Nothing to redo');
        expect((await events(page)).length).toBe(4);
        await page.keyboard.press('Control+z');
        expect((await events(page)).length).toBe(5);

        // P: who; M: move here; N on nothing; Backspace
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.select({ eventId: ui.analysis.events.find(e => e.typeId === 'kick-in').id });
        });
        await page.keyboard.press('p');
        await page.keyboard.press('t'); // the other team in the picker
        await expect(page.locator('#analysisPickerTeams .active')).toHaveText('Team B');
        await pick(page, 3);
        await page.keyboard.press('Enter');
        await seek(page, 22);
        await page.keyboard.press('m');
        expect((await events(page))[4]).toBe('kick-in/team-a@22[team-b:3]');
        await page.keyboard.press('Escape'); // unselect
        await expect(page.locator('#analysisSelected')).toBeHidden();
        await page.keyboard.press('n');
        await page.keyboard.press('p');
        await page.keyboard.press('m');
        await page.keyboard.press('Backspace');
        expect((await events(page)).length).toBe(5);

        // Play, frame steps, speed
        await page.keyboard.press('.');
        await page.keyboard.press(',');
        await page.keyboard.press('+'); // without Shift: nothing
        await page.keyboard.press('Shift+Equal');
        await page.keyboard.press('Shift+Equal');
        const speed = () => page.evaluate(() => document.getElementById('editorSpeed').value);
        expect(await speed()).toBe('1.2');
        await page.keyboard.press('Shift+Minus');
        expect(await speed()).toBe('1.1');
        await page.keyboard.press(' ');
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.playing)).toBe(true);
        await page.keyboard.press(' ');
        // Keys not used: other handlers get them
        await page.keyboard.press('h');
        await page.keyboard.press('Alt+1');
        await page.keyboard.press('Control+q');
        expect((await events(page)).length).toBe(5);

        // Options: its button; again: the sidebar hides
        const main = page.locator('#editorMain');
        await page.locator('#analysisSettingsOpener').click();
        await expect(page.locator('#analysisPanelSettings')).toBeVisible();
        await page.locator('#analysisSettingsOpener').click();
        await expect(main).toHaveClass(/panel-closed/);
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        // ? opens the keys; Escape closes them
        const help = page.locator('#analysisHelpDialog');
        await page.keyboard.press('?');
        await expect(help).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(help).not.toHaveClass(/active/);
        await expect(page.locator('#analysisHelpContent')).toContainText('Goal, then who');

        // Ctrl+S: a file; Ctrl+O: pick a file
        await page.evaluate(() => { delete window.showSaveFilePicker; }); // as in Firefox: a download
        const download = page.waitForEvent('download');
        await page.keyboard.press('Control+s');
        expect((await download).suggestedFilename()).toMatch(/\.analysis\.json$/);
        // (headless Chrome may not open a file chooser: count the click)
        await page.evaluate(() => {
            const input = document.getElementById('analysisLoadInput');
            input.click = () => { window.__picked = true; };
        });
        await page.keyboard.press('Control+o');
        expect(await page.evaluate(() => window.__picked)).toBe(true);

        // A field of a closed dialog keeps the focus: keys still go to the Studio
        await page.evaluate(() => document.getElementById('analysisPickerInput').focus());
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('?');
        await expect(help).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        // (a field outside a dialog: the Editor's speed list, hidden in the Studio)
        await page.evaluate(() => {
            document.querySelector('.editor-speed').style.display = 'flex';
            document.getElementById('editorSpeed').focus();
        });
        await page.keyboard.press('ArrowLeft');
        expect((await events(page)).length).toBe(5);

        // Back in the Editor: its own speeds, keys are the Editor's
        await page.evaluate(() => window.sportsDashcamApp.editorUI.setMaximized(false)); // the big view covers the tabs
        await page.locator('#editorTab').click();
        expect(await page.locator('#editorSpeed option').count()).toBe(6);
        await expect(page.locator('#editorSpeed')).toHaveValue('1');
        await page.locator('#studioTab').click();
        await expect(page.locator('#analysisLanes .analysis-phase')).toHaveCount(2);
    });

    test('while playing: marks are set earlier by the reaction time (Settings)', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            window.sportsDashcamApp.settings.analysisReaction = 2;
            window.sportsDashcamApp.editorUI.seek(10);
            window.sportsDashcamApp.editorUI.togglePlay();
        });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.playing)).toBe(true);
        const marked = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const now = ui.time;
            ui.addEvent('kick-in');
            return now - ui.analysis.events[0].time;
        });
        expect(marked).toBeCloseTo(2, 5);
        // Near the start: not before 0
        const start = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            window.sportsDashcamApp.settings.analysisReaction = 99;
            ui.addEvent('foul');
            window.sportsDashcamApp.editorUI.pause();
            return ui.analysis.events[0].time;
        });
        expect(start).toBe(0);
    });

    test('play and click a phase scene: starts a new phase at the current cursor (playing and paused)', { tag: '@records' }, async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        // Undo & Redo start disabled when nothing to do
        await expect(page.locator('#editorUndo')).toBeDisabled();
        await expect(page.locator('#editorRedo')).toBeDisabled();
        await page.locator('#analysisButtons [data-type="offense"]').click();
        await expect(page.locator('#editorUndo')).toBeEnabled();
        await expect(page.locator('#editorRedo')).toBeDisabled();
        await expect(page.locator('#analysisLanes .analysis-phase')).toHaveCount(1);
        // Play and scene a phase while playing (within the first 1s, where analysisReaction would clamp to 0:00)
        await page.locator('#editorPlay').click();
        await expect.poll(() => time(page)).toBeGreaterThan(0.5);
        await page.locator('#analysisButtons [data-type="defense"]').click();
        await page.locator('#editorPlay').click(); // pause
        await expect(page.locator('#analysisLanes .analysis-phase')).toHaveCount(2);
        const list = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events.map(e => [e.typeId, e.time]));
        expect(list[0][0]).toBe('offense');
        expect(list[0][1]).toBe(0);
        expect(list[1][0]).toBe('defense');
        expect(list[1][1]).toBeGreaterThan(0.4);
        // Undo enables Redo; undoing everything disables Undo again
        await page.locator('#editorUndo').click();
        await expect(page.locator('#editorRedo')).toBeEnabled();
        await page.locator('#editorUndo').click();
        await expect(page.locator('#editorUndo')).toBeDisabled();
        await expect(page.locator('#editorRedo')).toBeEnabled();
        await page.locator('#editorRedo').click();
        await page.locator('#editorRedo').click();
        await expect(page.locator('#editorRedo')).toBeDisabled();
        // Normal WebM video: stale pendingSeek is cleared on play/pause so a phase scene starts a new phase at paused time
        await addWebmVideo(page);
        await openStudio(page, 'fv_w');
        await page.locator('#analysisButtons [data-type="offense"]').click();
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.player.pendingSeek = 0; });
        await page.locator('#editorPlay').click();
        await expect.poll(() => time(page)).toBeGreaterThan(0.3);
        await page.locator('#editorPlay').click();
        const webmPaused = await time(page);
        await page.locator('#analysisButtons [data-type="defense"]').click();
        await expect(page.locator('#analysisLanes .analysis-phase')).toHaveCount(2);
        const webmList = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events.map(e => [e.typeId, e.time]));
        expect(webmList[0][0]).toBe('offense');
        expect(webmList[0][1]).toBe(0);
        expect(webmList[1][0]).toBe('defense');
        expect(webmList[1][1]).toBeCloseTo(webmPaused, 1);
    });

    test('the top bar and the tab bar use the whole width of a big screen on each tab, the content only in Editor and Studio', async ({ page }) => {
        await page.setViewportSize({ width: 2000, height: 1000 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const widths = () => page.evaluate(() => ['.header-content', '.main-tabs', '.main-content-area'].map(s => document.querySelector(s).offsetWidth));
        const tabWidths = () => page.evaluate(() => [...document.querySelectorAll('.main-tab')].map(el => Math.round(el.getBoundingClientRect().width)));
        const wide = async () => (await widths()).every(w => w > 1950); // a scrollbar may take some
        await expect.poll(wide).toBe(true);
        const studioTabs = await tabWidths();
        await page.locator('#editorTab').click();
        await expect.poll(wide).toBe(true);
        expect(await tabWidths()).toEqual(studioTabs);
        for (const tab of ['#camerasTab', '#scenesTab', '#fullVideosTab']) {
            await page.locator(tab).click();
            await expect.poll(async () => (await widths())[2]).toBe(1400);
            expect(await tabWidths()).toEqual(studioTabs);
            const [topBar, tabBar] = await widths();
            expect(topBar).toBeGreaterThan(1950);
            expect(tabBar).toBeGreaterThan(1950);
        }
    });

    test('the panel: sections with titles, every button has a text', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const titles = page.locator('#analysisPanel .analysis-section-title:visible');
        await expect(titles).toHaveText(['Phases', 'Events', 'On the court']);
        const texts = { Filter: 'Extended Filter', Save: 'Save metadata', Load: 'Load metadata' };
        for (const [id, text] of Object.entries(texts)) await expect(page.locator(`#analysis${id}Btn`)).toContainText(text);
        // The List tab: no footer, its buttons above the list, and the filter mode
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await expect(page.locator('#analysisPanelList .analysis-panel-foot')).toHaveCount(0);
        await expect(page.locator('#analysisListMeta button')).toHaveText([/Jump to current position/]);
        await expect(page.locator('#analysisListMore button').filter({ hasText: /Full filtered list|All items/ })).toHaveCount(2); // under "More"
        await expect(page.locator('#analysisListMore [data-filter-mode]')).toHaveText(['Basic Filter', 'Extended Filter …']);
        // The selected event: in the Info tab, which does not open by itself
        const hint = page.locator('#analysisInfoEmpty');
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await expect(titles).toHaveText([]);
        await expect(hint).toContainText('Nothing selected.');
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        await page.locator('#analysisButtons [data-type="kick-in"]').click();
        // No box "At current position" any more
        await expect(titles).toHaveText(['Phases', 'Events', 'On the court']);
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await expect(titles).toHaveText(['Selected (Events)']);
        await expect(hint).toBeHidden();
        await page.locator('#analysisSelected .analysis-delete').click();
        await expect(hint).toBeVisible();
    });

    test('List: a drawing can be selected', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.addDrawing(8));
        await seek(page, 8);
        await page.keyboard.press('Escape');
        const tab = (name) => page.locator(`#analysisOpeners [data-panel-tab="${name}"]`);
        const selected = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.selected);
        await tab('list').click();
        const row = page.locator('#analysisListRows .editor-drawing');
        const text = row.locator('.editor-drawing-shapes');
        await expect(row).toHaveCount(1);
        await expect(row.locator('.analysis-list-title')).toHaveText('Drawing');
        // The drawings are next to the title
        const [head, next] = await Promise.all([row.locator('.analysis-list-title').boundingBox(), text.boundingBox()]);
        expect(next.x).toBeGreaterThanOrEqual(head.x + head.width);
        expect(next.y).toBeLessThan(head.y + head.height);
        await expect(row).not.toHaveClass(/current/);
        // The duration is only in Info
        await expect(row.locator('.editor-drawing-duration')).toHaveCount(0);
        // A click anywhere
        await text.click();
        await expect(row).toHaveClass(/current/);
        expect(await selected()).toEqual({ drawing: 8 });
        await expect(page.locator('#analysisLanes .analysis-drawing')).toHaveClass(/selected/);
        // A double click: Info
        await page.keyboard.press('Escape');
        await expect(row).not.toHaveClass(/current/);
        await page.waitForTimeout(await page.evaluate(() => AnalysisUI.DOUBLE_MS)); // the click before does not count
        await text.dblclick();
        await expect(tab('info')).toHaveClass(/active/);
        await expect(page.locator('#analysisDrawingSeconds')).toBeVisible();
        // Also on its time
        await tab('list').click();
        await row.locator('.editor-drawing-time').dblclick();
        await expect(tab('info')).toHaveClass(/active/);
        // The menu: off and on, delete. No delete button in the row.
        await tab('list').click();
        await expect(row.locator('.editor-drawing-remove')).toHaveCount(0);
        const items = page.locator('.context-menu-item');
        const menu = async (name) => {
            await page.locator('#analysisListRows .analysis-list-item', { has: page.locator('.editor-drawing') }).locator('.analysis-list-menu').click();
            await items.filter({ hasText: name }).click();
        };
        await menu('Disable');
        await expect(row).toHaveClass(/off/);
        await menu('Enable');
        await expect(row).not.toHaveClass(/off/);
        await menu('Delete');
        await expect(row).toHaveCount(0);
        expect(await selected()).toBeNull();
        // Not selected: the selected item stays
        const id = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            const event = ui.analysis.analysis.addEvent('goal', 'team-a', 8);
            ui.analysis.changed();
            ui.board.addDrawing(8);
            ui.analysis.select({ eventId: event.id });
            return event.id;
        });
        await page.locator('#analysisListRows .analysis-list-item', { has: page.locator('.editor-drawing') }).locator('.analysis-list-menu').click();
        await items.filter({ hasText: 'Delete' }).click();
        await expect(row).toHaveCount(0);
        expect(await selected()).toEqual({ eventId: id });
    });

    test('Overlays off: no shapes, also when the video stands at the frame of the drawing', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ed = window.sportsDashcamApp.editorUI;
            ed.board.addDrawing(1);
            ed.board.change(() => ed.board.shapes.push({ tool: 'line', time: 1, color: '#FF00FF', width: 30, points: [[0.2, 0.2], [0.8, 0.8]] }));
            ed.seek(1);
        });
        // The middle of the board: on the line, or empty
        const ink = () => page.evaluate(() => {
            const c = window.sportsDashcamApp.editorUI.board.canvas;
            return c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[3];
        });
        await expect.poll(ink).toBe(255);
        await page.locator('#editorOverlays').click();
        await expect.poll(ink).toBe(0);
        await page.locator('#editorOverlays').click();
        await expect.poll(ink).toBe(255);
    });

    test('Adjust of a drawing: its picture shows the shapes', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.addDrawing(8);
            board.change(() => board.shapes.push({ tool: 'line', time: 8, color: '#FF00FF', width: 30, points: [[0.2, 0.2], [0.8, 0.8]] }));
        });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.adjust.open({ drawing: 8 }));
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        // The middle of the picture: on the line, magenta
        const middle = () => page.evaluate(() => {
            const c = document.getElementById('analysisAdjustPicture');
            return [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data.slice(0, 3)];
        });
        await expect.poll(middle).toEqual([255, 0, 255]);
        await page.locator('#analysisAdjustCancel').click();
    });

    test('the bars: a right click or long press on an item: Info, Adjust or Delete', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(async () => {
            const ui = window.sportsDashcamApp.editorUI;
            await ui.voices.load('fv_m'); // else a slow load removes the voice added here
            const a = ui.analysis.analysis;
            a.addEvent('offense', 'team-a', 2);
            a.endPhase('phases', 6);
            a.addEvent('goal', 'team-a', 8);
            a.setOnCourt('team-a', 12, ['4', '5', '7'], true);
            ui.analysis.changed();
            ui.board.addDrawing(16);
            ui.voices.setItems([{ id: 'v1', time: 20, duration: 2, freeze: false, blob: new Blob(['x'], { type: 'audio/webm' }) }]);
            ui.updateControls();
        });
        const items = page.locator('.context-menu .context-menu-item');
        const menu = async (selector) => {
            await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(39)); // the playhead: not over the item
            await page.locator(`#analysisLanesScroll ${selector}`).first().click({ button: 'right', force: true }); // a substitution is a thin line
            await expect(items).toHaveText(['Info', 'Adjust', 'Delete'].map(t => new RegExp(t)));
            await expect(items.first(), selector).toBeVisible();
        };
        // Info: the item selected, its Info tab open
        for (const selector of ['.analysis-phase', '.analysis-end', '.analysis-moment', '.analysis-substitution', '.analysis-drawing', '.analysis-voice']) {
            await menu(selector);
            await items.filter({ hasText: 'Info' }).click();
            await expect(page.locator('#analysisPanelInfo')).toBeVisible();
            expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.selected), selector).not.toBeNull();
        }
        // Adjust: its dialog
        await menu('.analysis-moment');
        await items.filter({ hasText: 'Adjust' }).click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await page.locator('#analysisAdjustCancel').click();
        await expect(page.locator('#analysisAdjustDialog')).toBeHidden(); // it fades out: not under the next click
        // Delete: gone
        await menu('.analysis-moment');
        await items.filter({ hasText: 'Delete' }).click();
        await expect(page.locator('#analysisLanesScroll .analysis-moment')).toHaveCount(0);
        // A long press does the same (touch)
        const drawing = await page.locator('#analysisLanesScroll .analysis-drawing').boundingBox();
        await page.mouse.move(drawing.x + 3, drawing.y + drawing.height / 2);
        await page.mouse.down();
        await expect(items.first()).toBeVisible({ timeout: 3000 });
        await page.mouse.up();
        await items.filter({ hasText: 'Delete' }).click();
        await expect(page.locator('#analysisLanesScroll .analysis-drawing')).toHaveCount(0);
    });

    test('List: "Jump to current position" scrolls to the item there', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const { analysis } = window.sportsDashcamApp.editorUI;
            analysis.change(a => {
                for (let t = 4; t <= 36; t += 2) a.addEvent('goal', 'team-a', t);
            });
        });
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        // The time of the first item in view
        const first = () => page.evaluate(() => {
            const box = document.getElementById('analysisListRows');
            const top = box.getBoundingClientRect().top;
            return [...box.querySelectorAll('[data-time]')].find(el => el.getBoundingClientRect().top >= top - 1).dataset.time;
        });
        const jump = page.locator('#analysisListToCurrent');
        for (const [at, shown] of [[10, '10'], [13, '12'], [0, '4']]) { // at it, after it, before all
            await seek(page, at);
            await jump.click();
            await expect.poll(first).toBe(shown);
            // Marked shortly: only this item, then not any more
            const flash = page.locator('#analysisListRows .analysis-list-flash');
            await expect(flash).toHaveCount(1);
            await expect(flash).toHaveAttribute('data-time', shown);
            await expect(flash).toHaveCount(0);
        }
    });

    test('Adjust a drawing: its time; the shapes move along; one undo', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            [4, 8, 15].forEach(t => d.addDrawing(t));
            d.change(() => d.shapes.push({ id: 'x', tool: 'line', time: 8, color: '#FFFFFF', width: 4, points: [[0.2, 0.2], [0.8, 0.8]] }));
        });
        const times = () => page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            return [board.drawings.map(f => f.time), board.shapes.map(d => d.time)];
        });
        const selected = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.selected);
        const mark = page.locator('#analysisAdjustMark');
        const value = page.locator('#analysisAdjustDialog [data-side="mark"] output');
        const save = page.locator('#analysisAdjustSave');
        // The drawing at 8 s: the second one in the List
        const menu = async () => {
            await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
            await page.locator('#analysisListRows .analysis-list-item', { has: page.locator('.editor-drawing') }).nth(1).locator('.analysis-list-menu').click();
            await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        };
        await seek(page, 8);
        await menu();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Drawing');
        await expect(page.locator('#analysisAdjustBegin')).toBeHidden();
        await mark.fill('11');
        await save.click();
        expect(await times()).toEqual([[4, 11, 15], [11]]);
        expect(await selected()).toEqual({ drawing: 11 });
        expect(await time(page)).toBe(11);
        // From Info; not past the next one or the one before
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await page.locator('#analysisSelected .analysis-adjust-btn').click();
        const step = async (name) => {
            for (let i = 0; i < 12; i++) await page.locator(`#analysisAdjustDialog [data-side="mark"] [data-step="${name}"]`).click();
        };
        await step('1');
        await expect(value).toHaveText('0:14.90');
        await step('-1');
        await expect(value).toHaveText('0:04.10');
        await page.locator('#analysisAdjustDialog [data-side="mark"] [data-reset]').click();
        await save.click(); // nothing changed: no step for Undo
        expect(await times()).toEqual([[4, 11, 15], [11]]);
        await page.keyboard.press('Control+z');
        expect(await times()).toEqual([[4, 8, 15], [8]]);
        // The last one: not past the last picture. The first one: not before the video
        const limits = await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            return [board.drawingLimits(board.drawings[0], 39), board.drawingLimits(board.drawings[2], 39)];
        });
        expect([limits[0].min, limits[1].max]).toEqual([0, 39]);
    });

    test('List: a drawing has a menu; a double click: Info', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => [4, 8].forEach(t => window.sportsDashcamApp.editorUI.board.addDrawing(t)));
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        const rows = page.locator('#analysisListRows .editor-drawing');
        const title = page.locator('#analysisAdjustTitle');
        const dialog = page.locator('#analysisAdjustDialog');
        const menu = async (n, name) => {
            await page.locator('#analysisListRows .analysis-list-menu').nth(n).click();
            await page.locator('.context-menu-item', { hasText: name }).click();
        };
        await expect(rows).toHaveCount(2);
        await expect(page.locator('#analysisListCount')).toHaveText('2 items');
        await expect(rows.locator('.analysis-list-title')).toHaveText(['Drawing', 'Drawing']);
        await expect(rows.locator('.editor-drawing-remove')).toHaveCount(0);
        // A click anywhere goes there and selects it
        await rows.nth(1).locator('.editor-drawing-shapes').click();
        await expect(rows.nth(1)).toHaveClass(/current/);
        expect(await time(page)).toBe(8);
        // The duration is only in Info
        await expect(rows.locator('.editor-drawing-duration')).toHaveCount(0);
        await rows.nth(0).locator('.editor-drawing-shapes').dblclick();
        await expect(page.locator('#analysisOpeners [data-panel-tab="info"]')).toHaveClass(/active/);
        await expect(page.locator('#analysisDrawingSeconds')).toBeVisible();
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await menu(1, 'Adjust');
        await expect(dialog).toHaveClass(/active/);
        await expect(title).toHaveText('Adjust: Drawing');
        await page.locator('#analysisAdjustCancel').click();
        await menu(0, 'Disable');
        await expect(rows.nth(0)).toHaveClass(/off/);
        await menu(0, 'Enable');
        await expect(rows.nth(0)).not.toHaveClass(/off/);
        await menu(0, 'Delete');
        await expect(rows).toHaveCount(1);
        await expect(page.locator('#analysisListCount')).toHaveText('1 item');
    });

    test('a selected phase: the phase before it is greyed out in the list', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const ids = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const a = ui.analysis;
            const ids = [
                a.addEvent('offense', 'team-a', 0), a.addEvent('defense', 'team-a', 10), a.addEvent('goal', 'team-a', 15)
            ].map(e => e.id);
            ui.changed();
            return ids;
        });
        const off = async (id) => {
            await page.evaluate((id) => window.sportsDashcamApp.editorUI.analysis.select({ eventId: id }), id);
            return page.locator('#analysisSelected .analysis-select-type option').evaluateAll(list => list.filter(o => o.disabled).map(o => o.value));
        };
        expect(await off(ids[0])).toEqual([]); // the first phase
        expect(await off(ids[1])).toEqual(['offense']);
        expect(await off(ids[2])).toEqual([]); // an event, no phase
        // Another team: the same phase is possible
        await off(ids[1]);
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await page.locator('#analysisSelected .analysis-select-team').selectOption('team-b');
        expect(await off(ids[1])).toEqual([]);
    });

    test('Move (to <time>): grey while the marker is at the selected event', { tag: '@records' }, async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const add = (time) => page.evaluate((time) => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const event = ui.analysis.addEvent('goal', 'team-a', time);
            ui.changed();
            ui.select({ eventId: event.id }, true);
        }, time);
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        const button = page.locator('#analysisSelected .analysis-move');
        await add(5.4); // between two frames: the marker is at the nearest one
        await expect(page.locator('#analysisSelected .analysis-delete')).toBeVisible();
        await expect(button).toBeDisabled();
        await seek(page, 7);
        await expect(button).toBeEnabled();
        await expect(button.locator('.analysis-btn-text')).toHaveText('Move here (0:07.00)');
        await expect(button).toHaveAttribute('title', 'Move to the current time (M)');
        await expect(page.locator('#analysisSelectedTitle')).toHaveText('Selected (Events)');
        await expect(page.locator('#analysisSelected .analysis-selected-heading')).toHaveText('Time');
        const adjustBtn = page.locator('#analysisSelected .analysis-adjust-btn');
        const [moveBox, adjustBox] = await Promise.all([button.boundingBox(), adjustBtn.boundingBox()]);
        expect(Math.abs(moveBox.height - adjustBox.height)).toBeLessThanOrEqual(1);
        await button.click();
        expect((await events(page))[0]).toBe('goal/team-a@7');
        await expect(button).toBeDisabled();
        await seek(page, 8);
        await expect(button.locator('.analysis-btn-text')).toHaveText('Move here (0:08.00)');
        // The same in a normal video
        await addWebmVideo(page);
        await openStudio(page, 'fv_w');
        await add(1);
        await expect(page.locator('#analysisSelected .analysis-delete')).toBeVisible();
        await expect(button).toBeDisabled();
        await seek(page, 0.5);
        await expect(button).toBeEnabled();
    });

    test('Jump to: tabs for all, events, phases and drawings, chips to pick types; the Editor: only drawings', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.keyboard.press('j');
        const tab = (name) => page.locator(`#analysisJumpTabs [data-tab="${name}"]`);
        const drawings = page.locator('#editorJumpDrawings');
        await expect(page.locator('#analysisJumpTabs button')).toHaveText(['All', 'Events', 'Phases', 'Overlays']);
        // All is open at first
        await expect(tab('all')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#analysisJump')).toContainText('No events or phases yet.');
        await expect(drawings).toBeHidden(); // in All they are between the other rows
        await tab('events').click();
        await expect(page.locator('#analysisJump')).toContainText('No events yet.');
        await tab('phases').click();
        await expect(page.locator('#analysisJump')).toContainText('No phases yet.');
        await tab('all').click();
        await page.locator('#editorJumpClose').click();
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.addEvent('offense', 'team-a', 0);
            ui.analysis.addEvent('defense', 'team-a', 10);
            const goal = ui.analysis.addEvent('goal', 'team-a', 5);
            ui.analysis.updateEvent(goal.id, { note: 'Top' });
            ui.analysis.addEvent('foul', 'team-b', 20);
            ui.changed();
        });
        await page.locator('#editorJumpTo').click();
        const rows = page.locator('#analysisJump .analysis-result');
        const chip = (type) => page.locator(`.analysis-jump-chip[data-type="${type}"]`);
        await page.locator('.analysis-jump-fold').click(); // no filter: they start folded
        const allEvents = page.locator('.analysis-jump-line[data-kind="events"] .analysis-jump-chip[data-type=""]');
        const drawingRows = page.locator('#editorDrawingList .editor-drawing');
        const goal = '0:05.00GoalEventsTop';
        const defense = '0:10.00DefensePhasesDefenseTeam A';
        const foul = '0:20.00FoulEvents';
        // Events: with their type, the phase they are in, and each team once as a scene
        const goalIn = `${goal}GoalOffenseTeam A`;
        const foulIn = `${foul}FoulDefenseTeam BTeam A`;
        // All: events (with the phase they are in) and phases in time order
        await expect(rows).toHaveText([/Offense/, goalIn, defense, foulIn]);
        // The tab of a phase bar has only its own types
        const lines = {
            events: ['Teams:', 'Phases:', 'Events:', 'Players:'],
            phases: ['Teams:', 'Phases:', 'Players:'],
            drawing: ['Teams:', 'Phases:', 'Events:', 'Players:'],
            all: ['Teams:', 'Phases:', 'Events:', 'Players:']
        };
        for (const name of ['events', 'phases', 'drawing', 'all']) {
            await tab(name).click();
            await expect(page.locator('.analysis-jump-line-name')).toHaveText(lines[name]);
            await expect(chip('defense')).toBeVisible();
            await expect(chip('foul')).toHaveCount(name === 'phases' ? 0 : 1);
        }
        // Phases: a phase type picked
        await tab('phases').click();
        await expect(tab('phases')).toHaveClass(/active/);
        await expect(drawings).toBeHidden();
        await expect(rows).toHaveText([/Offense/, defense]);
        await chip('defense').click();
        await expect(rows).toHaveText([defense]);
        // The pick stays in the other tabs. Events: the ones in that phase
        await tab('events').click();
        await expect(rows).toHaveText([foulIn]);
        await tab('all').click();
        await expect(rows).toHaveText([defense, foulIn]);
        // Drawings: the ones in that phase
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.addDrawing(4);
            d.addDrawing(15);
        });
        await tab('drawing').click();
        await expect(rows).toHaveCount(0);
        await expect(drawingRows).toHaveCount(1);
        await chip('defense').click();
        // All: one list in time order, no sections
        await tab('all').click();
        await expect(page.locator('#analysisJump .analysis-setup-title')).toHaveCount(0);
        await expect(page.locator('#analysisJump .analysis-jump-list > *')).toHaveText([/Offense/, /Drawing/, /Goal/, /Defense/, /Drawing/, /Foul/]);
        await tab('drawing').click();
        await expect(drawingRows).toHaveCount(2);
        // Near an event of a type; none of a type
        await chip('goal').click();
        await expect(drawingRows).toHaveCount(1);
        await chip('goal').click();
        await chip('kick-in').click();
        await expect(drawingRows).toHaveCount(0);
        await expect(page.locator('#editorJumpEmpty')).toHaveText('None for these filters.');
        await tab('events').click();
        await expect(page.locator('#analysisJump')).toContainText('None of these yet.');
        await allEvents.click();
        // Phases with an event of a type: in All. In the tab Phases it does not count
        await chip('goal').click();
        await expect(rows).toHaveText([goalIn]);
        await tab('phases').click();
        await expect(rows).toHaveText([/Offense/, defense]);
        await tab('all').click();
        await expect(rows).toHaveText([/Offense/, goalIn]);
        await page.locator('.analysis-jump-line[data-kind="event"] [data-type=""]').click();
        await expect(rows).toHaveCount(4);
        await tab('events').click();
        await expect(allEvents).toHaveClass(/active/);
        await expect(rows).toHaveText([goalIn, foulIn]);
        await expect(page.locator('#analysisJump .analysis-jump-phase')).toHaveText(['Goal', 'Offense', 'Team A', 'Foul', 'Defense', 'Team B', 'Team A']);
        // Team filter: Team B shows only Team B's events; All restores both
        await page.locator('.analysis-jump-line[data-kind="team"] [data-team="team-b"]').click();
        await expect(rows).toHaveText([foulIn]);
        await page.locator('.analysis-jump-line[data-kind="team"] [data-team=""]').click();
        await expect(rows).toHaveText([goalIn, foulIn]);
        // A row: goes there, selects the event
        await rows.last().click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        expect(await time(page)).toBe(20);
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('foul');
        // The Editor: no events in its Jump to
        await page.locator('#editorTab').click();
        // The zoom buttons of the Studio: not in the Editor
        for (const id of ['#analysisZoomIn']) await expect(page.locator(id)).toBeHidden();
        await page.locator('#editorJumpTo').click();
        await expect(page.locator('#analysisJump')).toBeHidden();
        await expect(page.locator('#analysisJumpTabs')).toBeHidden();
        await expect(drawings).toBeVisible();
    });

    test('Jump to: a tab for each bar; a moment bar also has the filters of all phase bars', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            const type = { color: '#94a3b8', key: null, pre: null, post: null };
            a.groups.push({ id: 'half', name: 'Halves', kind: 'phase', endKey: null }, { id: 'shots', name: 'Shots', kind: 'moment', endKey: null });
            a.types.push({ ...type, id: 'first', groupId: 'half', name: 'First' }, { ...type, id: 'wide', groupId: 'shots', name: 'Wide' });
            a.addEvent('offense', 'team-a', 0);
            a.addEvent('first', 'team-a', 0);
            a.addEvent('goal', 'team-a', 5);
            a.addEvent('wide', 'team-a', 6);
        }));
        await page.keyboard.press('j');
        const tab = (name) => page.locator(`#analysisJumpTabs [data-tab="${name}"]`);
        const chip = (type) => page.locator(`#analysisJumpFilters [data-type="${type}"]`);
        const lines = page.locator('#analysisJumpFilters .analysis-jump-line-name');
        const rows = page.locator('#analysisJump .analysis-result');
        await page.locator('.analysis-jump-fold').click(); // no filter: they start folded
        await expect(page.locator('#analysisJumpTabs button')).toHaveText(['All', 'Events', 'Shots', 'Phases', 'Halves', 'Overlays']);
        // All: one line for all phase bars, one for all event bars
        await expect(lines).toHaveText(['Teams:', 'Phases:', 'Events:', 'Players:']);
        await expect(page.locator('#analysisJumpFilters [data-kind="phase"] [data-type="first"]')).toBeVisible();
        await expect(page.locator('#analysisJumpFilters [data-kind="event"] [data-type="wide"]')).toBeVisible();
        await tab('shots').click();
        await expect(lines).toHaveText(['Teams:', 'Phases:', 'Halves:', 'Shots:', 'Players:']);
        await expect(rows).toHaveText([/Wide/]);
        await tab('half').click();
        await expect(lines).toHaveText(['Teams:', 'Halves:', 'Players:']);
        await expect(rows).toHaveText([/First/]);
        // A filter counts only in the tabs that show it
        await tab('events').click();
        await chip('foul').click();
        await expect(rows).toHaveCount(0);
        await tab('shots').click();
        await expect(rows).toHaveText([/Wide/]);
        await chip('defense').click();
        await expect(rows).toHaveCount(0);
        // The bar of the open tab is gone: all
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.analysis.change(a => {
                a.groups = a.groups.filter(g => g.id !== 'shots');
                a.types = a.types.filter(t => t.id !== 'wide');
                a.events = a.events.filter(e => e.typeId !== 'wide');
            });
            ui.openJump();
        });
        await expect(tab('all')).toHaveClass(/active/);
    });

    test('Jump to: filter by players, involved or on the court', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const app = window.sportsDashcamApp.editorUI;
            const ui = app.analysis;
            const a = ui.analysis;
            a.setOnCourt('team-a', 0, ['1', '4']);
            a.setOnCourt('team-a', 12, ['1', '7']);
            a.addEvent('offense', 'team-a', 0);
            a.addEvent('defense', 'team-a', 10);
            a.updateEvent(a.addEvent('goal', 'team-a', 5).id, { players: ['team-a:4'] });
            a.updateEvent(a.addEvent('foul', 'team-a', 30).id, { players: ['team-a:7'] });
            ui.changed();
            app.board.addDrawing(4);
            app.board.addDrawing(15);
        });
        await page.locator('#editorJumpTo').click();
        const rows = page.locator('#analysisJump .analysis-result');
        const drawingRows = page.locator('#editorDrawingList .editor-drawing');
        await page.locator('.analysis-jump-fold').click(); // no filter: they start folded
        const button = page.locator('.analysis-jump-players');
        const picker = page.locator('#analysisPickerDialog');
        const player = (n) => picker.locator(`.analysis-player[data-player="${n}"]`);
        const tab = (name) => page.locator(`#analysisJumpTabs [data-tab="${name}"]`);
        await expect(button).toHaveText('Pick players…');
        await expect(rows).toHaveCount(6); // with 2 changes

        // Cancel, and Done with nobody: no filter. Jump to stays open
        await button.click();
        await expect(picker).toHaveClass(/active/);
        await expect(page.locator('#analysisPickerInput')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(picker).not.toHaveClass(/active/);
        await expect(page.locator('#editorJumpDialog')).toHaveClass(/active/);
        await button.click();
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText('Pick players…');

        // "On the court" first, and the default
        await button.click();
        await expect(picker.locator('[data-where]')).toHaveText(['On the court', 'Directly involved']);
        await expect(picker.locator('[data-where="court"]')).toHaveClass(/active/);
        // Directly involved: the goal, the phase it is in, the changes with this player, the freeze near it
        await picker.locator('[data-where="involved"]').click();
        await player('4').click();
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText('Directly involved: #4 (Team A)');
        await expect(rows).toHaveText([/Offense/, /Substitution/, /Goal/, /Substitution/]);
        await expect(drawingRows).toHaveCount(1);
        // With a type: both must fit
        await page.locator('.analysis-jump-chip[data-type="foul"]').click();
        await expect(page.locator('#analysisJump')).toContainText('None of these yet.');
        await page.locator('.analysis-jump-line[data-kind="event"] .analysis-jump-chip[data-type=""]').click();
        // Two players: one of them is enough
        await button.click();
        await player('7').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText('4or7');
        await page.locator('#analysisPickerOk').click();
        await tab('events').click();
        await expect(rows).toHaveText([/Goal/, /Foul/]);

        // All of them: no event has both
        await button.click();
        await expect(picker.locator('[data-match="one"]')).toHaveClass(/active/);
        await picker.locator('[data-match="all"]').click();
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText('Directly involved: #4 (Team A) and #7 (Team A)');
        await expect(rows).toHaveCount(0);

        // On the court: one of them, then all of other two
        await button.click();
        await picker.locator('[data-where="court"]').click();
        await picker.locator('[data-match="one"]').click();
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText('On the court: #4 (Team A) or #7 (Team A)');
        await expect(rows).toHaveText([/Goal/, /Foul/]);
        await button.click();
        await picker.locator('[data-match="all"]').click();
        await player('4').click(); // off
        await player('1').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText(/and/);
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText(/^On the court: /);
        await expect(rows).toHaveText([/Foul/]);
        await tab('phases').click();
        await expect(rows).toHaveText([/Defense/]);
        await tab('all').click();
        await page.locator('#analysisJumpFilters [data-type="substitution"]').click();
        await expect(rows).toHaveText([/Defense/, /Substitution/]);
        await page.locator('#analysisJumpFilters [data-type="substitution"]').click();
        await tab('drawing').click();
        await expect(drawingRows).toHaveCount(1);

        // A player the setup does not have any more leaves the filter
        const drop = (n) => page.evaluate((n) => {
            const ui = window.sportsDashcamApp.editorUI;
            const team = ui.analysis.analysis.team('team-a');
            team.players = team.players.filter(p => p.number !== n);
            ui.openJump();
        }, n);
        await drop('1');
        await expect(button).toHaveText('On the court: #7 (Team A)');
        // All players: no filter
        await page.locator('.analysis-jump-players-clear').click();
        await expect(button).toHaveText('Pick players…');
        await expect(drawingRows).toHaveCount(2);
        await button.click();
        await player('7').click();
        await page.locator('#analysisPickerOk').click();
        await drop('7');
        await expect(button).toHaveCount(0); // no filter any more: folded
    });

    test('Jump to: the filters are folded without a filter; with one they are open', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const fold = page.locator('.analysis-jump-fold');
        const lines = page.locator('#analysisJumpFilters .analysis-jump-line');
        const reopen = async () => {
            await page.locator('#editorJumpClose').click();
            await page.locator('#editorJumpTo').click();
        };
        await page.locator('#editorJumpTo').click();
        await expect(fold).toHaveAttribute('aria-expanded', 'false');
        await expect(lines).toHaveCount(0);
        await fold.click();
        await expect(lines).toHaveCount(4);
        await reopen(); // all on "All": folded again
        await expect(lines).toHaveCount(0);
        await fold.click();
        await page.locator('#analysisJumpFilters [data-type="goal"]').click();
        // Folded by hand: the button shows that a filter is on
        await fold.click();
        await expect(lines).toHaveCount(0);
        await expect(fold).toHaveClass(/active/);
        await reopen();
        await expect(lines).toHaveCount(4);
        // Back to "All": they stay open until it closes
        await page.locator('#analysisJumpFilters [data-kind="event"] [data-type=""]').click();
        await expect(lines).toHaveCount(4);
        await reopen();
        await expect(lines).toHaveCount(0);
    });

    test('Jump to: with many events only the list scrolls, not the tabs and filters', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 720 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            for (let i = 0; i < 70; i++) ui.analysis.addEvent('goal', 'team-a', i * 0.5);
            ui.changed();
        });
        await page.locator('#editorJumpTo').click();
        const last = page.locator('#analysisJump .analysis-result').last();
        await expect(last).not.toBeInViewport();
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        await expect(page.locator('#analysisJumpTabs')).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#analysisJumpFilters')).toBeInViewport({ ratio: 1 });
        // Another tab starts at the top
        await page.locator('#analysisJumpTabs [data-tab="events"]').click();
        await expect(page.locator('#analysisJump .analysis-result').first()).toBeInViewport();
    });

    test('one Undo for events and shapes, in the order they were made', async ({ page }) => {
        await addMjpegVideo(page);
        // A drawing in the Editor tab, undone there: the Studio skips that step
        await openStudio(page, 'fv_m');
        await page.locator('#editorTab').click();
        await page.locator('.editor-tool[data-tool="arrow"]').click(); // stays picked
        const draw = async () => {
            const box = await page.locator('#editorCanvas').boundingBox();
            await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
            await page.mouse.up();
        };
        await draw();
        await page.locator('#editorUndo').click();
        await page.locator('#editorRedo').click();
        await page.locator('#editorUndo').click();
        await page.locator('#studioTab').click();
        await page.keyboard.press('Control+z');
        await toast(page, 'Nothing to undo');
        // A drawing (in the Draw tab: only there), then an event: undone from the newest, redone again
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('draw', true));
        await page.locator('#analysisPanelDraw .editor-tool[data-tool="arrow"]').click();
        await draw();
        await seek(page, 3);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.addEvent('kick-in'));
        const count = () => page.evaluate(() => {
            const ed = window.sportsDashcamApp.editorUI;
            return [ed.analysis.analysis.events.length, ed.board.shapes.length];
        });
        expect(await count()).toEqual([1, 1]);
        // The Undo / Redo buttons of the Editor: the same one history here
        await page.locator('#editorUndo').click();
        expect(await count()).toEqual([0, 1]);
        await page.locator('#editorUndo').click();
        expect(await count()).toEqual([0, 0]);
        await page.locator('#editorRedo').click();
        expect(await count()).toEqual([0, 1]);
        await page.locator('#editorRedo').click();
        expect(await count()).toEqual([1, 1]);
        await expect(page.locator('#editorRedo')).toBeDisabled();
        await page.keyboard.press('Control+y');
        await toast(page, 'Nothing to redo');
    });

    test('zoom the bars: buttons, Ctrl with + and -, Ctrl + wheel; zoomed, the view follows the playhead', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            for (let t = 0; t < 40; t += 5) ui.analysis.addEvent(t % 10 ? 'defense' : 'offense', 'team-a', t);
            ui.changed();
        });
        const view = () => page.evaluate(() => {
            const s = document.getElementById('analysisLanesScroll');
            return { left: Math.round(s.scrollLeft), ratio: Math.round(s.scrollWidth / s.clientWidth), zoom: document.getElementById('analysisZoomValue').textContent };
        });
        await page.locator('#analysisZoomOut').click(); // not below 1×
        expect((await view()).zoom).toBe('1×');
        await page.locator('#analysisZoomIn').click();
        await page.keyboard.press('Control++');
        expect(await view()).toMatchObject({ zoom: '4×', ratio: 4, left: 0 });
        await page.keyboard.press('Control+-');
        expect((await view()).zoom).toBe('2×');
        for (let i = 0; i < 6; i++) await page.keyboard.press('Control++');
        expect((await view()).zoom).toBe('32×'); // not above
        // Ctrl + wheel over the bars: out, in; a plain wheel does not zoom
        const box = await page.locator('#analysisLanesScroll').boundingBox();
        await page.mouse.move(box.x + 20, box.y + 10);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, 100);
        await expect.poll(async () => (await view()).zoom).toBe('16×');
        await page.mouse.wheel(0, -100);
        await expect.poll(async () => (await view()).zoom).toBe('32×');
        await page.keyboard.up('Control');
        // A plain wheel: scrolls the zoomed bars sideways
        const before = (await view()).left;
        await page.mouse.wheel(0, 100);
        await expect.poll(async () => (await view()).left).toBeGreaterThan(before);
        expect((await view()).zoom).toBe('32×');
        await page.keyboard.press('Control+-');
        await page.keyboard.press('Control+-'); // 8×
        // The playhead moves out of view: the view goes there
        await seek(page, 30);
        const followed = (await view()).left;
        expect(followed).toBeGreaterThan(0);
        // Scrolled by hand while paused: it stays
        await page.evaluate(() => { document.getElementById('analysisLanesScroll').scrollLeft = 0; });
        await expect.poll(() => page.evaluate(() => document.getElementById('analysisLanesContent').style.getPropertyValue('--scroll'))).toBe('0px');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.refresh());
        expect((await view()).left).toBe(0);
        // Zoom with the playhead out of view: around the middle
        await page.locator('#analysisZoomIn').click();
        expect((await view()).zoom).toBe('16×');
        // Playing: the bars scroll along
        await page.evaluate(() => { document.getElementById('analysisLanesScroll').scrollLeft = 0; });
        await page.keyboard.press(' ');
        await page.mouse.move(box.x + 20, box.y + 10);
        await page.mouse.wheel(0, -100); // by hand: the view waits a moment, then follows again
        await expect.poll(async () => (await view()).left, { timeout: 10000 }).toBeGreaterThan(0);
        await page.keyboard.press(' ');
        // Back to 1×: no scrolling
        for (let i = 0; i < 4; i++) await page.locator('#analysisZoomOut').click();
        await page.mouse.wheel(0, 100); // 1×: the wheel is the page's
        await seek(page, 5);
        expect(await view()).toMatchObject({ zoom: '1×', left: 0 });
    });

    test('drag the playhead on the bars, also zoomed in', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const view = page.locator('#analysisLanesScroll');
        const box = await view.boundingBox();
        const y = box.y + 8;
        const share = () => page.evaluate(() => {
            const bar = window.sportsDashcamApp.editorUI.seekBar;
            return Number(bar.value) / Number(bar.max);
        });
        // A click on an empty place: the playhead goes there
        await page.mouse.click(box.x + box.width / 2, y);
        await expect.poll(share).toBeCloseTo(0.5, 1);
        // Drag it to three quarters
        const grab = async () => {
            const head = await page.locator('#analysisLanes .analysis-playhead').boundingBox();
            await page.mouse.move(head.x + head.width / 2, y);
            await page.mouse.down();
        };
        await grab();
        await page.mouse.move(box.x + box.width * 0.75, y);
        await page.mouse.up();
        expect(await share()).toBeCloseTo(0.75, 1);
        expect(await time(page)).toBeGreaterThan(0);
        // Zoomed in: at the edges the bars scroll; a cancel keeps the place
        await page.keyboard.press('Control+=');
        await page.keyboard.press('Control++');
        await grab();
        const left = await view.evaluate(v => v.scrollLeft);
        await page.mouse.move(box.x + box.width - 4, y);
        expect(await view.evaluate(v => v.scrollLeft)).toBeGreaterThan(left);
        await page.mouse.move(box.x + 4, y);
        await page.mouse.move(box.x + 4, y + 1);
        expect(await view.evaluate(v => v.scrollLeft)).toBeLessThan(left + 24);
        await view.dispatchEvent('pointercancel');
        await page.mouse.up();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drag)).toBeNull();
        // Busy with the seek bar: the playhead waits
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.drag = { bar: null }; });
        await page.locator('#analysisLanes .analysis-playhead').dispatchEvent('pointerdown');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.dragging)).toBeFalsy();
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.drag = null; });
    });

    test('a double click on an item of the bars opens the Info tab', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await withList(page);
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.analysis.change(a => {
                a.addEvent('foul', 'team-a', 30);
                a.setOnCourt('team-a', 25, ['1', '2']);
            });
            ui.board.addDrawing(8);
        });
        const tab = (name) => page.locator(`#analysisOpeners [data-panel-tab="${name}"]`);
        const info = page.locator('#analysisSelected');
        const main = page.locator('#editorMain');
        const at = async (mark) => {
            const box = await mark.boundingBox();
            return [box.x + box.width / 2, box.y + box.height / 2];
        };
        const marks = {
            moment: page.locator('.analysis-moment').last(),
            phase: page.locator('.analysis-phase').last(),
            change: page.locator('.analysis-substitution').last(),
            drawing: page.locator('#analysisLanes .analysis-drawings .analysis-drawing')
        };
        for (const mark of Object.values(marks)) {
            await tab('tag').click();
            // One click: only selected
            await page.mouse.click(...await at(mark));
            await expect(tab('tag')).toHaveClass(/active/);
            await page.waitForTimeout(600); // not a double click with the next one
            await page.keyboard.press('Escape');
            await seek(page, 1); // the playhead is not over the mark
            await page.mouse.dblclick(...await at(mark));
            await expect(tab('info')).toHaveClass(/active/);
            await expect(info).toBeVisible();
            await expect(page.locator('#analysisInfoEmpty')).toBeHidden();
        }
        // The sidebar is hidden: it opens
        await tab('tag').click();
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        await expect(main).toHaveClass(/panel-closed/);
        await page.mouse.dblclick(...await at(marks.moment));
        await expect(main).not.toHaveClass(/panel-closed/);
        await expect(tab('info')).toHaveClass(/active/);
        // An empty place: no Info
        await tab('tag').click();
        const lane = await page.locator('.analysis-lane[data-group="events"]').boundingBox();
        await page.mouse.dblclick(lane.x + lane.width * 0.97, lane.y + lane.height / 2);
        await expect(tab('tag')).toHaveClass(/active/);
    });

    test('the bars: a button hides and shows them; kept after a reload', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const button = page.locator('#analysisLanesToggle');
        const bars = page.locator('#analysisLanesScroll');
        const zoom = page.locator('.analysis-tool-group.analysis-zoom');
        const height = async () => (await page.locator('#analysisLanes').boundingBox()).height;
        await expect(button).toHaveText(/Hide bars/);
        await expect(bars).toBeVisible();
        await expect(zoom).toBeVisible();
        expect((await button.boundingBox()).y).toBeLessThan((await bars.boundingBox()).y);
        const open = await height();

        await button.click();
        await expect(button).toHaveText(/Show bars/);
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(bars).toBeHidden();
        await expect(zoom).toBeHidden();
        expect(await height()).toBeLessThan(open - 20); // the room is free
        // Zoom hotkey still works while bars are hidden
        await page.keyboard.press('Control++');
        await expect(page.locator('#analysisZoomValue')).toHaveText('2×');

        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await expect(button).toHaveText(/Show bars/);
        await expect(bars).toBeHidden();
        await expect(zoom).toBeHidden();
        await button.click();
        await expect(bars).toBeVisible();
        await expect(zoom).toBeVisible();
        await expect(button).toHaveAttribute('aria-expanded', 'true');
    });

    test('the sidebar: a button hides and shows it; kept after a reload; keys still work', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const show = page.locator('#analysisOpeners [data-panel-tab="tag"]');
        const panel = page.locator('#analysisPanel');
        const side = async () => (await page.locator('.editor-controls').boundingBox()).width;
        await expect(panel).toBeVisible();
        await expect(show).toBeVisible(); // also while the sidebar is open
        const open = await side();

        await show.click();
        await expect(panel).toBeHidden();
        await expect(page.locator('#analysisPanelResizer')).toBeHidden();
        expect(await side()).toBeGreaterThan(open + 300); // the video side has its room
        // The same button shows it again
        await show.click();
        await expect(panel).toBeVisible();
        await show.click();
        await expect(panel).toBeHidden();
        await page.keyboard.press('a');
        await expect.poll(async () => (await events(page)).length).toBe(1);

        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await expect(panel).toBeHidden();
        await show.click();
        await expect(panel).toBeVisible();
        expect(await side()).toBeCloseTo(open, 0);
    });

    test('the sidebar: tabs Scene and List; also a button for each tab on the video', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const tab = (name) => page.locator(`#analysisOpeners [data-panel-tab="${name}"]`);
        const opener = (name) => page.locator(`#analysisOpeners [data-panel-tab="${name}"]`);
        const scene = page.locator('#analysisButtons');
        const list = page.locator('#analysisPanelList');
        const rows = list.locator('.analysis-result');
        await expect(tab('tag')).toHaveClass(/active/);
        await expect(scene).toBeVisible();
        await expect(list).toBeHidden();
        // The buttons on the video change the tab too
        await opener('list').click();
        await expect(list).toBeVisible();
        await expect(opener('list')).toHaveClass(/active/);
        await opener('tag').click();
        await expect(list).toBeHidden();

        await tab('list').click();
        await expect(tab('list')).toHaveClass(/active/);
        await expect(scene).toBeHidden();
        await expect(page.locator('#analysisListRows')).toContainText('No events or phases yet.');
        // New marks come into the list. A click goes there and selects it.
        await page.keyboard.press('a');
        await seek(page, 8);
        await page.keyboard.press('d');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toContainText('Offense');
        // In front: the name of the bar
        await expect(rows.nth(0).locator('.analysis-list-bar')).toHaveText('Phases');
        await expect(rows.nth(1)).toContainText('Defense');
        await seek(page, 20);
        await rows.nth(1).click();
        expect(await time(page)).toBeCloseTo(8, 0);
        await expect(rows.nth(1)).toHaveClass(/current/);
        await expect(list).toBeVisible(); // it stays open; more about it in Info
        await tab('info').click();
        await expect(page.locator('#analysisSelected')).toBeVisible();

        // Sidebar hidden: each button opens it with its tab
        for (const [name, shown, hidden] of [['tag', scene, list], ['list', list, scene]]) {
            await page.locator('#analysisOpeners .analysis-opener.active').click();
            await expect(page.locator('#analysisPanel')).toBeHidden();
            const stage = await page.locator('#editorStage').boundingBox();
            const main = await page.locator('#editorMain').boundingBox();
            const box = await opener(name).boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(stage.x + stage.width); // right rail, not in the video
            expect(box.x + box.width).toBeLessThanOrEqual(main.x + main.width + 1);
            await opener(name).click();
            await expect(shown).toBeVisible();
            await expect(hidden).toBeHidden();
            await expect(opener(name)).toBeVisible();
            // Its tab is open: the same button hides the sidebar, and shows it again
            await opener(name).click();
            await expect(page.locator('#analysisPanel')).toBeHidden();
            await opener(name).click();
            await expect(shown).toBeVisible();
        }

        // The tab is kept
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await expect(rows).toHaveCount(2);
        await expect(list).toBeVisible();
        // Not in QuickDraw
        await opener('list').click();
        await expect(opener('tag')).toBeVisible();
        await page.locator('#editorTab').click();
        await expect(opener('tag')).toBeHidden();
    });

    test('portrait: the sidebar is docked above the openers, no pin; the page can scroll to what it hides', async ({ page }) => {
        await page.setViewportSize({ width: 400, height: 860 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await expect(page.locator('#analysisSettingsOpener')).toHaveText(/Options/);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('tag', true));
        await expect(page.locator('#analysisPanelPin')).toBeHidden();
        const docked = async () => {
            const panel = await page.locator('#analysisPanel').boundingBox();
            const openers = await page.locator('#analysisOpeners').boundingBox();
            expect(Math.abs(panel.y + panel.height - openers.y)).toBeLessThanOrEqual(1);
            expect(panel.width).toBeGreaterThanOrEqual(page.viewportSize().width - 1);
            return panel;
        };
        const panel = await docked();
        // Edit lies on its top line, and its tab scrolls
        const edit = await page.locator('#analysisPanelEvents .layout-edit-start').boundingBox();
        expect(Math.abs(edit.y + edit.height / 2 - panel.y)).toBeLessThanOrEqual(3);
        expect(await page.evaluate(() => getComputedStyle(document.getElementById('analysisPanelEvents')).overflowY)).toBe('auto');
        // A tap beside it: it stays
        await page.locator('#editorStage').click({ position: { x: 20, y: 20 } });
        await expect(page.locator('#analysisPanel')).toBeVisible();
        // The page has the room of the sidebar more below
        const room = () => page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('editorMain')).paddingBottom));
        await expect.poll(room).toBeCloseTo(57 + panel.height, 0);
        // A tablet, and the short tab Info: also docked
        await page.setViewportSize({ width: 800, height: 1280 });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('info', true));
        await docked();
    });

    test('a shape selected on the video: the Del key deletes it (like its Delete button), not the selected item', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.locator('#analysisOpeners [data-panel-tab="draw"]').click();
        // An event is selected; then a shape is drawn and picked on the video
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => a.addEvent('goal', 'team-a', 2)));
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.analysis.select({ eventId: ui.analysis.analysis.events[0].id });
            ui.seek(4);
        });
        const canvas = await page.locator('#editorCanvas').boundingBox();
        await page.locator('#analysisPanelDraw .editor-tool[data-tool="line"]').click();
        await page.mouse.move(canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.3);
        await page.mouse.down();
        await page.mouse.move(canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.5, { steps: 5 });
        await page.mouse.up();
        const state = () => page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            return { shapes: ui.board.shapes.length, events: ui.analysis.analysis.events.length };
        });
        expect(await state()).toEqual({ shapes: 1, events: 1 });
        await page.locator('#analysisPanelDraw .editor-tool[data-tool="select"]').click();
        // The middle of the line, on the page
        const onLine = await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            const [[x1, y1], [x2, y2]] = board.shapes[0].points;
            const r = board.pictureRect();
            const box = board.canvas.getBoundingClientRect();
            return { x: box.left + r.x + (x1 + x2) / 2 * r.w, y: box.top + r.y + (y1 + y2) / 2 * r.h };
        });
        await page.mouse.click(onLine.x, onLine.y);
        await expect.poll(() => page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.board.selected))).toBe(true);
        await page.keyboard.press('Delete');
        await expect.poll(state).toEqual({ shapes: 0, events: 1 });
    });

    test('a shape is picked only in the Draw tab; another tab lets it go, a tap on it there plays', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const onLine = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            const { board } = ui;
            board.addDrawing(1);
            board.change(() => board.shapes.push({ tool: 'line', time: 1, color: '#FF00FF', width: 8, points: [[0.2, 0.2], [0.8, 0.8]] }));
            ui.seek(1);
            const r = board.pictureRect();
            const box = board.canvas.getBoundingClientRect();
            return { x: box.left + r.x + 0.4 * r.w, y: box.top + r.y + 0.4 * r.h };
        });
        const picked = () => page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.board.selected));
        const playing = () => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active);
        await page.locator('#analysisOpeners [data-panel-tab="draw"]').click();
        await page.mouse.click(onLine.x, onLine.y);
        await expect.poll(picked).toBe(true);
        // Another tab: no shape picked any more
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        await expect.poll(picked).toBe(false);
        // A tap on the shape there: it plays, the shape is not picked
        await page.mouse.click(onLine.x, onLine.y);
        await expect.poll(playing).toBe(true);
        expect(await picked()).toBe(false);
    });

    test('tablet: a drawing tool is on only while the Draw tab is open', async ({ page }) => {
        await page.setViewportSize({ width: 800, height: 1280 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const tool = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.tool);
        const line = page.locator('#analysisPanelDraw .editor-tool[data-tool="line"]');
        const opener = (tab) => page.locator(`#analysisOpeners [data-panel-tab="${tab}"]`);
        for (const tab of ['info', 'tag', 'list', 'collections', 'settings']) {
            await opener('draw').click();
            await line.click();
            expect(await tool(), tab).toBe('line');
            await opener(tab).click();
            await expect.poll(tool, { message: tab }).toBe('select');
            await expect(line).not.toHaveClass(/active/);
        }
        // The Draw tab closed with its opener: off too
        await opener('draw').click();
        await line.click();
        await opener('draw').click();
        await expect(page.locator('#analysisPanel')).toBeHidden();
        await expect.poll(tool).toBe('select');
    });

    test('not pinned, open: a tap on the video only closes the sidebar, it does not play (each opener)', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.locator('#analysisPanelPin').click();
        await expect(page.locator('#analysisPanelPin')).toHaveAttribute('aria-pressed', 'false');
        const panel = page.locator('#analysisPanel');
        const playing = () => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active);
        const canvas = await page.locator('#editorCanvas').boundingBox();
        // Left of the middle (not a side quarter, not under the sidebar): a tap plays at once
        const tap = () => page.mouse.click(canvas.x + canvas.width * 0.35, canvas.y + canvas.height / 2);
        for (const tab of ['info', 'tag', 'list', 'collections', 'settings']) {
            await page.locator(`#analysisOpeners [data-panel-tab="${tab}"]`).click();
            await expect(panel, tab).toBeVisible();
            await page.waitForTimeout(350); // not a double tap with the last one
            await tap();
            await expect(panel, tab).toBeHidden();
            await page.waitForTimeout(350);
            expect(await playing(), tab).toBe(false);
            // Closed: the next tap plays, as always
            await tap();
            await expect.poll(playing, { message: tab }).toBe(true);
            await page.evaluate(() => window.sportsDashcamApp.editorUI.pause());
        }
    });

    test('the sidebar: not pinned it lies over the video, which keeps its size; kept after a reload', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const pin = page.locator('#analysisPanelPin');
        const panel = page.locator('#analysisPanel');
        const toggle = page.locator('#analysisOpeners [data-panel-tab="tag"]');
        const box = (sel) => page.locator(sel).boundingBox();
        // Pinned: next to the video
        await expect(pin).toHaveAttribute('aria-pressed', 'true');
        let stage = await box('#editorStage');
        expect((await box('#analysisPanel')).x).toBeGreaterThanOrEqual(stage.x + stage.width);
        // The pin is in the top left corner of the panel, left of the content
        // (#analysisButtons itself has no box: its boxes are on the level of the others)
        expect((await pin.boundingBox()).x).toBeLessThan((await box('#analysisButtons > section:first-child')).x);

        // Not pinned: over the right side from the video down to the bottom (toolbar stays free).
        await pin.click();
        await expect(pin).toHaveAttribute('aria-pressed', 'false');
        stage = await box('#editorStage');
        const over = await box('#analysisPanel');
        const controls = await box('.editor-controls');
        const main = await box('#editorMain');
        expect(over.x).toBeLessThan(stage.x + stage.width);
        expect(Math.abs(over.y - stage.y)).toBeLessThanOrEqual(2);
        expect(over.y + over.height).toBeGreaterThanOrEqual(main.y + main.height - 1);
        expect(controls.width).toBeGreaterThan(1200);
        // Its line is still at its left: drag it
        const line = await box('#analysisPanelResizer');
        expect(Math.abs(line.x + line.width / 2 - over.x)).toBeLessThanOrEqual(1);
        await page.mouse.move(line.x + 6, line.y + 40);
        await page.mouse.down();
        await page.mouse.move(line.x - 54, line.y + 40);
        await page.mouse.up();
        expect((await box('#analysisPanel')).width).toBeCloseTo(over.width + 60, -1);
        // Hide and show: the video does not change
        await toggle.click();
        await expect(panel).toBeHidden();
        expect(await box('#editorStage')).toEqual(stage);
        await toggle.click();
        await expect(panel).toBeVisible();
        expect(await box('#editorStage')).toEqual(stage);

        // A click inside or in a dialog keeps it
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        await page.keyboard.press('?');
        await page.locator('#analysisHelpContent').click({ position: { x: 5, y: 5 } }); // its middle is a gap: no element there in WebKit
        await page.keyboard.press('Escape');
        await expect(panel).toBeVisible();
        // In the Draw tab a click outside keeps it too
        await page.locator('#analysisOpeners [data-panel-tab="draw"]').click();
        await page.locator('.editor-transport [data-jump="-5"]').click();
        await expect(panel).toBeVisible();
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        // Undo and redo keep it, also when there is nothing left to undo (grey)
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.addEvent('highlight'));
        const count = async () => (await events(page)).length;
        const before = await count();
        await page.locator('#editorUndo').click();
        expect(await count()).toBe(before - 1);
        await expect(panel).toBeVisible();
        await page.locator('#editorUndo').click({ force: true });
        await expect(panel).toBeVisible();
        await page.locator('#editorRedo').click();
        expect(await count()).toBe(before);
        await expect(panel).toBeVisible();
        // A click outside hides it, and still does its own work
        await page.locator('.editor-transport [data-jump="5"]').click();
        await expect(panel).toBeHidden();
        expect(await time(page)).toBeCloseTo(5, 0);
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        await expect(panel).toBeVisible();

        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await expect(pin).toHaveAttribute('aria-pressed', 'false');
        await pin.click();
        await expect(pin).toHaveAttribute('aria-pressed', 'true');
        await page.locator('.editor-transport [data-jump="-5"]').click();
        await expect(panel).toBeVisible(); // pinned: it stays
        // A phone on its side: no pin, the sidebar is below the video
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(pin).toBeHidden();
    });

    test('the sidebar: the tab Draw has the drawing tools; in the Editor they are above the video', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const tabs = page.locator('#analysisOpeners [data-panel-tab]');
        await expect(tabs).toHaveText([/Info/, /Draw/, /Events/, /List/, /Collections/, /Options/]);
        await expect(page.locator('#editorTools [data-tool]')).toHaveCount(0);
        await expect(page.locator('[data-tool="pen"]')).toBeHidden(); // Scene is open
        await tabs.nth(1).click();
        await expect(page.locator('#analysisButtons')).toBeHidden();
        const arrow = page.locator('#analysisPanelDraw [data-tool="arrow"]');
        await arrow.click();
        await expect(arrow).toHaveClass(/active/);
        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors .editor-color').nth(1).click();
        await expect(page.locator('#editorColors .editor-color').nth(1)).toHaveClass(/active/);
        // Draw with it
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.move(box.x + 100, box.y + 100);
        await page.mouse.down();
        await page.mouse.move(box.x + 250, box.y + 200, { steps: 4 });
        await page.mouse.up();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.visible(0).length)).toBe(1);

        await page.locator('#editorTab').click();
        await expect(page.locator('#editorTools [data-tool="pen"]')).toBeVisible();
        // The tab is kept
        await page.locator('#studioTab').click();
        await expect(arrow).toBeVisible();
    });

    test('the tabs of Jump to: one line that scrolls sideways; the open tab is in view', async ({ page }) => {
        await withList(page);
        await page.setViewportSize({ width: 400, height: 860 });
        // A long name: not enough room
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { a.groups[0].name = 'Phases of the whole match'; }));
        await page.keyboard.press('j');
        await expect(page.locator('#editorJumpDialog')).toHaveClass(/active/);
        for (const [id, last] of [['#analysisJumpTabs', '[data-tab="drawing"]']]) {
            const box = page.locator(id);
            const tabs = box.locator('.analysis-jump-tab');
            const left = () => box.evaluate(b => b.scrollLeft);
            // Is the tab fully in the line?
            const inView = (tab) => tab.evaluate(t => {
                const line = t.parentElement.getBoundingClientRect();
                const r = t.getBoundingClientRect();
                return r.left >= line.left - 1 && r.right <= line.right + 1;
            });
            expect(await tabs.evaluateAll(list => new Set(list.map(t => t.offsetTop)).size)).toBe(1);
            expect(await box.evaluate(b => b.scrollWidth > b.clientWidth)).toBe(true);
            // The mouse wheel moves it. Its faded ends tell that there is more
            await box.evaluate(b => { b.scrollLeft = 0; });
            await expect(box).toHaveClass(/more-right/);
            await expect(box).not.toHaveClass(/more-left/);
            // With Ctrl it is the zoom
            await box.dispatchEvent('wheel', { deltaY: 500, ctrlKey: true });
            expect(await left()).toBe(0);
            await box.dispatchEvent('wheel', { deltaY: 500 });
            await expect(box).toHaveClass(/more-left/);
            await expect(box).not.toHaveClass(/more-right/);
            await box.dispatchEvent('wheel', { deltaX: -500 });
            await expect.poll(left).toBe(0);
            // Opened by a button: the line moves to it, and back
            await box.locator(last).evaluate(b => b.click());
            await expect.poll(() => inView(box.locator(last))).toBe(true);
            await tabs.first().evaluate(b => b.click());
            await expect.poll(() => inView(tabs.first())).toBe(true);
        }
        // Enough room: the wheel does nothing
        await page.setViewportSize({ width: 1400, height: 900 });
        const jump = page.locator('#analysisJumpTabs');
        await jump.dispatchEvent('wheel', { deltaY: 500 });
        expect(await jump.evaluate(b => b.scrollLeft)).toBe(0);
        await expect(jump).not.toHaveClass(/more/);
    });

    test('the sidebar: Settings has setup, keys and files, not the Scene tab', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        for (const id of ['#analysisSetupTeams', '#analysisSaveBtn', '#analysisLoadBtn']) await expect(page.locator(id)).toBeHidden();
        await page.locator('#analysisOpeners [data-panel-tab="settings"]').click();
        for (const id of ['#analysisSetupTeams', '#analysisSaveBtn', '#analysisLoadBtn']) await expect(page.locator(id)).toBeVisible();
        await expect(page.locator('#analysisButtons')).toBeHidden();
    });

    test('settings: the General Lineup: names per number, saved for the next video, shown in Change and Lineup', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const settings = page.locator('#analysisOpeners [data-panel-tab="settings"]');
        const row = (n) => page.locator(`#analysisLineupRows [data-player="${n}"]`);
        const field = (n) => row(n).locator('.analysis-lineup-name');
        const dialog = page.locator('#analysisPlayerDialog');
        const info = page.locator('#analysisPlayerInfo');
        const create = async (n, name) => {
            await field(n).click();
            await page.locator('#analysisPlayerName').fill(name);
            await page.keyboard.press('Enter');
            await dialog.locator('.choice-btn', { hasText: name }).click();
            await expect(dialog).not.toHaveClass(/active/);
        };
        const fill = page.locator('#analysisLineupFill');
        const assign = (i) => page.locator('.analysis-assign').nth(i).click();
        const done = page.locator('#analysisLineupDone');
        await settings.click();
        await assign(0);
        await expect(page.locator('#analysisLineupTitle')).toHaveText('General lineup: Team A');
        await expect(page.locator('#analysisLineupRows .analysis-lineup-row')).toHaveCount(14);
        await expect(fill).toBeHidden();
        await expect(field(7)).toHaveText('<unnamed>');
        // No names yet: type one
        await field(7).click();
        await expect(page.locator('#analysisPlayerTitle')).toHaveText('Player #7');
        await expect(page.locator('#analysisPlayerName')).toBeFocused();
        await page.locator('#analysisPlayerCreate').click();
        await expect(info).toHaveText('Enter a name.');
        await page.locator('#analysisPlayerName').fill(' Tom  Jr ');
        await page.locator('#analysisPlayerCreate').click();
        // Only in the list: a click on it picks it
        await expect(info).toHaveText('');
        await expect(page.locator('#analysisPlayerName')).toHaveValue('');
        await expect(field(7)).toHaveText('<unnamed>');
        await dialog.locator('.choice-btn', { hasText: 'Tom Jr' }).click();
        await expect(field(7)).toHaveText('Tom Jr');
        await create(14, 'Zoe');
        // Two players with the same name
        await field(8).click();
        await expect(dialog.locator('.choice-btn')).toHaveText(['Tom Jr', 'Zoe']);
        await dialog.locator('.choice-btn', { hasText: 'Zoe' }).click();
        await expect(field(8)).toHaveText('Zoe');
        await expect(field(14)).toHaveText('Zoe');
        await field(8).click();
        await expect(dialog.locator('.choice-btn.active')).toHaveText('Zoe');
        await page.locator('#analysisPlayerNone').click();
        await expect(field(8)).toHaveText('<unnamed>');
        await field(8).click();
        // Escape: only the upper dialog
        await page.keyboard.press('Escape');
        await expect(dialog).not.toHaveClass(/active/);
        await expect(page.locator('#analysisLineupDialog')).toHaveClass(/active/);
        // The other team: pick a known name; no name again
        await done.click();
        await assign(1);
        await field(3).click();
        await dialog.locator('.choice-btn', { hasText: 'Zoe' }).click();
        await expect(field(3)).toHaveText('Zoe');
        await field(3).click();
        await page.locator('#analysisPlayerNone').click();
        await expect(field(3)).toHaveText('<unnamed>');
        await page.locator('#analysisLineupClose').click();
        await assign(0);

        // Add a player: the next free number, or your own
        const number = page.locator('#analysisPlayerNumber');
        await page.locator('#analysisLineupAdd').click();
        await expect(number).toHaveValue('15');
        await number.fill('7');
        await page.locator('#analysisPlayerNone').click();
        await expect(info).toHaveText('#7 is already in the lineup.');
        await number.fill(' ');
        await page.locator('#analysisPlayerNone').click();
        await expect(info).toHaveText('Enter a number.');
        await number.fill('0');
        await page.locator('#analysisPlayerName').fill('Ann');
        await page.keyboard.press('Enter');
        await dialog.locator('.choice-btn', { hasText: 'Ann' }).click();
        await expect(page.locator('#analysisLineupRows .analysis-lineup-row').first()).toContainText('Ann');
        // Remove: the name can still be picked, or deleted
        await row(0).locator('.analysis-list-menu').click();
        await expect(row(0)).toHaveCount(0);
        await field(1).click();
        await expect(dialog.locator('.choice-btn')).toHaveText(['Ann', 'Tom Jr', 'Zoe']);
        await dialog.locator('.analysis-name-remove').click();
        await expect(dialog.locator('.choice-btn')).toHaveText(['Tom Jr', 'Zoe']);
        await page.locator('#analysisPlayerClose').click();
        // Used in this video (in an event, on the court, in a collection): ask first
        for (const use of ['event', 'court', 'collection']) {
            await page.evaluate((kind) => {
                window.sportsDashcamApp.editorUI.analysis.change(a => {
                    a.events = [];
                    a.lineups = [];
                    const event = a.addEvent('goal', 'team-a', 5);
                    if (kind === 'event') event.players = ['team-a:13'];
                    if (kind === 'court') a.setOnCourt('team-a', 0, ['13']);
                    if (kind === 'collection') a.collect('team-a:13', [event.id]);
                });
            }, use);
            await row(13).locator('.analysis-list-menu').click();
            await expect(page.locator('#modalMessage')).toContainText('#13 is used in this video.');
            await page.keyboard.press('Escape');
            await expect(row(13)).toHaveCount(1);
        }
        await row(13).locator('.analysis-list-menu').click();
        await page.locator('#modalOk').click();
        await expect(row(13)).toHaveCount(0);
        await done.click();

        // Substitution shows the names
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        const chip = (n) => page.locator(`#analysisPickerBody [data-player="${n}"]`);
        await page.locator('#analysisCourt button', { hasText: 'Substitution' }).click();
        await expect(chip(7)).toHaveText('7 Tom Jr');
        await expect(chip(8)).toHaveText('8');
        await expect(chip(14)).toHaveText('14 Zoe');
        await page.locator('#analysisPickerCancel').click();

        // An old video without names: they are offered, and stay saved
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => a.teams.forEach(t => t.players.forEach(p => { p.name = ''; })));
        });
        await settings.click();
        await assign(0);
        await create(8, 'Max');
        await fill.click();
        await expect(field(7)).toHaveText('Tom Jr');
        await expect(field(8)).toHaveText('Max');
        await expect(fill).toBeHidden();
        // A new video has them all
        const names = () => page.evaluate(() => new Analysis().teams[0].players.filter(p => p.name).map(p => `${p.number} ${p.name}`));
        expect(await names()).toEqual(['7 Tom Jr', '8 Max', '14 Zoe']);
        // The size of the team: − and +; the last player of all
        await done.click();
        const team = page.locator('.analysis-setup-team').first();
        const size = team.locator('output');
        await expect(size).toHaveText('13 players');
        await team.locator('.analysis-size-more').click();
        await expect(size).toHaveText('14 players');
        await team.locator('.analysis-size-less').click();
        await team.locator('.analysis-size-less').click(); // Zoe
        await expect(size).toHaveText('12 players');
        expect(await names()).toEqual(['7 Tom Jr', '8 Max']);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { a.teams[0].players = []; }));
        await expect(team.locator('.analysis-size-less')).toBeDisabled();
        await team.locator('.analysis-size-more').click();
        await expect(size).toHaveText('1 player');
        // Broken data: no saved names
        expect(await page.evaluate(() => {
            localStorage.setItem(Analysis.LINEUPS_KEY, 'not json');
            localStorage.setItem(Analysis.NAMES_KEY, 'not json');
            return [Analysis.lineups(), Analysis.names()];
        })).toEqual([{}, []]);
    });

    // A phase 0-10 s, a phase from 10 s on, a goal at 20 s; the List tab is open
    const withList = async (page) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => {
                a.addEvent('offense', 'team-a', 0);
                a.addEvent('defense', 'team-a', 10);
                a.addEvent('goal', 'team-a', 20);
            });
        });
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await expect(page.locator('#analysisListRows .analysis-list-item')).toHaveCount(3);
    };
    const scenes = (page) => page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        return ui.analysis.analysis.scenes(ui.player.duration, ui.analysis.defaults())
            .map(s => (s.group.kind === 'phase' ? [s.start, s.end] : [s.from, s.start, s.to]).map(t => Math.round(t * 10) / 10));
    });

    test('list: the menu opens by its button, a right click and a long press; double click: Info; keys; it closes', async ({ page }) => {
        await withList(page);
        const menu = page.locator('.context-menu');
        const items = menu.locator('[role="menuitem"]');
        const row = page.locator('#analysisListRows .analysis-list-item .analysis-result').nth(1);
        await page.locator('.analysis-list-menu').nth(1).click();
        await expect(items).toContainText(['Rename', 'Adjust', 'Add to Collection', 'Delete']);
        // Keys stay in the menu
        await expect(items.nth(0)).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(items.nth(1)).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await expect(items.nth(0)).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(items.nth(3)).toBeFocused();
        await page.keyboard.press('h');
        await expect(menu).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await page.keyboard.press('h'); // closed: the keys are free again
        // Double click: Info
        await row.dblclick();
        await expect(page.locator('#analysisOpeners [data-panel-tab="info"]')).toHaveClass(/active/);
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('defense');
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await expect(menu).toBeHidden();
        // Right click; a click beside it closes it
        await row.click({ button: 'right' });
        await expect(menu).toBeVisible();
        await page.locator('#editorTitle').click();
        await expect(menu).toBeHidden();
        // Long press: the menu, and the row is not clicked
        await seek(page, 30);
        const box = await row.boundingBox();
        await page.mouse.move(box.x + 40, box.y + 10);
        await page.mouse.down();
        await expect(menu).toBeVisible();
        await page.mouse.up();
        expect(await time(page)).toBe(30);
        await page.setViewportSize({ width: 1200, height: 800 }); // closes it
        await expect(menu).toBeHidden();
        // Moved: no long press. A short click goes there.
        const now = await row.boundingBox();
        await page.mouse.move(now.x + 40, now.y + 10);
        await page.mouse.down();
        await page.mouse.move(now.x + 43, now.y + 10);
        await page.mouse.move(now.x + 70, now.y + 10);
        await page.waitForTimeout(700);
        await expect(menu).toBeHidden();
        await page.mouse.up();
        await row.click();
        expect(await time(page)).toBe(10);
        // Scrolling closes it
        await row.click({ button: 'right' });
        await page.evaluate(() => document.dispatchEvent(new Event('scroll'))); // too early: from before the click
        await expect(menu).toBeVisible();
        await expect(async () => {
            await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
            await expect(menu).toBeHidden({ timeout: 100 });
        }).toPass();
    });

    test('changes of players in the list and in Jump to: in time order, own tab, filters, menu', async ({ page }) => {
        await withList(page);
        const chip = (type) => page.locator(`#analysisListFilters [data-type="${type}"]`);
        const rows = page.locator('#analysisListRows .analysis-result');
        const menu = async (n, text) => {
            await page.locator('#analysisListRows .analysis-list-menu').nth(n).click();
            await page.locator('.context-menu-item', { hasText: text }).click();
        };
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.setOnCourt('team-a', 0, ['1', '4']);
            a.setOnCourt('team-a', 12, ['1', '7']);
            a.setOnCourt('team-a', 14, ['1']);
        }));
        const lineup = '0:00.00SubstitutionOn courtOn: #1, #4Team A';
        const change = '0:12.00SubstitutionOn courtOut: #4In: #7Team A';
        const out = '0:14.00SubstitutionOn courtOut: #7Team A';
        await expect(rows).toHaveText([/Offense/, lineup, /Defense/, change, out, /Goal/]);
        // A click goes there and selects it
        await rows.nth(3).click();
        expect(await time(page)).toBe(12);
        await expect(rows.nth(3)).toHaveClass(/current/);
        await expect(page.locator('#analysisSelected .analysis-substituted')).toHaveText(['Before:14', 'Out4', 'In7', 'After:17']);
        // In a picked phase; an event type picked: no substitutions
        await chip('offense').click();
        await expect(rows).toHaveText([/Offense/, lineup]);
        await chip('offense').click();
        await chip('goal').click();
        await expect(rows).toHaveText([/Defense/, /Goal/]);
        await chip('goal').click();
        // Single Substitution chip under Basic Filter -> Events (covers both initial lineup and substitutions)
        await chip('substitution').click();
        await expect(rows).toHaveText([/Offense/, lineup, /Defense/, change, out]);
        // Jump to: the same
        await page.locator('#editorJumpTo').click();
        await page.locator('#analysisJump .analysis-result', { hasText: 'Out: #7' }).click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        expect(await time(page)).toBe(14);
        // Edit: by the menu. A double click: Info
        const picker = page.locator('#analysisPickerDialog');
        const subRows = page.locator('#analysisListRows .analysis-result', { hasText: 'Substitution' });
        await subRows.nth(1).dblclick();
        await expect(page.locator('#analysisSelectedTitle')).toHaveText('Selected (Substitution)');
        await expect(page.locator('#analysisSelected .analysis-edit')).toBeVisible();
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await menu(1, 'Edit');
        await expect(picker).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        // Delete all substitutions
        for (let left = 2; left >= 0; left--) {
            await page.locator('#analysisListRows .analysis-list-item', { hasText: 'Substitution' }).first().locator('.analysis-list-menu').click();
            await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
            await expect(subRows).toHaveCount(left);
        }
        await expect(subRows).toHaveCount(0);
        await chip('substitution').click();
        await expect(rows).toHaveCount(3);
    });

    test('a change with "None" on one side: a 2 min penalty', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => a.setOnCourt('team-a', 0, ['1', '2', '3'])));
        const rows = page.locator('#analysisListRows .analysis-result', { hasText: 'Substitution' });
        const info = page.locator('#analysisPickerInfo');
        const ok = page.locator('#analysisPickerOk');
        const none = (kind) => page.locator(`#analysisPickerBody [data-kind="${kind}"] .analysis-none`);
        const player = (n) => page.locator(`#analysisPickerBody [data-player="${n}"]`);
        // 2 goes out, nobody comes in
        await seek(page, 5);
        await page.keyboard.press('c');
        await player(2).click();
        await expect(ok).toBeDisabled();
        await none('in').click();
        await expect(none('in')).toHaveClass(/on/);
        await expect(info).toHaveText('Out:2 In: None');
        await expect(ok).toBeEnabled();
        // Off again; somebody picked on that side: no "None" any more
        await none('in').click();
        await expect(ok).toBeDisabled();
        await none('in').click();
        await player(7).click();
        await expect(info).toHaveText('Out:2 In:7');
        // "None" again: 7 is not picked any more
        await none('in').click();
        await expect(info).toHaveText('Out:2 In: None');
        await ok.click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2,3', 'team-a@5:1,3']);
        // 2 comes back, by keys. N does nothing as long as nobody is picked, or on both sides
        await seek(page, 12);
        await page.keyboard.press('c');
        await page.keyboard.press('n');
        await expect(info).toHaveText('Nobody picked yet.');
        await pick(page, 2);
        await page.keyboard.press('n');
        await expect(info).toHaveText('Out: None In:2');
        await pick(page, 1);
        await page.keyboard.press('n');
        await expect(info).toHaveText('Out:1 In:2');
        await pick(page, 1);
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('n');
        await page.keyboard.press('Enter');
        await expect.poll(() => lineups(page)).toEqual(['team-a@0:1,2,3', 'team-a@5:1,3', 'team-a@12:1,3,2']);
        // Edited: "None" is picked already
        await editItem(page, rows.nth(1));
        await expect(none('in')).toHaveClass(/on/);
        await expect(ok).toBeEnabled();
        await page.keyboard.press('Escape');
        await editItem(page, rows.nth(2));
        await expect(none('out')).toHaveClass(/on/);
        await page.keyboard.press('Escape');
    });

    test('an earlier change is edited or deleted: a later one that does not fit is marked, until it fits', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.setOnCourt('team-a', 0, ['1', '2', '3']);
            a.substitute('team-a', 10, ['2'], ['7']);
            a.substitute('team-a', 20, ['3'], ['8']);
        }));
        const start = ['team-a@0:1,2,3', 'team-a@10:1,3,7', 'team-a@20:1,7,8'];
        const rows = page.locator('#analysisListRows .analysis-result', { hasText: 'Substitution' });
        const marks = page.locator('#analysisLanes .analysis-substitution');
        const wrong = page.locator('#analysisLanes .analysis-substitution.wrong');
        const sign = page.locator('#analysisLanes .analysis-substitutions .analysis-lane-warn');
        const tap = (kind, n) => page.locator(`#analysisPickerBody [data-kind="${kind}"] [data-player="${n}"]`).click();
        const done = () => page.locator('#analysisPickerOk').click();
        await expect(sign).toHaveCount(0);
        // At 10 it is 3 who goes out, not 2. But 3 goes out at 20
        await editItem(page, rows.nth(1));
        await tap('out', 2);
        await tap('out', 3);
        await done();
        await toast(page, 'Does not fit any more: the substitution at 0:20.00');
        await expect(sign).toHaveText('!');
        await expect(wrong).toHaveCount(1);
        await expect(marks.nth(2)).toHaveClass(/wrong/);
        await expect(marks.nth(2)).toHaveAttribute('title', /#3 goes out, but is not on the court\./);
        // The list and the selected section tell what is wrong. The substitution keeps its players
        await expect(rows.nth(2)).toContainText('Out: #3In: #8Team A!#3 goes out, but is not on the court.');
        await rows.nth(2).click();
        await expect(page.locator('#analysisSelected .analysis-warning')).toHaveText('!#3 goes out, but is not on the court.');
        await expect(page.locator('#analysisSelected .analysis-substituted[data-kind="out"]')).toHaveText('Out3');
        // Corrected there: 2 goes out
        await editItem(page, rows.nth(2));
        await expect(page.locator('#analysisPickerOk')).toBeDisabled(); // 0 out, 1 in
        await tap('out', 2);
        await done();
        await expect(wrong).toHaveCount(0);
        await expect(sign).toHaveCount(0);
        expect(await lineups(page)).toEqual(['team-a@0:1,2,3', 'team-a@10:1,2,7', 'team-a@20:1,7,8']);
        // Undo: wrong again, then as at the start (one step each)
        await page.locator('#editorUndo').click();
        await expect(wrong).toHaveCount(1);
        await page.locator('#editorUndo').click();
        await expect(wrong).toHaveCount(0);
        expect(await lineups(page)).toEqual(start);
        // One added before: the later ones do not undo it
        await seek(page, 5);
        await page.keyboard.press('c');
        await tap('out', 1);
        await tap('in', 4);
        await done();
        expect(await lineups(page)).toEqual(['team-a@0:1,2,3', 'team-a@5:2,3,4', 'team-a@10:3,4,7', 'team-a@20:4,7,8']);
        await expect(wrong).toHaveCount(0);
        // 8 comes in at 5, and again at 20
        await page.locator('#editorUndo').click();
        await page.keyboard.press('c');
        await tap('out', 1);
        await tap('in', 8);
        await done();
        await expect(rows.nth(3)).toContainText('#8 comes in, but is already on the court.');
        // That one deleted: all fits
        await page.locator('#analysisListRows .analysis-list-item', { hasText: 'In: #8' }).first().locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await expect(wrong).toHaveCount(0);
        expect(await lineups(page)).toEqual(start);
    });

    test('duplicate consecutive phases: warning on lane, list and Info; can be dropped', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.addEvent('offense', 'team-a', 25);
        }));
        const sign = page.locator('#analysisLanes .analysis-lane[data-group="phases"] .analysis-lane-warn');
        const wrong = page.locator('#analysisLanes .analysis-phase.wrong');
        await expect(sign).toHaveCount(0);
        await expect(wrong).toHaveCount(0);

        // Delete Defense (10 s) so Offense (0 s) is followed directly by Offense (25 s)
        await page.locator('#analysisLanes .analysis-phase').nth(1).click();
        await page.keyboard.press('Delete');
        await toast(page, 'Same phase as the previous one at 0:25.00');
        await expect(sign).toHaveText('!');
        await expect(wrong).toHaveCount(1);
        await expect(page.locator('#analysisListRows .analysis-result', { hasText: '0:25.00' })).toContainText('Same phase as the previous one — can be dropped.');

        // Clicking "!" on the bar jumps to the faulty phase and opens Info
        await sign.click();
        await expect(page.locator('#analysisSelectedTitle')).toHaveText('Selected (Phases)');
        await expect(page.locator('#analysisSelected .analysis-warning')).toContainText('Same phase as the previous one — can be dropped.');
        expect(await time(page)).toBe(25);
        await page.locator('#analysisSelected .analysis-delete').click();
        await expect(wrong).toHaveCount(0);
        await expect(sign).toHaveCount(0);

        // Undo brings the duplicate back, then Delete from List menu removes it
        await page.locator('#editorUndo').click();
        await expect(wrong).toHaveCount(1);
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await page.locator('#analysisListRows .analysis-list-item', { hasText: '0:25.00' }).locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await expect(wrong).toHaveCount(0);
        await expect(sign).toHaveCount(0);
    });

    test('a click on an item in the list or a collection: playing pauses at its end', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.analysisMomentPost = 2;
            app.editorUI.analysis.change(a => a.collect('team-a:7', [a.events[2].id]));
        });
        const playing = () => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active);
        const play = () => page.evaluate(() => window.sportsDashcamApp.editorUI.togglePlay());
        const row = (text) => page.locator('#analysisListRows .analysis-result', { has: page.locator('.analysis-list-title', { hasText: text }) });
        const ui = (fn) => page.evaluate(fn);
        // A phase: to the next one. Also when you jump inside of it
        await row('Offense').click();
        await seek(page, 8);
        await play();
        await expect.poll(playing).toBe(false);
        expect(await time(page)).toBe(10);
        // Play again: on, over the end
        await play();
        await expect.poll(() => time(page)).toBeGreaterThan(11);
        expect(await playing()).toBe(true);
        // A click while it plays: plays on there. An event: with its seconds after
        await row('Goal').click();
        expect(await playing()).toBe(true);
        await expect.poll(playing).toBe(false);
        expect(await time(page)).toBe(22);
        // The last phase, with the loop on: pauses at the end of the video
        await ui(() => window.sportsDashcamApp.editorUI.setLoop(true));
        await row('Defense').click();
        await ui(() => {
            const { player } = window.sportsDashcamApp.editorUI;
            window.sportsDashcamApp.editorUI.seek(player.duration - 3);
        });
        await play();
        await expect.poll(playing).toBe(false);
        expect(await ui(() => window.sportsDashcamApp.editorUI.player.atEnd)).toBe(true);
        await ui(() => window.sportsDashcamApp.editorUI.setLoop(false));
        // Moved out of it by hand, or the event is removed: no pause
        await row('Offense').click();
        await seek(page, 30);
        await seek(page, 9);
        await play();
        await expect.poll(() => time(page)).toBeGreaterThan(11);
        expect(await playing()).toBe(true);
        await play();
        await row('Goal').click();
        await page.keyboard.press('Delete');
        await expect(row('Goal')).toHaveCount(0);
        expect(await ui(() => window.sportsDashcamApp.editorUI.analysis.item)).toBe(null);
        await page.keyboard.press('Control+z');
        // A collection; the click ends its playlist
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await page.locator('#analysisCollectionPlay').click();
        await expect(page.locator('#analysisPlaylistBadge')).toBeVisible();
        await page.locator('#analysisCollectionsList .analysis-result').click();
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        await expect.poll(playing).toBe(false);
        expect(await time(page)).toBe(22);
    });

    for (const [name, viewport] of [['wide', { width: 1400, height: 900 }], ['low', { width: 1200, height: 520 }], ['phone', { width: 390, height: 844 }]]) {
        test(`collections: "Play Collection" is always at the bottom, also with many scenes (${name})`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await withList(page);
            await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
                const ids = Array.from({ length: 35 }, (_, i) => a.addEvent('foul', 'team-a', i + 0.5).id);
                a.collect(a.addCollection('Many'), ids);
            }));
            await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
            const play = page.locator('#analysisCollectionPlay');
            const items = page.locator('#analysisCollectionsList .analysis-list-item');
            await expect(items).toHaveCount(35);
            const bottom = async () => {
                const box = await play.boundingBox();
                return box.y + box.height;
            };
            await items.first().scrollIntoViewIfNeeded();
            await expect(play).toBeInViewport({ ratio: 1 });
            const before = await bottom();
            await items.nth(20).scrollIntoViewIfNeeded();
            await expect(play).toBeInViewport({ ratio: 1 });
            if (name !== 'phone') expect(await bottom()).toBeCloseTo(before, 0);
            await items.last().scrollIntoViewIfNeeded();
            await expect(play).toBeInViewport({ ratio: 1 });
            await play.click();
            await expect(page.locator('#analysisPlaylistBadge')).toBeVisible();
        });
    }

    test('Export in the List and in Collections: only the scenes that are shown there, no filter', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => {
                const foul = a.addEvent('foul', 'team-a', 30);
                a.collect(a.addCollection('Best'), [foul.id]);
            });
        });
        const dialog = page.locator('#analysisFilterDialog');
        const title = page.locator('#analysisFilterTitle');
        const results = page.locator('#analysisResultsList .analysis-result');
        const filter = page.locator('#analysisFilterTree');
        const jobs = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.jobs().map(j => [j.name.split('-').pop(), j.ranges.length]));
        const close = () => page.locator('#analysisFilterCancel').click();
        // The list: with its filters
        await exportList(page);
        await expect(dialog).toHaveClass(/active/);
        await expect(title).toHaveText('Export: List');
        await expect(filter).toBeHidden();
        await expect(page.locator('#analysisSavedFilters')).toBeHidden();
        await expect(results).toHaveCount(4);
        await close();
        // A collection
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await page.locator('#analysisCollectionExport').click();
        await expect(title).toHaveText('Export: Best');
        await expect(results).toHaveText([/Foul/]);
        expect(await jobs()).toEqual([['Best', 1]]);
        await close();
        // The Extended Filter modal: only Close and Apply (no Export or Play scenes)
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openFilter());
        await expect(title).toHaveText('Extended Filter');
        await expect(filter).toBeVisible();
        await expect(page.locator('#analysisFilterApply')).toBeVisible();
        await expect(page.locator('#analysisExportBtn')).toBeHidden();
        await expect(page.locator('#analysisResultsSummary')).toContainText('2 events match');
    });

    test('collections: one per player, own ones; add scenes by the menu; play, rename, remove, delete', async ({ page }) => {
        await withList(page);
        const dialog = page.locator('#analysisCollectDialog');
        const menu = (text) => page.locator('.context-menu-item', { hasText: text }).click();
        const add = async (n) => {
            await page.locator('#analysisPanelList .analysis-list-menu').nth(n).click();
            await menu('Add to Collection');
            await expect(dialog).toHaveClass(/active/);
        };
        const collections = page.locator('#analysisCollectionsList');
        const select = page.locator('#analysisCollectionSelect');
        const picked = () => select.evaluate(el => el.selectedOptions[0].textContent);
        const items = collections.locator('.analysis-list-item');

        // Nothing in a collection yet: the dropdown says so
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await expect(select).toBeDisabled();
        expect(await picked()).toBe('No collection with items exists yet.');
        await expect(collections).toHaveText('Add items in the List tab: ⋮ → Add to Collection.');
        await expect(page.locator('#analysisCollectionPlay')).toBeDisabled();
        await expect(page.locator('#analysisCollectionExport')).toBeDisabled();
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();

        // Into the one of a player
        await add(2);
        await expect(page.locator('#analysisCollectScene')).toHaveText('0:20.00  Goal · Team A');
        await dialog.locator('[data-collection="team-a:7"]').click();
        await expect(dialog).not.toHaveClass(/active/);
        // Already in there; a new one needs a name; Enter creates it
        await add(2);
        await expect(dialog.locator('[data-collection="team-a:7"]')).toBeDisabled();
        await page.locator('#analysisCollectCreate').click();
        await expect(dialog).toHaveClass(/active/);
        await page.locator('#analysisCollectName').fill('Best');
        await page.keyboard.press('Enter');
        // The same name again: the same collection
        await add(0);
        await page.locator('#analysisCollectName').fill(' Best ');
        await page.locator('#analysisCollectCreate').click();
        await add(1);
        await page.locator('#analysisCollectCancel').click();
        await expect(dialog).not.toHaveClass(/active/);

        // The tab: a dropdown with only the ones with items; the first is shown
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await expect(select.locator('option')).toHaveText(['Best · 2', '#7 (Team A) · 1']);
        await expect(select.locator('optgroup')).toHaveCount(0);
        expect(await picked()).toBe('Best · 2');
        await expect(items).toHaveCount(2);
        // One of a player
        await select.selectOption('team-a:7');
        expect(await picked()).toBe('#7 (Team A) · 1');
        await expect(items).toHaveCount(1);
        // Its last item removed: it stays until another one is picked
        await items.first().locator('.analysis-list-menu').click();
        await menu('Drop from collection');
        await expect(collections).toContainText('Empty.');
        expect(await picked()).toBe('#7 (Team A) · 0');
        await expect(page.locator('#analysisCollectionPlay')).toBeDisabled();
        await select.selectOption({ label: 'Best · 2' });
        await expect(select.locator('option')).toHaveText(['Best · 2']);
        await select.evaluate(el => el.blur()); // keys in a field belong to the field
        await page.keyboard.press('Control+z');
        await expect(select.locator('option')).toHaveCount(2);
        // A click on a scene goes there
        await select.selectOption({ label: 'Best · 2' });
        await collections.locator('.analysis-result', { hasText: 'Goal' }).click();
        expect(await time(page)).toBe(20);
        // Out of it; the event stays
        await items.first().locator('.analysis-list-menu').click();
        await menu('Drop from collection');
        await expect(items).toHaveCount(1);
        expect((await scenes(page)).length).toBe(3);
        // Play
        await page.locator('#analysisCollectionPlay').click();
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('1/1 · Goal · Team A');
        await page.keyboard.press('Escape');
        // Edit: a new name; cancelled and empty: the old one. No filter: only the name
        const edit = page.locator('#analysisCollectionEditDialog');
        for (const [name, key] of [['Top', 'Enter'], ['x', 'Escape'], ['  ', 'Escape']]) {
            await page.locator('#analysisCollectionManage').click();
            await page.locator('#analysisManageDialog .analysis-lineup-row', { hasText: /(Best|Top)\s+\(1 item\)/ }).getByTitle('Edit').click();
            await expect(edit).toHaveClass(/active/);
            await expect(page.locator('#analysisCollectionEditRule')).toBeHidden();
            await page.locator('#analysisCollectionEditName').fill(name);
            // Empty: no Save, Enter does nothing
            if (!name.trim()) {
                await expect(page.locator('#analysisCollectionEditSave')).toBeDisabled();
                await page.keyboard.press('Enter');
                await expect(edit).toHaveClass(/active/);
            }
            await page.keyboard.press(key);
            await expect(edit).not.toHaveClass(/active/);
            await page.locator('#analysisManageDone').click(); // it stays open below
            await expect.poll(picked).toBe('Top · 1');
        }
        // Kept when the setup changes, saved with the analysis
        await clickSetting(page, '#analysisAddTeam');
        expect(await page.evaluate(() => Analysis.load('fv_m').collections.map(c => [c.name, c.events.length]))).toEqual([['', 1], ['Top', 1]]);
        // New, empty; delete
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        const create = async (name) => {
            await page.locator('#analysisCollectionManage').click();
            await page.locator('#analysisManageNew').click();
            await page.locator('#modalInput').fill(name);
            if (!name) await expect(page.locator('#modalOk')).toBeDisabled(); // empty: no OK, only Cancel
            await page.keyboard.press(name ? 'Enter' : 'Escape');
            await page.locator('#analysisManageDone').click();
        };
        await create('');
        await create('Later');
        await expect.poll(picked).toBe('Later · 0');
        // Another one picked: the empty one is gone from the dropdown. Its name again: taken (a warning); the manager opens it
        await select.selectOption({ label: 'Top · 1' });
        await expect(select.locator('option')).toHaveCount(2);
        await page.locator('#analysisCollectionManage').click();
        await page.locator('#analysisManageNew').click();
        await page.locator('#modalInput').fill('Later');
        await expect(page.locator('#modalWarning')).toBeVisible();
        await expect(page.locator('#modalOk')).toBeDisabled();
        await page.keyboard.press('Escape');
        await page.locator('#analysisManageDialog .analysis-lineup-row', { hasText: 'Later (0 items)' }).locator('.analysis-lineup-name').click();
        await expect.poll(picked).toBe('Later · 0');
        expect(await page.evaluate(() => Analysis.load('fv_m').collections.filter(c => c.name === 'Later').length)).toBe(1);
        await page.locator('#analysisCollectionManage').click();
        await page.locator('#analysisManageDialog .analysis-lineup-row', { hasText: 'Later (0 items)' }).getByTitle('Delete').click();
        await page.locator('#analysisManageDone').click();
        await expect.poll(picked).toBe('Top · 1');
        await page.keyboard.press('Control+z');
        await expect.poll(picked).toBe('Later · 0');
        // Manage: all, also the empty ones: 2 own and 3 teams with 14 players
        const manage = page.locator('#analysisManageDialog');
        const row = (text) => manage.locator('.analysis-lineup-row', { hasText: text });
        await page.locator('#analysisCollectionManage').click();
        await expect(manage.locator('.analysis-lineup-row')).toHaveCount(44);
        // New, edit (Escape closes only the Edit dialog), delete
        await page.locator('#analysisManageNew').click();
        await page.locator('#modalInput').fill('Third');
        await page.keyboard.press('Enter');
        await expect(row('Third (0 items)')).toBeVisible();
        // The name on its button; the number of items behind it, left of Edit
        await expect(row('Third (0 items)').locator('.analysis-lineup-name')).toHaveText('Third');
        const count = await row('Third (0 items)').locator('.analysis-manage-count').boundingBox();
        const editBtn = await row('Third (0 items)').getByTitle('Edit').boundingBox();
        expect(count.x + count.width).toBeLessThanOrEqual(editBtn.x);
        await row('Third (0 items)').getByTitle('Edit').click();
        await page.keyboard.press('Escape');
        await expect(manage).toHaveClass(/active/);
        await row('Third (0 items)').getByTitle('Edit').click();
        await page.locator('#analysisCollectionEditName').fill('Fourth');
        await page.keyboard.press('Enter');
        await row('Fourth (0 items)').getByTitle('Delete').click();
        await expect(manage.locator('.analysis-lineup-row')).toHaveCount(44);
        await row('Later (0 items)').getByTitle('Delete').click();
        await expect(manage.locator('.analysis-lineup-row')).toHaveCount(43);
        await page.locator('#analysisManageDone').click();
        await expect(manage).not.toHaveClass(/active/);
        expect(await picked()).toBe('Top · 1');
        // A click opens one, also an empty one
        await page.locator('#analysisCollectionManage').click();
        await row('#8 (Team A) (0 items)').locator('.analysis-lineup-name').click();
        await expect(manage).not.toHaveClass(/active/);
        expect(await picked()).toBe('#8 (Team A) · 0');
        // Also the ones of the players: edit (its name), delete (it does not come back, also not in "Add to Collection")
        await page.locator('#analysisCollectionManage').click();
        await row('#8 (Team A) (0 items)').getByTitle('Edit').click();
        await page.locator('#analysisCollectionEditName').fill('Captain');
        await page.keyboard.press('Enter');
        await expect(manage.locator('[data-collection="team-a:8"]')).toContainText('Captain (0 items)');
        await manage.locator('[data-collection="team-a:8"]').getByTitle('Delete').click();
        await expect(manage.locator('.analysis-lineup-row')).toHaveCount(42);
        expect(await page.evaluate(() => Analysis.load('fv_m').allCollections().some(c => c.id === 'team-a:8'))).toBe(false);
        await page.locator('#analysisManageClose').click();
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await add(0);
        await expect(dialog.locator('[data-collection="team-a:9"]')).toBeVisible();
        await expect(dialog.locator('[data-collection="team-a:8"]')).toHaveCount(0);
        await page.locator('#analysisCollectCancel').click();
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        // Deleted in one part of a match, used in another one: it is there
        expect(await page.evaluate(() => {
            const part = (id, edit) => {
                const a = new Analysis({ ...Analysis.futsal(), events: [{ id, typeId: 'goal', time: 1 }] });
                edit(a);
                return a;
            };
            return Analysis.merge([
                { analysis: part('e1', a => { a.removeCollection('team-a:7'); a.removeCollection('team-a:8'); }), offset: 0 },
                { analysis: part('e2', a => a.collect('team-a:7', ['e2'])), offset: 10 }
            ]).collections;
        })).toEqual([{ id: 'team-a:7', name: '', events: ['e2'] }, { id: 'team-a:8', name: '', events: [], hidden: true }]);
        // No teams and no own ones: nothing to pick
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.teams = [];
            a.collections = [];
        }));
        await expect(select.locator('option')).toHaveText(['No collection with items exists yet.']);
        // Parts of a match: the same collections become one
        expect(await page.evaluate(() => {
            const part = (id, own) => {
                const a = new Analysis({ events: [{ id, typeId: 'goal', time: 1 }] });
                a.collect('team-a:7', [id]);
                own.forEach(name => a.collect(a.addCollection(name), [id]));
                return a;
            };
            return Analysis.merge([{ analysis: part('e1', ['Best']), offset: 0 }, { analysis: part('e2', ['Best', 'Other']), offset: 10 }])
                .collections.map(c => [c.name, c.events]);
        })).toEqual([['', ['e1', 'e2']], ['Best', ['e1', 'e2']], ['Other', ['e2']]]);
    });

    test('settings: a new bar or event type does not scroll up; the new row is in view', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 720 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.locator('#analysisOpeners [data-panel-tab="settings"]').click();
        const top = () => page.evaluate(() => document.getElementById('analysisPanel').scrollTop);
        const groups = page.locator('.analysis-setup-group');
        const add = async (button, row, count) => {
            await button.scrollIntoViewIfNeeded();
            const before = await top();
            expect(before).toBeGreaterThan(0);
            await button.click();
            await expect(row).toHaveCount(count);
            await expect(row.last()).toBeInViewport({ ratio: 0.95 }); // a part of a pixel may be missing
            expect(await top()).toBeGreaterThanOrEqual(before);
        };
        await add(page.locator('#analysisAddGroup'), groups, 3);
        const types = groups.last().locator('.analysis-setup-type');
        await add(groups.last().locator('.analysis-add-type'), types, 1);
        await add(groups.last().locator('.analysis-add-type'), types, 2);
        // Close the details of a type: the place stays
        const more = types.first().locator('.analysis-more');
        await more.scrollIntoViewIfNeeded();
        const before = await top();
        await more.click();
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        expect(await top()).toBeGreaterThan(before - 200); // the list is shorter now
    });

    test('the unpinned sidebar does not cover the buttons on the video', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const right = (id) => page.evaluate(i => Math.round(document.getElementById(i).getBoundingClientRect().right), id);
        const left = () => page.evaluate(() => Math.round(document.getElementById('analysisPanel').getBoundingClientRect().left));
        await page.locator('#analysisPanelPin').click();
        // Fullscreen button on the video stays left of the unpinned sidebar; the 6 opener buttons stay on the right rail outside the sidebar
        await expect.poll(async () => (await right('editorStageFullscreen')) <= (await left())).toBe(true);
        const panelRight = () => page.evaluate(() => Math.round(document.getElementById('analysisPanel').getBoundingClientRect().right));
        const openersLeft = () => page.evaluate(() => Math.round(document.getElementById('analysisOpeners').getBoundingClientRect().left));
        await expect.poll(async () => (await openersLeft()) >= (await panelRight())).toBe(true);
        // Hidden: fullscreen button back at the right of the video, opener rail still at the right edge
        await page.locator('#analysisOpeners [data-panel-tab="tag"]').click();
        await expect.poll(async () => (await right('editorStage')) - (await right('editorStageFullscreen'))).toBeLessThan(12);
    });

    test('Info: the toggle Freeze: the video plays on, the drawing still shows', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => {
            const { board, analysis } = window.sportsDashcamApp.editorUI;
            const drawing = board.addDrawing(8);
            board.change(() => board.shapes.push({ tool: 'line', time: 8, color: '#FFFFFF', width: 4, points: [[0.2, 0.2], [0.8, 0.8]] }));
            board.setDrawingDuration(drawing, 2);
            analysis.select({ drawing: 8 });
        });
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        const toggle = page.locator('#analysisFreezeStop');
        const state = () => page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            return { stops: board.effectiveFreezes().length, shown: [8, 9, 11].map(t => board.shown(t, true).length) };
        });
        await expect(toggle).toBeChecked();
        expect(await state()).toEqual({ stops: 1, shown: [1, 0, 0] });
        await toggle.click();
        await expect(toggle).not.toBeChecked();
        expect(await state()).toEqual({ stops: 0, shown: [1, 1, 0] }); // for the duration
        await page.locator('#editorUndo').click();
        await expect(toggle).toBeChecked();
        // Switched off while the video stands still there: it plays on
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.seek(8);
            ui.togglePlay();
        });
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.runner.holdTime === 8);
        await toggle.click();
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.time > 8.1);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.pause());
        await toggle.click();
        await expect(toggle).toBeChecked();
        expect((await state()).stops).toBe(1);
        // "Disable" skips all of it: then the toggle does nothing
        await page.locator('#analysisSelected .analysis-drawing-off').click();
        await expect(toggle).toBeDisabled();
    });

    test('Info: "Move here" moves the selected drawing, not onto another one', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => {
            const { board, analysis } = window.sportsDashcamApp.editorUI;
            [4, 8].forEach(t => board.addDrawing(t));
            board.change(() => board.shapes.push({ tool: 'line', time: 4, color: '#FFFFFF', width: 4, points: [[0.2, 0.2], [0.8, 0.8]] }));
            analysis.select({ drawing: 4 });
        });
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        const button = page.locator('#analysisSelected .analysis-move');
        const go = (time) => page.evaluate((time) => window.sportsDashcamApp.editorUI.seek(time), time);
        const times = () => page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            return [board.drawings.map(f => f.time), board.shapes.map(d => d.time)];
        });
        await expect(page.locator('#analysisSelected .analysis-selected-heading')).toHaveText('Time');
        await go(4);
        await expect(button).toBeDisabled(); // it is there already
        await go(8);
        await expect(button).toBeDisabled(); // another drawing is there
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.moveSelected()); // the key
        expect(await times()).toEqual([[4, 8], [4]]);
        await go(11); // past the other one
        await expect(button).toBeEnabled();
        await expect(button).toContainText('Move here (0:11.00)');
        await button.click();
        expect(await times()).toEqual([[8, 11], [11]]);
        await expect(page.locator('#analysisSelected')).toContainText('1 shape'); // still selected
        await page.locator('#editorUndo').click();
        expect(await times()).toEqual([[4, 8], [4]]);
    });

    test('Info: a selected drawing: duration, off, delete', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.addDrawing(8);
            d.change(() => d.shapes.push({ id: 'x', tool: 'line', time: 8, color: '#FFFFFF', width: 4, points: [[0.2, 0.2], [0.8, 0.8]] }));
        });
        const info = page.locator('#analysisSelected');
        const seconds = page.locator('#analysisDrawingSeconds');
        await expect(page.locator('#analysisLanes .analysis-lane-label')).toHaveText(['Phases', 'Events', 'Drawings', 'Voice']);
        const marker = page.locator('#analysisLanes .analysis-drawings .analysis-drawing');
        await expect(page.locator('#editorMarkers .editor-marker')).toHaveCount(0);
        const drawings = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings.map(f => [f.time, f.duration, Boolean(f.off)]));
        // By its time in the list, or its mark
        await expect(page.locator('#analysisListRows .editor-drawing .editor-drawing-pills .analysis-jump-phase')).toHaveText(['Offense', 'Team A']);
        await page.locator('#analysisListRows .editor-drawing-time').click();
        expect(await time(page)).toBe(8);
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await expect(info).toContainText('Drawing · 1 shape');
        await expect(marker).toHaveClass(/selected/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#analysisInfoEmpty')).toBeVisible();
        await marker.dispatchEvent('click');
        // The default time: "Default", not its seconds; unit "s" inside the field when a value is set
        await expect(info.locator('label[for="analysisDrawingSeconds"]')).toHaveText('Duration');
        await expect(seconds).toHaveValue('');
        await expect(seconds).toHaveAttribute('placeholder', 'Default');
        await expect(info.locator('.analysis-unit-suffix')).toBeHidden();
        // The duration: buttons, or type it. 0.2 to 60 s. Empty: the default again
        await info.locator('[data-step="0.2"]').click();
        await expect(seconds).toHaveValue('2.2');
        await expect(info.locator('.analysis-unit-suffix')).toBeVisible();
        await expect(info.locator('.analysis-unit-suffix')).toHaveText('s');
        await info.locator('[data-step="-0.2"]').click();
        await expect(seconds).toHaveValue('');
        await seconds.fill('99');
        await page.keyboard.press('Enter');
        await expect(seconds).toHaveValue('60');
        await seconds.fill('');
        await page.keyboard.press('Enter');
        await expect.poll(drawings).toEqual([[8, null, false]]);
        // Another default time in the settings: timeline total follows at once (while #editorTime keeps video duration)
        const seekMax = () => page.evaluate(() => Number(document.getElementById('editorSeek').max));
        await expect.poll(seekMax).toBe(42);
        for (const [value, expected] of [['4', 44], ['2', 42]]) {
            await page.locator('#settingsBtn').click();
            await page.locator('#editorSettingsTab').click();
            await page.locator('#editorFreezeSeconds').fill(value);
            await page.locator('#closeSettings').click();
            await expect.poll(seekMax).toBe(expected);
            await expect(seconds).toHaveValue('');
        }
        await seconds.fill('4');
        await page.keyboard.press('Enter');
        expect(await drawings()).toEqual([[8, 4, false]]);
        // Only this one off, and on
        const toggle = info.locator('.analysis-drawing-off');
        await toggle.click();
        await expect(toggle).toContainText('Enable');
        await expect(marker).toHaveClass(/off/);
        expect(await drawings()).toEqual([[8, 4, true]]);
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await expect(page.locator('#analysisListRows .editor-drawing')).toContainText('1 shape · off');
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await toggle.click();
        await expect(toggle).toContainText('Disable');
        // Delete key: first the selected shape, then the drawing
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.selected = d.shapes[0];
        });
        await page.keyboard.press('Delete');
        await expect(info).toContainText('0 shapes');
        await page.keyboard.press('Delete');
        await expect(info).toBeHidden();
        expect(await drawings()).toEqual([]);
        await page.locator('#editorUndo').click();
        expect(await drawings()).toEqual([[8, 4, false]]);
        await marker.dispatchEvent('click');
        await info.locator('.analysis-delete').click();
        expect(await drawings()).toEqual([]);
    });

    test('list: all in one, filters like in Jump to; only the rows scroll', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await withList(page);
        const panel = page.locator('#analysisPanelList');
        const box = page.locator('#analysisListRows');
        const rows = box.locator('.analysis-result');
        const drawings = box.locator('.editor-drawing');
        const chip = (type) => panel.locator(`.analysis-jump-chip[data-type="${type}"]`);
        await expect(page.locator('#analysisPanelList .analysis-jump-tab')).toHaveCount(0); // no tabs: all of it
        await expect(rows).toHaveCount(3);
        await expect(box.locator('.analysis-setup-title')).toHaveCount(0); // flat: no sections
        const count = page.locator('#analysisListCount');
        await expect(count).toHaveText('3 items');
        // Drawings: a new one comes at once; a click goes there
        await seek(page, 21);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.addDrawing(21));
        await expect(drawings).toHaveCount(1);
        await expect(count).toHaveText('4 items');
        await seek(page, 5);
        await expect(drawings).not.toHaveClass(/current/);
        await drawings.locator('.editor-drawing-time').click();
        expect(await time(page)).toBe(21);
        await expect(drawings).toHaveClass(/current/);
        // Events: with the phase they are in
        await expect(rows.filter({ hasText: 'Goal' })).toHaveText([/Goal.*Events.*GoalDefenseTeam A/]);
        // A filter counts here and in the dialog
        await chip('offense').click();
        await expect(rows.filter({ hasText: 'Offense' })).toHaveCount(1);
        await page.locator('#editorJumpTo').click();
        await expect(page.locator('#analysisJumpFilters [data-type="offense"]')).toHaveClass(/active/);
        await page.locator('#analysisJumpTabs [data-tab="all"]').click();
        await page.locator('#analysisJumpFilters [data-kind="phase"] [data-type=""]').click();
        await page.locator('#editorJumpClose').click();
        await expect(rows).toHaveCount(3);
        // Players: picked in Jump to, the List shows the line to drop it
        await expect(panel.locator('.analysis-jump-players')).toHaveCount(0);
        await page.locator('#editorJumpTo').click();
        await page.locator('.analysis-jump-fold').click(); // no filter: they start folded
        await page.locator('#analysisJumpFilters .analysis-jump-players').click();
        await page.locator('#analysisPickerBody [data-player="7"]').click();
        await page.locator('#analysisPickerOk').click();
        await page.locator('#editorJumpClose').click();
        await expect(rows).toHaveCount(0);
        await panel.locator('.analysis-jump-players-clear').click();
        await expect(rows).toHaveCount(3);
        await expect(panel.locator('.analysis-jump-players')).toHaveCount(0);

        // Many events: only the rows scroll
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            for (let i = 0; i < 70; i++) a.addEvent('goal', 'team-a', i * 0.5);
        }));
        const scrolls = (id) => page.evaluate(i => {
            const el = document.getElementById(i);
            return el.scrollHeight > el.clientHeight + 1;
        }, id);
        await expect.poll(() => scrolls('analysisListRows')).toBe(true);
        expect(await scrolls('analysisPanel')).toBe(false);
        await drawings.scrollIntoViewIfNeeded();
        await expect(page.locator('#analysisListFilters')).toBeInViewport({ ratio: 1 });
        // Also on a phone, below the video
        await page.setViewportSize({ width: 390, height: 844 });
        await expect.poll(() => scrolls('analysisListRows')).toBe(true);
    });

    test('list: no player filter in its Basic filter; "Full list" shows it big, and back', async ({ page }) => {
        await withList(page);
        await expect(page.locator('#analysisListFilters [data-kind="player"]')).toHaveCount(0);
        const rows = page.locator('#analysisListRows');
        const count = await rows.locator('.analysis-list-item').count();
        await showMore(page);
        await page.locator('#analysisListFull').click();
        const dialog = page.locator('#analysisFullListDialog');
        await expect(dialog).toHaveClass(/active/);
        await expect(dialog.locator('#analysisListRows .analysis-list-item')).toHaveCount(count);
        await expect(page.locator('#analysisFullListTitle')).toHaveText(`Full filtered list - ${count} items`);
        await expect(page.locator('#analysisFullListCount')).toBeHidden(); // no filter
        // Numbered
        expect(await dialog.locator('.analysis-list-item').last().evaluate(el => getComputedStyle(el, '::before').content)).toBe('counter(item) "."');
        // Many: only the rows scroll, the header stays
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { for (let i = 0; i < 40; i++) a.addEvent('goal', 'team-a', i); }));
        await expect(page.locator('#analysisFullListTitle')).toHaveText(`Full filtered list - ${count + 40} items`);
        const head = await dialog.locator('.dialog-header').boundingBox();
        await dialog.locator('#analysisListRows').evaluate(r => { r.scrollTop = 1e6; });
        await dialog.locator('.dialog').evaluate(d => { d.scrollTop = 1e6; });
        expect(await dialog.locator('#analysisListRows').evaluate(r => r.scrollTop)).toBeGreaterThan(0);
        expect(Math.abs((await dialog.locator(".dialog-header").boundingBox()).y - head.y)).toBeLessThanOrEqual(2); // it may still grow in a little
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.undo());
        // 90% of the screen
        const { width, height } = page.viewportSize();
        const size = async () => { const box = await dialog.locator('.dialog').boundingBox(); return [Math.round(box.width / 10), Math.round(box.height / 10)]; };
        await expect.poll(size).toEqual([Math.round(width * 0.09), Math.round(height * 0.09)]); // after it grew in
        // Its menu: it stays open
        await dialog.locator('.analysis-list-menu').first().click();
        await expect(page.locator('.context-menu')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveClass(/active/);
        // Beside the items: it stays open
        await dialog.locator('#analysisFullListBody').click({ position: { x: 5, y: 5 } });
        await expect(dialog).toHaveClass(/active/);
        // A click on an item: it goes there, and it closes
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(0));
        const last = dialog.locator('.analysis-list-item').last();
        const time = Number(await last.getAttribute('data-time'));
        await last.locator('.analysis-result, .editor-drawing-time').first().click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(time, 0);
        await page.locator('#analysisListFull').click();
        await page.locator('#analysisFullListClose').click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect(page.locator('#analysisPanelList #analysisListRows')).toHaveCount(1);
        // Escape closes it too
        await page.locator('#analysisListFull').click();
        await page.keyboard.press('Escape');
        await expect(dialog).not.toHaveClass(/active/);
        await expect(page.locator('#analysisPanelList #analysisListRows')).toHaveCount(1);
    });

    test('list: the filter "Type:" first, with the kinds in the list', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.analysis.change(a => a.setOnCourt('team-a', 5, ['1', '4']));
            ui.board.addDrawing(15);
        });
        const lines = page.locator('#analysisListFilters .analysis-jump-line-name');
        await expect(lines.first()).toHaveText('Type:');
        const chips = page.locator('#analysisListFilters [data-kind="kind"] .analysis-jump-chip');
        await expect(chips).toHaveText(['All', 'Phases', 'Events', 'Substitutions', 'Drawings']); // no labels, no voice here
        const items = page.locator('#analysisListRows .analysis-list-item');
        await expect(items).toHaveCount(5);
        const chip = (kind) => page.locator(`#analysisListFilters [data-kind-chip="${kind}"]`);
        await chip('drawing').click();
        await expect(items).toHaveCount(1);
        await expect(items.locator('.analysis-drawing-item')).toHaveCount(1);
        await chip('event').click();
        await expect(items).toHaveCount(2);
        await chip('drawing').click(); // off again
        await expect(items).toHaveCount(1);
        await expect(chip('drawing')).not.toHaveClass(/active/);
        // Nothing of a kind any more: its chip stays while picked
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => a.events.filter(e => e.typeId === 'goal').forEach(e => a.removeEvent(e.id))));
        await expect(page.locator('#analysisListRows')).toContainText('None of these yet.');
        await expect(chip('event')).toHaveClass(/active/);
        await chip('').click();
        await expect(items).toHaveCount(4);
        await expect(chip('event')).toHaveCount(0);
    });

    test('Full list: below its title the filters that pick something, not "All"', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { a.addEvent('goal', 'team-a', 3); a.addEvent('foul', 'team-b', 6); }));
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        const filters = page.locator('#analysisFullListCount');
        const openFull = async () => {
            await showMore(page);
            await page.locator('#analysisListFull').click();
            await expect(page.locator('#analysisFullListDialog')).toHaveClass(/active/);
        };
        const closeFull = async () => {
            await page.keyboard.press('Escape');
            await expect(page.locator('#analysisFullListDialog')).not.toHaveClass(/active/);
        };
        await page.locator('#analysisListFilters [data-kind-chip="event"]').click();
        await page.locator('#analysisListFilters .analysis-jump-line[data-kind="team"] .analysis-jump-chip', { hasText: 'Team A' }).click();
        await page.locator('#analysisListFilters .analysis-jump-chip', { hasText: 'Goal' }).first().click();
        await openFull();
        await expect(page.locator('#analysisFullListTitle')).toHaveText('Full filtered list - 1 item');
        await expect(filters).toHaveText('Type: Events · Teams: Team A · Events: Goal');
        await closeFull();
        // Players and a phase too
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const phase = ui.analysis.types.find(t => ui.kindOf(t.id) === 'phase');
            ui.jumpTypes.add(phase.id);
            ui.jumpWho = { players: [ui.analysis.teams[0].id + ':1'], where: 'involved', match: 'one' };
            ui.jumpChanged();
        });
        await openFull();
        await expect(filters).toContainText('Phases: ');
        await expect(filters).toContainText('Players: ');
        await closeFull();
        // The Extended Filter: just its name
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.setListFilterMode('extended'));
        await openFull();
        await expect(filters).toHaveText('Extended Filter');
    });

    test('All items: the big window shows the List without its filters; closed, the filters are back', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.addEvent('goal', 'team-a', 3);
            a.addEvent('foul', 'team-b', 6);
            a.setOnCourt('team-a', 9, ['1', '2']);
        }));
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        const rows = page.locator('#analysisListRows .analysis-list-item');
        const all = await rows.count();
        await page.locator('#analysisListFilters [data-kind-chip="event"]').click();
        await page.locator('#analysisListFilters .analysis-jump-chip', { hasText: 'Goal' }).first().click();
        await expect(rows).toHaveCount(1);
        await showMore(page);
        await page.locator('#analysisListAll').click();
        const dialog = page.locator('#analysisFullListDialog');
        await expect(dialog).toHaveClass(/active/);
        await expect(page.locator('#analysisFullListTitle')).toHaveText(`All items - ${all} items`);
        await expect(page.locator('#analysisFullListCount')).toBeHidden();
        await expect(rows).toHaveCount(all);
        await page.keyboard.press('Escape');
        await expect(dialog).not.toHaveClass(/active/);
        await expect(rows).toHaveCount(1);
        // A click on an item: it goes there, the window closes, the filters are back
        await page.locator('#analysisListAll').click();
        await page.locator('#analysisFullListBody .analysis-result').last().click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect(rows).toHaveCount(1);
    });

    test('a collection name: OK only when not empty and not taken (a warning then); Manage above the dropdown in landscape', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.collect(a.addCollection('Best'), [a.addEvent('goal', 'team-a', 3).id]);
            a.addCollection('Other');
        }));
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        // Landscape: Manage above the dropdown
        const manageBtn = await page.locator('#analysisCollectionManage').boundingBox();
        const select = await page.locator('#analysisCollectionSelect').boundingBox();
        expect(manageBtn.y + manageBtn.height).toBeLessThanOrEqual(select.y);
        // New: empty, a name that exists (any case), a new one
        await page.locator('#analysisCollectionManage').click();
        await page.locator('#analysisManageNew').click();
        const ok = page.locator('#modalOk');
        const warning = page.locator('#modalWarning');
        await expect(ok).toBeDisabled();
        await expect(warning).toBeHidden();
        await page.locator('#modalInput').fill(' best ');
        await expect(warning).toHaveText('A collection with this name exists already.');
        await expect(ok).toBeDisabled();
        await page.keyboard.press('Enter'); // nothing
        await expect(page.locator('#modalDialog')).toHaveClass(/active/);
        await page.locator('#modalInput').fill('Third');
        await expect(warning).toBeHidden();
        await expect(ok).toBeEnabled();
        await page.keyboard.press('Enter');
        await expect(page.locator('#analysisManageRows')).toContainText('Third');
        // Edit: its own name is fine, another's is not
        await page.locator('#analysisManageRows .analysis-lineup-row', { hasText: 'Third' }).getByTitle('Edit').click();
        const save = page.locator('#analysisCollectionEditSave');
        const editWarning = page.locator('#analysisCollectionEditWarning');
        await expect(save).toBeEnabled();
        await expect(editWarning).toBeHidden();
        await page.locator('#analysisCollectionEditName').fill('OTHER');
        await expect(editWarning).toHaveText('A collection with this name exists already.');
        await expect(save).toBeDisabled();
        await page.locator('#analysisCollectionEditName').fill('');
        await expect(save).toBeDisabled();
        await expect(editWarning).toBeHidden();
        await page.locator('#analysisCollectionEditName').fill('Fourth');
        await save.click();
        await expect(page.locator('#analysisManageRows')).toContainText('Fourth');
        // Other questions: OK as always, also when empty
        await page.locator('#analysisManageDone').click();
        const plain = await page.evaluate(async () => {
            const asked = Modal.prompt('', { title: 'Free' });
            const disabled = document.getElementById('modalOk').disabled;
            document.getElementById('modalOk').click();
            return [disabled, await asked];
        });
        expect(plain).toEqual([false, '']);
    });

    test('portrait: Manage right of the dropdown (not above)', async ({ page }) => {
        await page.setViewportSize({ width: 400, height: 860 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => a.collect(a.addCollection('Best'), [a.addEvent('goal', 'team-a', 3).id])));
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        const manageBtn = await page.locator('#analysisCollectionManage').boundingBox();
        const select = await page.locator('#analysisCollectionSelect').boundingBox();
        expect(manageBtn.x).toBeGreaterThan(select.x + select.width - 1);
    });

    test('"Play scene" left of "Play Collection": greyed out without a selected item; plays it, pauses at its end', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.collect(a.addCollection('Best'), [a.addEvent('goal', 'team-a', 3).id, a.addEvent('goal', 'team-a', 20).id]);
        }));
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        const scene = page.locator('#analysisCollectionPlayScene');
        const box = async (el) => el.boundingBox();
        expect((await box(scene)).x).toBeLessThan((await box(page.locator('#analysisCollectionPlay'))).x);
        await expect(scene).toBeDisabled();
        await page.locator('#analysisCollectionsList .analysis-result').first().click();
        await expect(scene).toBeEnabled();
        const ui = 'window.sportsDashcamApp.editorUI';
        const to = await page.evaluate(`${ui}.analysis.collectionScene().to`);
        await page.evaluate(`${ui}.seek(30)`); // elsewhere: it goes back to the scene
        await scene.click();
        await expect.poll(() => page.evaluate(`${ui}.runner.active`)).toBe(true);
        expect(await page.evaluate(`${ui}.player.time`)).toBeLessThan(to);
        // At its end: paused
        await expect.poll(() => page.evaluate(`${ui}.runner.active`), { timeout: 15000 }).toBe(false);
        expect(await page.evaluate(`${ui}.player.time`)).toBeCloseTo(to, 0);
        // Nothing selected: grey again
        await page.keyboard.press('Escape');
        await expect(scene).toBeDisabled();
    });

    test('a collection with overlapping items: it plays on, nothing twice; the export has each part once', { tag: '@records' }, async ({ page }) => {
        await addWebmVideo(page, { ms: 9000 });
        await openStudio(page, 'fv_w');
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.duration > 8);
        // Scenes 1–3 s before and after: 2 (1–3), 3 (2–4), 2.5 (1.5–3.5) overlap; 7 (6–8) does not
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            Object.assign(window.sportsDashcamApp.settings, { analysisMomentPre: 1, analysisMomentPost: 1 });
            ui.change(a => {
                const ids = [7, 3, 2, 2.5].map(t => a.addEvent('goal', 'team-a', t).id); // not in time order
                a.collect(a.addCollection('Best'), ids);
            });
            // Every place the player is sent to, and the times while it plays
            const editor = window.sportsDashcamApp.editorUI;
            window.seeks = [];
            const seek = editor.seek.bind(editor);
            editor.seek = (t, ...rest) => { window.seeks.push(Number(t.toFixed(2))); return seek(t, ...rest); };
            window.times = [];
            setInterval(() => window.times.push(editor.player.time), 40);
        });
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await page.locator('#analysisCollectionPlay').click();
        await expect(page.locator('#analysisPlaylistBadge')).toContainText('1/2');
        await expect(page.locator('.toast')).toContainText('All scenes played', { timeout: 20000 });
        const played = await page.evaluate(() => ({ seeks: window.seeks, times: window.times }));
        // Two places: the start of the joined part, and the one after it
        expect(played.seeks).toEqual([1, 6]);
        // Inside the joined part (1–4 s) the time never goes back
        const inside = played.times.filter(t => t >= 1 && t <= 4.1);
        expect(inside.every((t, i) => i === 0 || t >= inside[i - 1] - 0.01)).toBe(true);
        // To its end (4 s), not only to the end of 2.5 (3.5 s). The times are only samples.
        expect(Math.max(...inside)).toBeGreaterThan(3.7);
        // The export: the joined part once, for one file and for one file per scene
        await page.locator('#analysisCollectionExport').click();
        await expect(page.locator('#analysisResultsSummary')).toContainText('4 events · 2 scenes');
        await expect(page.locator('#analysisResultsSummary')).toContainText('0:05.00 in all');
        const jobs = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const parts = (list) => list.map(j => j.ranges.map(r => [r.from, r.to]));
            const all = parts(ui.jobs());
            ui.exportOptions.for = 'scenes';
            const each = parts(ui.jobs());
            ui.exportOptions.for = 'all';
            return { all, each };
        });
        expect(jobs.all).toEqual([[[1, 4], [6, 8]]]);
        expect(jobs.each).toEqual([[[1, 4]], [[6, 8]]]);
    });

    test('"Play Collection" is "Pause Collection" while it plays; paused, it plays on from there', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.collect(a.addCollection('Best'), [a.addEvent('goal', 'team-a', 3).id, a.addEvent('goal', 'team-a', 20).id]);
        }));
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        const button = page.locator('#analysisCollectionPlay');
        await expect(button).toHaveText(/Play Collection/);
        await button.click();
        await expect(button).toHaveText(/Pause Collection/);
        await expect(button.locator('.material-icons')).toHaveText('pause');
        await page.waitForTimeout(300);
        await button.click();
        await expect(button).toHaveText(/Play Collection/);
        const ui = 'window.sportsDashcamApp.editorUI';
        expect(await page.evaluate(`${ui}.runner.active`)).toBe(false);
        const at = await page.evaluate(`${ui}.player.time`);
        // On from there, still the collection (its badge)
        await button.click();
        await expect(button).toHaveText(/Pause Collection/);
        expect(await page.evaluate(`${ui}.player.time`)).toBeGreaterThanOrEqual(at - 0.05);
        await expect(page.locator('#analysisPlaylistBadge')).toBeVisible();
        // The player's own pause: Play Collection again
        await page.locator('#editorPlay').click();
        await expect(button).toHaveText(/Play Collection/);
    });

    test('collections in portrait: Manage beside the dropdown, room for 3 items; count, Jump to current position, Full collection', async ({ page }) => {
        await page.setViewportSize({ width: 400, height: 860 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            const ids = [3, 9, 15, 21, 27].map(t => a.addEvent('goal', 'team-a', t).id);
            a.collect(a.addCollection('Best'), ids);
            a.collect(a.addCollection('One'), ids.slice(0, 1));
        }));
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        // Both read at the same moment: the panel can still move after the click
        await expect.poll(() => page.evaluate(() => {
            const [select, manage] = ['analysisCollectionSelect', 'analysisCollectionManage'].map(id => document.getElementById(id).getBoundingClientRect());
            const sameLine = select.width > 0 && Math.abs(select.y + select.height / 2 - (manage.y + manage.height / 2)) <= 2;
            return sameLine && manage.x > select.right - 1;
        })).toBe(true);
        await expect(page.locator('#analysisCollectionCount')).toHaveText('5 items');
        const list = page.locator('#analysisCollectionsList');
        const height = () => list.evaluate(r => r.clientHeight);
        await expect.poll(height).toBeGreaterThan(150);
        const three = await height();
        expect(await list.evaluate(r => r.scrollHeight > r.clientHeight)).toBe(true);
        // Jump to current position: the item at the video's time at the top
        await list.evaluate(r => { r.scrollTop = r.scrollHeight; });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(9));
        await page.locator('#analysisCollectionToCurrent').click();
        await expect.poll(() => list.evaluate(r => {
            const first = [...r.children].find(c => c.getBoundingClientRect().bottom > r.getBoundingClientRect().top + 1);
            return Number(first.dataset.time);
        })).toBe(9);
        // Full collection: its title, all of them; a click on one goes there and brings them back
        await page.locator('#analysisCollectionFull').click();
        const dialog = page.locator('#analysisFullListDialog');
        await expect(dialog).toHaveClass(/active/);
        await expect(page.locator('#analysisFullListTitle')).toHaveText('Full collection - Best');
        await expect(page.locator('#analysisFullListCount')).toHaveText('5 items');
        await expect(dialog.locator('#analysisCollectionsList .analysis-list-item')).toHaveCount(5);
        await dialog.locator('.analysis-result').first().click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect(page.locator('#analysisPanelCollections #analysisCollectionsList')).toHaveCount(1);
        // Only 1 item: still the room of 3
        await page.locator('#analysisCollectionSelect').selectOption({ label: 'One · 1' });
        await expect(page.locator('#analysisCollectionCount')).toHaveText('1 item');
        await expect.poll(height).toBe(three); // set in the next frame, after the Full collection closed
        await page.locator('#analysisCollectionFull').click();
        await expect(page.locator('#analysisFullListTitle')).toHaveText('Full collection - One');
        await expect(page.locator('#analysisFullListCount')).toHaveText('1 item');
        await page.keyboard.press('Escape');
        await expect(dialog).not.toHaveClass(/active/);
    });

    test('list in portrait: room for 3 items, it scrolls; the Full list shows all', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { a.addEvent('foul', 'team-a', 25); a.addEvent('goal', 'team-a', 30); }));
        await page.setViewportSize({ width: 400, height: 860 });
        const rows = page.locator('#analysisListRows');
        const items = rows.locator('.analysis-list-item');
        await expect(items).toHaveCount(5);
        // The 3rd ends at its bottom, the 4th is below
        const fits = () => rows.evaluate(r => {
            const box = r.getBoundingClientRect();
            const [, , third, fourth] = r.children;
            return [third.getBoundingClientRect().bottom <= box.bottom + 1, fourth.getBoundingClientRect().top >= box.bottom - 8, r.scrollHeight > r.clientHeight];
        });
        await expect.poll(fits).toEqual([true, true, true]);
        // The same size, wherever the video stands (a drawing's row changes there)
        const cap = await rows.evaluate(r => r.style.maxHeight);
        await page.evaluate(() => { const ui = window.sportsDashcamApp.editorUI; ui.board.addDrawing(1); ui.seek(1); });
        await expect(rows.locator('.analysis-drawing-item')).toHaveCount(1);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(12));
        await page.waitForTimeout(200);
        expect(await rows.evaluate(r => r.style.maxHeight)).toBe(cap);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.removeDrawing(window.sportsDashcamApp.editorUI.board.drawings[0]));
        // The Full list: all of them, no cap
        await showMore(page);
        await page.locator('#analysisListFull').click();
        await expect.poll(() => rows.evaluate(r => r.style.maxHeight)).toBe('');
        await page.locator('#analysisFullListClose').click();
        await expect.poll(fits).toEqual([true, true, true]);
        // Another tab and back (the list is not drawn again): still 3, also on a tablet
        await page.setViewportSize({ width: 800, height: 1280 });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('tag', true));
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('list', true));
        await expect.poll(fits).toEqual([true, true, true]);
        // Basic filter folded: the docked sidebar is smaller, still on the openers
        await page.setViewportSize({ width: 400, height: 860 });
        const panelBox = () => page.locator('#analysisPanel').boundingBox();
        const open = await panelBox();
        await page.locator('#analysisFilterFold').click();
        await expect(page.locator('#analysisListFilters')).toBeHidden();
        await expect.poll(async () => (await panelBox()).height).toBeLessThan(open.height - 40);
        const folded = await panelBox();
        const bar = await page.locator('#analysisOpeners').boundingBox();
        expect(Math.abs(folded.y + folded.height - bar.y)).toBeLessThanOrEqual(1);
        await page.locator('#analysisFilterFold').click();
        // Wide again: no cap
        await page.setViewportSize({ width: 1400, height: 900 });
        await expect.poll(() => rows.evaluate(r => r.style.maxHeight)).toBe('');
    });

    test('a click on an item: the marker of the progress bar moves at once, not after the picture', { tag: '@records' }, async ({ page }) => {
        await addWebmVideo(page);
        await openStudio(page, 'fv_w');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => a.addEvent('goal', 'team-a', 1.5)));
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        // Right in the click: the bar and the playhead of the bars are there already
        const now = await page.evaluate(() => {
            document.querySelector('#analysisListRows .analysis-result').click();
            const ui = window.sportsDashcamApp.editorUI;
            return [Number(ui.seekBar.value), ui.video.seeking];
        });
        expect(now[0]).toBeCloseTo(1.5, 1);
        // The same for an item in the bars: an event, a drawing
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.board.addDrawing(2); window.sportsDashcamApp.editorUI.seek(0); });
        await expect.poll(() => page.evaluate(() => Number(window.sportsDashcamApp.editorUI.seekBar.value))).toBe(0);
        for (const [selector, time] of [['#analysisLanesScroll .analysis-moment', 1.5], ['#analysisLanesScroll .analysis-drawing', 2]]) {
            const value = await page.evaluate((sel) => {
                document.querySelector(sel).click();
                return Number(window.sportsDashcamApp.editorUI.seekBar.value);
            }, selector);
            expect(value, selector).toBeCloseTo(time, 1);
        }
    });

    test('list: Rename gives an entry its own name; kept; empty: the name of its type', async ({ page }) => {
        await withList(page);
        const row = page.locator('#analysisListRows .analysis-list-item').nth(1);
        const rename = async (name) => {
            await row.locator('.analysis-list-menu').click();
            await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
            await page.locator('#modalInput').fill(name);
            await page.keyboard.press('Enter');
        };
        await rename('  High press ');
        await expect(row.locator('.analysis-list-title')).toHaveText('High press');
        await expect(row.locator('.analysis-list-pills .analysis-jump-phase')).toHaveText(['Defense', 'Team A']);
        await expect(page.locator('#analysisLanes .analysis-phase').nth(1)).toHaveText('High press');
        // Saved
        expect(await page.evaluate(() => Analysis.load('fv_m').events[1].name)).toBe('High press');
        // Cancel: nothing
        await row.locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await page.keyboard.press('Escape');
        await expect(row).toContainText('High press');
        await rename('');
        await expect(row.locator('.analysis-list-title')).toHaveText('Defense');
        await expect(row.locator('.analysis-list-pills .analysis-jump-phase')).toHaveText(['Defense', 'Team A']);
        await rename('Defense');
        expect(await page.evaluate(() => 'name' in Analysis.load('fv_m').events[1])).toBe(false);
    });

    test('list: Adjust a phase: begin and end in a dialog with its picture; one undo', async ({ page }) => {
        await withList(page);
        const dialog = page.locator('#analysisAdjustDialog');
        const open = async (n) => {
            await page.locator('#analysisListRows .analysis-list-menu').nth(n).click();
            await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
            await expect(dialog).toHaveClass(/active/);
        };
        const step = (side, name) => dialog.locator(`[data-side="${side}"] [data-step="${name}"]`).click();
        const value = (side) => dialog.locator(`[data-side="${side}"] output`);
        await seek(page, 33);
        await open(0);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Offense · Team A');
        await expect(value('end')).toHaveText('0:10.00');
        await expect.poll(() => page.evaluate(() => document.getElementById('analysisAdjustPicture').width)).toBe(160);
        // The end: 1 s later, 1 frame (1 s here) later. The picture follows.
        await step('end', '1');
        await step('end', '1f');
        await expect(value('end')).toHaveText('0:12.00');
        expect(await time(page)).toBe(12);
        // Reset: back to where it was
        const reset = (side) => dialog.locator(`[data-side="${side}"] [data-reset]`);
        await expect(reset('begin')).toBeDisabled();
        await reset('end').click();
        await expect(value('end')).toHaveText('0:10.00');
        await expect(reset('end')).toBeDisabled();
        expect(await time(page)).toBe(10);
        await step('begin', '-1'); // not before the video
        await expect(value('begin')).toHaveText('0:00.00');
        // The handle; not before the begin
        await page.locator('#analysisAdjustBegin').fill('3');
        await expect(value('begin')).toHaveText('0:03.00');
        await page.locator('#analysisAdjustEnd').fill('1');
        await expect(value('end')).toHaveText('0:03.05');
        await page.locator('#analysisAdjustEnd').fill('6');
        // A click on a handle shows its picture; the handles stay
        for (const [id, at] of [['Begin', 3], ['End', 6], ['Begin', 3]]) {
            const spot = await page.locator(`#analysisAdjust${id}`).evaluate(el => {
                const box = el.getBoundingClientRect();
                return { x: box.left + 10 + (box.width - 20) * (el.value - el.min) / (el.max - el.min), y: box.top + box.height / 2 };
            });
            await page.mouse.click(spot.x, spot.y);
            await expect.poll(() => time(page)).toBe(at);
        }
        // Firefox moves the handle a bit on a click: not counted. A real drag counts.
        const press = (moveTo) => page.locator('#analysisAdjustEnd').evaluate((el, x) => {
            const send = (type, clientX) => el.dispatchEvent(new PointerEvent(type, { clientX }));
            send('pointerdown', 100);
            send('pointermove', x);
            el.value = 7;
            el.dispatchEvent(new Event('input'));
            send('pointerup', x);
            el.dispatchEvent(new Event('change'));
        }, moveTo);
        await press(101);
        await expect(value('begin')).toHaveText('0:03.00');
        await expect(value('end')).toHaveText('0:06.00');
        await press(120);
        await expect(value('end')).toHaveText('0:07.00');
        await page.locator('#analysisAdjustEnd').fill('6');
        await page.locator('#analysisAdjustSave').click();
        await expect(dialog).not.toHaveClass(/active/);
        // The next phase begins at the new end
        expect((await scenes(page)).slice(0, 2)).toEqual([[3, 6], [6, 40]]);
        await page.keyboard.press('Control+z');
        expect((await scenes(page)).slice(0, 2)).toEqual([[0, 10], [10, 40]]);

        // The last phase: an end before the end of the video ends it there
        await open(1);
        await page.locator('#analysisAdjustEnd').fill('30');
        await page.locator('#analysisAdjustSave').click();
        expect((await scenes(page))[1]).toEqual([10, 30]);
        // Back to the end of the video; the one before limits its begin
        await open(1);
        await page.locator('#analysisAdjustBegin').fill('5');
        await page.locator('#analysisAdjustSave').click();
        expect((await scenes(page)).slice(0, 2)).toEqual([[0, 5], [5, 30]]);

        // Cancel, ×, Escape and a click beside it: nothing changes, the time is back
        await seek(page, 33);
        for (const close of [
            () => page.locator('#analysisAdjustCancel').click(),
            () => page.locator('#analysisAdjustClose').click(),
            () => page.keyboard.press('Escape'),
            () => dialog.click({ position: { x: 5, y: 5 } })
        ]) {
            await open(0);
            await step('end', '1');
            await close();
            await expect(dialog).not.toHaveClass(/active/);
            expect(await time(page)).toBe(33);
        }
        // Save without a change: no step for Undo
        const steps = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.undoStack.length);
        const count = await steps();
        await open(0);
        await page.locator('#analysisAdjustSave').click();
        expect(await steps()).toBe(count);
        expect((await scenes(page)).slice(0, 2)).toEqual([[0, 5], [5, 30]]);
    });

    test('list: Adjust an event: the scene around it, and its time', async ({ page }) => {
        await withList(page);
        const open = async () => {
            await page.locator('#analysisListRows .analysis-list-menu').nth(2).click();
            await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        };
        await open();
        await expect(page.locator('#analysisAdjustHint')).toHaveText('Drag Begin, Time or End independently.');
        await expect(page.locator('.analysis-adjust-rows .analysis-adjust-name')).toHaveText(['Begin', 'Time', 'End']);
        await expect(page.locator('#analysisAdjustEventRow')).toBeHidden();
        await page.locator('#analysisAdjustBegin').fill('18');
        await page.locator('#analysisAdjustEnd').fill('21');
        await page.locator('#analysisAdjustSave').click();
        expect((await scenes(page))[2]).toEqual([18, 20, 21]);
        // Kept after a reload
        const saved = await page.evaluate(() => Analysis.load('fv_m').events.find(e => e.typeId === 'goal'));
        expect([saved.pre, saved.post]).toEqual([2, 1]);
        // Begin cannot go past Time, End cannot go before Time, Time stays between Begin and End
        await open();
        await page.locator('#analysisAdjustBegin').fill('23');
        const value = (side) => page.locator(`#analysisAdjustDialog [data-side="${side}"] output`);
        const reset = (side) => page.locator(`#analysisAdjustDialog [data-side="${side}"] [data-reset]`);
        await expect(value('begin')).toHaveText('0:20.00');
        await page.locator('#analysisAdjustEnd').fill('19');
        await expect(value('end')).toHaveText('0:20.00');
        // Reset restores each side independently
        await reset('begin').click();
        await reset('end').click();
        await expect(value('begin')).toHaveText('0:18.00');
        await expect(value('end')).toHaveText('0:21.00');
        // Moving Time only changes Time (clamped to [Begin, End]); Begin and End do not move
        await page.locator('#analysisAdjustMark').fill('24');
        await expect(value('mark')).toHaveText('0:21.00');
        await expect(value('begin')).toHaveText('0:18.00');
        await expect(value('end')).toHaveText('0:21.00');
        await reset('mark').click();
        await expect(value('mark')).toHaveText('0:20.00');
        await page.locator('#analysisAdjustMark').fill('19');
        await page.locator('#analysisAdjustSave').click();
        expect((await scenes(page))[2]).toEqual([18, 19, 21]);
        await page.keyboard.press('Control+z');
        expect((await scenes(page))[2]).toEqual([18, 20, 21]);
    });

    test('Adjust: the time of a change of players, and of the end of a phase', async ({ page }) => {
        await withList(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => {
            a.setOnCourt('team-a', 5, ['1', '2']);
            a.setOnCourt('team-a', 15, ['1', '3']);
            a.setOnCourt('team-a', 25, ['4', '3']);
            a.endPhase(a.groups.find(g => g.kind === 'phase').id, 30);
        }));
        const changes = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.lineups.map(l => [l.time, l.players.join()]));
        const mark = page.locator('#analysisAdjustMark');
        const value = page.locator('#analysisAdjustDialog [data-side="mark"] output');
        const save = page.locator('#analysisAdjustSave');
        await page.locator('#analysisListRows .analysis-list-item', { hasText: 'Substitution' }).nth(1).locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Substitution · Team A');
        await expect(page.locator('#analysisAdjustBegin')).toBeHidden();
        await expect(page.locator('#analysisAdjustLength')).toBeHidden();
        await mark.fill('18');
        await save.click();
        expect(await changes()).toEqual([[5, '1,2'], [18, '1,3'], [25, '4,3']]);
        // From the Info tab: still selected. Not past the next one
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        const adjust = page.locator('#analysisSelected .analysis-adjust-btn');
        await adjust.click();
        for (let i = 0; i < 8; i++) await page.locator('#analysisAdjustDialog [data-side="mark"] [data-step="1"]').click();
        await expect(value).toHaveText('0:24.95');
        await page.locator('#analysisAdjustCancel').click();
        expect((await changes())[1]).toEqual([18, '1,3']);
        // The end of a phase
        await page.locator('.analysis-end').click();
        await adjust.click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: End of Phases');
        await mark.fill('33');
        await save.click();
        expect((await scenes(page))[1]).toEqual([10, 33]);
    });

    test('the panel: drag its left line for its width; kept; double-click: normal', async ({ page }) => {
        await page.setViewportSize({ width: 1400, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const handle = page.locator('#analysisPanelResizer');
        const width = async () => Math.round((await page.locator('#analysisPanel').boundingBox()).width);
        const saved = () => page.evaluate(() => localStorage.getItem('sportsDashcam_analysisPanelWidth'));
        const normal = await width();
        const drag = async (toX) => {
            const h = await handle.boundingBox();
            await page.mouse.move(h.x + h.width / 2, h.y + 40); // not pressed yet: nothing
            await page.mouse.down();
            await page.mouse.move(toX, h.y + 40);
            await page.mouse.up();
        };
        const h = await handle.boundingBox();
        await drag(h.x + h.width / 2 - 100);
        expect(await width()).toBeGreaterThan(normal + 80);
        // Not wider than the video side allows (panel + rail), not narrower than 240 px
        const main = await page.locator('#editorMain').boundingBox();
        const panelRight = (await page.locator('#analysisPanel').boundingBox()).x + await width();
        await drag(main.x + 5);
        expect(Number(await saved())).toBe(Math.round(panelRight - main.x - 400));
        await drag(main.x + main.width - 5);
        expect(await saved()).toBe('240');
        // A cancel ends the drag
        await handle.dispatchEvent('pointercancel');
        await expect(handle).not.toHaveClass(/dragging/);
        // Kept for next time; double-click: back to normal
        const kept = await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_analysisPanelWidth', '500');
            window.sportsDashcamApp.editorUI.analysis.watchPanelWidth();
            return document.getElementById('editorMain').style.getPropertyValue('--panel-width');
        });
        expect(kept).toBe('500px');
        await handle.dblclick({ position: { x: 6, y: 40 } }); // not on the hide button
        expect(await saved()).toBeNull();
        expect(await width()).toBe(normal);
    });

    test('keys dialog: Edit keys, change any key; twice: a message; titles follow', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.keyboard.press('?');
        const box = page.locator('#analysisHelpContent');
        const row = (text) => box.locator('tr', { hasText: text }).first();
        await expect(row('Play / pause').locator('kbd')).toHaveText('Space');
        await expect(row('0.1× faster').locator('kbd')).toHaveText('Shift + +');
        await expect(box.locator('h3')).toHaveText(['Playing', 'Phases', 'Selected event', 'Events and scenes', 'General']);
        // Each Studio key is in a group
        const texts = await box.locator('td:last-child').allTextContents();
        expect((await page.evaluate(() => AnalysisUI.COMMANDS.map(c => c[2]))).filter(text => !texts.includes(text))).toEqual([]);
        // It fits in 1000 px height
        await page.setViewportSize({ width: 1280, height: 1000 });
        expect(await box.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0);
        // Edit keys: the settings, at the keys of the Studio
        await box.locator('.analysis-edit-keys').click();
        await expect(page.locator('#analysisHelpDialog')).not.toHaveClass(/active/);
        await expect(page.locator('#studioKeys')).toBeVisible();
        const field = (text) => page.locator('[data-hotkey-content="studio"] .key-row', { hasText: text }).locator('button').last();
        const error = page.locator('#keyDialogError');
        const change = async (text, key) => {
            await field(text).click();
            if (key) await page.keyboard.press(key);
            await page.locator(key ? '#keyDialogApply' : '#keyDialogNone').click();
        };
        // Zoom out on K; Note: no key; Play on Space again after a change
        await change('Zoom the bars out', 'k');
        await expect(page.locator('#analysisZoomOut')).toHaveAttribute('title', 'Bars: zoom out (K)');
        await change('Note on the selected event');
        await change('Play / pause', 'b');
        await change('Play / pause', ' ');
        await expect(field('Play / pause')).toHaveText('Space');
        // An event key: this video, can be undone; a phase end
        await change('Goal (', 'h');
        await change('End the Phases phase', 'u');
        // Used twice: the dialog tells it, the old key stays
        await field('Foul (').click();
        await page.keyboard.press('k');
        await expect(error).toHaveText('The key K is used twice: Studio: Zoom the bars out. Also Ctrl + mouse wheel. and Foul.');
        await page.keyboard.press('Shift+Equal'); // faster, also as an event key
        await expect(error).toHaveText('The key Shift + + is used twice: Studio: Speed 0.1× faster (up to 3×) and Foul.');
        await page.keyboard.press('Escape');
        await expect(field('Foul (')).toHaveText('—');
        // Ctrl with plus or minus can be picked too, other keys with Ctrl not
        await field('Zoom the bars out').click();
        await page.keyboard.press('Control+b');
        await expect(error).toHaveText('This key cannot be used here.');
        await page.keyboard.press('Control++');
        await expect(page.locator('#keyDialogKey')).toHaveText('Ctrl + +');
        await expect(error).toContainText('is used twice');
        await page.keyboard.press('Escape');
        // Another command gets Shift + -, once slower is on V
        await change('0.1× slower', 'o');
        await change('Substitution', 'Shift+Minus');
        await expect(field('Substitution')).toHaveText('Shift + -');
        await page.locator('#closeSettings').click();
        await page.keyboard.press('?');
        await expect(row('Note on the selected event').locator('kbd')).toHaveText('—');
        await page.keyboard.press('Escape');
        // The new keys work, the old ones not
        const zoom = page.locator('#analysisZoomValue');
        await page.keyboard.press('Control++');
        await expect(zoom).toHaveText('2×');
        await page.keyboard.press('Control+-');
        await expect(zoom).toHaveText('2×');
        await page.keyboard.press('k');
        await expect(zoom).toHaveText('1×');
        await seek(page, 4);
        await page.keyboard.press('h');
        await page.keyboard.press('Escape');
        expect(await events(page)).toEqual(['goal/team-a@4']);
        // No key: the title has none
        await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_analysisKeys', JSON.stringify({ zoomOut: null }));
            AnalysisUI.showKeys();
            localStorage.removeItem('sportsDashcam_analysisKeys');
        });
        await expect(page.locator('#analysisZoomOut')).toHaveAttribute('title', 'Bars: zoom out');
    });

    test('touch: buttons for everything', async ({ page }) => {
        test.setTimeout(60000);
        await page.setViewportSize({ width: 1500, height: 900 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');

        // Jump and speed buttons
        await page.locator('[data-jump="5"]').click();
        await page.locator('[data-jump="5"]').click();
        await page.locator('[data-jump="-1"]').click();
        expect(await time(page)).toBe(9);
        await page.locator('[data-jump="-5"]').click();
        await page.locator('[data-jump="-5"]').click();
        expect(await time(page)).toBe(0);
        await page.locator('#analysisRateMore').click();
        const speed = page.locator('.context-menu-speed');
        for (let i = 0; i < 25; i++) await speed.locator('button', { hasText: '+' }).click();
        await expect(speed.locator('.context-menu-speed-value')).toHaveText('3.0×');
        for (let i = 0; i < 26; i++) await speed.locator('button', { hasText: '−' }).click();
        await expect(speed.locator('.context-menu-speed-value')).toHaveText('0.5×');
        await page.keyboard.press('Escape');

        // Starting players by tapping via Substitution
        await expect(page.locator('#analysisCourt .analysis-lineup-btn')).toHaveCount(0);
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await expect(page.locator('#analysisPickerTeams .active')).toHaveText('Team A');
        await page.locator('#analysisPickerTeams [data-team="team-a"]').click();
        for (const n of ['1', '2', '3']) await page.locator(`#analysisPickerBody [data-player="${n}"]`).click();
        await page.locator('#analysisPickerBody [data-player="3"]').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText('Out: None In:12');
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2']);

        // Type buttons (for Team A), End
        await page.locator('#analysisButtons [data-type="offense"]').click();
        await expect(page.locator('#analysisButtons [data-type="offense"]')).toHaveClass(/active/);
        await seek(page, 6);
        await page.locator('#analysisButtons [data-type="foul"]').click(); // asks who
        await page.locator('#analysisPickerBody [data-player="4"]').click();
        await page.locator('#analysisPickerTeams [data-team="team-b"]').click();
        await page.locator('#analysisPickerBody [data-player="2"]').click();
        await page.locator('#analysisPickerOk').click();
        await seek(page, 10);
        await page.locator('#analysisButtons [data-end-group="phases"]').click();
        await expect(page.locator('#analysisButtons [data-end-group="phases"]')).toBeDisabled();
        expect(await events(page)).toEqual(['offense/team-a@0', 'foul/team-a@6[team-a:4,team-b:2]', 'end@10']);

        // Hold a button: for the other team. The time is when the finger went down.
        const hold = async (selector, ms) => {
            const button = await page.locator(selector).elementHandle(); // the same one, even when drawn again
            await button.dispatchEvent('pointerdown');
            await page.waitForTimeout(ms);
            await button.dispatchEvent('pointerup');
            await button.dispatchEvent('click');
        };
        await hold('#analysisButtons [data-type="kick-in"]', 700);
        expect((await events(page)).filter(e => e.startsWith('kick-in'))).toEqual(['kick-in/team-b@10']);
        // A tap on the phase that goes on: nothing new
        await seek(page, 3);
        await page.locator('#analysisButtons [data-type="offense"]').click();
        await toast(page, 'Already Offense');
        await page.locator('#analysisButtons [data-type="kick-in"]').dispatchEvent('contextmenu');
        await page.keyboard.press('Control+z');
        expect((await events(page)).filter(e => e.startsWith('kick-in') || e.startsWith('offense'))).toEqual(['offense/team-a@0']);
        await seek(page, 10);
        // A change by tapping: Team A, 2 out, 5 in
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerBody [data-kind="out"] [data-player="2"]').click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="5"]').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText('Out:2 In:5');
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2', 'team-a@10:1,5']);
        // Keys while the field of the picker has no focus yet: they still count
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await expect(page.locator('#analysisPickerInput')).toBeFocused();
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('x');
        await page.keyboard.press('Control+a');
        await page.keyboard.press('T');
        await expect(page.locator('#analysisPickerTeams .active')).toHaveText('Team B');
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('t');
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('3');
        await expect(page.locator('#analysisPickerInput')).toHaveValue('3');
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('Enter');
        await expect(page.locator('#analysisPickerInfo')).toContainText('In:3');
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('Escape');
        await expect(page.locator('#analysisPickerDialog')).not.toHaveClass(/active/);
        // Touch screen: no focus in the field, so no screen keyboard. Keys still count.
        await page.evaluate(() => {
            const media = window.matchMedia;
            window.__media = media;
            window.matchMedia = (query) => (query === '(pointer: coarse)' ? { matches: true } : media(query));
        });
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerBody [data-kind="out"] [data-player="1"]').click();
        await page.locator('#analysisPickerBody .analysis-none').first().click();
        expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('analysisPickerInput');
        await page.keyboard.press('Escape');
        await expect(page.locator('#analysisPickerDialog')).not.toHaveClass(/active/);
        await page.evaluate(() => { window.matchMedia = window.__media; });
        // Pickers closed in other ways: Cancel, ×, beside it; and a second open
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerCancel').click();
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerClose').click();
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerDialog').click({ position: { x: 5, y: 5 } });
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.picker.open({ mode: 'sub', title: 'x', analysis: ui.analysis, teamId: 'nope', time: 0 });
            ui.picker.open({ mode: 'sub', title: 'y', analysis: ui.analysis, teamId: 'team-b', time: 0 });
        });
        await page.locator('#analysisPickerOk').click();
        expect((await lineups(page)).length).toBe(2);

        // Select by tapping the bars; change type and team; players, note, move, delete
        await page.locator('#analysisLanes .analysis-moment').click();
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await expect(page.locator('#analysisSelected')).toBeVisible();
        await page.locator('#analysisSelected .analysis-select-type').selectOption('kick-in');
        await page.locator('#analysisSelected .analysis-select-team').selectOption('');
        const involved = page.locator('#analysisSelected .analysis-involved-btn');
        await expect(involved.locator('.analysis-btn-text')).toHaveText(/^Involved Player\(s\): #4/);
        await involved.click();
        await page.locator('#analysisPickerBody [data-player="2"]').click(); // no team on the event: the first team (A)
        await page.locator('#analysisPickerOk').click();
        const note = page.locator('#analysisSelected .analysis-note-btn');
        await expect(note.locator('.analysis-btn-text')).toHaveText('Add a note…');
        await page.locator('#analysisSelected .analysis-note-btn').click();
        await page.locator('#modalInput').fill('Watch the line');
        await page.locator('#modalOk').click();
        await expect(note.locator('.analysis-btn-text')).toHaveText('Watch the line');
        // Like a text field: the whole width
        expect(await note.evaluate(el => el.parentElement.clientWidth - el.offsetWidth)).toBeLessThanOrEqual(1);
        await page.locator('#analysisSelected .analysis-note-btn').click();
        await page.locator('#modalCancel').click();
        await seek(page, 7);
        await page.locator('#analysisSelected .analysis-move').click();
        expect((await events(page))[1]).toBe('kick-in@7[team-a:4,team-a:2,team-b:2]"Watch the line"');
        await expect(page.locator('#analysisLanes .analysis-moment.has-note')).toHaveCount(1);
        await page.locator('#analysisSelected .analysis-delete').click();
        await expect(page.locator('#analysisSelected')).toBeHidden();
        // An end mark, a phase, a change mark
        await page.locator('#analysisLanes .analysis-end').click();
        await expect(page.locator('#analysisSelected')).toContainText('End of Phases');
        await page.locator('#analysisLanes .analysis-phase').click();
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('offense');
        await page.locator('#analysisLanes .analysis-substitution').nth(1).click();
        await expect(page.locator('#analysisSelected .analysis-substituted')).toHaveText(['Before:12', 'Out2', 'In5', 'After:15']);
        // Who went out (red), who came in (green)
        const changed = (kind) => page.locator(`#analysisSelected .analysis-substituted[data-kind="${kind}"] .analysis-substituted-player`);
        await expect(changed('out')).toHaveText(['2']);
        await expect(changed('out')).toHaveCSS('border-top-color', 'rgb(239, 68, 68)');
        await expect(changed('in')).toHaveText(['5']);
        await expect(changed('in')).toHaveCSS('border-top-color', 'rgb(34, 197, 94)');
        // Only out: nobody came in. The first lineup: who is on the court, with the name
        const pickLineup = (time, players) => page.evaluate(([time, players]) => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const lineup = ui.analysis.lineups.find(l => l.time === time);
            const old = lineup.players;
            if (players) lineup.players = players;
            ui.selected = { teamId: 'team-a', time };
            ui.renderSelected();
            lineup.players = old;
        }, [time, players]);
        await pickLineup(10, ['1']);
        await expect(page.locator('#analysisSelected .analysis-substituted[data-kind="in"]')).toHaveText('Innobody');
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.analysis.analysis.player('team-a', '2').name = 'Ali'; });
        await pickLineup(0);
        await expect(page.locator('#analysisSelected .analysis-substituted')).toHaveText(['On12Ali']);
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.analysis.analysis.player('team-a', '2').name = ''; });
        // Edit: even the first substitution opens the Substitution picker. Cancel: nothing changes
        const edit = page.locator('#analysisSelected .analysis-edit');
        await edit.click();
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Substitution at 0:00.00');
        await page.locator('#analysisPickerCancel').click();
        await edit.click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="3"]').click();
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2,3', 'team-a@10:1,3,5']); // 3 stays on after the change
        await page.locator('#editorUndo').click();
        // Edit a change: its players are picked, only its team. 6 comes in, not 5
        await pickLineup(10);
        await edit.click();
        await expect(page.locator('#analysisPickerTeams button')).toHaveText(['Team A']);
        await expect(page.locator('#analysisPickerBody [data-kind="out"] .on')).toHaveText(['2']);
        await expect(page.locator('#analysisPickerBody [data-kind="in"] .on')).toHaveText(['5']);
        // Each number in a dot in the team color, also of a picked player
        const dot = page.locator('#analysisPickerBody [data-kind="out"] .on .analysis-player-dot');
        await expect(dot).toHaveText('2');
        expect(await dot.evaluate(el => getComputedStyle(el).backgroundColor)).toBe(await page.evaluate(() => {
            const el = document.createElement('i');
            el.style.color = window.sportsDashcamApp.editorUI.analysis.analysis.team('team-a').color;
            return el.style.color;
        }));
        await page.locator('#analysisPickerCancel').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2', 'team-a@10:1,5']);
        await edit.click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="5"]').click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="6"]').click();
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2', 'team-a@10:1,6']);
        await expect(changed('in')).toHaveText(['6']);
        await page.locator('#analysisSelected .analysis-delete').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2']);
        await page.locator('#editorUndo').click();
        await page.locator('#editorRedo').click();
        await expect(page.locator('#editorRedo')).toBeDisabled();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openHelp()); // the key ?
        await page.locator('#analysisHelpDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#analysisHelpDialog')).not.toHaveClass(/active/);
    });

    test('setup in the Settings tab: teams, bars, types, keys; problems; events that are lost', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.addEvent('foul', 'team-b', 3);
            ui.analysis.setOnCourt('team-b', 0, ['1']);
            ui.changed();
        });
        await page.locator('#analysisOpeners [data-panel-tab="settings"]').click();
        const box = page.locator('#analysisPanelSettings');
        const setup = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.setup());
        // Type and leave the field: it counts at once
        const fill = async (input, value) => {
            await input.fill(value);
            await input.blur();
        };
        // Teams: name and color; add one; Tab goes to the next field
        const teams = box.locator('.analysis-setup-team');
        await teams.first().locator('[type=color]').fill('#ff0000');
        await teams.first().locator('.analysis-name').fill('Lions');
        await page.keyboard.press('Tab');
        await expect(teams.first().locator('.analysis-remove')).toBeFocused();
        await page.locator('#analysisAddTeam').click();
        await expect(teams).toHaveCount(3);
        expect((await setup()).teams.map(t => [t.name, t.color, t.players.length])).toEqual([['Lions', '#ff0000', 14], ['Team B', '#f43f5e', 14], ['Team A', '#94a3b8', 14]]);
        // The foul and the player of Team B would be lost: asks
        await teams.nth(1).locator('.analysis-remove').click();
        await expect(page.locator('#modalMessage')).toHaveText('2 events or court changes use it. Remove it anyway?');
        await page.locator('#modalCancel').click();
        await expect(teams).toHaveCount(3);
        await teams.nth(1).locator('.analysis-remove').click();
        await page.locator('#modalOk').click();
        await expect(teams).toHaveCount(2);

        // A new bar of events, with a type; its other fields are open
        const bar = box.locator('.analysis-setup-group').last();
        await page.locator('#analysisAddGroup').click();
        await expect(box.locator('.analysis-setup-group')).toHaveCount(3);
        await fill(bar.locator('.analysis-name').first(), 'Chances');
        await bar.locator('.analysis-add-type').click();
        const type = bar.locator('.analysis-setup-type').first();
        await fill(type.locator('.analysis-name'), 'Shot');
        await type.locator('[type=color]').fill('#00ff00');
        await fill(type.locator('.analysis-pre'), '4');
        await fill(type.locator('.analysis-post'), '1');
        await type.locator('.analysis-ask').check();
        // Its key: in the settings, by Edit keys
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openHelp()); // the key ?
        await page.locator('.analysis-edit-keys').click();
        const keyField = page.locator('#eventKeys .key-row', { hasText: 'Shot (Chances)' }).locator('button');
        await keyField.click();
        await page.keyboard.press('h');
        await page.locator('#keyDialogApply').click();
        await expect(keyField).toHaveText('H');
        await page.locator('#closeSettings').click();
        expect((await setup()).types.at(-1)).toMatchObject({ name: 'Shot', color: '#00ff00', pre: 4, post: 1, ask: true, key: 'h' });
        // The arrow hides the other fields
        await type.locator('.analysis-more').click();
        await expect(type.locator('.analysis-pre')).toBeHidden();
        await type.locator('.analysis-more').click();
        await expect(type.locator('.analysis-pre')).toBeVisible();
        // The kind of a bar: phase shows Opposite
        await bar.locator('.analysis-kind').selectOption('phase');
        await bar.locator('.analysis-add-type').click();
        const second = bar.locator('.analysis-setup-type').nth(1);
        await expect(second.locator('.analysis-opposite')).toBeVisible();
        await second.locator('.analysis-opposite').selectOption({ label: 'Shot' });
        expect((await setup()).types.at(-1).opposite).toBe((await setup()).types.at(-2).id);
        await second.locator('.analysis-opposite').selectOption('');
        expect((await setup()).types.at(-1).opposite).toBe(null);
        await second.locator('.analysis-remove').click();
        await expect(bar.locator('.analysis-setup-type')).toHaveCount(1);
        // A key used twice (here: A is also a Studio key): a message, nothing changes
        await page.evaluate(() => localStorage.setItem(AnalysisUI.KEYS_KEY, JSON.stringify({ note: 'a' })));
        await fill(bar.locator('.analysis-name').first(), 'Other');
        await expect(page.locator('#modalMessage')).toContainText('The key A is used twice');
        await page.locator('#modalOk').click();
        await expect(bar.locator('.analysis-name').first()).toHaveValue('Chances');
        await page.evaluate(() => localStorage.removeItem(AnalysisUI.KEYS_KEY));
        // Undo takes back one change
        await fill(bar.locator('.analysis-name').first(), 'Other');
        await page.keyboard.press('Control+z');
        await expect(bar.locator('.analysis-name').first()).toHaveValue('Chances');
        // The key of the new type works
        await page.keyboard.press('h');
        await page.keyboard.press('Escape');
        expect((await events(page)).length).toBe(2);

        // One event lost: "1 event"; then the preset. The teams stay.
        await bar.locator('.analysis-remove').first().click();
        await expect(page.locator('#modalMessage')).toHaveText('1 event or court change uses it. Remove it anyway?');
        await page.locator('#modalCancel').click();
        // The bars were changed: "Custom"
        const preset = page.locator('#analysisPreset');
        await expect(preset.locator('option:not([hidden])')).toHaveText(['Custom', 'Soccer / Futsal', 'Basketball']);
        await expect(preset).toHaveValue('');
        await preset.selectOption('soccer');
        // Used events that the preset does not have: a warning. No: nothing changes
        await expect(page.locator('#modalMessage')).toHaveText(/^"Soccer \/ Futsal" does not have these events of this video: .+\. They will be deleted\.$/);
        await page.locator('#modalCancel').click();
        await expect(preset).toHaveValue('');
        await preset.selectOption('soccer');
        await page.locator('#modalOk').click();
        await expect(preset).toHaveValue('soccer');
        await expect(box.locator('.analysis-setup-group')).toHaveCount(2);
        // A change: "Custom"
        await page.locator('#analysisAddGroup').click();
        await expect(preset.locator('option:checked')).toHaveText('Custom');
        const own = async () => { const { groups, types } = await setup(); return { groups, types }; };
        const custom = await own();
        await preset.selectOption('soccer');
        await expect(preset).toHaveValue('soccer');
        await expect(box.locator('.analysis-setup-group')).toHaveCount(2);
        // Custom is kept, as it was: back and forth
        for (let i = 0; i < 2; i++) {
            await preset.selectOption('');
            await expect(box.locator('.analysis-setup-group')).toHaveCount(3);
            expect(await own()).toEqual(custom);
            await preset.selectOption('soccer');
            await expect(box.locator('.analysis-setup-group')).toHaveCount(2);
        }
        // Own events: only a used one is asked for (the switches above did not ask)
        await preset.selectOption('');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => {
                const bar = { id: 'own', name: 'Own', kind: 'phase', endKey: null };
                a.groups.push(bar);
                a.types.push({ ...a.types[0], id: 'press', groupId: 'own', name: 'Press', key: null, opposite: null });
                a.addEvent('press', 'team-a', 1);
                a.endPhase('own', 2);
                a.addEvent('press', 'team-a', 3);
                a.addEvent('goal', 'team-a', 4);
            });
        });
        const total = (await events(page)).length;
        await preset.selectOption('soccer');
        await expect(page.locator('#modalMessage')).toHaveText('"Soccer / Futsal" does not have these events of this video: 2× Press, 1× End. They will be deleted.');
        await page.locator('#modalOk').click();
        await expect(preset).toHaveValue('soccer');
        expect((await events(page)).length).toBe(total - 3);
        // Never an own one: only the preset
        await page.evaluate(() => {
            localStorage.removeItem(PresetLibrary.CUSTOM_KEY);
            window.sportsDashcamApp.editorUI.analysis.renderSetup();
        });
        await expect(preset.locator('option:not([hidden])')).toHaveText(['Soccer / Futsal', 'Basketball']);
        await expect(teams).toHaveCount(2);
        // No video: nothing to change
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.load(null));
    });

    test('filter: conditions, groups, NOT, saved filters; results go there', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const a = ui.analysis;
            a.teams[0].players = [{ number: '7', name: 'Tom' }, { number: '10', name: '' }];
            a.teams[1].players = [];
            a.setOnCourt('team-a', 0, ['7']);
            a.addEvent('offense', 'team-a', 2);
            a.addEvent('defense', 'team-a', 20);
            const goal = a.addEvent('goal', 'team-a', 15);
            a.updateEvent(goal.id, { players: ['team-a:7'], note: 'Top' });
            a.addEvent('foul', 'team-b', 30);
            ui.changed();
        });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openFilter());
        const tree = page.locator('#analysisFilterTree');
        await expect(page.locator('#analysisResultsSummary')).toHaveText('2 events match · 2 scenes · 0:24.00 in all');
        // One condition: type is Goal
        await tree.locator('.analysis-add-condition').click();
        await tree.locator('.analysis-value').selectOption('goal');
        await expect(page.locator('#analysisResultsSummary')).toHaveText('1 event match · 1 scene · 0:12.00 in all');
        await expect(page.locator('#analysisResultsList .analysis-result')).toHaveText(['0:15.00  Goal · Team A · #7 Tom — Top']);
        // Every kind of field
        const field = tree.locator('.analysis-field');
        await expect(field.locator('option')).toHaveText(['Event is', 'Phase is', 'Team of the event is', 'During the phase', 'Player involved', 'Player on the court', 'Has a note']);
        await expect(field).toHaveValue('event');
        await expect(tree.locator('.analysis-value option')).toHaveText(['Kick-in', 'Free-kick', 'Corner-kick', 'Throw-in', 'Kick-off', 'Penalty', 'Foul', 'Goal', 'Highlight']);
        // A phase asked for: the phases are listed
        await field.selectOption('phase');
        await expect(tree.locator('.analysis-value option')).toHaveText(['Offense', 'Defense', 'Transition Offense', 'Transition Defense', 'Paused']);
        await tree.locator('.analysis-value').selectOption('defense');
        // Also Offense of Team A: for Team B that is Defense (the opposite phase)
        await expect(page.locator('#analysisResultsSummary')).toHaveText('2 events match · 1 scene · 0:38.00 in all');
        await field.selectOption('event');
        await expect(tree.locator('.analysis-value')).toHaveValue('kick-in');
        // An older saved filter: "in bar" still shows; a removed type: as an event
        const shown = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const keep = ui.analysis.filter;
            ui.analysis.filter = { op: 'all', not: false, items: [{ field: 'group', value: 'phases', not: false }, { field: 'type', value: 'gone', not: false }] };
            ui.filterChanged(true);
            const fields = [...document.querySelectorAll('#analysisFilterTree .analysis-field')].map(f => f.value);
            const bar = document.querySelector('#analysisFilterTree .analysis-value').value;
            ui.analysis.filter = keep;
            ui.filterChanged(true);
            return [fields, bar];
        });
        expect(shown).toEqual([['group', 'event'], 'phases']);
        await field.selectOption('team');
        await tree.locator('.analysis-value').selectOption('');
        // During a phase, as a team sees it (or as marked)
        await field.selectOption('during');
        await expect(tree.locator('.analysis-value option')).toHaveText(['Offense', 'Defense', 'Transition Offense', 'Transition Defense', 'Paused']);
        await expect(tree.locator('.analysis-value-team option')).toHaveText(['As marked', 'For Team A', 'For Team B']);
        await expect(tree.locator('.analysis-value-team')).toHaveValue('team-a');
        await tree.locator('.analysis-value-team').selectOption('');
        await tree.locator('.analysis-value').selectOption('defense');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.filter.items[0])).toMatchObject({ field: 'during', team: '', value: 'defense' });
        await field.selectOption('note');
        await expect(page.locator('#analysisResultsSummary')).toContainText('1 event match');
        await field.selectOption('involved');
        await expect(tree.locator('.analysis-value option')).toHaveText(['#7 Tom', '#10']);
        await tree.locator('.analysis-value').selectOption('10');
        await expect(page.locator('#analysisResultsSummary')).toContainText('0 events match');
        await expect(page.locator('#analysisExportBtn')).toBeHidden();
        await expect(page.locator('#analysisFilterApply')).toBeVisible();
        await tree.locator('.analysis-value-team').selectOption('team-b'); // no players
        await expect(tree.locator('.analysis-value option')).toHaveCount(0);
        await tree.locator('.analysis-value-team').selectOption('team-a');
        await field.selectOption('player');
        await expect(page.locator('#analysisResultsSummary')).toContainText('2 events match'); // #7 always on the court; no phases asked
        // NOT on the condition, a group with OR, NOT on the group, XOR, remove
        await tree.locator('.analysis-fcond .analysis-not').click();
        await expect(page.locator('#analysisResultsSummary')).toContainText('0 events match');
        await tree.locator('.analysis-fcond .analysis-fremove').click();
        await tree.locator('.analysis-add-fgroup').click();
        const inner = tree.locator('.analysis-fgroup .analysis-fgroup');
        await inner.locator('.analysis-value').selectOption('foul');
        await inner.locator('.analysis-add-condition').click();
        await inner.locator('.analysis-value').nth(1).selectOption('goal');
        await expect(page.locator('#analysisResultsSummary')).toContainText('2 events match');
        await inner.locator('.analysis-op').selectOption('all');
        await expect(page.locator('#analysisResultsSummary')).toContainText('0 events match');
        await inner.locator('.analysis-fhead .analysis-not').click();
        await expect(page.locator('#analysisResultsSummary')).toContainText('2 events match');
        await tree.locator('.analysis-op').first().selectOption('one');
        await inner.locator('.analysis-fhead .analysis-fremove').click();
        await expect(tree.locator('.analysis-fgroup')).toHaveCount(1);

        // Saved filters: save (empty name: no), use, delete
        await tree.locator('.analysis-add-condition').click();
        await tree.locator('.analysis-value').selectOption('goal');
        await page.locator('#analysisSaveFilter').click();
        await page.locator('#modalCancel').click();
        await page.locator('#analysisSaveFilter').click();
        await page.locator('#modalInput').fill('Goals');
        await page.locator('#modalOk').click();
        await toast(page, 'Filter "Goals" saved');
        await page.locator('#analysisClearFilter').click();
        await expect(page.locator('#analysisResultsSummary')).toContainText('2 events match');
        await page.locator('#analysisSavedFilters').selectOption('Goals');
        await expect(page.locator('#analysisResultsSummary')).toContainText('1 event match');
        await page.locator('#analysisSavedFilters').selectOption('');
        await page.locator('#analysisDeleteFilter').click(); // nothing picked: nothing
        await page.locator('#analysisSavedFilters').selectOption('Goals');
        await page.locator('#analysisDeleteFilter').click();
        await toast(page, 'Filter "Goals" deleted');
        await expect(page.locator('#analysisSavedFilters option')).toHaveCount(1);

        // Saved filters sit above the filter tree in the modal
        const savedBox = await page.locator('#analysisFilterSaved').boundingBox();
        const treeBox = await page.locator('#analysisFilterTree').boundingBox();
        expect(savedBox.y).toBeLessThan(treeBox.y);

        // Apply activates Extended Filter in the List tab; Basic Filter switches back
        await page.locator('#analysisFilterApply').click();
        await expect(page.locator('#analysisFilterDialog')).not.toHaveClass(/active/);
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await expect(page.locator('#analysisFilterBtn')).toHaveClass(/active/);
        await expect(page.locator('#analysisListFilters')).toBeHidden();
        await expect(page.locator('#analysisListRows .analysis-result')).toHaveCount(1);

        // Export modal: one file for all, or one per scene; the modes
        await exportList(page);
        await expect(page.locator('#analysisExportFor .choice-btn')).toHaveText(['One for all scenes', 'One per scene']);
        await expect(page.locator('#analysisExportMode .choice-btn').nth(1)).toHaveText('Video with Overlays');
        await page.locator('#analysisExportFor [data-for="scenes"]').click();
        await expect(page.locator('#analysisResultsSummary')).toHaveText('1 event · 1 scene · 1 file · 0:12.00 in all');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.jobs().map(j => [j.name, j.ranges.length]))).toEqual([[expect.stringMatching(/-01-Goal/), 1]]);
        await expect(page.locator('#analysisExportBtn')).toBeEnabled();
        for (const mode of ['recorded', 'package', 'fast']) {
            await page.locator(`#analysisExportMode [data-mode="${mode}"]`).click();
            await expect(page.locator('#analysisExportHint')).not.toBeEmpty();
        }
        // A result: closes the dialog and goes there
        await page.locator('#analysisResultsList .analysis-result').click();
        await expect(page.locator('#analysisFilterDialog')).not.toHaveClass(/active/);
        expect(await time(page)).toBe(15);
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('goal');
        // The options are kept
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_analysisExport')))).toMatchObject({ mode: 'fast', for: 'scenes' });
        await clickScenes(page, '#analysisFilterBtn');
        await page.locator('#analysisFilterClose').click();
        await clickScenes(page, '#analysisFilterBtn');
        await page.locator('#analysisFilterCancel').click();
        await clickScenes(page, '#analysisFilterBtn');
        await page.locator('#analysisFilterDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#analysisFilterDialog')).not.toHaveClass(/active/);
        // Switch back to Basic Filter
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await page.locator('#analysisFilterBasic').click();
        await expect(page.locator('#analysisFilterBasic')).toHaveClass(/active/);
        await expect(page.locator('#analysisListFilters')).toBeVisible();
        // Fold and expand Basic Filters (persisted across reload)
        await page.locator('#analysisFilterFold').click();
        await expect(page.locator('#analysisListFilters')).toBeHidden();
        await expect(page.locator('#analysisFilterFold')).toHaveAttribute('aria-expanded', 'false');
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await ensurePanelTab(page, 'list');
        await expect(page.locator('#analysisListFilters')).toBeHidden();
        await expect(page.locator('#analysisFilterFold')).toHaveAttribute('aria-expanded', 'false');
        await page.locator('#analysisFilterFold').click();
        await expect(page.locator('#analysisListFilters')).toBeVisible();
        await expect(page.locator('#analysisFilterFold')).toHaveAttribute('aria-expanded', 'true');
        await showMore(page);
        // Clicking "Basic Filter" while active also folds/unfolds
        await page.locator('#analysisFilterBasic').click();
        await expect(page.locator('#analysisListFilters')).toBeHidden();
        await page.locator('#analysisFilterBasic').click();
        await expect(page.locator('#analysisListFilters')).toBeVisible();
    });

    test('play scenes one after another; L does not start it', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.analysisMomentPre = 0.5;
            app.settings.analysisMomentPost = 0.5;
            const ui = app.editorUI.analysis;
            ui.analysis.addEvent('foul', 'team-a', 3);
            ui.analysis.addEvent('kick-in', null, 10);
            ui.changed();
        });
        const start = () => page.evaluate(() => { const ui = window.sportsDashcamApp.editorUI.analysis; ui.startPlaylist(ui.matching()); });
        await page.keyboard.press('l'); // no key any more
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        await start();
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('1/2 · Foul · Team A');
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('2/2 · Kick-in', { timeout: 5000 });
        await toast(page, 'All scenes played');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        // Escape stops it
        await start();
        await expect(page.locator('#analysisPlaylistBadge')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        // Nothing matches
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.filter = { op: 'all', not: true, items: [] };
            ui.startPlaylist(ui.matching());
        });
        await toast(page, 'No scene matches the filter');
        // While playing: a note shows in the badge
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.filter = Analysis.emptyFilter();
            ui.analysis.events[0].note = 'Too late';
            ui.startPlaylist(ui.matching());
        });
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('1/2 · Foul · Team A — Too late');
        // Another video: playing stops
        await addMjpegVideo(page, { id: 'fv_m2', frames: 4, duration: 4, camera: 'cam9' });
        await openStudio(page, 'fv_m2');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
    });

    test('export: fast cut, recorded with text, a package, one per scene; cancel; errors', { tag: '@records' }, async ({ page }) => {
        test.setTimeout(120000);
        await addWebmVideo(page, { ms: 3000 });
        await openStudio(page, 'fv_w');
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.analysisMomentPre = 0.3;
            app.settings.analysisMomentPost = 0.3;
            const ui = app.editorUI.analysis;
            const a = ui.analysis;
            a.addEvent('foul', 'team-a', 0.5);
            const goal = a.addEvent('goal', 'team-a', 2);
            a.updateEvent(goal.id, { players: ['team-a:7', 'team-b:3'], note: 'Nice <b>' });
            ui.changed();
        });
        const exportAs = async (mode, perScene = false) => {
            await exportList(page);
            await page.locator(`#analysisExportFor [data-for="${perScene ? 'scenes' : 'all'}"]`).click();
            await page.locator(`#analysisExportMode [data-mode="${mode}"]`).click();
            const download = page.waitForEvent('download', { timeout: 60000 });
            await page.locator('#analysisExportBtn').click();
            return (await download).suggestedFilename();
        };
        expect(await exportAs('fast')).toMatch(/^Cam 2-[0-9-]+-List\.webm$/);
        await toast(page, 'Exported Cam 2-');
        expect(await exportAs('package')).toMatch(/-List\.zip$/);
        // One per scene: the two scenes, two files in a ZIP
        expect(await exportAs('fast', true)).toMatch(/^Cam 2-[0-9-]+-scenes\.zip$/);
        expect(await exportAs('recorded')).toMatch(/-List\.webm$/);

        // The text box on a recorded frame: the scenes of that moment, with notes
        const drawn = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const c = document.createElement('canvas');
            c.width = 320;
            c.height = 180;
            const ctx = c.getContext('2d');
            const scenes = ui.analysis.scenes(3, ui.defaults());
            const range = Analysis.ranges(scenes)[1];
            const texts = [];
            const fill = ctx.fillText.bind(ctx);
            ctx.fillText = (t, x, y) => { texts.push(t); fill(t, x, y); };
            ui.overlay(ctx, { x: 0, y: 0, w: 320, h: 180 }, 2, range);
            ui.overlay(ctx, { x: 0, y: 0, w: 320, h: 180 }, 0.1, range); // no scene then
            return texts;
        });
        expect(drawn).toEqual(['Goal · Team A · #7, #3 (Team B)', '“Nice <b>”']);

        // Cancel: no file
        await exportList(page);
        await page.locator('#analysisExportFor [data-for="all"]').click();
        await page.locator('#analysisExportMode [data-mode="recorded"]').click();
        await page.locator('#analysisExportBtn').click();
        await expect(page.locator('#editorExportOverlay')).toBeVisible();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.exporter.cancel());
        await expect(page.locator('#editorExportOverlay')).toBeHidden({ timeout: 20000 });
        // An error: a toast
        await page.evaluate(() => { window.sportsDashcamApp.cacheManager.getClip = async () => { throw new Error('gone'); }; });
        await exportList(page);
        await page.locator('#analysisExportBtn').click();
        await toast(page, 'Export failed: gone');
    });

    test('Ctrl+S: pick a file once, then the same file is written again, also by itself', async ({ page }) => {
        // The timer of the auto-save: run by hand
        await page.addInitScript(() => {
            const original = window.setInterval;
            window.setInterval = (run, ms, ...rest) => (ms === 15000 ? (window.__tick = run, 0) : original(run, ms, ...rest));
        });
        await page.reload();
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        // Files in memory: { name: text }. Real ones need the dialog of the browser
        await page.evaluate(() => {
            const { cacheManager } = window.sportsDashcamApp;
            const kept = window.__kept = new Map();
            cacheManager.getHandle = async (key) => kept.get(key) || null;
            cacheManager.putHandle = async (key, handle) => { kept.set(key, handle); };
            cacheManager.deleteHandle = async (key) => { kept.delete(key); };
            window.__files = {};
            window.__picks = [];
            window.__allowed = 'granted';
            window.showSaveFilePicker = async ({ suggestedName }) => {
                window.__picks.push(suggestedName);
                await window.__dialog;
                if (window.__cancel) throw new DOMException('cancelled', 'AbortError');
                const name = `file${window.__picks.length}.json`;
                return {
                    name,
                    requestPermission: async () => window.__allowed,
                    queryPermission: async () => window.__allowed,
                    createWritable: async () => {
                        if (window.__error) throw new DOMException('broken', window.__error);
                        let text = '';
                        return { write: async (blob) => { text = await blob.text(); }, close: async () => { window.__files[name] = text; } };
                    }
                };
            };
        });
        const set = (values) => page.evaluate(v => Object.assign(window, v), values);
        const goals = () => page.evaluate(() => Object.entries(window.__files).map(([name, text]) => `${name} ${JSON.parse(text).events.length}`));
        const picks = () => page.evaluate(() => window.__picks.length);
        const add = (time) => page.evaluate(time => window.sportsDashcamApp.editorUI.analysis.change(a => a.addEvent('goal', 'team-a', time)), time);
        const tick = () => page.evaluate(async () => { window.__tick(); await window.sportsDashcamApp.editorUI.analysis.autoSaving; });
        // No file yet: the auto-save does nothing
        await add(0.5);
        await tick();
        expect(await goals()).toEqual([]);
        await page.keyboard.press('Control+z');
        // Cancelled: nothing is saved
        await set({ __cancel: true });
        await page.keyboard.press('Control+s');
        await expect.poll(() => page.evaluate(() => window.__picks.length && !window.sportsDashcamApp.editorUI.analysis.savingFile)).toBe(true);
        expect(await goals()).toEqual([]);
        // Two times while the dialog is open: one dialog
        await page.evaluate(() => { window.__cancel = false; window.__dialog = new Promise(r => { window.__close = r; }); });
        await add(1);
        await page.keyboard.press('Control+s');
        await page.keyboard.press('Control+s');
        await page.evaluate(() => window.__close());
        await toast(page, 'Saved file2.json');
        expect(await picks()).toBe(2);
        expect(await page.evaluate(() => window.__picks[0])).toMatch(/^Cam-[0-9-]+\.analysis\.json$/);
        // Again: the same file, no dialog
        await add(2);
        await page.keyboard.press('Control+s');
        await expect.poll(goals).toEqual(['file2.json 2']);
        expect(await picks()).toBe(2);
        // Not allowed, or an error: a message
        await set({ __allowed: 'denied' });
        await page.keyboard.press('Control+s');
        await toast(page, 'Not saved: the browser may not write the file.');
        await set({ __allowed: 'granted', __error: 'QuotaExceededError' });
        await page.keyboard.press('Control+s');
        await toast(page, 'Not saved: broken');
        // The file is gone: pick again (here the new one fails too, the next save works)
        await set({ __error: 'NotFoundError' });
        await page.keyboard.press('Control+s');
        await expect.poll(picks).toBe(3);
        await set({ __error: null });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.savingFile)).toBe(false);
        await page.keyboard.press('Control+s');
        await toast(page, 'Saved file3.json');
        // With Shift: another file
        await page.keyboard.press('Control+Shift+S');
        await toast(page, 'Saved file4.json');
        // The auto-save: only changes, only into the last file
        await page.evaluate(() => { window.__files = {}; });
        await tick();
        expect(await goals()).toEqual([]);
        await add(3);
        await tick();
        expect(await goals()).toEqual(['file4.json 3']);
        // No access: one message, then it goes on when it can
        await set({ __allowed: 'prompt' });
        await add(4);
        await tick();
        await toast(page, 'Auto-save to the file does not work now. Press Ctrl+S.');
        await page.evaluate(() => window.sportsDashcamApp.showToast('other'));
        await tick();
        await toast(page, 'other');
        expect(await goals()).toEqual(['file4.json 3']);
        await set({ __allowed: 'granted' });
        await tick();
        expect(await goals()).toEqual(['file4.json 4']);
        // The video closes: the last changes too
        await add(5);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.closeVideo());
        await expect.poll(goals).toEqual(['file4.json 5']);
        // The video is deleted: its file is forgotten
        expect(await page.evaluate(async () => {
            await window.sportsDashcamApp.cacheManager.deleteClip('fv_m');
            return window.__kept.size;
        })).toBe(0);
    });

    test('save to a file and load it', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.setOnCourt('team-a', 0, ['7']);
            ui.analysis.addEvent('offense', 'team-a', 0);
            ui.analysis.addEvent('defense', null, 10);
            ui.analysis.addEvent('goal', 'team-a', 5);
            ui.analysis.addEvent('foul', null, 6);
            ui.changed();
        });
        await page.evaluate(() => { delete window.showSaveFilePicker; }); // as in Firefox: a download
        const download = page.waitForEvent('download');
        await clickSetting(page, '#analysisSaveBtn');
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/^Cam-[0-9-]+\.analysis\.json$/);
        const text = require('fs').readFileSync(await file.path(), 'utf8');

        // Load: a broken file; a file of another video into one with events (asked)
        const load = async (name, content) => {
            const chooser = page.waitForEvent('filechooser');
            await clickSetting(page, '#analysisLoadBtn');
            await (await chooser).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
        };
        await load('bad.json', '{');
        await expect(page.locator('#modalMessage')).toHaveText('This is not an analysis file (no JSON).');
        await page.locator('#modalOk').click();
        const other = JSON.parse(text);
        other.video.filename = 'Other';
        other.events = other.events.slice(0, 1);
        await load('other.json', JSON.stringify(other));
        await expect(page.locator('#modalMessage')).toHaveText(/^This analysis is for "Other"\. It replaces the events of this video\. Load it into "Cam-[0-9-]+"\?$/);
        await page.locator('#modalCancel').click();
        expect((await events(page)).length).toBe(4);
        await load('other.json', JSON.stringify(other));
        await page.locator('#modalOk').click();
        await toast(page, 'Loaded other.json');
        expect((await events(page)).length).toBe(1);
        // Into an empty analysis of the same video: not asked
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.events = [];
            ui.analysis.lineups = [];
            ui.changed();
        });
        await load('same.json', text);
        await toast(page, 'Loaded same.json');
        expect((await events(page)).length).toBe(4);
        // No video in the file: not asked either
        delete other.video;
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.events = [];
            ui.analysis.lineups = [];
            ui.changed();
        });
        await load('novideo.json', JSON.stringify(other));
        await toast(page, 'Loaded novideo.json');
    });

    test('the parts of a match: join them, with their analyses', { tag: '@records' }, async ({ page }) => {
        const start = Date.now() - 3600000;
        // Two MJPEG parts that follow each other, one far away, one of another camera
        await addMjpegVideo(page, { id: 'p1', frames: 4, duration: 4, start });
        await addMjpegVideo(page, { id: 'p2', frames: 4, duration: 4, start: start + 4000 });
        await addMjpegVideo(page, { id: 'p3', frames: 4, duration: 4, start: start + 600000 });
        await addMjpegVideo(page, { id: 'p4', frames: 4, duration: 4, start: start + 4000, camera: 'cam7' });
        await page.evaluate(() => {
            EditorDrawing.storeCalibration('p1', { corners: [[0, 0], [1, 0], [1, 1], [0, 1]] });
            const a = new Analysis(Analysis.futsal());
            a.addEvent('goal', 'team-a', 1);
            a.save('p2');
        });
        await openStudio(page, 'p3');
        await page.locator('#analysisOpeners [data-panel-tab="settings"]').click();
        await expect(page.locator('#analysisJoinBtn')).toBeHidden();
        await openStudio(page, 'p2');
        await expect(page.locator('#analysisJoinBtn')).toBeVisible();
        await clickSetting(page, '#analysisJoinBtn');
        await expect(page.locator('#modalMessage')).toHaveText('Join 2 parts (0:08.00) into one video? The parts stay.');
        await page.locator('#modalCancel').click();
        await clickSetting(page, '#analysisJoinBtn');
        await page.locator('#modalOk').click();
        await toast(page, 'Joined: ');
        const joined = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            return { clip: ui.item.clipId, duration: Math.round(ui.player.duration), events: ui.analysis.analysis.events.map(e => e.time), field: Boolean(EditorDrawing.calibrationOf('p1_match')) };
        });
        expect(joined).toEqual({ clip: 'p1_match', duration: 8, events: [5], field: true });

        // WebM parts, no analysis: joined by the media worker
        await addWebmVideo(page, { id: 'w1', ms: 1000, start });
        await addWebmVideo(page, { id: 'w2', ms: 1000, start: start + 1000 });
        await openStudio(page, 'w1');
        await clickSetting(page, '#analysisJoinBtn');
        await page.locator('#modalOk').click();
        await toast(page, 'Joined: ');
        expect(await page.evaluate(() => [window.sportsDashcamApp.editorUI.item.clipId, Analysis.has('w1_match')])).toEqual(['w1_match', false]);
        // A video that is not a full video: no parts
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.findParts('nothing'));
    });

    test('the Studio tab: empty, open from the player, settings for the seconds', async ({ page }) => {
        await page.locator('#studioTab').click();
        await expect(page.locator('#studioEmpty')).toBeVisible();
        // Export options kept from the last time; broken ones: the defaults
        await page.evaluate(() => localStorage.setItem('sportsDashcam_analysisExport', 'not json'));
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.exportOptions.mode)).toBe('fast');
        await page.evaluate(() => localStorage.setItem('sportsDashcam_analysisExport', '{"mode":"package"}'));
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.exportOptions.mode)).toBe('package');
        await expect(page.locator('#studioTab')).toHaveClass(/active/);
        // Open in Studio from the list
        await addMjpegVideo(page);
        await page.locator('#fullVideosTab').click();
        await page.locator('#fullVideosList .scene-open-in').first().click();
        await page.getByRole('menuitem', { name: /Studio$/ }).click();
        await expect(page.locator('#analysisPanel')).toBeVisible();
        // Settings: seconds before and after
        await page.locator('#settingsBtn').click();
        await page.locator('#studioSettingsTab').click();
        // Too much: the saved value again
        await page.locator('#analysisMomentPre').fill('400');
        await page.locator('#analysisMomentPre').blur();
        await expect(page.locator('#analysisMomentPre')).toHaveValue('10');
        await page.locator('#analysisMomentPre').fill('8');
        await page.locator('#closeSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.analysisMomentPre)).toBe(8);
    });
});


// The bars: a press on an empty place takes the playhead there, and it follows while the press moves
test.describe('Studio bars: press and slide', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    /** A point on the Events bar, empty, at part `x` of the video; and the shown time. */
    const setup = async (page, zoom = 1) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        for (let z = 1; z < zoom; z *= 2) await page.locator('#analysisZoomIn').click(); // each click: twice as wide
        const lane = await page.locator('#analysisLanes .analysis-lane').nth(1).boundingBox();
        const lanes = await page.locator('#analysisLanesContent').boundingBox(); // the whole width of the video (zoomed: wider)
        return (x) => ({ x: lanes.x + lanes.width * x, y: lane.y + lane.height / 2 });
    };
    const shown = (page) => page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        return Number(ui.seekBar.value) / ui.totalTime();
    });

    test('zoomed in: below the bars the start and end time of the part in view; not at 1×', async ({ page }) => {
        await setup(page);
        const box = page.locator('#analysisLanesWindow');
        await expect(box).toBeHidden();
        const room = await box.evaluate(el => el.offsetHeight); // its line is there at 1× too
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(0));
        await page.locator('#analysisZoomIn').click();
        await expect(box).toBeVisible();
        const duration = await page.evaluate(() => window.sportsDashcamApp.editorUI.player.duration);
        const secs = async (id) => {
            const [m, s] = (await page.locator(id).textContent()).split(':').map(Number);
            return m * 60 + s;
        };
        await page.evaluate(() => { document.getElementById('analysisLanesScroll').scrollLeft = 0; });
        await expect.poll(() => secs('#analysisLanesFrom')).toBe(0);
        expect(await secs('#analysisLanesTo')).toBeCloseTo(duration / 2, 0);
        // Scrolled to the end: the second half
        await page.evaluate(() => { const v = document.getElementById('analysisLanesScroll'); v.scrollLeft = v.scrollWidth; });
        await expect.poll(() => secs('#analysisLanesTo')).toBeCloseTo(duration, 0);
        expect(await secs('#analysisLanesFrom')).toBeCloseTo(duration / 2, 0);
        // Below the bars, and on the screen (wide, the page ends there: a line of its own)
        const lanes = await page.locator('#analysisLanesScroll').boundingBox();
        const times = await box.boundingBox();
        expect(times.y).toBeGreaterThanOrEqual(lanes.y + lanes.height - 5);
        // Not cut off by a box that hides its overflow
        const cut = await box.evaluate(el => {
            const r = el.getBoundingClientRect();
            const boxes = [];
            for (let p = el.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflowY !== 'visible') boxes.push(p);
            return boxes.filter(p => r.bottom > p.getBoundingClientRect().bottom + 0.5).map(p => p.id || p.className);
        });
        expect(cut).toEqual([]);
        expect((await box.boundingBox()).height).toBe(14);
        await page.locator('#analysisZoomOut').click();
        await expect(box).toBeHidden();
        expect(room).toBe(14);
    });

    test('the zoom of the bars is kept after a reload', async ({ page }) => {
        await setup(page, 4);
        await expect(page.locator('#analysisZoomValue')).toHaveText('4×');
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await expect(page.locator('#analysisZoomValue')).toHaveText('4×');
        const ratio = () => page.evaluate(() => Math.round(document.getElementById('analysisLanesContent').offsetWidth / document.getElementById('analysisLanesScroll').clientWidth));
        await expect.poll(ratio).toBe(4);
        await expect(page.locator('#analysisLanesWindow')).toBeVisible();
        // The playhead is in view
        const head = await page.locator('.analysis-playhead').boundingBox();
        const view = await page.locator('#analysisLanesScroll').boundingBox();
        expect(head.x).toBeGreaterThanOrEqual(view.x - 1);
        expect(head.x).toBeLessThanOrEqual(view.x + view.width);
        // Zoomed out: kept too
        for (let i = 0; i < 2; i++) await page.locator('#analysisZoomOut').click();
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openStudio(page, 'fv_m');
        await expect(page.locator('#analysisZoomValue')).toHaveText('1×');
    });

    test('mouse: a long press and a move: the playhead moves live, and stays there', async ({ page }) => {
        const at = await setup(page);
        await page.mouse.move(at(0.3).x, at(0.3).y);
        await page.mouse.down();
        await page.waitForTimeout(700);
        expect(await shown(page)).toBeCloseTo(0.3, 1);
        for (const x of [0.4, 0.5, 0.6]) {
            await page.mouse.move(at(x).x, at(x).y, { steps: 3 });
            expect(await shown(page), `live at ${x}`).toBeCloseTo(x, 1);
        }
        await page.mouse.up();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time / window.sportsDashcamApp.editorUI.player.duration)).toBeCloseTo(0.6, 1);
        // A short click: there at once
        await page.mouse.click(at(0.2).x, at(0.2).y);
        await expect.poll(() => shown(page)).toBeCloseTo(0.2, 1);
    });

    test.describe('touch', () => {
        test.use({ hasTouch: true });
        test.skip(({ browserName }) => browserName !== 'chromium', 'Fingers are sent with the Chromium DevTools protocol');

        test('a tap and slide, or a long press and slide: the playhead goes there and follows (the bars do not scroll)', async ({ page }) => {
            const at = await setup(page, 2); // zoomed: the bars could scroll
            const cdp = await page.context().newCDPSession(page);
            const finger = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 0 }] : [] });
            const scroll = () => page.evaluate(() => document.getElementById('analysisLanesScroll').scrollLeft);
            const played = () => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time / window.sportsDashcamApp.editorUI.player.duration);
            const before = await scroll();
            // In the middle of the view (at its edges the bars scroll on purpose)
            for (const [wait, from, to] of [[0, 0.12, 0.24], [700, 0.14, 0.26]]) {
                await finger('touchStart', at(from));
                await page.waitForTimeout(wait);
                expect(await shown(page), `there (${wait} ms)`).toBeCloseTo(from, 1);
                for (const x of [from + 0.04, from + 0.08, to]) {
                    await finger('touchMove', at(x));
                    expect(await shown(page), `live at ${x} (${wait} ms)`).toBeCloseTo(x, 1);
                }
                await finger('touchEnd');
                expect(await scroll()).toBe(before);
                await expect.poll(played).toBeCloseTo(to, 1);
            }
            // A plain tap: there
            await finger('touchStart', at(0.18));
            await finger('touchEnd');
            await expect.poll(played).toBeCloseTo(0.18, 1);
            await cdp.detach();
        });
    });
});
