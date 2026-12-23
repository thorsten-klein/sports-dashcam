const { test, expect } = require('./test-config');

// The simpler pages: stay on the live picture, names for scene letters,
// recent videos, settings saved at once, a short Studio list.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

async function record(page) {
    await page.locator('#addFirstCamera').click();
    await page.locator('#sourceDemoBtn').click();
    await page.locator('#confirmAddCamera').click();
    await expect(page.locator('#startRecordingBtn')).toBeEnabled();
    await page.locator('#startRecordingBtn').click();
    await expect(page.locator('#sceneButtonA')).toBeVisible();
}

const addVideo = (page) => page.evaluate(async () => {
    const app = window.sportsDashcamApp;
    const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
    c.getContext('2d').fillRect(0, 0, 160, 90);
    const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
    await app.cacheManager.storeClip('fv', 'cam1', Array(20).fill(frame), { type: 'mjpeg-full-video', frameCount: 20, duration: 20 });
    const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv', duration: 20, type: 'mjpeg-full-video', frameCount: 20, size: 1 }, Date.now());
    video.filename = 'Cam-20261222-164112';
    app.fullVideoUI.renderFullVideo(video);
});

const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_settings')));

test.describe('Simpler pages', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    test('a scene stays on the live picture; "Add details" adds them later', async ({ page }) => {
        await record(page);
        await page.locator('#sceneButtonA').click();
        await expect(page.locator('#toastMessage')).toHaveText('Scene saved: A');
        await expect(page.locator('#camerasTab')).toHaveClass(/active/);
        const details = () => page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()[0].details);
        // Cancel: nothing
        await page.locator('#toastAction2').click();
        await page.locator('#sceneDetailsCancel').click();
        expect(await details()).toBeUndefined();
        await page.locator('#sceneButtonB').click();
        await page.locator('#toastAction2').click();
        await page.locator('#sceneDetailsBody button', { hasText: 'Goal' }).click();
        await page.locator('#sceneDetailsOk').click();
        await expect.poll(details).toMatchObject({ typeId: 'goal' });
        // A scene deleted meanwhile: skipped
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.sceneDetails.open = async () => ({ typeId: 'foul', teamId: null, players: [] });
            return app.recordingController.addDetails('A', [{ id: 'gone' }]);
        });
        expect((await details()).typeId).toBe('goal');
    });

    test('a name for a scene letter: on its button, filter and dialog', async ({ page }) => {
        await page.locator('#settingsBtn').click();
        await page.locator('#generalSettingsTab').click();
        await page.locator('#sceneNames input').first().fill('Corner');
        await page.locator('#closeSettings').click();
        expect((await saved(page)).tagNames.A).toBe('Corner');
        await record(page);
        await expect(page.locator('#sceneButtonA .scene-label')).toHaveText('A · Corner');
        await expect(page.locator('#sceneButtonB .scene-label')).toHaveText('Scene B');
        await page.locator('#sceneButtonA').click({ button: 'right' });
        await expect(page.locator('#sceneDetailsTitle')).toHaveText('Corner: details');
        await page.locator('#sceneDetailsOk').click();
        await expect(page.locator('#toastMessage')).toHaveText('Scene saved: Corner');
        await expect(page.locator('#toastAction2')).toBeHidden(); // it has details
        await page.locator('#scenesTab').click();
        await expect(page.locator('.scene-filter[data-category="A"] .filter-label')).toHaveText('A · Corner');
    });

    test('a phone remote shows the name of a letter', async ({ page }) => {
        const texts = await page.evaluate(() => PhoneRemotePage.prototype.sceneTiles
            .call({ scenes: [{ label: 'A', color: 'red', name: 'Goal' }, { label: 'B' }] }).map(tile => tile.text));
        expect(texts).toEqual(['A · Goal', 'Scene B']);
    });

    test('settings: saved at once; a wrong number goes back; Developer only on request', async ({ page }) => {
        await page.locator('#settingsBtn').click();
        await expect(page.locator('#developerSettingsTab')).toBeHidden();
        await page.locator('#generalSettingsTab').click();
        await page.locator('#preSceneIncrease').click();
        expect((await saved(page)).preTagDuration).toBe(11);
        const input = page.locator('#preTagDuration');
        for (const wrong of ['500', '']) {
            await input.fill(wrong);
            await input.blur();
            await expect(input).toHaveValue('11');
        }
        await page.locator('#appSettingsTab').click();
        await page.locator('#showDeveloperSettings').click();
        await expect(page.locator('#developerSettingsTab')).toBeVisible();
        await expect(page.locator('#debugMode')).toBeVisible();
    });

    test('settings: undo and redo of numbers, scene buttons, teams, presets and keys', async ({ page }) => {
        const undo = page.locator('#settingsUndo');
        const redo = page.locator('#settingsRedo');
        const teams = () => page.evaluate(() => TeamLibrary.load().map(t => t.name));
        await page.locator('#settingsBtn').click();
        await expect(undo).toBeDisabled();
        await expect(redo).toBeDisabled();
        await page.locator('#generalSettingsTab').click();
        await page.locator('#preSceneIncrease').click();
        await expect(undo).toBeEnabled();
        await page.locator('[data-scene="E"]').click();
        await page.waitForTimeout(500); // the next step
        await page.locator('#preTagDuration').fill('30'); // still being typed
        await undo.click();
        await expect(page.locator('#preTagDuration')).toHaveValue('11');
        await undo.click();
        await expect(page.locator('[data-scene="E"]')).toHaveAttribute('aria-pressed', 'false');
        expect((await saved(page)).enabledTags).toEqual(['A', 'B', 'C', 'D']);
        await redo.click();
        await redo.click();
        await expect(redo).toBeDisabled();
        await expect(page.locator('#preTagDuration')).toHaveValue('30');
        expect(await saved(page)).toMatchObject({ preTagDuration: 30, enabledTags: ['A', 'B', 'C', 'D', 'E'] });

        // The tab stays; a new change ends redo
        await page.locator('#teamsSettingsTab').click();
        await page.locator('#teamLibAdd').click();
        await expect.poll(teams).toHaveLength(1);
        await expect(undo).toBeEnabled();
        await undo.click();
        await expect(page.locator('.team-lib-card')).toHaveCount(0);
        await expect(page.locator('#teamsSettingsTab')).toHaveClass(/active/);
        await expect(redo).toBeEnabled();
        // Changed just now: nothing to redo
        await page.evaluate(() => {
            window.sportsDashcamApp.settings.preTagDuration = 40;
            document.getElementById('settingsRedo').click();
        });
        expect(await teams()).toEqual([]);
        await expect(redo).toBeDisabled();
        await undo.click();
        await expect(redo).toBeEnabled();

        // Hotkeys: the part stays open
        await page.locator('#hotkeySettingsTab').click();
        await page.locator('[data-hotkey-part="quickdraw"]').click();
        await page.evaluate(() => { EditorDrawing.setToolKey(false, 'arrow', 'y'); });
        await undo.click();
        expect(await page.evaluate(() => EditorDrawing.toolKeys(false).arrow)).not.toBe('y');
        await expect(page.locator('[data-hotkey-part="quickdraw"]')).toHaveClass(/active/);

        // Opened again: nothing to undo
        await page.locator('#closeSettings').click();
        await page.locator('#settingsBtn').click();
        await expect(undo).toBeDisabled();
        await expect(redo).toBeDisabled();
    });

    for (const [tab, list] of [['#editorTab', '#editorRecent'], ['#studioTab', '#studioRecent']]) {
        test(`${tab} without a video: the newest videos, one click opens one`, async ({ page }) => {
            await page.locator(tab).click();
            await expect(page.locator(`${list} .recent-video`)).toHaveCount(0);
            await addVideo(page);
            await page.locator('#camerasTab').click();
            await page.locator(tab).click();
            const video = page.locator(`${list} .recent-video`);
            await expect(video.locator('.recent-video-name')).toHaveText('Cam-20261222-164112');
            await video.click();
            await expect(page.locator('#editorMain')).toBeVisible();
            await expect(page.locator(tab)).toHaveClass(/active/);
        });
    }

    test('the Studio list: no filters while it is empty; "More" shows the rest', async ({ page }) => {
        await addVideo(page);
        await page.locator('#studioTab').click();
        await page.locator('#studioRecent .recent-video').click();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('list', true));
        await expect(page.locator('#analysisListRows')).toContainText('Go to the Events tab');
        await expect(page.locator('#analysisListFilterMode')).toBeHidden();
        await expect(page.locator('#analysisListFilters')).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => a.addEvent('goal', 'team-a', 3)));
        await expect(page.locator('#analysisListFilters')).toBeVisible();
        await expect(page.locator('#analysisFilterBtn')).toBeHidden();
        await page.locator('#analysisListMoreBtn').click();
        await expect(page.locator('#analysisFilterBtn')).toBeVisible();
        await page.locator('#analysisListMoreBtn').click();
        await expect(page.locator('#analysisFilterBtn')).toBeHidden();
    });

    test('phone size: the camera card fits, the toast is above the scene buttons', async ({ page }) => {
        await page.setViewportSize({ width: 360, height: 740 });
        await record(page);
        const card = await page.locator('.camera-card').boundingBox();
        expect(card.x).toBeGreaterThanOrEqual(0);
        expect(card.x + card.width).toBeLessThanOrEqual(360);
        await page.locator('#sceneButtonA').click();
        await expect(page.locator('#toast')).toHaveClass(/show/);
        const toast = await page.locator('#toast').boundingBox();
        expect(toast.y + toast.height).toBeLessThanOrEqual((await page.locator('#sceneButtonA').boundingBox()).y);
    });

    test('QuickDraw: the "Color" label is above the circle', async ({ page }) => {
        await addVideo(page);
        await page.locator('#editorTab').click();
        await page.locator('#editorRecent .recent-video').click();
        const label = await page.locator('#editorColorBtn small').boundingBox();
        const dot = await page.locator('#editorColorNow').boundingBox();
        expect(label.y + label.height).toBeLessThanOrEqual(dot.y + 1);
    });
});
