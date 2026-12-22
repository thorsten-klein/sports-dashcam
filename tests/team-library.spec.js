const { test, expect } = require('./test-config');

// Teams in the settings (TeamLibrary, TeamSettings), and in the Studio:
// a video takes a team with its squad; "Players for this game" picks who
// plays and the numbers. A new number moves the player's events along.

const KEY = 'sportsDashcam_teams';
const squad = [
    { id: 'p7', number: '7', name: 'Tom' },
    { id: 'p10', number: '10', name: 'Max' },
    { id: 'p3', number: '3', name: 'Ben' },
    { id: 'px', number: '', name: 'No number' }
];

async function ready(page, teams = null) {
    await page.goto('/');
    await page.evaluate(({ KEY, teams }) => {
        localStorage.clear();
        if (teams) localStorage.setItem(KEY, JSON.stringify(teams));
    }, { KEY, teams });
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

async function studio(page) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const frames = [];
        for (let i = 0; i < 20; i++) frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fv_team', 'cam1', frames, { type: 'mjpeg-full-video', frameCount: 20, duration: 2, startTime: start, endTime: start + 2000 });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_team', type: 'mjpeg-full-video', duration: 2, frameCount: 20 }, start);
        await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
        app.editorUI.analysis.openTab('settings', true);
    });
    await expect(page.locator('#analysisSetupTeams .analysis-team-lib').first()).toBeVisible();
}

const saved = (page) => page.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY)), KEY);
const team = (page, i = 0) => page.evaluate((i) => JSON.parse(JSON.stringify(window.sportsDashcamApp.editorUI.analysis.analysis.teams[i])), i);
const row = (page, name) => page.locator('.analysis-squad-row', { hasText: name });

test.describe('Teams in the settings', () => {
    test('a team with its squad: default numbers, sorted, kept; a taken number is refused; delete', async ({ page }) => {
        await ready(page);
        await page.evaluate(() => window.sportsDashcamApp.settingsController.open());
        await page.locator('#teamsSettingsTab').click();
        await expect(page.locator('#teamLibList')).toContainText('No teams yet.');
        await page.locator('#teamLibAdd').click();
        await page.locator('.team-lib-name').fill('Eagles');
        await page.locator('.team-lib-name').press('Tab');
        // One of the 20 colors
        await page.locator('.team-lib-head .team-color-btn').click();
        await expect(page.locator('.context-menu .team-colors .editor-color')).toHaveCount(20);
        await page.locator('.context-menu .team-colors .editor-color').nth(9).click();
        // Three players: the next number is taken for each
        for (let i = 0; i < 3; i++) await page.locator('.team-lib-add').click();
        await expect(page.locator('.team-lib-number')).toHaveCount(3);
        expect(await page.locator('.team-lib-number').evaluateAll(list => list.map(i => i.value))).toEqual(['1', '2', '3']);
        // A name, and another number: the list is sorted again
        await page.locator('.team-lib-player-name').first().fill('  Tom   Big ');
        await page.locator('.team-lib-player-name').first().press('Tab');
        await page.locator('.team-lib-number').first().fill('9');
        await page.locator('.team-lib-number').first().press('Tab');
        expect(await page.locator('.team-lib-number').evaluateAll(list => list.map(i => i.value))).toEqual(['2', '3', '9']);
        let teams = await saved(page);
        expect(teams[0]).toMatchObject({ name: 'Eagles', color: '#43a047' });
        expect(teams[0].squad.map(p => [p.number, p.name])).toEqual([['2', ''], ['3', ''], ['9', 'Tom Big']]);
        // A number of another player: refused, the old one stays
        await page.locator('.team-lib-number').first().fill('3');
        await page.locator('.team-lib-number').first().press('Tab');
        await expect(page.locator('#modalMessage')).toHaveText('#3 is already in the squad.');
        await page.locator('#modalOk').click();
        expect(await page.locator('.team-lib-number').first().inputValue()).toBe('2');
        // Remove a player, then the team (asked first)
        await page.locator('.team-lib-player-remove').first().click();
        await expect(page.locator('.team-lib-number')).toHaveCount(2);
        await page.locator('.team-lib-remove').click();
        await expect(page.locator('#modalMessage')).toHaveText('Delete the team Eagles? No video uses it.');
        await page.locator('#modalOk').click();
        await expect(page.locator('#teamLibList')).toContainText('No teams yet.');
        expect(await saved(page)).toEqual([]);
    });

    test('broken saved data: no teams', async ({ page }) => {
        await ready(page);
        await page.evaluate((KEY) => localStorage.setItem(KEY, '{bad'), KEY);
        expect(await page.evaluate(() => TeamLibrary.load())).toEqual([]);
        expect(await page.evaluate(() => TeamLibrary.team('nope'))).toBe(null);
    });
});

test.describe('Studio: a team from the settings, players for this game', () => {
    test('take a team: name, color and squad; pick who plays; change a number; own team again', async ({ page }) => {
        await ready(page, [{ id: 'eagles', name: 'Eagles', color: '#22c55e', squad }]);
        await studio(page);
        const lib = page.locator('#analysisSetupTeams .analysis-team-lib').first();
        await expect(lib.locator('option')).toHaveText(['Own team (not from the settings)', 'Team: Eagles']);
        await expect(page.locator('#analysisSetupTeams .analysis-squad').first()).toBeHidden();
        await lib.selectOption('eagles');
        // The dialog opens at once
        await expect(page.locator('#analysisSquadDialog')).toHaveClass(/active/);
        await expect(page.locator('#analysisSquadTitle')).toHaveText('Players for this game: Eagles');
        let t = await team(page);
        expect(t).toMatchObject({ name: 'Eagles', color: '#22c55e', library: 'eagles' });
        // Sorted by number; players without a number do not come along
        expect(t.players.map(p => [p.number, p.name, p.sid])).toEqual([['3', 'Ben', 'p3'], ['7', 'Tom', 'p7'], ['10', 'Max', 'p10']]);
        await expect(row(page, 'No number').locator('input[type=checkbox]')).not.toBeChecked();

        // Tom has events, a court change, a collection and a filter: his new number goes along
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => {
                const id = a.teams[0].id;
                const e = a.addEvent(a.types.find(x => x.id === 'foul').id, id, 1);
                e.players = [`${id}:7`];
                a.setOnCourt(id, 0.5, ['7', '10']);
                a.lineups[0].wrong = { out: ['7'], into: [] };
                a.collections.push({ id: `${id}:7`, name: '', events: [e.id] });
                a.filter = { op: 'all', not: false, items: [{ field: 'player', team: id, value: '7', not: false }] };
            });
        });
        await row(page, 'Tom').locator('.analysis-squad-number').fill('8');
        await row(page, 'Tom').locator('.analysis-squad-number').press('Tab');
        const moved = await page.evaluate(() => {
            const a = window.sportsDashcamApp.editorUI.analysis.analysis;
            return { events: a.events.filter(e => e.typeId === 'foul').map(e => e.players), court: a.lineups.map(l => [l.players, l.wrong]), collection: a.collections.map(c => c.id), filter: a.filter.items[0].value };
        });
        const id = (await team(page)).id;
        expect(moved).toEqual({ events: [[`${id}:8`]], court: [[['8', '10'], { out: ['8'], into: [] }]], collection: [`${id}:8`], filter: '8' });
        await expect(row(page, 'Tom').locator('.analysis-squad-number')).toHaveAttribute('title', 'Number in this game (default: 7)');
        // A number that is taken, or none: refused with a message
        await row(page, 'Max').locator('.analysis-squad-number').fill('8');
        await row(page, 'Max').locator('.analysis-squad-number').press('Tab');
        await expect(page.locator('#analysisSquadInfo')).toHaveText('#8 is already in this game.');
        await expect(row(page, 'Max').locator('.analysis-squad-number')).toHaveValue('10');
        await row(page, 'Max').locator('.analysis-squad-number').fill('');
        await row(page, 'Max').locator('.analysis-squad-number').press('Tab');
        await expect(page.locator('#analysisSquadInfo')).toHaveText('Enter a number.');

        // Ben does not play; a player without a number gets one, then plays
        await row(page, 'Ben').locator('input[type=checkbox]').click();
        await expect.poll(async () => (await team(page)).players.map(p => p.name)).toEqual(['Tom', 'Max']);
        const none = row(page, 'No number');
        await none.locator('input[type=checkbox]').click();
        await expect(page.locator('#analysisSquadInfo')).toHaveText('Enter a number.');
        await expect(none.locator('input[type=checkbox]')).not.toBeChecked();
        await none.locator('.analysis-squad-number').fill('21');
        await none.locator('.analysis-squad-number').press('Tab');
        await none.locator('input[type=checkbox]').click();
        await expect.poll(async () => (await team(page)).players.map(p => p.number)).toEqual(['8', '10', '21']);

        // None (Tom and Max are used: asked first), then All
        await page.locator('#analysisSquadNone').click();
        await expect(page.locator('#modalMessage')).toHaveText('2 of them are used in this video. Remove all anyway?');
        await page.locator('#modalOk').click();
        await expect.poll(async () => (await team(page)).players.length).toBe(0);
        // Closed and opened again (by its button): the typed number is gone, so one gets none
        await page.locator('#analysisSquadDone').click();
        await expect(page.locator('#analysisSquadDialog')).not.toHaveClass(/active/);
        await expect(page.locator('#analysisSetupTeams .analysis-squad').first()).toBeVisible();
        await page.locator('#analysisSetupTeams .analysis-squad').first().click();
        await expect(page.locator('#analysisSquadDialog')).toHaveClass(/active/);
        await page.locator('#analysisSquadAll').click();
        await expect.poll(async () => (await team(page)).players.map(p => p.number)).toEqual(['3', '7', '10']);
        await expect(page.locator('#analysisSquadInfo')).toHaveText('1 without a free number: give them one.');
        await page.locator('#analysisSquadClose').click();

        // Own team again: no squad any more
        await lib.selectOption('');
        t = await team(page);
        expect(t.library).toBeUndefined();
        expect(t.players.every(p => !p.sid)).toBe(true);
    });

    test('a player of the game who is not in the squad; a team deleted in the settings', async ({ page }) => {
        await ready(page, [{ id: 'eagles', name: 'Eagles', color: '#22c55e', squad }]);
        await studio(page);
        await page.locator('#analysisSetupTeams .analysis-team-lib').first().selectOption('eagles');
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.editPlayers(ui.analysis.teams[0].id, players => players.push({ number: '99', name: '' }));
        });
        const extra = page.locator('.analysis-squad-row', { hasText: 'not in the squad' });
        await expect(extra).toHaveCount(1);
        await expect(extra.locator('.analysis-squad-name')).toHaveClass(/empty/);
        await extra.locator('.analysis-squad-number').fill('98');
        await extra.locator('.analysis-squad-number').press('Tab');
        await expect.poll(async () => (await team(page)).players.map(p => p.number)).toContain('98');
        await page.locator('.analysis-squad-row', { hasText: 'not in the squad' }).locator('input[type=checkbox]').click();
        await expect(page.locator('.analysis-squad-row', { hasText: 'not in the squad' })).toHaveCount(0);
        await page.locator('#analysisSquadDone').click();
        // Deleted in the settings: the video keeps it, the list says so
        await page.evaluate((KEY) => localStorage.setItem(KEY, '[]'), KEY);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.refresh());
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.analysis.setupKey = null; window.sportsDashcamApp.editorUI.analysis.renderSetup(); });
        await expect(page.locator('#analysisSetupTeams .analysis-team-lib').first().locator('option:checked')).toHaveText('(deleted in the settings)');
        // Its squad is gone: only the players of the game are in the dialog
        await page.locator('#analysisSetupTeams .analysis-squad').first().click();
        await expect(page.locator('.analysis-squad-row')).toHaveCount(3);
        await expect(page.locator('.analysis-squad-row', { hasText: 'not in the squad' })).toHaveCount(3);
    });

    test('renumber: not to a taken number, not the same, not a missing player', async ({ page }) => {
        await ready(page);
        const result = await page.evaluate(() => {
            const a = new Analysis({});
            const id = a.teams[0].id;
            return [a.renumber(id, '1', '2'), a.renumber(id, '1', '1'), a.renumber(id, '77', '78'), a.renumber(id, '1', '40'), a.player(id, '40') !== null];
        });
        expect(result).toEqual([false, false, false, true, true]);
    });
});
