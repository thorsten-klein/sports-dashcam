const { test, expect } = require('./test-config');

// Bugs found while building the teams of a video in Video Settings:
// - teams of the settings could not be picked at all;
// - the same team twice had no number; it shall be "Eagles (1)", "Eagles (2)", in its name;
// - the 20 color dots ran out of their menu on a touch screen;
// - a team deleted in the settings stayed in the videos (it shall be removed, after a confirm that names them).

const open = (page) => page.evaluate(() => {
    const app = window.sportsDashcamApp;
    app.itemSettings.open(window.__video, true);
});

const setup = async (page, teams) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async (teams) => {
        const app = window.sportsDashcamApp;
        TeamLibrary.save(teams);
        const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
        await app.cacheManager.storeClip('fv_t', 'cam1', Array(10).fill(frame), { type: 'mjpeg-full-video', frameCount: 10, duration: 1 });
        window.__video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_t', type: 'mjpeg-full-video', duration: 1, frameCount: 10 }, Date.now());
        window.__video.filename = 'Match';
        app.fullVideoManager.saveToStorage();
        // A video without teams yet
        const a = Analysis.load('fv_t');
        a.teams = [];
        a.save('fv_t');
    }, teams);
};

const EAGLES = { id: 'lib_eagles', name: 'Eagles', color: '#1e88e5', squad: [{ number: '7', name: 'Ann' }] };
const HAWKS = { id: 'lib_hawks', name: 'Hawks', color: '#e53935', squad: [] };

const savedTeams = (page) => page.evaluate(() => Analysis.load('fv_t').teams.map(t => ({ name: t.name, library: t.library, color: t.color, players: t.players.length })));

test.describe('Video Settings: teams', () => {
    test('teams of the settings are added, ordered and saved', async ({ page }) => {
        await setup(page, [EAGLES, HAWKS]);
        await open(page);
        const add = page.locator('#itemSettingsTeamAdd');
        await add.click();
        await add.click();
        const rows = page.locator('.item-settings-team');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0).locator('select')).toHaveValue('lib_eagles');
        await expect(rows.nth(1).locator('select')).toHaveValue('lib_hawks');
        // Hawks first
        await rows.nth(1).locator('button[title="Move up"]').click();
        await expect(rows.nth(0).locator('select')).toHaveValue('lib_hawks');
        await page.locator('#saveItemSettings').click();
        await expect.poll(() => savedTeams(page)).toEqual([
            { name: 'Hawks', library: 'lib_hawks', color: '#e53935', players: 0 },
            { name: 'Eagles', library: 'lib_eagles', color: '#1e88e5', players: 1 }
        ]);
    });

    test('the same team twice: (1) and (2) right after the name, in its name', async ({ page }) => {
        await setup(page, [EAGLES]);
        await open(page);
        await page.locator('#itemSettingsTeamAdd').click();
        await page.locator('#itemSettingsTeamAdd').click();
        const selects = page.locator('.item-settings-team select');
        await expect(selects.nth(0).locator('option:checked')).toHaveText('Eagles (1)');
        await expect(selects.nth(1).locator('option:checked')).toHaveText('Eagles (2)');
        await page.locator('#saveItemSettings').click();
        await expect.poll(() => savedTeams(page).then(t => t.map(x => x.name))).toEqual(['Eagles (1)', 'Eagles (2)']);
    });

    test('no teams in the settings: a hint and a button to add one', async ({ page }) => {
        await setup(page, []);
        await open(page);
        await expect(page.locator('.item-settings-no-teams')).toBeVisible();
        await expect(page.locator('#itemSettingsAddTeam')).toBeVisible();
    });

    test('a color of its own for this video', async ({ page }) => {
        await setup(page, [EAGLES]);
        await open(page);
        await page.locator('#itemSettingsTeamAdd').click();
        await page.locator('.item-settings-team .team-color-btn').click();
        const dots = page.locator('.context-menu .team-colors .editor-color');
        await expect(dots).toHaveCount(20);
        await dots.nth(9).click();
        await page.locator('#saveItemSettings').click();
        await expect.poll(() => savedTeams(page).then(t => t[0].color)).toBe('#43a047');
    });

    test('deleted in the settings: the confirm names the video, then it is gone from it', async ({ page }) => {
        await setup(page, [EAGLES, HAWKS]);
        await open(page);
        await page.locator('#itemSettingsTeamAdd').click();
        await page.locator('#saveItemSettings').click();
        await expect.poll(() => savedTeams(page).then(t => t.length)).toBe(1);
        await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
        await page.evaluate(() => window.sportsDashcamApp.settingsController.switchTab('teams'));
        await page.locator('.team-lib-remove').first().click();
        await expect(page.locator('#modalMessage')).toContainText('Match');
        await page.locator('#modalOk').click();
        await expect.poll(() => savedTeams(page)).toEqual([]);
        expect(await page.evaluate(() => TeamLibrary.load().map(t => t.id))).toEqual(['lib_hawks']);
    });
});

test.describe('Video Settings: teams, more', () => {
    test('an own team and one deleted in the settings; another team picked', async ({ page }) => {
        await setup(page, [EAGLES]);
        await page.evaluate(() => {
            const a = Analysis.load('fv_t');
            a.teams = [{ id: 'own', name: 'Lions', color: '#ff0000', players: [] }, { id: 'old', name: 'Gone', color: '#00ff00', library: 'lib_gone', players: [] }];
            a.save('fv_t');
        });
        await open(page);
        const selects = page.locator('.item-settings-team select');
        await expect(selects.nth(0).locator('option:checked')).toHaveText('Own team: Lions');
        await expect(selects.nth(1).locator('option:checked')).toHaveText('(deleted in the settings)');
        await selects.nth(0).selectOption('lib_eagles');
        await expect(selects.nth(0)).toHaveValue('lib_eagles');
        await page.locator('#saveItemSettings').click();
        await expect.poll(() => savedTeams(page).then(t => t.map(x => [x.name, x.library]))).toEqual([['Eagles', 'lib_eagles'], ['Gone', 'lib_gone']]);
    });

    test('"Add a team" opens the Teams settings; back: the new team can be added', async ({ page }) => {
        await setup(page, []);
        await open(page);
        await page.locator('#itemSettingsAddTeam').click();
        await expect(page.locator('#teamsSettingsTab')).toHaveClass(/active/);
        await page.locator('#teamLibAdd').click();
        await page.evaluate(() => window.sportsDashcamApp.settingsController.close());
        await expect(page.locator('#itemSettingsTeamAdd')).toBeVisible();
        await page.locator('#itemSettingsTeamAdd').click();
        await expect(page.locator('.item-settings-team select option:checked')).toHaveText('Team A');
        // Video Settings closed: a change of the teams does nothing here
        await page.locator('#cancelItemSettings').click();
        await page.evaluate(() => window.sportsDashcamApp.itemSettings.teamsChanged());
        expect(await page.evaluate(() => {
            localStorage.setItem(Analysis.SETUP_KEY, '{bad');
            Analysis.dropTeam('nope'); // a broken setup: nothing to change
            return localStorage.getItem(Analysis.SETUP_KEY);
        })).toBe('{bad');
    });

    test('open in the Studio: saved like a change there; deleted in the settings: gone there too', async ({ page }) => {
        await setup(page, [EAGLES]);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.open(app.fullVideoUI.playerItem(window.__video), { tab: 'studio' });
        });
        await open(page);
        await page.locator('#itemSettingsTeamAdd').click();
        await page.locator('#saveItemSettings').click();
        const studioTeams = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.teams.map(t => t.name));
        await expect.poll(studioTeams).toEqual(['Eagles']);
        await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
        await page.evaluate(() => window.sportsDashcamApp.settingsController.switchTab('teams'));
        await page.locator('.team-lib-remove').first().click();
        await page.locator('#modalOk').click();
        await expect.poll(studioTeams).toEqual([]);
    });
});

test.describe('Video Settings: team colors on a touch screen', () => {
    // Firefox has no mobile mode (isMobile)
    test.skip(({ browserName }) => browserName === 'firefox', 'no isMobile in Firefox');
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 800, height: 1200 } });

    test('the 20 color dots stay in their menu', async ({ page }) => {
        await setup(page, [EAGLES]);
        await open(page);
        await page.locator('#itemSettingsTeamAdd').click();
        await page.locator('.item-settings-team .team-color-btn').click();
        const menu = await page.locator('.context-menu').boundingBox();
        const dots = page.locator('.context-menu .team-colors .editor-color');
        await expect(dots).toHaveCount(20);
        for (const i of [0, 4, 19]) {
            const dot = await dots.nth(i).boundingBox();
            expect(dot.x).toBeGreaterThanOrEqual(menu.x);
            expect(dot.x + dot.width).toBeLessThanOrEqual(menu.x + menu.width + 0.5);
            expect(dot.y + dot.height).toBeLessThanOrEqual(menu.y + menu.height + 0.5);
        }
    });
});
