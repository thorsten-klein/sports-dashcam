const { test, expect } = require('./test-config');

// List tab: "Player Matrix …". A line for each player, columns for each phase
// (with "All") and event. A value counts the events in that phase while the
// player is on the court. A click on a value filters the List.

async function ready(page, width = 1400) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    // A 20 s full video in the Studio.
    // Team A: #7 and #10 on the court, at 10 s #3 comes for #10. Team B: #5.
    // Team A in offense from 0 s, in defense from 10 s.
    // Events: goal (A) at 2 s, foul (A) at 4 s, goal (A) at 12 s, kick-in (B) at 14 s.
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fv_mx', 'cam1', Array(20).fill(frame),
            { type: 'mjpeg-full-video', frameCount: 20, duration: 20, startTime: start, endTime: start + 20000 });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_mx', type: 'mjpeg-full-video', duration: 20, frameCount: 20 }, start);
        await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
        const ui = app.editorUI.analysis;
        ui.change(a => {
            a.setOnCourt('team-a', 0, ['7', '10']);
            a.setOnCourt('team-a', 10, ['7', '3']);
            a.setOnCourt('team-b', 0, ['5']);
            a.addEvent('offense', 'team-a', 0);
            a.addEvent('defense', 'team-a', 10);
            a.addEvent('goal', 'team-a', 2);
            a.addEvent('foul', 'team-a', 4);
            a.addEvent('goal', 'team-a', 12);
            a.addEvent('kick-in', 'team-b', 14);
        });
        ui.openTab('list', true);
    });
    await page.locator('#analysisListMoreBtn').click(); // the Player Matrix is under "More"
}

/** The values of the matrix: { '#7': { 'Offense · All': 2, ... } }. Zero fields: 0. */
const values = (page) => page.evaluate(() => {
    const out = {};
    document.querySelectorAll('#analysisMatrixTable tbody tr').forEach(row => {
        const number = `#${row.querySelector('.analysis-player').textContent}`;
        out[number] = {};
        row.querySelectorAll('.analysis-matrix-field').forEach(field => {
            const [, phase, event, count] = field.title.match(/ · (.+) · (.+): (\d+)$/);
            out[number][`${phase} · ${event}`] = Number(count);
        });
    });
    return out;
});

const dialog = (page) => page.locator('#analysisMatrixDialog');

test.describe('Player Matrix', () => {
    test('counts each phase × event while on the court; All; the other team sees the opposite phase', async ({ page }) => {
        await ready(page);
        await page.locator('#analysisMatrixBtn').click();
        await expect(dialog(page)).toHaveClass(/active/);
        // The head: 4 phases (not "Paused"), each with All and the 9 events
        await expect(page.locator('.analysis-matrix-phase')).toHaveText(['Offense', 'Defense', 'Transition Offense', 'Transition Defense']);
        await expect(page.locator('.analysis-matrix-event')).toHaveCount(40);
        await expect(page.locator('.analysis-matrix-event.all')).toHaveCount(4);
        await expect(page.locator('.analysis-matrix-event').first()).toHaveText('All');

        // Team A
        let v = await values(page);
        expect(v['#7']['Offense · All']).toBe(2);
        expect(v['#7']['Offense · Goal']).toBe(1);
        expect(v['#7']['Offense · Foul']).toBe(1);
        expect(v['#7']['Defense · All']).toBe(2);
        expect(v['#7']['Defense · Kick-in']).toBe(1);
        expect(v['#10']['Offense · All']).toBe(2);
        expect(v['#10']['Defense · All']).toBe(0); // off the court then
        expect(v['#3']['Offense · All']).toBe(0); // not yet on the court
        expect(v['#3']['Defense · Goal']).toBe(1);
        expect(v['#1']['Offense · All']).toBe(0);

        // Team B: in defense while A is in offense, and the other way round
        await page.locator('#analysisMatrixTeam').selectOption('team-b');
        v = await values(page);
        expect(v['#5']['Defense · All']).toBe(2);
        expect(v['#5']['Offense · All']).toBe(2);
        expect(v['#5']['Offense · Kick-in']).toBe(1);
        expect(v['#5']['Transition Offense · All']).toBe(0);
    });

    test('zero is a dash and not a button; a value is centered in its field', async ({ page }) => {
        await ready(page);
        await page.locator('#analysisMatrixBtn').click();
        const row = page.locator('#analysisMatrixTable tbody tr').filter({ has: page.locator('.analysis-player', { hasText: /^3$/ }) });
        // Bug: a field with "–" could be clicked
        const zero = row.locator('.analysis-matrix-field.zero').first();
        await expect(zero).toHaveText('–');
        expect(await zero.evaluate(el => el.tagName)).toBe('SPAN');
        await zero.click();
        await expect(dialog(page)).toHaveClass(/active/); // nothing happened
        // A value: a button, its number in the middle of the field
        const field = row.locator('button.analysis-matrix-field').first();
        await expect(field).toHaveText('2');
        const [cell, value] = await Promise.all([
            field.locator('xpath=..').boundingBox(),
            field.locator('.analysis-matrix-value').boundingBox()
        ]);
        expect(Math.abs((cell.x + cell.width / 2) - (value.x + value.width / 2))).toBeLessThan(2);
        expect(Math.abs((cell.y + cell.height / 2) - (value.y + value.height / 2))).toBeLessThan(2);
    });

    test('the first column stays when the table scrolls sideways', async ({ page }) => {
        await ready(page, 820);
        await page.locator('#analysisMatrixBtn').click();
        const first = page.locator('#analysisMatrixTable tbody .analysis-matrix-player').first();
        // The dialog opens with a short animation: wait for its end
        await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
        const before = await first.boundingBox();
        const scrolled = await page.locator('#analysisMatrixTable').evaluate(table => {
            const box = table.parentElement;
            box.scrollLeft = 400;
            return box.scrollLeft;
        });
        expect(scrolled).toBeGreaterThan(0); // it is wider than the screen
        const after = await first.boundingBox();
        expect(Math.abs(after.x - before.x)).toBeLessThan(1);
        // Nothing lies over it: the name is on top
        expect(await first.evaluate(el => {
            const b = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(b.left + 4, b.top + b.height / 2));
        })).toBe(true);
    });

    test('a click on a value: its filter in the List, the dialog closes', async ({ page }) => {
        await ready(page);
        await page.locator('#analysisMatrixBtn').click();
        const row = page.locator('#analysisMatrixTable tbody tr').filter({ has: page.locator('.analysis-player', { hasText: /^7$/ }) });
        await row.locator('button.analysis-matrix-field[title*="· Defense · All:"]').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        const filter = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.filter);
        expect(filter.items.slice(1)).toEqual([
            { field: 'during', value: 'defense', team: 'team-a', not: false },
            { field: 'player', value: '7', team: 'team-a', not: false }
        ]);
        expect(filter.items[0].op).toBe('any'); // All: any event
        // The List shows the two events: the goal at 12 s and the kick-in at 14 s
        await expect(page.locator('#analysisPanelList')).toBeVisible();
        await expect(page.locator('#analysisPanelList .analysis-list-item')).toHaveCount(2);
        // One event only: just its type
        await page.locator('#analysisMatrixBtn').click();
        await row.locator('button.analysis-matrix-field[title*="· Offense · Foul:"]').click();
        const one = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.filter);
        expect(one.items[0]).toEqual({ field: 'type', value: 'foul', not: false });
        await expect(page.locator('#analysisPanelList .analysis-list-item')).toHaveCount(1);
    });

    test('a team without players; the close button', async ({ page }) => {
        await ready(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { a.team('team-b').players = []; }));
        await page.locator('#analysisMatrixBtn').click();
        await page.locator('#analysisMatrixTeam').selectOption('team-b');
        await expect(page.locator('#analysisMatrixTable tbody')).toHaveText('This team has no players.');
        await page.locator('#analysisMatrixClose').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
    });
});

test.describe('Collections that fill themselves', () => {
    const count = (page) => page.locator('#analysisCollectionCount');
    const addEvent = (page, type, time) => page.evaluate(([type, time]) => {
        window.sportsDashcamApp.editorUI.analysis.change(a => a.addEvent(type, 'team-a', time));
    }, [type, time]);

    test('From Basic Filter: the List\'s filter; new and changed events join or leave; a dropped one stays out', async ({ page }) => {
        await ready(page);
        await page.locator('#analysisListFilters [data-kind-chip="event"]').click();
        await page.locator('#analysisListFilters .analysis-jump-chip', { hasText: 'Goal' }).first().click();
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await page.locator('#analysisCollectionManage').click();
        await page.locator('#analysisManageFromBasic').click();
        // The dialog: its name (the filter), and the Basic filter of the List to change
        const edit = page.locator('#analysisCollectionEditDialog');
        await expect(edit).toHaveClass(/active/);
        await expect(page.locator('#analysisCollectionEditName')).toHaveValue('Type: Events · Events: Goal');
        await expect(page.locator('#analysisCollectionEditName')).not.toBeFocused(); // no keyboard on a tablet
        await expect(page.locator('#analysisCollectionEditCount')).toHaveText('2 items now');
        const chips = page.locator('#analysisCollectionEditFilters');
        await expect(chips.locator('[data-kind-chip]')).toHaveText(['All', 'Phases', 'Events', 'Scenes']);
        // A chip more: Foul too (the List keeps its own filter)
        await chips.locator('.analysis-jump-chip', { hasText: 'Foul' }).first().click();
        await expect(page.locator('#analysisCollectionEditCount')).toHaveText('3 items now');
        await chips.locator('.analysis-jump-chip', { hasText: 'Foul' }).first().click();
        await expect(page.locator('#analysisCollectionEditCount')).toHaveText('2 items now');
        await page.locator('#analysisCollectionEditSave').click();
        await expect(edit).not.toHaveClass(/active/);
        expect(await page.evaluate(() => [...window.sportsDashcamApp.editorUI.analysis.jumpTypes])).toEqual(['goal']);
        await expect(page.locator('#analysisCollectionSelect option:checked')).toHaveText('Type: Events · Events: Goal · 2');
        await expect(count(page)).toHaveText('2 items');
        // A new goal: in it; a goal that is a foul now: out
        await addEvent(page, 'goal', 16);
        await expect(count(page)).toHaveText('3 items');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => a.updateEvent(a.events.find(e => e.typeId === 'goal').id, { typeId: 'foul' }));
        });
        await expect(count(page)).toHaveText('2 items');
        // Dropped by hand: it does not come back
        await page.locator('#analysisCollectionsList .analysis-list-menu').first().click();
        await page.locator('.context-menu-item', { hasText: 'Drop from collection' }).click();
        await expect(count(page)).toHaveText('1 item');
        await addEvent(page, 'foul', 18);
        await expect(count(page)).toHaveText('1 item');
        // The List's filter can change: the collection keeps its own
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.jumpTypes.clear());
        await addEvent(page, 'goal', 19);
        await expect(count(page)).toHaveText('2 items');
        // Saved with its rule; marked in the manager
        const saved = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.toJSON().collections[0]);
        expect(saved.rule).toMatchObject({ kind: 'basic', kinds: ['event'], types: ['goal'] });
        expect(saved.dropped).toHaveLength(1);
        // Rules of older versions: saved scenes were "label"
        expect(await page.evaluate(() => AnalysisUI.ruleKinds({ kinds: ['event', 'label'] }))).toEqual(['event', 'scene']);
        await page.locator('#analysisCollectionManage').click();
        await expect(page.locator('#analysisManageRows .analysis-manage-auto')).toHaveCount(1);
        // Edit: another name, and Fouls instead of Goals; Cancel keeps all
        await page.locator('#analysisManageRows .analysis-lineup-row').first().getByTitle('Edit').click();
        await expect(page.locator('#analysisCollectionEditName')).toHaveValue('Type: Events · Events: Goal');
        await chips.locator('.analysis-jump-chip', { hasText: 'Foul' }).first().click();
        await chips.locator('.analysis-jump-chip', { hasText: 'Goal' }).first().click();
        await page.locator('#analysisCollectionEditCancel').click();
        await expect(page.locator('#analysisManageDialog')).toHaveClass(/active/); // back to all collections
        await expect(count(page)).toHaveText('2 items');
        await page.locator('#analysisManageRows .analysis-lineup-row').first().getByTitle('Edit').click();
        await page.locator('#analysisCollectionEditName').fill('Fouls');
        await chips.locator('.analysis-jump-chip', { hasText: 'Foul' }).first().click();
        await chips.locator('.analysis-jump-chip', { hasText: 'Goal' }).first().click();
        await page.locator('#analysisCollectionEditSave').click();
        await expect(edit).not.toHaveClass(/active/);
        await expect(page.locator('#analysisManageRows')).toContainText('Fouls (3 items)');
        await page.locator('#analysisManageDone').click();
        // The fouls (3: two from the setup, one at 18 s; one was a goal), not the dropped one
        await expect(page.locator('#analysisCollectionSelect option:checked')).toHaveText(/^Fouls · /);
        await expect(count(page)).toHaveText('3 items');
    });

    test('From Player Matrix: a field becomes a collection; a new event of that field joins it', async ({ page }) => {
        await ready(page);
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await page.locator('#analysisCollectionManage').click();
        await page.locator('#analysisManageFromMatrix').click();
        await expect(dialog(page)).toHaveClass(/active/);
        await expect(page.locator('#analysisMatrixPick')).toBeVisible();
        const row = page.locator('#analysisMatrixTable tbody tr', { has: page.locator('.analysis-player', { hasText: /^7$/ }) });
        // Also a "–" field can be picked here; one or more, on and off; Apply at the bottom, which does not scroll
        const apply = page.locator('#analysisMatrixApply');
        await expect(apply).toBeDisabled();
        const goal = row.locator('button.analysis-matrix-field[title$="· Offense · Goal: 1"]');
        const kick = row.locator('button.analysis-matrix-field[title$="· Defense · Kick-in: 1"]');
        const zero = row.locator('button.analysis-matrix-field.zero').first();
        await expect(zero).toBeVisible();
        await zero.click();
        await expect(zero).toHaveClass(/picked/);
        await zero.click();
        await expect(zero).not.toHaveClass(/picked/);
        await goal.click();
        await kick.click();
        await expect(page.locator('#analysisMatrixPicked')).toHaveText('2 fields picked');
        const actions = await page.locator('#analysisMatrixActions').boundingBox();
        await page.locator('.analysis-matrix-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; });
        expect(await page.locator('#analysisMatrixActions').boundingBox()).toEqual(actions);
        await apply.click();
        await expect(page.locator('#modalInput')).toHaveValue(/#7.* · Offense · Goal \+ #7.* · Defense · Kick-in$/);
        await page.locator('#modalOk').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        // The scenes of either field
        await expect(count(page)).toHaveText('2 items');
        // Another goal in offense with #7 on the court: it joins
        await addEvent(page, 'goal', 6);
        await expect(count(page)).toHaveText('3 items');
        // A goal in defense: neither field
        await addEvent(page, 'goal', 15);
        await expect(count(page)).toHaveText('3 items');
        // The matrix by its own button: a field shows in the List again, no new collection
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await page.locator('#analysisMatrixBtn').click();
        await expect(page.locator('#analysisMatrixPick')).toBeHidden();
        await expect(page.locator('#analysisMatrixActions')).toBeHidden();
    });

    test('a collection name has at most 80 characters: typed, suggested, and in the model', async ({ page }) => {
        await ready(page);
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        await page.locator('#analysisCollectionManage').click();
        // Typed in the question: cut at 80
        await page.locator('#analysisManageNew').click();
        await page.locator('#modalInput').fill('x'.repeat(100));
        await expect(page.locator('#modalInput')).toHaveValue('x'.repeat(80));
        await page.locator('#modalOk').click();
        // Many fields of the matrix: the suggested name is cut too
        await page.locator('#analysisManageFromMatrix').click();
        const fields = page.locator('#analysisMatrixTable button.analysis-matrix-field');
        for (let i = 0; i < 6; i++) await fields.nth(i).click();
        await page.locator('#analysisMatrixApply').click();
        expect((await page.locator('#modalInput').inputValue()).length).toBe(80);
        await page.locator('#modalOk').click();
        // The Edit field
        await page.locator('#analysisCollectionManage').click();
        await page.locator('#analysisManageRows .analysis-lineup-row').first().getByTitle('Edit').click();
        await page.locator('#analysisCollectionEditName').fill('y'.repeat(100));
        await expect(page.locator('#analysisCollectionEditName')).toHaveValue('y'.repeat(80));
        // The model: also a name from elsewhere (a file)
        const names = await page.evaluate(() => {
            const a = window.sportsDashcamApp.editorUI.analysis.analysis;
            const id = a.addCollection('z'.repeat(100));
            a.renameCollection(id, 'w'.repeat(100));
            const loaded = new Analysis({ collections: [{ id: 'c1', name: 'v'.repeat(100), events: [] }] });
            return [...a.collections, ...loaded.collections].map(c => c.name.length);
        });
        expect(Math.max(...names)).toBe(80);
        // Other prompts: no limit
        await page.locator('#analysisCollectionEditCancel').click();
        await page.locator('#analysisManageDone').click();
        const free = await page.evaluate(async () => {
            const asked = Modal.prompt('', { title: 'Free' });
            document.getElementById('modalInput').value = 'q'.repeat(100);
            document.getElementById('modalOk').click();
            return (await asked).length;
        });
        expect(free).toBe(100);
    });
});
