const { test, expect } = require('./test-config');

// QuickDraw: the scene here can be moved or deleted in the "Adjust" dialog.

async function ready(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// A 10 s full video with scene B at 4 s (2 s before) and scene C at 8 s (live)
async function openFullVideo(page) {
    return page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        const list = [];
        for (let i = 0; i < 20; i++) {
            x.fillStyle = `hsl(${i * 17}, 80%, 50%)`;
            x.fillRect(0, 0, 160, 90);
            list.push(window.__jpeg(c));
        }
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fullvideo_cam1_q', 'cam1', list,
            { type: 'mjpeg-full-video', frameCount: 20, duration: 10, startTime: start, endTime: start + 10000 });
        const b = app.sceneManager.addScene('cam1', 'Cam', { filename: 'b', clipId: 'cb', label: 'B', preTagDuration: 2, postTagDuration: 2, tagTimestamp: start + 4000 });
        app.sceneUI.renderScene(b);
        const c2 = app.sceneManager.addScene('cam1', 'Cam', { filename: 'c', clipId: 'cc', label: 'C', tagTimestamp: start + 8000 });
        await app.editorUI.open({ clipId: 'fullvideo_cam1_q', filename: 'Full', cameraName: 'Cam', timestamp: start });
        return { b: b.id, c: c2.id, start };
    });
}

// The Adjust dialog of a scene. In a full video: a long press on the nearest
// scene marker. A scene in its own clip has no marker: as the list opens it.
async function openSceneAdjust(page) {
    const id = await page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        const near = (p) => Math.abs(p.time - ui.player.time);
        const places = ui.videoScenes();
        if (places.length) return places.reduce((a, b) => (near(b) < near(a) ? b : a)).scene.id;
        const scene = window.sportsDashcamApp.sceneManager.getAllScenes().find(t => t.clipId === ui.item.clipId);
        ui.adjustScene({ scene, time: scene.preTagDuration ?? 0, own: true });
        return null;
    });
    if (id) await page.locator(`#editorMarkers .editor-scene-marker[data-scene-id="${id}"]`).dispatchEvent('contextmenu');
    await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
}

test.describe('QuickDraw: move or delete a scene', () => {
    test('the nearest scene: moved in the Adjust dialog, then deleted', async ({ page }) => {
        await ready(page);
        const info = await openFullVideo(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(5));

        // Nothing selected yet: Adjust button is disabled (greyed out)
        await expect(page.locator('#quickAdjust small')).toHaveText('Adjust');
        await expect(page.locator('#quickAdjust')).toBeDisabled();
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Select a scene or drawing to adjust');

        await openSceneAdjust(page);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene B');
        await expect(page.locator('#analysisAdjustDelete')).toBeVisible();
        await expect(page.locator('[data-side="begin"]')).toBeVisible();
        await expect(page.locator('[data-side="mark"]')).toBeVisible();
        await expect(page.locator('[data-side="end"]')).toBeVisible();
        // On a landscape tablet (1024px wide), Begin, Time and End fit in one line with labels above controls
        await page.setViewportSize({ width: 1024, height: 768 });
        const measure = () => page.locator('.analysis-adjust-rows > .analysis-adjust-row').evaluateAll(els => els.map(el => ({
            y: el.getBoundingClientRect().y,
            nameBottom: el.querySelector('.analysis-adjust-name').getBoundingClientRect().bottom,
            outTop: el.querySelector('output').getBoundingClientRect().top
        })));
        // Firefox lays out the new size a little later
        await expect.poll(async () => { const b = await measure(); return Math.max(...b.map(x => x.y)) - Math.min(...b.map(x => x.y)); }).toBeLessThan(2);
        const boxes = await measure();
        for (const b of boxes) expect(b.nameBottom).toBeLessThanOrEqual(b.outTop + 1);
        await page.setViewportSize({ width: 1280, height: 720 });
        await expect(page.locator('#analysisAdjustFrom')).toHaveText('0:00.00');
        await expect(page.locator('#analysisAdjustTo')).toHaveText('0:10.00');
        await expect(page.locator('[data-side="begin"] output')).toHaveText(/0:02/);
        await expect(page.locator('[data-side="mark"] output')).toHaveText(/0:04/);
        await expect(page.locator('[data-side="end"] output')).toHaveText(/0:06/);
        // Moving Time only moves Time (between Begin and End); Begin and End stay fixed
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await expect(page.locator('[data-side="begin"] output')).toHaveText(/0:02/);
        await expect(page.locator('[data-side="mark"] output')).toHaveText(/0:05/);
        await expect(page.locator('[data-side="end"] output')).toHaveText(/0:06/);
        await page.locator('#analysisAdjustSave').click();
        const moved = await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id), info.b);
        expect(moved.tagTimestamp).toBe(info.start + 5000);
        expect(moved.preTagDuration).toBe(3);
        expect(moved.postTagDuration).toBe(1);
        // Stored clip cb is [2s, 6s] (8 frames at 2 fps, 4.0 s) and its scene card is refreshed
        await expect.poll(() => page.evaluate(async () => {
            const clip = await window.sportsDashcamApp.cacheManager.getClip('cb');
            return clip ? [clip.data.length, clip.metadata.duration] : null;
        })).toEqual([8, 4]);
        await expect(page.locator(`#scene-${info.b}`)).toContainText('4.0s (8 frames)');
        await expect(page.locator(`#editorMarkers [data-scene-id="${info.b}"]`)).toHaveAttribute('style', /left: 50%/);

        // Long press on a scene circle in QuickDraw also opens its Adjust modal; Begin and End move independently
        await page.locator(`#editorMarkers [data-scene-id="${info.b}"]`).dispatchEvent('contextmenu');
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene B');
        await page.locator('[data-side="begin"] [data-step="-1"]').click();
        await page.locator('[data-side="end"] [data-step="1"]').click();
        await expect(page.locator('[data-side="begin"] output')).toHaveText(/0:01/);
        await expect(page.locator('[data-side="mark"] output')).toHaveText(/0:05/);
        await expect(page.locator('[data-side="end"] output')).toHaveText(/0:07/);
        await page.locator('#analysisAdjustSave').click();
        const resized = await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id), info.b);
        expect(resized.tagTimestamp).toBe(info.start + 5000);
        expect(resized.preTagDuration).toBe(4);
        expect(resized.postTagDuration).toBe(2);
        // Stored clip cb is re-cut to [1s, 7s] (12 frames at 2 fps, 6.0 s)
        await expect.poll(() => page.evaluate(async () => {
            const clip = await window.sportsDashcamApp.cacheManager.getClip('cb');
            return clip ? [clip.data.length, clip.metadata.duration] : null;
        })).toEqual([12, 6]);
        await expect(page.locator(`#scene-${info.b}`)).toContainText('6.0s (12 frames)');
        await page.locator(`#editorMarkers [data-scene-id="${info.b}"]`).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(1, 0);
        // QuickDraw shows the selected scene's time above its circle
        const moment = page.locator('#editorMarkerMoment');
        await expect(moment).toBeVisible();
        await expect(moment).toHaveText('Scene B: 0:05.00');
        await expect(moment.locator('.editor-marker-moment-label')).not.toHaveClass(/flip/);

        // Cancel: nothing changes
        await openSceneAdjust(page);
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustCancel').click();
        expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id).tagTimestamp, info.b)).toBe(info.start + 5000);

        // Saved unchanged: nothing changes either
        await openSceneAdjust(page);
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id).tagTimestamp, info.b)).toBe(info.start + 5000);

        // Delete: asked first; "No" keeps it
        await openSceneAdjust(page);
        await page.locator('#analysisAdjustDelete').click();
        await expect(page.locator('#modalOk')).toHaveText('Delete');
        await page.locator('#modalCancel').click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#analysisAdjustDialog')).not.toHaveClass(/active/);
        await expect(page.locator('#editorMarkers .editor-scene-marker')).toHaveCount(1);
        await expect(moment).toBeHidden();
        expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id), info.b)).toBeUndefined();
        // Near the right end (Scene C at 8 s): flips to the left of the circle
        await page.locator(`#editorMarkers [data-scene-id="${info.c}"]`).click();
        await expect(moment).toHaveText('Scene C: 0:08.00');
        await expect(moment.locator('.editor-marker-moment-label')).toHaveClass(/flip/);

        // The row button: the scene left (C) opens too
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.remove('hidden');
            window.sportsDashcamApp.editorUI.updateControls();
        });
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Adjust Scene C');
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene C');
        await page.locator('#analysisAdjustCancel').click();

        // Drawing in QuickDraw: Adjust button follows the selected circle (whose time is shown),
        // even when seeking elsewhere; long press & overflow menu work too
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.board.addDrawing(3);
            ui.seek(3);
        });
        // Scene C is still selected (its time is shown), so Adjust opens Scene C even while standing at the drawing
        await expect(moment).toHaveText('Scene C: 0:10.00');
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Adjust Scene C');
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene C');
        await page.locator('#analysisAdjustCancel').click();
        // Clicking the drawing circle selects it; Adjust opens Drawing even after seeking away to Scene C
        await page.locator('#editorMarkers .editor-marker').click();
        await expect(moment).toHaveText('Drawing: 0:03.00');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(8));
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Adjust this drawing');
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Drawing');
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings[0].time)).toBe(4);
        // Drawing selected: shows its time above its circle, and hides when removed
        await expect(moment).toBeVisible();
        await expect(moment).toHaveText('Drawing: 0:04.00');
        // Long press on the drawing marker circle opens its Adjust modal too
        await page.locator('#editorMarkers .editor-marker').dispatchEvent('contextmenu');
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Drawing');
        await page.locator('#analysisAdjustCancel').click();
        // Narrow: Freeze and Duration go into the menu of "…"; Adjust stays in the row, left of Disable
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.add('hidden');
            document.getElementById('editorDrawingMore').classList.remove('hidden');
        });
        await expect(page.locator('#quickAdjust')).toBeVisible();
        expect(await page.evaluate(() => document.getElementById('quickAdjust').nextElementSibling.id)).toBe('editorDrawingOff');
        await page.locator('#editorDrawingMore').click();
        await expect(page.locator('.context-menu-item', { hasText: 'Adjust' })).toHaveCount(0);
        await page.keyboard.press('Escape');
        // Freeze and Duration in the dialog: saved with Save, not with Cancel
        const drawing = () => page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            const d = board.drawings[0];
            return d && { freeze: d.freeze !== false, duration: board.drawingDuration(d) };
        });
        const start = await drawing();
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustDrawingRow')).toBeVisible();
        await expect(page.locator('#analysisAdjustFreeze')).toBeChecked();
        await expect(page.locator('#analysisAdjustDuration')).toHaveText(`${start.duration.toFixed(1)} s`);
        // Its names in full: none is cut
        for (const name of await page.locator('#analysisAdjustDrawingRow .analysis-adjust-name').all()) {
            expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await page.locator('#analysisAdjustDrawingRow [data-duration="0.2"]').click();
        await page.locator('#analysisAdjustDrawingRow [data-duration="0.2"]').click();
        await page.locator('#analysisAdjustFreeze').uncheck();
        await page.locator('#analysisAdjustCancel').click();
        expect(await drawing()).toEqual(start);
        await page.locator('#quickAdjust').click();
        await page.locator('#analysisAdjustDrawingRow [data-duration="0.2"]').click();
        await page.locator('#analysisAdjustDrawingRow [data-duration="-0.2"]').click();
        await page.locator('#analysisAdjustDrawingRow [data-duration="0.2"]').click();
        await page.locator('#analysisAdjustFreeze').uncheck();
        await page.locator('#analysisAdjustSave').click();
        expect(await drawing()).toEqual({ freeze: false, duration: Math.round((start.duration + 0.2) * 100) / 100 });
        // Unchanged: Save keeps them
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustFreeze')).not.toBeChecked();
        await page.locator('#analysisAdjustSave').click();
        expect((await drawing()).freeze).toBe(false);
        // Delete, red, left of Cancel: asks first
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustDelete')).toBeVisible();
        expect(await page.evaluate(() => document.getElementById('analysisAdjustDelete').nextElementSibling.id)).toBe('analysisAdjustCancel');
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalCancel').click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#analysisAdjustDialog')).not.toHaveClass(/active/);
        expect(await drawing()).toBeUndefined();
        await expect(moment).toBeHidden();
        // With nothing selected, Adjust is disabled again
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.remove('hidden');
            window.sportsDashcamApp.editorUI.updateControls();
        });
        await expect(page.locator('#quickAdjust')).toBeDisabled();
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Select a scene or drawing to adjust');
    });

    test('a scene in its own clip: the moment moves in it; deleted, the clip is gone', async ({ page }) => {
        await ready(page);
        const id = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const list = [];
            for (let i = 0; i < 10; i++) list.push(window.__jpeg(c));
            await app.cacheManager.storeClip('clip_q', 'cam1', list, { type: 'mjpeg-sequence', frameCount: 10, duration: 5 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'q', clipId: 'clip_q', tagTimestamp: 100000 });
            app.sceneUI.renderScene(scene);
            await app.editorUI.open(scene);
            return scene.id;
        });
        await openSceneAdjust(page);
        // No label: "A"; no time before: the clip starts with it
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene A');
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => {
            const { tagTimestamp, preTagDuration } = window.sportsDashcamApp.sceneManager.getScene(id);
            return [tagTimestamp, preTagDuration, (window.sportsDashcamApp.sceneManager.getScene(id).preTagDuration ?? 0)];
        }, id)).toEqual([102000, 2, 2]);
        // Also when postTagDuration is set on a scene's own clip: moving the moment shifts both
        await page.evaluate((id) => window.sportsDashcamApp.sceneManager.updateScene(id, { postTagDuration: 3 }), id);
        await openSceneAdjust(page);
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => {
            const { preTagDuration, postTagDuration } = window.sportsDashcamApp.sceneManager.getScene(id);
            return [preTagDuration, postTagDuration];
        }, id)).toEqual([3, 2]);

        await openSceneAdjust(page);
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#editorEmpty')).toContainText('The scene was deleted.');
        expect(await page.evaluate(async () => [
            window.sportsDashcamApp.sceneManager.getAllScenes().length,
            Boolean(await window.sportsDashcamApp.cacheManager.getClip('clip_q'))
        ])).toEqual([0, false]);
    });

    test('no scene here: no entry, the button is off', async ({ page }) => {
        await ready(page);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            const list = [];
            for (let i = 0; i < 4; i++) list.push(window.__jpeg(c));
            await app.cacheManager.storeClip('clip_none', 'cam1', list, { type: 'mjpeg-sequence', frameCount: 4, duration: 2 });
            await app.editorUI.open({ clipId: 'clip_none', filename: 'x', cameraName: 'Cam', timestamp: Date.now() });
        });
        await expect(page.locator('#quickAdjust')).toBeDisabled();
        await expect(page.locator('#quickAdjust small')).toHaveText('Adjust');
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Select a scene or drawing to adjust');
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.add('hidden');
            document.getElementById('editorDrawingMore').classList.remove('hidden');
        });
        // No drawing either: "…" is off
        await expect(page.locator('#editorDrawingMore')).toBeDisabled();
        await expect(page.locator('#editorMarkers .editor-scene-marker')).toHaveCount(0);
    });

    test('Adjust modal shows the frame of the selected drawing or scene, not the cursor frame', async ({ page }) => {
        await ready(page);
        const info = await openFullVideo(page);
        const pixelAt = async (selector) => page.evaluate((sel) => {
            const el = document.querySelector(sel);
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            c.getContext('2d').drawImage(el, 0, 0, 160, 90);
            const [r, g, b] = c.getContext('2d').getImageData(80, 45, 1, 1).data;
            return [r, g, b];
        }, selector);
        const closeRgb = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 8);

        // Capture reference colors for t=3s (drawing), t=4s (Scene B), t=8s (cursor)
        const waitImage = async (t) => {
            await page.evaluate((sec) => new Promise(resolve => {
                const img = document.getElementById('editorImage');
                img.addEventListener('load', resolve, { once: true });
                window.sportsDashcamApp.editorUI.seek(sec);
            }), t);
            return pixelAt('#editorImage');
        };
        const rgb1 = await waitImage(1);
        const rgb3 = await waitImage(3);
        const rgb4 = await waitImage(4);
        const rgb7 = await waitImage(7);
        const rgb8 = await waitImage(8);
        expect(closeRgb(rgb3, rgb8)).toBe(false);
        expect(closeRgb(rgb4, rgb8)).toBe(false);
        expect(closeRgb(rgb3, rgb4)).toBe(false);

        // 1. Select drawing at 3s, move cursor to 8s, open Adjust -> picture must show frame 3s (not 8s)
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.addDrawing(3));
        await page.locator('#editorMarkers .editor-marker').click();
        await waitImage(8);
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Drawing');
        await expect.poll(async () => closeRgb(await pixelAt('#analysisAdjustPicture'), rgb3), { timeout: 3000 }).toBe(true);
        await page.locator('#analysisAdjustCancel').click();

        // 2. Select Scene B (moment at 4s, begin at 2s, end at 6s), move cursor to 8s, open Adjust -> picture shows frame 4s;
        //    clicking Begin/End/Time buttons or box labels previews that side's exact frame
        await page.locator(`#editorMarkers [data-scene-id="${info.b}"]`).click();
        await waitImage(8);
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Scene B');
        await expect.poll(async () => closeRgb(await pixelAt('#analysisAdjustPicture'), rgb4), { timeout: 3000 }).toBe(true);
        await page.locator('[data-side="begin"] [data-step="-1"]').click();
        await expect.poll(async () => closeRgb(await pixelAt('#analysisAdjustPicture'), rgb1), { timeout: 3000 }).toBe(true);
        await page.locator('[data-side="end"] [data-step="1"]').click();
        await expect.poll(async () => closeRgb(await pixelAt('#analysisAdjustPicture'), rgb7), { timeout: 3000 }).toBe(true);
        await page.locator('[data-side="mark"] .analysis-adjust-name').click();
        await expect.poll(async () => closeRgb(await pixelAt('#analysisAdjustPicture'), rgb4), { timeout: 3000 }).toBe(true);
        await page.locator('[data-side="begin"] output').click();
        await expect.poll(async () => closeRgb(await pixelAt('#analysisAdjustPicture'), rgb1), { timeout: 3000 }).toBe(true);
        await page.locator('#analysisAdjustCancel').click();
    });
});
