const { test, expect } = require('./test-config');

// Video player on a phone in portrait: the buttons stay inside the dialog,
// in one row, all the same size. The tag buttons of a full video are above them,
// with a short help text.

test.describe('Player buttons in portrait', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const ctx = canvas.getContext('2d');
            let n = 0;
            const timer = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
            const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
            const chunks = [];
            recorder.ondataavailable = e => chunks.push(e.data);
            recorder.start();
            await new Promise(r => setTimeout(r, 500));
            await new Promise(r => { recorder.onstop = r; recorder.stop(); });
            clearInterval(timer);
            const data = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
            await app.cacheManager.storeClip('clip_p', 'cam1', data, { type: 'video' });
            await app.cacheManager.storeClip('fv_p', 'cam1', data, { type: 'full-video', duration: 1 });
            window.__tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Scene', clipId: 'clip_p', label: 'A', duration: 1 });
            window.__video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_p', duration: 1, size: 1000 }, Date.now());
        });
    });

    const boxes = (page, ids) => page.evaluate((ids) => ids.map(id => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    }), ids);
    const dialogBox = (page) => page.evaluate(() => document.querySelector('#videoPlayerDialog .dialog').getBoundingClientRect().toJSON());

    const oneRow = (buttons, dialog) => {
        for (const b of buttons) {
            expect(b.left).toBeGreaterThanOrEqual(dialog.left);
            expect(b.right).toBeLessThanOrEqual(dialog.right);
            // Same row and size (a few pixels for borders)
            expect(Math.abs(b.top - buttons[0].top)).toBeLessThan(4);
            expect(Math.abs(b.height - buttons[0].height)).toBeLessThan(4);
            expect(Math.abs(b.width - buttons[0].width)).toBeLessThan(4);
        }
    };

    test('full video: help and tag buttons above; Editor, Delete, Close in one row', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.fullVideoUI.openFullVideoPlayer(window.__video));
        await expect(page.locator('#playerTagButtons .player-tag-btn').first()).toBeVisible();
        const [editor, del, close, tags] = await boxes(page, ['openInEditor', 'deleteVideoPlayer', 'closeVideoPlayerBtn', 'playerTagButtons']);
        const dialog = await dialogBox(page);
        oneRow([editor, del, close], dialog);
        expect(tags.bottom).toBeLessThanOrEqual(editor.top);
        expect(tags.left).toBeGreaterThanOrEqual(dialog.left);
        expect(tags.right).toBeLessThanOrEqual(dialog.right);

        // The help text, then one row of tag buttons (not a column)
        const legend = page.locator('#playerTagButtons .player-tag-legend');
        await expect(legend).toHaveText('Press a tag button to tag the scene at this position of the video.');
        const legendBox = await legend.boundingBox();
        const tagTops = await page.locator('#playerTagButtons .player-tag-btn').evaluateAll(els => els.map(e => e.getBoundingClientRect().top));
        expect(new Set(tagTops.map(Math.round)).size).toBe(1);
        expect(tagTops[0]).toBeGreaterThanOrEqual(legendBox.y + legendBox.height);
    });

    test('tag: Download, Editor, Delete, Close in one row', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.openVideoPlayer(window.__tag));
        await expect(page.locator('#closeVideoPlayerBtn')).toBeVisible();
        await expect(page.locator('#playerTagButtons')).toBeHidden();
        const buttons = await boxes(page, ['downloadVideo', 'openInEditor', 'deleteVideoPlayer', 'closeVideoPlayerBtn']);
        oneRow(buttons, await dialogBox(page));
    });
});
