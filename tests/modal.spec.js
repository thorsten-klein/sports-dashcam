const { test, expect } = require('./test-config');

// Our confirm and message dialog (js/modal.js), instead of the browser's.

test.describe('Modal dialog', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    test('confirm: OK and Enter say yes; Cancel, Escape, × and a click beside it say no', async ({ page }) => {
        const modal = page.locator('#modalDialog');
        const ask = () => page.evaluate(() => {
            window.__answer = undefined;
            Modal.confirm('Delete "x"?', { title: 'Delete', ok: 'Delete', danger: true }).then(a => { window.__answer = a; });
        });
        const answer = () => page.waitForFunction(() => window.__answer !== undefined).then(() => page.evaluate(() => window.__answer));

        await ask();
        await expect(modal).toHaveClass(/active/);
        await expect(page.locator('#modalTitle')).toHaveText('Delete');
        await expect(page.locator('#modalMessage')).toHaveText('Delete "x"?');
        await expect(page.locator('#modalOk')).toHaveText('Delete');
        await expect(page.locator('#modalOk')).toHaveClass(/btn-danger/);
        await page.locator('#modalOk').click();
        expect(await answer()).toBe(true);
        await expect(modal).not.toHaveClass(/active/);

        const noWays = [
            () => page.locator('#modalCancel').click(),
            () => page.keyboard.press('Escape'),
            () => page.locator('#modalClose').click(),
            () => page.mouse.click(5, 5)
        ];
        for (const say of noWays) {
            await ask();
            await expect(modal).toHaveClass(/active/);
            await say();
            expect(await answer()).toBe(false);
        }

        await ask();
        await page.keyboard.press('Enter');
        expect(await answer()).toBe(true);
    });

    test('alert: one OK button, text keeps its lines', async ({ page }) => {
        await page.evaluate(() => { Modal.alert('Line 1\nLine 2', { title: 'Done' }).then(() => { window.__closed = true; }); });
        await expect(page.locator('#modalCancel')).toBeHidden();
        await expect(page.locator('#modalTitle')).toHaveText('Done');
        expect(await page.locator('#modalMessage').evaluate(el => el.innerText)).toBe('Line 1\nLine 2');
        await page.locator('#modalOk').click();
        await page.waitForFunction(() => window.__closed);
    });

    test('prompt: a text field with the value; OK or Enter gives the text, Cancel or Escape null', async ({ page }) => {
        const ask = () => page.evaluate(() => {
            window.__answer = undefined;
            Modal.prompt('', { title: 'Rename', value: 'old name' }).then(a => { window.__answer = a; });
        });
        const answer = () => page.waitForFunction(() => window.__answer !== undefined).then(() => page.evaluate(() => window.__answer));
        const input = page.locator('#modalInput');

        await ask();
        await expect(input).toBeVisible();
        await expect(input).toHaveValue('old name');
        await expect(page.locator('#modalMessage')).toBeHidden(); // no message given
        await input.fill('new name');
        await page.locator('#modalOk').click();
        expect(await answer()).toBe('new name');

        await ask();
        await input.fill('by enter');
        await input.press('Enter');
        expect(await answer()).toBe('by enter');

        await ask();
        await input.press('Escape');
        expect(await answer()).toBeNull();

        // A confirm afterwards has no text field
        await page.evaluate(() => { Modal.confirm('Sure?'); });
        await expect(input).toBeHidden();
        await expect(page.locator('#modalMessage')).toHaveText('Sure?');
    });

    test('delete buttons in the scene and full video lists ask first', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'Scene-2', clipId: 'clip_none', label: 'A', duration: 1 });
            app.sceneUI.renderScene(scene);
            app.sceneUI.updateScenesEmptyState();
            const video = app.fullVideoManager.addFullVideo('cam1', 'Match', { sessionId: 'fv_none', duration: 1, type: 'full-video' }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
        const count = () => page.evaluate(() => [
            window.sportsDashcamApp.sceneManager.getAllScenes().length,
            window.sportsDashcamApp.fullVideoManager.getAllFullVideos().length
        ]);

        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-delete').click();
        await expect(page.locator('#modalMessage')).toHaveText('Delete "Scene-2"?');
        await page.locator('#modalCancel').click();
        expect(await count()).toEqual([1, 1]);
        await expect(page.locator('#videoPlayerFullscreen')).toBeHidden(); // the click opened no player
        await page.locator('#scenesList .scene-delete').click();
        await page.locator('#modalOk').click();
        await expect.poll(count).toEqual([0, 1]);

        await page.locator('#fullVideosTab').click();
        await page.locator('#fullVideosList .scene-delete').click();
        await expect(page.locator('#modalMessage')).toHaveText(/^Delete "Match-\d{8}-\d{6}"\?$/);
        await page.locator('#modalOk').click();
        await expect.poll(count).toEqual([0, 0]);
    });
});
