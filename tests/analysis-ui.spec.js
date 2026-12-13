const { test, expect } = require('./test-config');

// Studio tab: mark events by keyboard and touch, pick players, setup,
// filter, export, play scenes, stats, files, join the parts of a match.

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
            list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        }
        await app.cacheManager.storeClip(id, camera, list, { type: 'mjpeg-sequence', frameCount: frames, duration });
        const video = app.fullVideoManager.addFullVideo(camera, 'Cam', { sessionId: id, duration, type: 'mjpeg-full-video', frameCount: frames, size: 1 }, start);
        app.fullVideoUI.renderFullVideo(video);
        app.fullVideoUI.updateFullVideosEmptyState();
        return id;
    }, { id, frames, duration, start, camera });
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

const seek = (page, t) => page.evaluate((t) => window.sportsDashcamApp.editorUI.seek(t), t);
const time = (page) => page.evaluate(() => Math.round(window.sportsDashcamApp.editorUI.player.time * 100) / 100);
const events = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events
    .map(e => `${e.typeId}${e.teamId ? `/${e.teamId}` : ''}@${Math.round(e.time * 10) / 10}${e.players.length ? `[${e.players}]` : ''}${e.note ? `"${e.note}"` : ''}`));
const lineups = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.lineups
    .map(l => `${l.teamId}@${Math.round(l.time * 10) / 10}:${l.players}`));
const toast = (page, text) => expect(page.locator('.toast').filter({ hasText: text }).last()).toBeVisible();
// Type a number in the open player picker and press Enter
async function pick(page, ...numbers) {
    for (const n of numbers) {
        await page.keyboard.type(String(n));
        await page.keyboard.press('Enter');
    }
}

test.describe('Studio', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    for (const [name, viewport] of [['wide', { width: 1400, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
        test(`the player buttons are centered, directly below the video (${name})`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await openStudio(page, await addMjpegVideo(page));
            await expect(page.locator('#analysisPanel')).toBeVisible();
            const layout = () => page.evaluate(() => {
                const box = (sel) => document.querySelector(sel).getBoundingClientRect();
                const stage = box('#editorStage');
                const controls = box('.editor-controls');
                // The buttons may wrap: each row is centered
                const rows = [];
                for (const el of document.querySelector('.editor-controls').children) {
                    const r = el.getBoundingClientRect();
                    if (!r.width) continue;
                    const middle = r.top + r.height / 2;
                    const row = rows.find(x => Math.abs(x.middle - middle) < 5);
                    if (row) row.right = r.right;
                    else rows.push({ middle, left: r.left, right: r.right });
                }
                const center = stage.left + stage.width / 2;
                return {
                    gap: controls.top - stage.bottom,
                    off: Math.max(...rows.map(r => Math.abs((r.left + r.right) / 2 - center))),
                    timelineBelow: box('#editorSeek').top >= controls.bottom - 1,
                    lanesBelow: box('#analysisLanes').top > box('#editorSeek').top, // they overlap a little
                    panelBelow: box('#analysisPanel').top >= box('#analysisLanes').bottom - 1
                };
            });
            await expect.poll(async () => (await layout()).gap).toBeLessThanOrEqual(8);
            const l = await layout();
            expect(l.gap).toBeGreaterThanOrEqual(0);
            expect(l.off).toBeLessThanOrEqual(2);
            expect(l.timelineBelow).toBe(true);
            expect(l.lanesBelow).toBe(true);
            expect(l.panelBelow).toBe(name === 'phone'); // wide: the panel is at the right
            // −5s −1s −frame play +frame +1s +5s, then the loop
            expect(await page.locator('.editor-controls button').evaluateAll(list => list.slice(0, 8).map(b => b.dataset.jump || b.id)))
                .toEqual(['-5', '-1', 'editorBack', 'editorPlay', 'editorForward', '1', '5', 'editorLoop']);
        });
    }

    test('keyboard only: lineup, phases, goal with scorer, note, change, undo, keys', async ({ page }) => {
        test.setTimeout(60000);
        await addMjpegVideo(page);
        // From the details of a full video (the list has no Studio button)
        await page.locator('#fullVideosTab').click();
        const item = page.locator('#fullVideosList .tag-item').first();
        await expect(item).not.toContainText('Studio');
        await item.locator('.tag-details').click();
        await page.locator('#openInStudio').click();
        await expect(page.locator('#studioTab')).toHaveClass(/active/);
        await expect(page.locator('#analysisPanel')).toBeVisible();
        // The Studio speeds: 0.5x to 3x
        expect(await page.locator('#editorSpeed option').count()).toBe(26);

        // Lineup from the start: Shift+C, numbers, Enter alone: done
        await page.keyboard.press('Shift+C');
        await expect(page.locator('#analysisPickerDialog')).toHaveClass(/active/);
        await pick(page, 1, 4, 7, 9, 10, 99);
        await expect(page.locator('#analysisPickerInfo')).toHaveText('No player #99 in Team A.');
        await page.keyboard.press('Enter');
        await expect(page.locator('#analysisPickerDialog')).not.toHaveClass(/active/);
        expect(await lineups(page)).toEqual(['team-a@0:1,4,7,9,10']);
        await expect(page.locator('#analysisCourt [data-team="team-a"] .analysis-player')).toHaveCount(5);

        // Offense now, the same again: nothing new
        await page.keyboard.press('1');
        await page.keyboard.press('1');
        await toast(page, 'Already Offense');
        // → 1 s, Shift+→ 5 s, ← back
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Shift+ArrowRight');
        await page.keyboard.press('ArrowLeft');
        expect(await time(page)).toBe(5);
        // Goal: asks who. Type the number, Enter, Enter
        await page.keyboard.press('7');
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Who? Goal at 0:05.00');
        await pick(page, 10);
        await expect(page.locator('#analysisPickerInfo')).toHaveText('Picked: #10 (Team A)');
        await page.keyboard.press('Enter');
        // A note
        await page.keyboard.press('n');
        await page.locator('#modalInput').fill('Great finish');
        await page.keyboard.press('Enter');
        expect(await events(page)).toEqual(['offense/team-a@0', 'goal/team-a@5[team-a:10]"Great finish"']);

        // A change: 7 out, 8 in (the picker sorts them)
        await seek(page, 12);
        await page.keyboard.press('s');
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Change at 0:12.00');
        await pick(page, 7);
        await expect(page.locator('#analysisPickerInfo')).toHaveText('1 out, 0 in: not the same number.');
        await pick(page, 8);
        await page.keyboard.press('Enter');
        expect(await lineups(page)).toEqual(['team-a@0:1,4,7,9,10', 'team-a@12:1,4,9,10,8']);
        // A change with nobody picked: nothing
        await page.keyboard.press('s');
        await page.keyboard.press('Enter');
        expect((await lineups(page)).length).toBe(2);
        // A lineup from now, then cancelled
        await page.keyboard.press('c');
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Lineup from 0:12.00');
        await page.keyboard.press('Escape');

        // Shift + key: for the other team (Team B); a key alone: Team A
        await page.keyboard.press('Shift+Digit2');
        await seek(page, 20);
        await page.keyboard.press('5');
        await page.keyboard.press('Shift+Digit6');
        await page.keyboard.press('Escape');
        expect((await events(page)).filter(e => e.startsWith('foul'))).toEqual(['foul/team-b@20']);
        await page.keyboard.press('Control+z');
        await page.keyboard.press('Shift+KeyX'); // no event: nothing
        // A letter key of an event: Shift + it, as typed (any keyboard layout)
        const added = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.types.find(t => t.id === 'standard').key = 'y';
            const before = ui.analysis.events.length;
            ui.handleKey(new KeyboardEvent('keydown', { key: 'Y', code: 'KeyZ', shiftKey: true })); // German Z key
            const count = ui.analysis.events.length - before;
            ui.undo();
            ui.analysis.types.find(t => t.id === 'standard').key = '5';
            return count;
        });
        expect(added).toBe(1);
        await page.keyboard.press('0'); // End of the phase
        await page.keyboard.press('0'); // no phase now: nothing
        expect(await events(page)).toEqual(['offense/team-a@0', 'goal/team-a@5[team-a:10]"Great finish"', 'defense/team-b@12', 'standard/team-a@20', 'end@20']);
        await expect(page.locator('#analysisLanes .analysis-end')).toHaveCount(1);
        await expect(page.locator('#analysisLanes .analysis-change')).toHaveCount(2);

        // ↑ ↓ select the events around; Delete; Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y
        await page.keyboard.press('ArrowUp');
        await expect(page.locator('#analysisSelected .analysis-selected-time')).toHaveText('0:12.00');
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('standard');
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
            ui.select({ eventId: ui.analysis.events.find(e => e.typeId === 'standard').id });
        });
        await page.keyboard.press('p');
        await page.keyboard.press('t'); // the other team in the picker
        await expect(page.locator('#analysisPickerTeams .active')).toHaveText('Team B');
        await pick(page, 3);
        await page.keyboard.press('Enter');
        await seek(page, 22);
        await page.keyboard.press('m');
        expect((await events(page))[4]).toBe('standard/team-a@22[team-b:3]');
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
        await page.keyboard.press('+');
        await page.keyboard.press('=');
        await expect(page.locator('#analysisSpeedValue')).toHaveText('1.2×');
        await page.keyboard.press('-');
        await expect(page.locator('#analysisSpeedValue')).toHaveText('1.1×');
        await page.keyboard.press(' ');
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.playing)).toBe(true);
        await page.keyboard.press(' ');
        // Keys not used: other handlers get them
        await page.keyboard.press('x');
        await page.keyboard.press('Alt+1');
        await page.keyboard.press('Control+q');
        expect((await events(page)).length).toBe(5);

        // ?, E, I, G open dialogs; Escape closes them
        for (const [key, dialog] of [['?', 'Help'], ['e', 'Filter'], ['i', 'Stats'], ['g', 'Setup']]) {
            await page.keyboard.press(key);
            await expect(page.locator(`#analysis${dialog}Dialog`)).toHaveClass(/active/);
            await page.keyboard.press('Escape');
            await expect(page.locator(`#analysis${dialog}Dialog`)).not.toHaveClass(/active/);
        }
        await expect(page.locator('#analysisHelpContent')).toContainText('Goal (Events), then who');

        // Ctrl+S: a file; Ctrl+O: pick a file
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
        // Typing in a field: not for the Studio
        await page.keyboard.press('i');
        await page.locator('#analysisStatsClose').click();
        // (a field outside a dialog: the Editor's speed list, hidden in the Studio)
        await page.evaluate(() => {
            document.querySelector('.editor-speed').style.display = 'flex';
            document.getElementById('editorSpeed').focus();
        });
        await page.keyboard.press('ArrowLeft');
        expect((await events(page)).length).toBe(5);

        // Back in the Editor: its own speeds, keys are the Editor's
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
            ui.addEvent('standard');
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

    test('Editor, Studio and the top bar use the whole width of a big screen, the other tabs do not', async ({ page }) => {
        await page.setViewportSize({ width: 2000, height: 1000 });
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const widths = () => page.evaluate(() => ['.header-content', '.main-content'].map(s => document.querySelector(s).offsetWidth));
        const wide = async () => (await widths()).every(w => w > 1950); // a scrollbar may take some
        await expect.poll(wide).toBe(true);
        await page.locator('#editorTab').click();
        await expect.poll(wide).toBe(true);
        await page.locator('#tagsTab').click();
        await expect.poll(async () => (await widths())[1]).toBe(1400);
        expect((await widths())[0]).toBeGreaterThan(1950); // the top bar: always
    });

    test('the panel: sections with titles, every button has a text', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const titles = page.locator('#analysisPanel .analysis-section-title:visible');
        await expect(titles).toHaveText(['Scenes', 'Setup and files', 'Phases', 'Events', 'On the court']);
        const texts = { Filter: 'Filter', Play: 'Play scenes', Stats: 'Stats', Setup: 'Setup', Help: 'Keys', Save: 'Save', Load: 'Load' };
        for (const [id, text] of Object.entries(texts)) await expect(page.locator(`#analysis${id}Btn`)).toContainText(text);
        // An event selected: a section for it
        await page.locator('#analysisButtons [data-type="standard"]').click();
        await expect(titles).toHaveText(['Scenes', 'Setup and files', 'Phases', 'Events', 'On the court', 'Selected']);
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
        await page.locator('#analysisSelected .analysis-select-team').selectOption('team-b');
        expect(await off(ids[1])).toEqual([]);
    });

    test('Move (to <time>): grey while the marker is at the selected event', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        const add = (time) => page.evaluate((time) => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const event = ui.analysis.addEvent('goal', 'team-a', time);
            ui.changed();
            ui.select({ eventId: event.id }, true);
        }, time);
        const button = page.locator('#analysisSelected .analysis-move');
        await add(5.4); // between two frames: the marker is at the nearest one
        await expect(page.locator('#analysisSelected .analysis-delete')).toBeVisible();
        await expect(button).toBeDisabled();
        await seek(page, 7);
        await expect(button).toBeEnabled();
        await expect(button.locator('.analysis-btn-text')).toHaveText('Move (to 0:07.00)');
        await expect(button).toHaveAttribute('title', 'Move to the current time (M)');
        await button.click();
        expect((await events(page))[0]).toBe('goal/team-a@7');
        await expect(button).toBeDisabled();
        await seek(page, 8);
        await expect(button.locator('.analysis-btn-text')).toHaveText('Move (to 0:08.00)');
        // The same in a normal video
        await addWebmVideo(page);
        await openStudio(page, 'fv_w');
        await add(1);
        await expect(page.locator('#analysisSelected .analysis-delete')).toBeVisible();
        await expect(button).toBeDisabled();
        await seek(page, 0.5);
        await expect(button).toBeEnabled();
    });

    test('Jump to: tabs for all, events, phases and freeze moments, chips to pick types; the Editor: only freeze moments', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.keyboard.press('j');
        const tab = (name) => page.locator(`#analysisJumpTabs [data-tab="${name}"]`);
        const freezes = page.locator('#editorJumpFreezes');
        await expect(page.locator('#analysisJumpTabs button')).toHaveText(['All', 'Events', 'Phases', 'Freeze Moments']);
        // All is open at first
        await expect(tab('all')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#analysisJump')).toContainText('No events or phases yet.');
        await expect(freezes).toBeVisible();
        await tab('event').click();
        await expect(page.locator('#analysisJump')).toContainText('No events yet.');
        await tab('phase').click();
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
        const allEvents = page.locator('.analysis-jump-line[data-kind="event"] .analysis-jump-chip[data-type=""]');
        const freezeRows = page.locator('#editorFreezeList .editor-freeze');
        const goal = '0:05.00  Goal · Team A — Top';
        const defense = '0:10.00  Defense · Team A';
        const foul = '0:20.00  Foul · Team B';
        // Events: with the phase they are in
        const goalIn = `${goal}Offense · Team A`;
        const foulIn = `${foul}Defense · Team A`;
        // All: events and phases in time order
        await expect(rows).toHaveText([/Offense/, goal, defense, foul]);
        // One line per filter
        await expect(page.locator('.analysis-jump-line-name')).toHaveText(['Phases:', 'Events:', 'Players:']);
        await expect(page.locator('.analysis-jump-line[data-kind="phase"] [data-type="defense"]')).toBeVisible();
        await expect(page.locator('.analysis-jump-line[data-kind="event"] [data-type="foul"]')).toBeVisible();
        await expect(allEvents).toHaveClass(/active/);
        // Each tab has all chips
        const count = await page.locator('.analysis-jump-chip').count();
        for (const name of ['event', 'phase', 'freeze', 'all']) {
            await tab(name).click();
            await expect(page.locator('.analysis-jump-chip')).toHaveCount(count);
            await expect(chip('defense')).toBeVisible();
            await expect(chip('foul')).toBeVisible();
        }
        // Phases: a phase type picked
        await tab('phase').click();
        await expect(tab('phase')).toHaveClass(/active/);
        await expect(freezes).toBeHidden();
        await expect(rows).toHaveText([/Offense/, defense]);
        await chip('defense').click();
        await expect(rows).toHaveText([defense]);
        // The pick stays in the other tabs. Events: the ones in that phase
        await tab('event').click();
        await expect(rows).toHaveText([foulIn]);
        await tab('all').click();
        await expect(rows).toHaveText([defense, foul]);
        // Freeze Moments: the ones in that phase
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            d.addFreeze(4);
            d.addFreeze(15);
        });
        await tab('freeze').click();
        await expect(rows).toHaveCount(0);
        await expect(freezeRows).toHaveCount(1);
        await chip('defense').click();
        await expect(freezeRows).toHaveCount(2);
        // Near an event of a type; none of a type
        await chip('goal').click();
        await expect(freezeRows).toHaveCount(1);
        await chip('goal').click();
        await chip('standard').click();
        await expect(freezeRows).toHaveCount(0);
        await expect(page.locator('#editorJumpEmpty')).toHaveText('None for these filters.');
        await tab('event').click();
        await expect(page.locator('#analysisJump')).toContainText('None of these yet.');
        await allEvents.click();
        // Phases with an event of a type
        await chip('goal').click();
        await expect(rows).toHaveText([goalIn]);
        await tab('phase').click();
        await expect(rows).toHaveText([/Offense/]);
        await allEvents.click();
        await tab('event').click();
        await expect(rows).toHaveText([goalIn, foulIn]);
        await expect(page.locator('.analysis-jump-phase')).toHaveText(['Offense · Team A', 'Defense · Team A']);
        // A row: goes there, selects the event
        await rows.last().click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        expect(await time(page)).toBe(20);
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('foul');
        // The Editor: no events in its Jump to
        await page.locator('#editorTab').click();
        // The jump, speed and zoom buttons of the Studio: not in the Editor
        for (const id of ['#analysisZoomIn', '#analysisFaster', '.analysis-time-tools [data-jump="1"]']) await expect(page.locator(id)).toBeHidden();
        await page.locator('#editorJumpTo').click();
        await expect(page.locator('#analysisJump')).toBeHidden();
        await expect(page.locator('#analysisJumpTabs')).toBeHidden();
        await expect(freezes).toBeVisible();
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
            app.drawing.addFreeze(4);
            app.drawing.addFreeze(15);
        });
        await page.locator('#editorJumpTo').click();
        const rows = page.locator('#analysisJump .analysis-result');
        const freezeRows = page.locator('#editorFreezeList .editor-freeze');
        const button = page.locator('.analysis-jump-players');
        const picker = page.locator('#analysisPickerDialog');
        const player = (n) => picker.locator(`.analysis-player[data-player="${n}"]`);
        const tab = (name) => page.locator(`#analysisJumpTabs [data-tab="${name}"]`);
        await expect(button).toHaveText('Pick players…');
        await expect(rows).toHaveCount(4);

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

        // Involved: the goal, the phase it is in, the freeze near it
        await button.click();
        await player('4').click();
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText('Involved: #4 (Team A)');
        await expect(rows).toHaveText([/Offense/, /Goal/]);
        await expect(freezeRows).toHaveCount(1);
        // With a type: both must fit
        await page.locator('.analysis-jump-chip[data-type="foul"]').click();
        await expect(page.locator('#analysisJump')).toContainText('None of these yet.');
        await page.locator('.analysis-jump-line[data-kind="event"] .analysis-jump-chip[data-type=""]').click();
        // Two players: one of them is enough
        await button.click();
        await player('7').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText('Picked: #4 (Team A) or #7 (Team A)');
        await page.locator('#analysisPickerOk').click();
        await tab('event').click();
        await expect(rows).toHaveText([/Goal/, /Foul/]);

        // All of them: no event has both
        await button.click();
        await expect(picker.locator('[data-match="one"]')).toHaveClass(/active/);
        await picker.locator('[data-match="all"]').click();
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText('Involved: #4 (Team A) and #7 (Team A)');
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
        await expect(page.locator('#analysisPickerInfo')).toHaveText(/ and /);
        await page.locator('#analysisPickerOk').click();
        await expect(button).toHaveText(/^On the court: /);
        await expect(rows).toHaveText([/Foul/]);
        await tab('phase').click();
        await expect(rows).toHaveText([/Defense/]);
        await tab('freeze').click();
        await expect(freezeRows).toHaveCount(1);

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
        await expect(freezeRows).toHaveCount(2);
        await button.click();
        await player('7').click();
        await page.locator('#analysisPickerOk').click();
        await drop('7');
        await expect(button).toHaveText('Pick players…');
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
        await page.locator('#analysisJumpTabs [data-tab="event"]').click();
        await expect(page.locator('#analysisJump .analysis-result').first()).toBeInViewport();
    });

    test('one Undo for events and drawings, in the order they were made', async ({ page }) => {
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
        // A drawing, then an event: undone from the newest, redone again
        await draw();
        await seek(page, 3);
        await page.keyboard.press('5');
        const count = () => page.evaluate(() => {
            const ed = window.sportsDashcamApp.editorUI;
            return [ed.analysis.analysis.events.length, ed.drawing.drawings.length];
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
        await page.locator('#editorRedo').click();
        await toast(page, 'Nothing to redo');
    });

    test('zoom the bars: buttons, Z keys, Ctrl + wheel; zoomed, the view follows the playhead', async ({ page }) => {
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
        await page.keyboard.press('z');
        expect(await view()).toMatchObject({ zoom: '4×', ratio: 4, left: 0 });
        await page.keyboard.press('Shift+Z');
        expect((await view()).zoom).toBe('2×');
        for (let i = 0; i < 6; i++) await page.keyboard.press('z');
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
        await page.keyboard.press('Shift+Z');
        await page.keyboard.press('Shift+Z'); // 8×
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
        await page.keyboard.press('z');
        await page.keyboard.press('z');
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
        // Not wider than the video side allows, not narrower than 240 px
        const main = await page.locator('#editorMain').boundingBox();
        await drag(main.x + 5);
        expect(Number(await saved())).toBe(Math.round(main.width - 400));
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
        await handle.dblclick();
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
        await expect(box.locator('input')).toHaveCount(0);
        await box.locator('.analysis-edit-keys').click();
        // Stats on K; Note: no key; Play on Space again after a change
        await row('Stats').locator('input').press('k');
        await expect(page.locator('#analysisStatsBtn')).toHaveAttribute('title', 'Stats: phases, events, players (K)');
        await row('Note on the selected event').locator('input').press('Delete');
        await row('Play / pause').locator('input').press('x');
        await row('Play / pause').locator('input').press(' ');
        await expect(row('Play / pause').locator('input')).toHaveValue('Space');
        // An event key: this video, can be undone; a phase end
        await row('Goal (').locator('input').press('y');
        await row('End the Phases phase').locator('input').press('w');
        // Used twice: a message, the old key stays
        await row('Foul (').locator('input').press('k');
        await toast(page, 'The key K is used twice: Studio: Stats and Foul.');
        await expect(row('Foul (').locator('input')).toHaveValue('6');
        await row('Filter & Export').locator('input').press('y');
        await toast(page, 'The key Y is used twice: Studio: Filter & Export and Goal.');
        await box.locator('.analysis-edit-keys').click(); // Done
        await expect(row('Note on the selected event').locator('kbd')).toHaveText('—');
        await page.keyboard.press('Escape');
        // The new keys work, the old ones not
        await page.keyboard.press('i');
        await expect(page.locator('#analysisStatsDialog')).not.toHaveClass(/active/);
        await page.keyboard.press('k');
        await expect(page.locator('#analysisStatsDialog')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await seek(page, 4);
        await page.keyboard.press('y');
        await page.keyboard.press('Escape');
        expect(await events(page)).toEqual(['goal/team-a@4']);
        // No key: the title has none
        await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_analysisKeys', JSON.stringify({ stats: null }));
            AnalysisUI.showKeys();
            localStorage.removeItem('sportsDashcam_analysisKeys');
        });
        await expect(page.locator('#analysisStatsBtn')).toHaveAttribute('title', 'Stats: phases, events, players');
    });

    test('touch: buttons for everything', async ({ page }) => {
        test.setTimeout(60000);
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
        for (let i = 0; i < 25; i++) await page.locator('#analysisFaster').click();
        await expect(page.locator('#analysisSpeedValue')).toHaveText('3.0×');
        for (let i = 0; i < 26; i++) await page.locator('#analysisSlower').click();
        await expect(page.locator('#analysisSpeedValue')).toHaveText('0.5×');

        // Lineup by tapping, both teams
        await page.locator('#analysisCourt .analysis-lineup-btn').click();
        await expect(page.locator('#analysisPickerTeams .active')).toHaveText('Team A');
        await page.locator('#analysisPickerTeams [data-team="team-a"]').click();
        for (const n of ['1', '2', '3']) await page.locator(`#analysisPickerBody [data-player="${n}"]`).click();
        await page.locator('#analysisPickerBody [data-player="3"]').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText('2 on the court.');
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
        await hold('#analysisButtons [data-type="standard"]', 700);
        expect((await events(page)).filter(e => e.startsWith('standard'))).toEqual(['standard/team-b@10']);
        // A tap on the phase that goes on: nothing new
        await seek(page, 3);
        await page.locator('#analysisButtons [data-type="offense"]').click();
        await toast(page, 'Already Offense');
        await page.locator('#analysisButtons [data-type="standard"]').dispatchEvent('contextmenu');
        await page.keyboard.press('Control+z');
        expect((await events(page)).filter(e => e.startsWith('standard') || e.startsWith('offense'))).toEqual(['offense/team-a@0']);
        await seek(page, 10);
        // A change by tapping: Team A, 2 out, 5 in
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerBody [data-kind="out"] [data-player="2"]').click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="5"]').click();
        await expect(page.locator('#analysisPickerInfo')).toHaveText('1 out, 1 in.');
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2', 'team-a@10:1,5']);
        // Keys while the field of the picker has no focus yet: they still count
        await page.locator('#analysisCourt .analysis-lineup-btn').click();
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
        await expect(page.locator('#analysisPickerInfo')).toHaveText('3 on the court.');
        await page.evaluate(() => document.getElementById('analysisPickerInput').blur());
        await page.keyboard.press('Escape');
        await expect(page.locator('#analysisPickerDialog')).not.toHaveClass(/active/);
        // Pickers closed in other ways: Cancel, ×, beside it; and a second open
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerCancel').click();
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerClose').click();
        await page.locator('#analysisCourt .analysis-sub-btn').click();
        await page.locator('#analysisPickerDialog').click({ position: { x: 5, y: 5 } });
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.picker.open({ mode: 'lineup', title: 'x', analysis: ui.analysis, teamId: 'nope', time: 0 });
            ui.picker.open({ mode: 'lineup', title: 'y', analysis: ui.analysis, teamId: 'team-b', time: 0 });
        });
        await page.locator('#analysisPickerOk').click();
        expect((await lineups(page)).length).toBe(2);

        // Select by tapping the bars; change type and team; players, note, move, delete
        await page.locator('#analysisLanes .analysis-moment').click();
        await expect(page.locator('#analysisSelected')).toBeVisible();
        await page.locator('#analysisSelected .analysis-select-type').selectOption('standard');
        await page.locator('#analysisSelected .analysis-select-team').selectOption('');
        await page.locator('#analysisSelected .analysis-involved-btn').click();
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
        expect((await events(page))[1]).toBe('standard@7[team-a:4,team-a:2,team-b:2]"Watch the line"');
        await expect(page.locator('#analysisLanes .analysis-moment.has-note')).toHaveCount(1);
        await page.locator('#analysisSelected .analysis-delete').click();
        await expect(page.locator('#analysisSelected')).toBeHidden();
        // An end mark, a phase, a change mark
        await page.locator('#analysisLanes .analysis-end').click();
        await expect(page.locator('#analysisSelected')).toContainText('End of Phases');
        await page.locator('#analysisLanes .analysis-phase').click();
        await expect(page.locator('#analysisSelected .analysis-select-type')).toHaveValue('offense');
        await page.locator('#analysisLanes .analysis-change').nth(1).click();
        await expect(page.locator('#analysisSelected')).toContainText('Team A on court from 0:10.00: #1, #5');
        // Who went out (red), who came in (green)
        const changed = (kind) => page.locator(`#analysisSelected .analysis-changed[data-kind="${kind}"] .analysis-changed-player`);
        await expect(changed('out')).toHaveText(['#2']);
        await expect(changed('out')).toHaveCSS('background-color', 'rgb(239, 68, 68)');
        await expect(changed('in')).toHaveText(['#5']);
        await expect(changed('in')).toHaveCSS('background-color', 'rgb(34, 197, 94)');
        // Only out: nobody came in. The first lineup: no change to show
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
        await expect(page.locator('#analysisSelected .analysis-changed[data-kind="in"]')).toHaveText('Innobody');
        await pickLineup(0);
        await expect(page.locator('#analysisSelected .analysis-changed')).toHaveCount(0);
        // Edit: the first lineup opens the lineup. Cancel: nothing changes
        const edit = page.locator('#analysisSelected .analysis-edit');
        await edit.click();
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Lineup from 0:00.00');
        await page.locator('#analysisPickerCancel').click();
        await edit.click();
        await page.locator('#analysisPickerBody [data-player="3"]').click();
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2,3', 'team-a@10:1,5']);
        await page.locator('#editorUndo').click();
        // Edit a change: its players are picked, only its team. 6 comes in, not 5
        await pickLineup(10);
        await edit.click();
        await expect(page.locator('#analysisPickerTeams button')).toHaveText(['Team A']);
        await expect(page.locator('#analysisPickerBody [data-kind="out"] .on')).toHaveText(['2']);
        await expect(page.locator('#analysisPickerBody [data-kind="in"] .on')).toHaveText(['5']);
        await page.locator('#analysisPickerCancel').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2', 'team-a@10:1,5']);
        await edit.click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="5"]').click();
        await page.locator('#analysisPickerBody [data-kind="in"] [data-player="6"]').click();
        await page.locator('#analysisPickerOk').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2', 'team-a@10:1,6']);
        await expect(changed('in')).toHaveText(['#6']);
        await page.locator('#analysisSelected .analysis-delete').click();
        expect(await lineups(page)).toEqual(['team-a@0:1,2']);
        await page.locator('#editorUndo').click();
        await page.locator('#editorRedo').click();
        await page.locator('#editorRedo').click();
        await page.locator('#analysisHelpBtn').click();
        await page.locator('#analysisHelpClose').click();
        await page.locator('#analysisStatsBtn').click();
        await page.locator('#analysisStatsDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#analysisStatsDialog')).not.toHaveClass(/active/);
    });

    test('setup: teams, players, bars, types, keys; problems; events that are lost', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.addEvent('foul', 'team-b', 3);
            ui.analysis.setOnCourt('team-b', 0, ['1']);
            ui.changed();
        });
        await page.locator('#analysisSetupBtn').click();
        const box = page.locator('#analysisSetupContent');
        // Teams: name, color, players; add one, remove Team B
        const teamA = box.locator('.analysis-setup-team').first();
        await teamA.locator('.analysis-name').fill('Lions');
        await teamA.locator('[type=color]').fill('#ff0000');
        await teamA.locator('.analysis-players').fill('1 GK Paul, 2-5, 7 Tom');
        await box.locator('.analysis-add-team').click();
        await expect(box.locator('.analysis-setup-team')).toHaveCount(3);
        await box.locator('.analysis-setup-team').nth(1).locator('.analysis-remove').click();
        // A new bar of events, with a type
        await box.locator('.analysis-add-group').click();
        const bar = box.locator('.analysis-setup-group').last();
        await bar.locator('.analysis-name').fill('Chances');
        await bar.locator('.analysis-add-type').click();
        const type = bar.locator('.analysis-setup-type').first();
        await type.locator('.analysis-name').fill('Shot');
        await type.locator('[type=color]').fill('#00ff00');
        await type.locator('.analysis-pre').fill('4');
        await type.locator('.analysis-post').fill('1');
        await type.locator('.analysis-ask').check();
        await type.locator('.analysis-goal').check();
        // Key fields: the next key pressed; Tab, Enter: not a key; Delete: none
        const key = type.locator('.analysis-typekey');
        await key.focus();
        await key.press('Enter');
        await key.press('Q');
        await expect(key).toHaveValue('Q');
        await key.press('Delete');
        await expect(key).toHaveValue('');
        await key.press('q');
        await key.press('Tab');
        // The kind of a bar: phase shows End key and Opposite
        await bar.locator('.analysis-kind').selectOption('phase');
        await expect(bar.locator('.analysis-endkey-label')).toBeVisible();
        await bar.locator('.analysis-add-type').click();
        await bar.locator('.analysis-setup-type').nth(1).locator('.analysis-opposite').selectOption({ label: 'Shot' });
        await bar.locator('.analysis-setup-type').nth(1).locator('.analysis-remove').click();
        await bar.locator('.analysis-endkey').press('='); // a fixed key
        await page.locator('#analysisSetupSave').click();
        await expect(page.locator('#modalMessage')).toHaveText('The key = (End of Chances) is used by the Studio. Please pick another one.');
        await page.locator('#modalOk').click();
        await bar.locator('.analysis-endkey').press('s'); // a Studio key
        await page.locator('#analysisSetupSave').click();
        await expect(page.locator('#modalMessage')).toHaveText('The key S is used twice: Studio: Change: players out and in and End of Chances.');
        await page.locator('#modalOk').click();
        await bar.locator('.analysis-endkey').press('q'); // twice
        await page.locator('#analysisSetupSave').click();
        await expect(page.locator('#modalMessage')).toHaveText('The key Q is used twice: Shot and End of Chances.');
        await page.locator('#modalOk').click();
        await bar.locator('.analysis-endkey').press('w');
        // The foul of Team B is lost: asks; No keeps the dialog
        await page.locator('#analysisSetupSave').click();
        await expect(page.locator('#modalMessage')).toHaveText('1 event or court change use a removed team, bar or type. Remove them?');
        await page.locator('#modalCancel').click();
        await expect(page.locator('#analysisSetupDialog')).toHaveClass(/active/);
        await page.locator('#analysisSetupSave').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#analysisSetupDialog')).not.toHaveClass(/active/);
        await toast(page, 'Setup saved');
        await expect(page.locator('#analysisCourt .analysis-team-court')).toHaveCount(0); // nobody on the court: no rows
        await expect(page.locator('#analysisButtons [data-type]').last()).toContainText('Shot');
        // The key of the new type works
        await page.keyboard.press('q');
        await page.keyboard.press('Escape');
        expect((await events(page)).map(e => e.replace(/^type-[^/]*/, 'shot'))).toEqual(['shot/team-a@0', 'foul@3']);
        const saved = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.types.find(t => t.name === 'Shot'));
        expect(saved).toMatchObject({ pre: 4, post: 1, ask: true, goal: true, key: 'q' });

        // Only one event lost: "1 event"; then remove a bar, the Futsal setup, cancel and close
        await page.locator('#analysisSetupBtn').click();
        await box.locator('.analysis-setup-group').last().locator('.analysis-setup-row .analysis-remove').first().click();
        await page.locator('#analysisSetupSave').click();
        await expect(page.locator('#modalMessage')).toHaveText('1 event or court change use a removed team, bar or type. Remove them?');
        await page.locator('#modalCancel').click();
        await page.locator('#analysisSetupFutsal').click();
        await expect(box.locator('.analysis-setup-group')).toHaveCount(2);
        await page.locator('#analysisSetupCancel').click();
        await page.keyboard.press('g');
        await page.locator('#analysisSetupClose').click();
        await page.keyboard.press('g');
        await page.locator('#analysisSetupDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#analysisSetupDialog')).not.toHaveClass(/active/);
    });

    test('filter: conditions, groups, NOT, saved filters; results go there', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const a = ui.analysis;
            a.teams[0].players = Analysis.parsePlayers('7 Tom, 10');
            a.teams[1].players = [];
            a.setOnCourt('team-a', 0, ['7']);
            a.addEvent('offense', 'team-a', 2);
            a.addEvent('defense', 'team-a', 20);
            const goal = a.addEvent('goal', 'team-a', 15);
            a.updateEvent(goal.id, { players: ['team-a:7'], note: 'Top' });
            a.addEvent('foul', 'team-b', 30);
            ui.changed();
        });
        await page.keyboard.press('e');
        const tree = page.locator('#analysisFilterTree');
        await expect(page.locator('#analysisResultsSummary')).toHaveText('2 events match · 2 scenes · 0:24.00 in all');
        // One condition: type is Goal
        await tree.locator('.analysis-add-condition').click();
        await tree.locator('.analysis-value').selectOption('goal');
        await expect(page.locator('#analysisResultsSummary')).toHaveText('1 event match · 1 scene · 0:12.00 in all');
        await expect(page.locator('#analysisResultsList .analysis-result')).toHaveText(['0:15.00  Goal · Team A · #7 Tom — Top']);
        // Every kind of field
        const field = tree.locator('.analysis-field');
        await expect(field.locator('option')).toHaveText(['Event is', 'Phase is', 'Team of the event is', 'Player involved', 'Player on the court', 'Has a note']);
        await expect(field).toHaveValue('event');
        await expect(tree.locator('.analysis-value option')).toHaveText(['Standard', 'Foul', 'Goal']);
        // A phase asked for: the phases are listed
        await field.selectOption('phase');
        await expect(tree.locator('.analysis-value option')).toHaveText(['Offense', 'Defense', 'Transition Offense', 'Transition Defense']);
        await tree.locator('.analysis-value').selectOption('defense');
        // Also Offense of Team A: for Team B that is Defense (the opposite phase)
        await expect(page.locator('#analysisResultsSummary')).toHaveText('2 events match · 1 scene · 0:38.00 in all');
        await field.selectOption('event');
        await expect(tree.locator('.analysis-value')).toHaveValue('standard');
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
        await field.selectOption('note');
        await expect(page.locator('#analysisResultsSummary')).toContainText('1 event match');
        await field.selectOption('involved');
        await expect(tree.locator('.analysis-value option')).toHaveText(['#7 Tom', '#10']);
        await tree.locator('.analysis-value').selectOption('10');
        await expect(page.locator('#analysisResultsSummary')).toContainText('0 events match');
        await expect(page.locator('#analysisExportBtn')).toBeDisabled();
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

        // Per player: the scenes of each player; the basis; the team
        await page.locator('#analysisExportFor [data-for="players"]').click();
        await expect(page.locator('#analysisPerPlayer')).toBeVisible();
        await expect(page.locator('#analysisResultsSummary')).toHaveText('1 event match · 1 scene · 1 player · 0:12.00 in all');
        await page.locator('#analysisExportBasis').selectOption('court');
        await page.locator('#analysisExportTeam').selectOption('team-b');
        await expect(page.locator('#analysisResultsSummary')).toHaveText('1 event match · 0 scenes · 0 players · 0:00.00 in all');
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
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_analysisExport')))).toMatchObject({ mode: 'fast', for: 'players', team: 'team-b', basis: 'court' });
        await page.locator('#analysisFilterBtn').click();
        await page.locator('#analysisFilterClose').click();
        await page.locator('#analysisFilterBtn').click();
        await page.locator('#analysisFilterCancel').click();
        await page.locator('#analysisFilterBtn').click();
        await page.locator('#analysisFilterDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#analysisFilterDialog')).not.toHaveClass(/active/);
    });

    test('play the scenes of the filter one after another', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.analysisMomentPre = 0.5;
            app.settings.analysisMomentPost = 0.5;
            const ui = app.editorUI.analysis;
            ui.analysis.addEvent('foul', 'team-a', 3);
            ui.analysis.addEvent('standard', null, 10);
            ui.changed();
        });
        await page.locator('#analysisPlayBtn').click();
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('1/2 · Foul · Team A');
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('2/2 · Standard', { timeout: 5000 });
        await toast(page, 'All scenes played');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        // L, then L stops; Escape stops too
        await page.keyboard.press('l');
        await expect(page.locator('#analysisPlaylistBadge')).toBeVisible();
        await page.keyboard.press('l');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        await page.keyboard.press('e');
        await page.locator('#analysisFilterPlay').click();
        await expect(page.locator('#analysisPlaylistBadge')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
        // Nothing matches
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.filter = { op: 'all', not: true, items: [] };
            ui.startPlaylist();
        });
        await toast(page, 'No scene matches the filter');
        // While playing: a note shows in the badge
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.filter = Analysis.emptyFilter();
            ui.analysis.events[0].note = 'Too late';
            ui.startPlaylist();
        });
        await expect(page.locator('#analysisPlaylistBadge')).toHaveText('1/2 · Foul · Team A — Too late');
        // Another video: playing stops
        await addMjpegVideo(page, { id: 'fv_m2', frames: 4, duration: 4, camera: 'cam9' });
        await openStudio(page, 'fv_m2');
        await expect(page.locator('#analysisPlaylistBadge')).toBeHidden();
    });

    test('export: fast cut, recorded with text, a package, one per player; cancel; errors', async ({ page }) => {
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
        const exportAs = async (mode, perPlayer = false) => {
            await page.keyboard.press('e');
            await page.locator(`#analysisExportFor [data-for="${perPlayer ? 'players' : 'all'}"]`).click();
            await page.locator(`#analysisExportMode [data-mode="${mode}"]`).click();
            const download = page.waitForEvent('download', { timeout: 60000 });
            await page.locator('#analysisExportBtn').click();
            return (await download).suggestedFilename();
        };
        expect(await exportAs('fast')).toMatch(/^Cam 2-[0-9-]+-scenes\.webm$/);
        await toast(page, 'Exported Cam 2-');
        expect(await exportAs('package')).toMatch(/-scenes\.zip$/);
        expect(await exportAs('fast', true)).toBe('07.webm'); // one player with scenes: one file
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.analysis.exportOptions.basis = 'court'; });
        await page.evaluate(() => {
            const a = window.sportsDashcamApp.editorUI.analysis.analysis;
            a.setOnCourt('team-a', 0, ['1', '2']);
        });
        expect(await exportAs('fast', true)).toMatch(/-players\.zip$/);
        expect(await exportAs('recorded')).toMatch(/-scenes\.webm$/);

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
        await page.keyboard.press('e');
        await page.locator('#analysisExportFor [data-for="all"]').click();
        await page.locator('#analysisExportMode [data-mode="recorded"]').click();
        await page.locator('#analysisExportBtn').click();
        await expect(page.locator('#editorExportOverlay')).toBeVisible();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.exporter.cancel());
        await expect(page.locator('#editorExportOverlay')).toBeHidden({ timeout: 20000 });
        // An error: a toast
        await page.evaluate(() => { window.sportsDashcamApp.cacheManager.getClip = async () => { throw new Error('gone'); }; });
        await page.keyboard.press('e');
        await page.locator('#analysisExportBtn').click();
        await toast(page, 'Export failed: gone');
    });

    test('stats, CSV, save to a file and load it', async ({ page }) => {
        await addMjpegVideo(page);
        await openStudio(page, 'fv_m');
        await page.locator('#analysisStatsBtn').click();
        await expect(page.locator('#analysisStatsContent')).toContainText('Nothing marked yet.');
        await page.locator('#analysisStatsClose').click();
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.analysis.setOnCourt('team-a', 0, ['7']);
            ui.analysis.addEvent('offense', 'team-a', 0);
            ui.analysis.addEvent('defense', null, 10);
            ui.analysis.addEvent('goal', 'team-a', 5);
            ui.analysis.addEvent('foul', null, 6);
            ui.changed();
        });
        await page.keyboard.press('i');
        await expect(page.locator('#analysisStatsContent table').first()).toContainText('Offense');
        await expect(page.locator('#analysisStatsContent')).toContainText('#7');
        let download = page.waitForEvent('download');
        await page.locator('#analysisStatsCsv').click();
        expect((await download).suggestedFilename()).toMatch(/^Cam-[0-9-]+-stats\.csv$/);
        await page.locator('#analysisStatsClose').click();

        download = page.waitForEvent('download');
        await page.locator('#analysisSaveBtn').click();
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/^Cam-[0-9-]+\.analysis\.json$/);
        const text = require('fs').readFileSync(await file.path(), 'utf8');

        // Load: a broken file; a file of another video into one with events (asked)
        const load = async (name, content) => {
            const chooser = page.waitForEvent('filechooser');
            await page.locator('#analysisLoadBtn').click();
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

    test('the parts of a match: join them, with their analyses', async ({ page }) => {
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
        await expect(page.locator('#analysisJoinBtn')).toBeHidden();
        await openStudio(page, 'p2');
        await expect(page.locator('#analysisJoinBtn')).toBeVisible();
        await page.locator('#analysisJoinBtn').click();
        await expect(page.locator('#modalMessage')).toHaveText('Join 2 parts (0:08.00) into one video? The parts stay.');
        await page.locator('#modalCancel').click();
        await page.locator('#analysisJoinBtn').click();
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
        await page.locator('#analysisJoinBtn').click();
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
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.exportOptions.mode)).toBe('fast');
        await page.evaluate(() => localStorage.setItem('sportsDashcam_analysisExport', '{"mode":"package"}'));
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.exportOptions.mode)).toBe('package');
        await expect(page.locator('#studioTab')).toHaveClass(/active/);
        // Open in Studio from the video player
        await addMjpegVideo(page);
        await page.locator('#fullVideosTab').click();
        await page.locator('#fullVideosList .tag-details').first().click();
        await page.locator('#openInStudio').click();
        await expect(page.locator('#analysisPanel')).toBeVisible();
        // Settings: seconds before and after
        await page.locator('#settingsBtn').click();
        await page.locator('#editorSettingsTab').click();
        await page.locator('#analysisMomentPre').fill('400');
        await page.locator('#saveSettings').click();
        await expect(page.locator('#settingsDialog')).toHaveClass(/active/);
        await page.locator('#analysisMomentPre').fill('8');
        await page.locator('#saveSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.analysisMomentPre)).toBe(8);
    });
});

