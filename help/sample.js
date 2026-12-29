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

/** The demo camera in fullscreen, while it records. */
async function live(g) {
    const { page } = g;
    await camera(g);
    await page.click('#startRecordingBtn');
    await page.click('.video-fullscreen-btn');
    await page.locator('.timeshift-event').waitFor(); // it records
}

/** Wait until the live picture is stopped or rewound. */
async function rewound({ page }) {
    await page.waitForFunction(() => !window.sportsDashcamApp.cameraController.timeshift.live);
    await page.waitForTimeout(800);
}

/** A part of the live picture to mark, from `left` to `right` (0 to 1). Its selector. */
async function zone(g, left, right) {
    await removeZone(g);
    await g.page.evaluate(([left, right]) => {
        const el = document.createElement('div');
        el.id = 'helpZone';
        el.style.cssText = `position:fixed;top:80px;bottom:130px;left:calc(${left * 100}% + 12px);width:calc(${(right - left) * 100}% - 24px);pointer-events:none`;
        document.body.append(el);
    }, [left, right]);
    return '#helpZone';
}

const removeZone = ({ page }) => page.evaluate(() => document.getElementById('helpZone')?.remove());

/** Tap the live picture `times` times, at `x` (0 to 1) of its width. */
async function tap({ page }, x, times) {
    const { width, height } = page.viewportSize();
    await page.mouse.click(width * x, height / 2, { clickCount: times });
}

/** Wait until the message at the top is gone: it hides the scene buttons. */
async function noToast({ page }) {
    await page.waitForTimeout(1000); // it may still come
    await page.locator('#toast.show').waitFor({ state: 'hidden' });
}

/** The phone calls the open Add Camera dialog. Its picture: the demo camera. */
async function phoneCalls({ page }) {
    const peerId = await page.evaluate(() => window.sportsDashcamApp.cameraController.pendingPeerId);
    await page.waitForFunction(id => window.__peers?.some(p => p.id === id), peerId);
    await page.evaluate((id) => {
        const call = new window.__FakeCall(id, null, {});
        window.__peers.find(p => p.id === id).emit('call', call);
        call.emit('stream', new DemoCamera().stream);
    }, peerId);
    await page.locator('#phonePreview').waitFor();
    await page.waitForTimeout(500);
}

/** An item of the open menu, by its icon: the same in each language. */
const menuItem = (icon) => `.context-menu-item:has(.material-icons:text-is("${icon}"))`;

module.exports = { camera, game, openGame, seek, live, rewound, zone, removeZone, tap, noToast, phoneCalls, menuItem };
