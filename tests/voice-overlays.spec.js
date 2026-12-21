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

        // Clicking a voice overlay on the bar jumps there, selects it, and does not open a context menu
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(6));
        await lane.locator('.analysis-voice').click();
        await expect(page.locator('.context-menu')).not.toBeVisible();
        await expect(lane.locator('.analysis-voice')).toHaveClass(/selected/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(2, 0);

        // Info panel for the selected voice: freeze toggle, disable/enable, move here, adjust, delete
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await expect(page.locator('#analysisSelectedTitle')).toHaveText('Selected (Voice)');
        const info = page.locator('#analysisSelected');
        await expect(info).toContainText('Voice 1');
        const freezeSwitch = info.locator('#analysisVoiceFreeze');
        await expect(freezeSwitch).toBeChecked();
        await freezeSwitch.uncheck();
        await expect.poll(() => voices(page)).toEqual([[2, false, true, true]]);
        expect(await total(page)).toBeCloseTo(10, 2);
        await expect(lane.locator('.analysis-voice')).not.toHaveClass(/freeze/);
        await freezeSwitch.check();
        await expect.poll(() => voices(page)).toEqual([[2, true, true, true]]);
        expect(await total(page)).toBeCloseTo(10 + length, 2);

        // Disable & Enable in Info: disabled skips freeze and disables freeze switch
        await info.locator('.analysis-drawing-off').click();
        await expect(lane.locator('.analysis-voice')).toHaveClass(/off/);
        await expect(info.locator('.analysis-drawing-off')).toContainText('Enable');
        await expect(freezeSwitch).toBeDisabled();
        expect(await total(page)).toBeCloseTo(10, 2);
        await info.locator('.analysis-drawing-off').click();
        await expect(lane.locator('.analysis-voice')).not.toHaveClass(/off/);
        await expect(info.locator('.analysis-drawing-off')).toContainText('Disable');
        expect(await total(page)).toBeCloseTo(10 + length, 2);

        // Global Overlays toggle disables voice overlays too (freeze & dimmed mark), then re-enables them
        const overlaysBtn = page.locator('#editorOverlays');
        await expect(overlaysBtn).toHaveAttribute('title', 'Disable Overlays (Drawings, Voice)');
        await overlaysBtn.click();
        await expect(lane.locator('.analysis-voice')).toHaveClass(/off/);
        expect(await total(page)).toBeCloseTo(10, 2);
        await overlaysBtn.click();
        await expect(lane.locator('.analysis-voice')).not.toHaveClass(/off/);
        expect(await total(page)).toBeCloseTo(10 + length, 2);

        // Move here and Adjust dialog for voice timing
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(5));
        await info.locator('.analysis-move').click();
        await expect.poll(() => voices(page)).toEqual([[5, true, true, true]]);
        await info.locator('.analysis-adjust-btn').click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Voice 1');
        await page.locator('#analysisAdjustSave').click(); // unchanged save
        await info.locator('.analysis-adjust-btn').click();
        await page.locator('#analysisAdjustDialog [data-side="mark"] [data-step="-1"]').click();
        await page.locator('#analysisAdjustSave').click();
        await expect.poll(() => voices(page)).toEqual([[4, true, true, true]]);

        // Jump to dialog: Overlays section under All, and Drawings + Voice sections under Overlays tab
        await page.locator('#editorJumpTo').click();
        await expect(page.locator('#analysisJump .analysis-setup-title')).toHaveText(['Overlays']);
        await expect(page.locator('#editorJumpVoices .analysis-voice-item')).toHaveCount(1);
        await page.locator('#analysisJumpTabs [data-tab="drawing"]').click();
        await expect(page.locator('#analysisJump .analysis-setup-title')).toHaveText(['Drawings']);
        await expect(page.locator('#editorJumpVoices .analysis-setup-title')).toHaveText(['Voice']);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(8));
        await page.locator('#editorJumpVoices .analysis-voice-item').click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        await expect(lane.locator('.analysis-voice')).toHaveClass(/selected/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(4, 0);

        // List sidebar: "Overlays" section under All, and "Drawings" + "Voice" sections under Overlays tab
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await page.locator('#analysisListTabs [data-tab="all"]').click();
        await expect(page.locator('#analysisListRows .analysis-setup-title')).toHaveText(['Overlays']);
        const overlaysTab = page.locator('#analysisListTabs [data-tab="drawing"]');
        await expect(overlaysTab).toHaveText('Overlays');
        await overlaysTab.click();
        await expect(page.locator('#analysisListRows .analysis-setup-title')).toHaveText(['Drawings', 'Voice']);
        const voiceRow = page.locator('#analysisListRows .analysis-list-item', { has: page.locator('.analysis-voice-item') });
        await expect(voiceRow).toContainText('Voice 1');
        await expect(voiceRow).toContainText('freeze');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(7));
        await voiceRow.locator('.analysis-voice-item').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(4, 0);
        await voiceRow.locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Disable' }).click();
        await expect(voiceRow).toContainText('off');
        await voiceRow.locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Enable' }).click();
        await voiceRow.locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Freeze' }).click();
        await expect.poll(() => voices(page)).toEqual([[4, false, true, true]]);
        expect(await total(page)).toBeCloseTo(10, 2);
        await expect(lane.locator('.analysis-voice')).not.toHaveClass(/freeze/);

        // Record a second voice and delete it from List → Overlays (while selected)
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(1));
        await record.click();
        await expect(record).toHaveClass(/recording/);
        await page.waitForTimeout(600);
        await record.click();
        await expect(lane.locator('.analysis-voice')).toHaveCount(2);
        await lane.locator('.analysis-voice').first().click();
        await page.locator('#analysisListRows .analysis-list-item', { has: page.locator('.analysis-voice-item') }).first().locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await expect(lane.locator('.analysis-voice')).toHaveCount(1);

        // Stored: back after a reload
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp?.ready);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => window.sportsDashcamApp.switchTab('studio'));
        await expect.poll(() => voices(page)).toEqual([[4, false, true, true]]);

        // Delete from Info panel (selecting on bar first)
        await lane.locator('.analysis-voice').click();
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await info.locator('.analysis-delete').click();
        await expect(lane.locator('.analysis-voice')).toHaveCount(0);
        await expect(page.locator('#analysisInfoEmpty')).toBeVisible();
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

    test('no microphone, a slip, other files; play from here; jumps back into place; a deleted voice stops', async ({ page }) => {
        await ready(page);
        await openVideo(page);
        const record = page.locator('.analysis-voice-record');
        // No microphone: a message, no recording
        await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error('denied')); });
        await record.click();
        await expect(page.locator('.toast').filter({ hasText: 'No microphone: denied' }).last()).toBeVisible();
        await expect(record).not.toHaveClass(/recording/);

        // Shorter than MIN_SECONDS (0.3 s): a slip, not kept. Two clicks may take
        // longer than 0.3 s on a slow machine: here the limit is longer.
        const min = await page.evaluate(() => {
            navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
            const was = VoiceOverlays.MIN_SECONDS;
            VoiceOverlays.MIN_SECONDS = 60;
            return was;
        });
        await record.click();
        await expect(record).toHaveClass(/recording/);
        await record.click();
        await expect(record).not.toHaveClass(/recording/);
        await expect(page.locator('.analysis-voice')).toHaveCount(0);
        await page.evaluate((min) => { VoiceOverlays.MIN_SECONDS = min; }, min);

        // Only WebM gets its length; a broken one stays as it is
        const files = await page.evaluate(async () => {
            const mp4 = new Blob(['x'], { type: 'audio/mp4' });
            const broken = new Blob(['x'], { type: 'audio/webm' });
            return [await VoiceOverlays.seekable(mp4) === mp4, await VoiceOverlays.seekable(broken) === broken];
        });
        expect(files).toEqual([true, true]);

        // A voice of 2 s at 4 s (a real tone)
        await page.evaluate(async () => {
            const { voices } = window.sportsDashcamApp.editorUI;
            const audio = new AudioContext();
            const tone = audio.createOscillator();
            const out = audio.createMediaStreamDestination();
            tone.connect(out);
            tone.start();
            const rec = new MediaRecorder(out.stream);
            const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data);
            rec.start();
            await new Promise(r => setTimeout(r, 2000));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            const blob = await VoiceOverlays.seekable(new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || 'audio/webm' }));
            await voices.cache.putVoice({ id: 'v2', clipId: 'fv_v', time: 4, duration: 2, freeze: false, blob });
            await voices.load('fv_v');
        });

        // "Play from here" in the List → Overlays → Voice menu: it plays from 4 s
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await page.locator('#analysisListTabs [data-tab="drawing"]').click();
        await page.locator('#analysisListRows .analysis-list-item', { has: page.locator('.analysis-voice-item') }).locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Play from here' }).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(true);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.pause());

        // Far off its place (e.g. the video was slow): it jumps there. Then deleted while it plays: it stops.
        const result = await page.evaluate(async () => {
            const { voices } = window.sportsDashcamApp.editorUI;
            const v = voices.items[0];
            voices.playback.sync(() => 0, 0.1, true);
            const { audio } = voices.playback.audios.get(v.id);
            await new Promise(r => setTimeout(r, 100));
            voices.playback.sync(() => 0, 1.5, true);
            const jumped = audio.currentTime;
            await voices.remove(v);
            return { jumped, stopped: audio.paused, left: voices.playback.audios.size };
        });
        expect(result.jumped).toBeCloseTo(1.5, 1);
        expect(result).toMatchObject({ stopped: true, left: 0 });
    });

    test('a project file keeps the voices; the export has them in its sound', async ({ page }) => {
        test.setTimeout(60000);
        await ready(page);
        await openVideo(page);
        await page.evaluate(async () => {
            const { voices } = window.sportsDashcamApp.editorUI;
            const audio = new AudioContext();
            const tone = audio.createOscillator();
            const out = audio.createMediaStreamDestination();
            tone.connect(out);
            tone.start();
            const rec = new MediaRecorder(out.stream);
            const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data);
            rec.start();
            await new Promise(r => setTimeout(r, 1000));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            const blob = await VoiceOverlays.seekable(new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || 'audio/webm' }));
            await voices.cache.putVoice({ id: 'v3', clipId: 'fv_v', time: 9, duration: 1, freeze: true, blob });
            await voices.load('fv_v');
        });

        // Saved in a project and opened again
        const kept = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const { blob } = await ProjectFile.export(app.cacheManager);
            await app.cacheManager.clearClips();
            await ProjectFile.open(new File([blob], 'p.zip'), app.cacheManager);
            const voices = await app.cacheManager.getVoices('fv_v');
            return voices.map(v => [v.id, v.time, v.duration, v.freeze, v.blob.size > 0, v.blob.type.startsWith('audio/')]);
        });
        expect(kept).toEqual([['v3', 9, 1, true, true, true]]);

        // Export: 10 s of video and 1 s still for the voice, with sound
        const exported = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.voices.load('fv_v');
            const blob = await new EditorExport(app.editorUI, () => {}, 'webm').run();
            const video = document.createElement('video');
            video.src = URL.createObjectURL(blob);
            await new Promise(r => { video.onloadedmetadata = r; });
            return { duration: video.duration, type: blob.type };
        });
        expect(exported.duration).toBeGreaterThan(10.5);
        expect(exported.type).toContain('opus');
    });
});

