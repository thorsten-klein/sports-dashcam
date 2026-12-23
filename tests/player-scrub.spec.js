const { test, expect } = require('./test-config');

// The full video player: it pauses while the finger moves through the
// video and plays again after. A video that fails says so.

async function openPlayer(page, file) {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async (file) => {
        const app = window.sportsDashcamApp;
        const blob = file ? await (await fetch(file)).blob() : new Blob(['not a video at all'], { type: 'video/mp4' });
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fullvideo_cam1_s', 'cam1', new Blob([blob], { type: 'video/mp4' }),
            { type: 'full-video', duration: 6, mimeType: 'video/mp4', startTime: start, endTime: start + 6000 });
        const video = app.fullVideoManager.addFullVideo('cam1', 'Cam',
            { sessionId: 'fullvideo_cam1_s', type: 'full-video', duration: 6, mimeType: 'video/mp4' }, start);
        await app.fullVideoUI.openFullVideoPlayer(video);
    }, file);
}

test.describe('Full video player: moving through the video', () => {
    test('the slider: paused while it moves, plays again after, at the exact place', async ({ page }) => {
        await openPlayer(page, '/tests/fixtures/camera.mp4');
        const player = page.locator('#videoPlayer');
        await player.evaluate(v => new Promise(r => (v.readyState >= 2 ? r() : v.addEventListener('canplay', r, { once: true }))));
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.play());
        await expect.poll(() => player.evaluate(v => v.paused)).toBe(false);
        const progress = page.locator('.fsc-progress');
        await progress.evaluate(p => { p.value = 2.5; p.dispatchEvent(new Event('input')); });
        expect(await player.evaluate(v => v.paused)).toBe(true);
        await progress.evaluate(p => { p.value = 3; p.dispatchEvent(new Event('input')); });
        await progress.evaluate(p => p.dispatchEvent(new Event('change')));
        await expect.poll(() => player.evaluate(v => v.paused)).toBe(false);
        expect(await player.evaluate(v => v.currentTime)).toBeGreaterThanOrEqual(2.9);
        // Paused before: stays paused
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.pause());
        await progress.evaluate(p => { p.value = 1; p.dispatchEvent(new Event('input')); p.dispatchEvent(new Event('change')); });
        await expect.poll(() => player.evaluate(v => v.currentTime)).toBeCloseTo(1, 1);
        expect(await player.evaluate(v => v.paused)).toBe(true);
        // A change without a move: nothing
        await progress.evaluate(p => p.dispatchEvent(new Event('change')));
        expect(await player.evaluate(v => v.paused)).toBe(true);
    });

    test('a swipe: paused while it moves, plays again after', async ({ page }) => {
        await openPlayer(page, '/tests/fixtures/camera.mp4');
        const player = page.locator('#videoPlayer');
        await player.evaluate(v => new Promise(r => (v.readyState >= 2 ? r() : v.addEventListener('canplay', r, { once: true }))));
        await expect(page.locator('.fsc-wrapper')).not.toHaveClass(/opening/);
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.play());
        await expect.poll(() => player.evaluate(v => v.paused)).toBe(false);
        const { paused, time } = await page.evaluate(() => {
            const w = document.querySelector('.fsc-wrapper');
            const at = (type, x) => w.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 300, pointerId: 1, button: 0 }));
            at('pointerdown', 300);
            at('pointermove', 600);
            const paused = document.getElementById('videoPlayer').paused;
            at('pointerup', 600);
            return { paused, time: window.sportsDashcamApp.playerControls.player.time };
        });
        expect(paused).toBe(true);
        expect(time).toBeGreaterThan(0.5);
        await expect.poll(() => player.evaluate(v => v.paused)).toBe(false);
    });

    test('slow seeks are in the console', async ({ page }) => {
        await openPlayer(page, '/tests/fixtures/camera.mp4');
        const logs = [];
        page.on('console', m => logs.push(m.text()));
        await page.evaluate(async () => {
            VideoEditorPlayer.SLOW_SEEK_MS = -1;
            const v = document.getElementById('videoPlayer');
            if (v.readyState < 1) await new Promise(r => v.addEventListener('loadedmetadata', r, { once: true }));
            window.sportsDashcamApp.playerControls.player.seek(2);
            await new Promise(r => v.addEventListener('seeked', r, { once: true }));
        });
        await expect.poll(() => logs.join('\n')).toMatch(/Slow seek to 2\.0 s: \d+ ms/);
    });

    test('a video that does not play: a message, the reason in the console', async ({ page }) => {
        const logs = [];
        page.on('console', m => logs.push(m.text()));
        await openPlayer(page, null);
        await expect(page.locator('#playerContent p')).toContainText('The video could not play');
        await expect.poll(() => logs.join('\n')).toContain('The video could not play (0 MB)');
    });

    test('jumping between scene dots: pauses the video and background frame making while seeking', async ({ page }) => {
        await openPlayer(page, '/tests/fixtures/camera.mp4');
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const { player } = app.playerControls;
            const v = document.getElementById('videoPlayer');
            await new Promise(r => (v.readyState >= 2 ? r() : v.addEventListener('canplay', r, { once: true })));
            // Add 3 scene dots at 1.5 s, 3.5 s, 5.5 s (preTagDuration 0.5 s -> starts 1, 3, 5 s)
            const clip = await app.cacheManager.getClip('fullvideo_cam1_s');
            const start = Number(clip.metadata.startTime);
            for (const [label, sec] of [['A', 1.5], ['B', 3.5], ['C', 5.5]]) {
                app.sceneManager.addScene('cam1', 'Cam', {
                    filename: `t_${label}`, clipId: `c_${label}`, label, preTagDuration: 0.5, tagTimestamp: start + sec * 1000
                });
            }
            app.renderPlayerSceneMarkers(clip, 6);
            player.play();
            await new Promise(r => (!v.paused ? r() : v.addEventListener('play', r, { once: true })));

            const markers = Object.fromEntries([...document.querySelectorAll('#playerSceneMarkers .player-scene-marker')].map(m => [m.textContent, m]));
            const observations = [];
            for (const label of ['C', 'A', 'B']) {
                const during = {};
                const onSeeking = () => {
                    during.videoPaused = v.paused;
                    during.playerPlaying = player.playing;
                    during.framesPaused = Boolean(player.frames?.paused);
                };
                v.addEventListener('seeking', onSeeking, { once: true });
                const done = new Promise(r => v.addEventListener('seeked', r, { once: true }));
                markers[label].click();
                await done;
                await new Promise(r => setTimeout(r, 50));
                observations.push({
                    label,
                    during,
                    afterPaused: v.paused,
                    afterFramesPaused: Boolean(player.frames?.paused),
                    time: Math.round(v.currentTime)
                });
            }
            // Pausing while a seek is in flight keeps it paused after seeked
            const donePause = new Promise(r => v.addEventListener('seeked', r, { once: true }));
            markers.C.click();
            player.pause();
            await donePause;
            await new Promise(r => setTimeout(r, 50));
            const stayedPaused = v.paused && !player.playing;
            // Seeking to the same time while playing: it plays on. The time moved on
            // a little meanwhile, so it may still be a real seek: on a slow machine
            // that takes more than a few ms. It counts as playing all the while.
            player.play();
            await new Promise(r => (!v.paused ? r() : v.addEventListener('play', r, { once: true })));
            player.seek(v.currentTime);
            const playingDuringSeek = player.playing;
            const deadline = performance.now() + 3000;
            while (v.paused && performance.now() < deadline) await new Promise(r => setTimeout(r, 20));
            const sameTimePlaying = playingDuringSeek && !v.paused && player.playing;
            return { observations, stayedPaused, sameTimePlaying };
        });
        for (const [i, expectedTime] of [[0, 5], [1, 1], [2, 3]]) {
            const obs = result.observations[i];
            expect(obs.during.videoPaused).toBe(true);
            expect(obs.during.playerPlaying).toBe(true);
            expect(obs.during.framesPaused).toBe(true);
            expect(obs.afterPaused).toBe(false);
            expect(obs.afterFramesPaused).toBe(false);
            expect(obs.time).toBe(expectedTime);
        }
        expect(result.stayedPaused).toBe(true);
        expect(result.sameTimePlaying).toBe(true);
    });
});
