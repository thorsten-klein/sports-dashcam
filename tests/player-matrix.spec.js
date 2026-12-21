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
