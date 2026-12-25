/** Things a guide needs before its first picture, e.g. a recorded game. */

/** The demo camera, ready to record. */
async function camera({ page }) {
    await page.click('#addFirstCamera');
    await page.click('#sourceDemoBtn');
    await page.click('#confirmAddCamera');
    await page.locator('#startRecordingBtn:not([disabled])').waitFor();
    await page.waitForTimeout(1000);
}

/** A short recorded game with a scene for each letter of `scenes`. */
async function game(g, scenes = ['A', 'B']) {
    const { page } = g;
    await camera(g);
    await page.click('#startRecordingBtn');
    await page.waitForTimeout(2500);
    for (const letter of scenes) {
        await page.click(`#sceneButton${letter}`);
        await page.waitForTimeout(2500); // the 2 s after the scene
    }
    await page.click('#startRecordingBtn');
    await page.waitForFunction(() => {
        const videos = window.sportsDashcamApp.fullVideoManager.getAllFullVideos();
        return videos.length && videos.every(v => !v.isRecording && v.thumbnail);
    });
    await page.locator('.toast.show, .toast.active').first().waitFor({ state: 'hidden' }).catch(() => {});
}

/** The game, open in 'editor' (QuickDraw) or 'studio'. */
async function openGame(g, view) {
    await game(g);
    await g.page.evaluate((view) => {
        const app = window.sportsDashcamApp;
        return app.openIn(app.fullVideoUI.playerItem(app.fullVideoManager.getAllFullVideos()[0]), view);
    }, view);
    await g.page.locator('#editorMain').waitFor();
    await g.page.waitForTimeout(1000);
}

/** Go to `part` (0 to 1) of the open video. */
async function seek({ page }, part) {
    await page.evaluate((part) => {
        const bar = document.getElementById('editorSeek');
        bar.value = bar.max * part;
        bar.dispatchEvent(new Event('input', { bubbles: true }));
        bar.dispatchEvent(new Event('change', { bubbles: true }));
    }, part);
    await page.waitForTimeout(500);
}

/** An item of the open menu, by its icon: the same in each language. */
const menuItem = (icon) => `.context-menu-item:has(.material-icons:text-is("${icon}"))`;

module.exports = { camera, game, openGame, seek, menuItem };
