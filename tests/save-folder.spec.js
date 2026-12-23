const { test, expect } = require('./test-config');

// Settings → Project → "Save full videos to a folder". The browser's own
// private folder (OPFS) stands in for the folder the user picks.

const ready = async (page) => {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
};

const openProjectSettings = async (page) => {
    await page.evaluate(() => {
        const app = window.sportsDashcamApp;
        app.settingsController.open();
        app.settingsController.switchTab('project');
    });
};

test.describe('Save folder', () => {
    test('not supported: the switch is grey, with a hint', async ({ page }) => {
        await page.addInitScript(() => { delete window.showDirectoryPicker; });
        await page.goto('/');
        await ready(page);
        await openProjectSettings(page);
        await expect(page.locator('#saveToFolder')).toBeDisabled();
        await expect(page.locator('#chooseSaveFolder')).toBeDisabled();
        await expect(page.locator('#saveFolderUnsupported')).toBeVisible();
        await expect(page.locator('#saveFolderGroup')).toHaveClass(/unsupported/);
    });

    test('a chosen folder gets the full video when recording stops', { tag: '@records' }, async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox has no folder access: the option is grey there');
        await page.addInitScript(() => {
            window.showDirectoryPicker = async () => {
                const root = await navigator.storage.getDirectory();
                return root.getDirectoryHandle('videos', { create: true });
            };
        });
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);

        await openProjectSettings(page);
        await expect(page.locator('#saveFolderUnsupported')).toBeHidden();
        await page.locator('label[for="saveToFolder"]').click();
        await expect(page.locator('#saveToFolder')).toBeChecked();
        await expect(page.locator('#saveFolderName')).toHaveText('videos');
        await expect(page.locator('#chooseSaveFolder')).toBeEnabled();

        // The folder is kept after a reload
        await page.reload();
        await ready(page);
        expect(await page.evaluate(() => window.sportsDashcamApp.saveFolder.name)).toBe('videos');

        // A full video goes into the folder (MJPEG test camera: store one by hand)
        const name = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const video = { id: 'fv1', sessionId: 'fv1', filename: 'Cam1-test', type: 'full-video' };
            await app.cacheManager.storeClip('fv1', 'cam1', new Blob(['data'], { type: 'video/webm' }), {});
            await app.recordingController.saveToFolder(video);
            const root = await navigator.storage.getDirectory();
            const folder = await root.getDirectoryHandle('videos');
            const file = await (await folder.getFileHandle('Cam1-test.webm')).getFile();
            return `${file.name} ${await file.text()}`;
        });
        expect(name).toBe('Cam1-test.webm data');

        // Off: the folder is forgotten
        await openProjectSettings(page);
        await page.locator('label[for="saveToFolder"]').click();
        await expect(page.locator('#saveToFolder')).not.toBeChecked();
        await expect(page.locator('#saveFolderName')).toHaveText('');
        expect(await page.evaluate(() => window.sportsDashcamApp.cacheManager.getHandle('saveFolder'))).toBe(null);
    });
});
