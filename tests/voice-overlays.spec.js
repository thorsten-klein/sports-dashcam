const { test, expect } = require('./test-config');

// Studio: voice overlays. A bar of their own; record one from the
// microphone; freeze on (the video stands still) or off; delete; they stay
// after a reload and go into the export.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    // A fake microphone: a tone
    await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => {
            const audio = new AudioContext();
            const tone = audio.createOscillator();
            const out = audio.createMediaStreamDestination();
            tone.connect(out);
            tone.start();
            return out.stream;
        };
    });
}

// A 10 s MJPEG full video, opened in the Studio
async function openVideo(page) {
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        const list = [];
        for (let i = 0; i < 20; i++) {
            x.fillStyle = `hsl(${i * 17}, 80%, 50%)`;
            x.fillRect(0, 0, 160, 90);
            list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        }
        await app.cacheManager.storeClip('fv_v', 'cam1', list, { type: 'mjpeg-sequence', frameCount: 20, duration: 10 });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_v', duration: 10, type: 'mjpeg-full-video', frameCount: 20, size: 1 }, Date.now());
        await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
    });
}

const voices = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.voices.items.map(v => [v.time, v.freeze, v.duration > 0.5, v.blob.size > 0]));
const total = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.totalTime());

test.describe('Voice overlays', () => {
    test('record, freeze on and off, delete; kept after a reload', async ({ page }) => {
        await ready(page);
        await openVideo(page);
        const lane = page.locator('.analysis-voices');
        const record = lane.locator('.analysis-voice-record');
        await expect(lane).toBeVisible();
        await expect(lane.locator('.analysis-voice')).toHaveCount(0);

        // Paused at 2 s: recorded with freeze on, the video stands still for it
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(2));
        await record.click();
        await expect(record).toHaveClass(/recording/);
        await page.waitForTimeout(1000);
        await record.click();
        await expect(lane.locator('.analysis-voice')).toHaveCount(1);
        expect(await voices(page)).toEqual([[2, true, true, true]]);
        const length = await page.evaluate(() => window.sportsDashcamApp.editorUI.voices.items[0].duration);
        expect(await total(page)).toBeCloseTo(10 + length, 2);
        await expect(lane.locator('.analysis-voice')).toHaveClass(/freeze/);

        // Freeze off in its menu: the video plays on under it
        await lane.locator('.analysis-voice').click();
        await page.locator('.context-menu-item', { hasText: 'Freeze' }).click();
        expect(await voices(page)).toEqual([[2, false, true, true]]);
        expect(await total(page)).toBeCloseTo(10, 2);
        await expect(lane.locator('.analysis-voice')).not.toHaveClass(/freeze/);

        // Stored: back after a reload
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp?.ready);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => window.sportsDashcamApp.switchTab('studio'));
        await expect.poll(() => voices(page)).toEqual([[2, false, true, true]]);

        // Delete
        await lane.locator('.analysis-voice').click();
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await expect(lane.locator('.analysis-voice')).toHaveCount(0);
        expect(await page.evaluate(() => window.sportsDashcamApp.cacheManager.getVoices('fv_v'))).toEqual([]);
    });

    test('playing while recording: freeze off; it sounds at its place; a drawing at the same moment: one freeze', async ({ page }) => {
        await ready(page);
        await openVideo(page);
        const record = page.locator('.analysis-voice-record');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.play({}));
        await record.click();
        await page.waitForTimeout(800);
        await record.click();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.pause());
        await expect(page.locator('.analysis-voice')).toHaveCount(1);
        const voice = await page.evaluate(() => window.sportsDashcamApp.editorUI.voices.items[0]);
        expect(voice.freeze).toBe(false);

        // In step with the shown time: plays inside it, silent outside or paused
        const state = await page.evaluate(() => {
            const { voices } = window.sportsDashcamApp.editorUI;
            const v = voices.items[0];
            const playing = () => [...voices.playback.audios.values()].some(({ audio }) => !audio.paused);
            const start = window.sportsDashcamApp.editorUI.shownStart(v);
            voices.playback.sync(() => start, start + 0.2, true);
            const inside = playing();
            voices.playback.sync(() => start, start + 0.2, false);
            const paused = playing();
            voices.playback.sync(() => start, start + v.duration + 1, true);
            return { inside, paused, after: playing() };
        });
        expect(state).toEqual({ inside: true, paused: false, after: false });

        // Same moment as a drawing (3 s, 2 s still), voice with freeze: one freeze, the longer
        const merged = await page.evaluate(async () => {
            const editor = window.sportsDashcamApp.editorUI;
            const v = editor.voices.items[0];
            v.time = 3;
            await editor.voices.setFreeze(v, true);
            v.duration = 5;
            editor.board.change(() => editor.board.drawings.push({ time: 3, duration: 2 }));
            return editor.timelineFreezes();
        });
        expect(merged).toEqual([{ time: 3, duration: 5 }]);
    });

    test('a video with voices is exported, not copied; voices go with a deleted video', async ({ page }) => {
        await ready(page);
        await openVideo(page);
        await page.evaluate(async () => {
            const { voices } = window.sportsDashcamApp.editorUI;
            await voices.cache.putVoice({ id: 'v1', clipId: 'fv_v', time: 1, duration: 1, freeze: true, blob: new Blob(['x'], { type: 'audio/webm' }) });
            await voices.load('fv_v');
        });
        const plain = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.exportDialog.open();
            return Object.keys(app.editorUI.exportDialog.files);
        });
        expect(plain).toEqual([]); // made new, with the voice
        await page.evaluate(() => window.sportsDashcamApp.editorUI.exportDialog.close());
        await page.evaluate(() => window.sportsDashcamApp.cacheManager.deleteClip('fv_v'));
        expect(await page.evaluate(() => window.sportsDashcamApp.cacheManager.getVoices('fv_v'))).toEqual([]);
    });
});
