// Shared by the tests of the player: a clean app, videos, and what is open.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    // The controls stay (a slow machine could hide them before a click)
    await page.evaluate(() => { FullscreenControls.HIDE_AFTER = 60000; });
}

/**
 * A tag in the list. `kind`: 'mjpeg' (10 frames a second), 'webm' (1 s, no
 * sound: headless Firefox stalls videos with sound) or 'mp4' (6 s).
 */
const addTag = (page, kind, { seconds = 1, full = false } = {}) => page.evaluate(async ({ kind, seconds, full }) => {
    const app = window.sportsDashcamApp;
    const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
    const ctx = canvas.getContext('2d');
    const paint = (n) => { ctx.fillStyle = `hsl(${n * 30}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); };
    let data;
    if (kind === 'mjpeg') {
        data = [];
        for (let i = 0; i < seconds * 10; i++) {
            paint(i);
            data.push(await new Promise(r => canvas.toBlob(r, 'image/jpeg')));
        }
    } else if (kind === 'mp4') {
        data = await (await fetch('/tests/fixtures/camera.mp4')).blob();
        seconds = 6;
    } else {
        let n = 0;
        const timer = setInterval(() => paint(n++), 33);
        const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
        const chunks = [];
        recorder.ondataavailable = e => chunks.push(e.data);
        recorder.start();
        await new Promise(r => setTimeout(r, seconds * 1000));
        await new Promise(r => { recorder.onstop = r; recorder.stop(); });
        clearInterval(timer);
        data = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
    }
    const isMjpeg = kind === 'mjpeg';
    const frameCount = isMjpeg ? data.length : 0;
    if (full) {
        const type = isMjpeg ? 'mjpeg-full-video' : 'full-video';
        await app.cacheManager.storeClip('full_p', 'cam1', data, { type, frameCount, duration: seconds });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'full_p', type, duration: seconds, frameCount, size: 1 }, Date.now());
        app.fullVideoUI.renderFullVideo(video);
        app.fullVideoUI.updateFullVideosEmptyState();
        return;
    }
    await app.cacheManager.storeClip('clip_p', 'cam1', data, isMjpeg ? { type: 'mjpeg-sequence', frameCount, duration: seconds } : { type: 'video', duration: seconds });
    const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Scene', clipId: 'clip_p', label: 'A', isMjpeg, frameCount, duration: seconds });
    app.tagUI.renderTag(tag);
    app.tagUI.updateTagsEmptyState();
}, { kind, seconds, full });

const player = (page) => page.locator('#videoPlayerFullscreen');
const fullscreenId = (page) => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id);
const state = (page) => page.evaluate(() => {
    const { player } = window.sportsDashcamApp.playerControls;
    return { playing: player.playing, time: player.time };
});

module.exports = { ready, addTag, player, fullscreenId, state };
