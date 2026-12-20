const { test, expect } = require('./test-config');

// QuickEdit: the tag here can be moved or deleted in the "Adjust" dialog.

async function ready(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// A 10 s full video with tag B at 4 s (2 s before) and tag C at 8 s (live)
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
            list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        }
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fullvideo_cam1_q', 'cam1', list,
            { type: 'mjpeg-full-video', frameCount: 20, duration: 10, startTime: start, endTime: start + 10000 });
        const b = app.tagManager.addTag('cam1', 'Cam', { filename: 'b', clipId: 'cb', label: 'B', preTagDuration: 2, postTagDuration: 2, tagTimestamp: start + 4000 });
        const c2 = app.tagManager.addTag('cam1', 'Cam', { filename: 'c', clipId: 'cc', label: 'C', tagTimestamp: start + 8000 });
        await app.editorUI.open({ clipId: 'fullvideo_cam1_q', filename: 'Full', cameraName: 'Cam', timestamp: start });
        return { b: b.id, c: c2.id, start };
    });
}

// Open the "…" menu (or its row, when there is room) and its tag entry
async function openTagAdjust(page) {
    await page.evaluate(() => {
        // The menu: as on a small screen
        document.getElementById('quickMore').classList.add('hidden');
        document.getElementById('editorDrawingMore').classList.remove('hidden');
    });
    await page.locator('#editorDrawingMore').click();
    await page.locator('.context-menu-item', { hasText: 'move or delete' }).click();
    await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
}

test.describe('QuickEdit: move or delete a tag', () => {
    test('the nearest tag: moved in the Adjust dialog, then deleted', async ({ page }) => {
        await ready(page);
        const info = await openFullVideo(page);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(5));

        // The row with room: its Adjust button targets the nearest tag when no drawing is here
        await expect(page.locator('#quickAdjust small')).toHaveText('Adjust');
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Adjust Tag B');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(9));
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Adjust Tag C');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(5));

        await openTagAdjust(page);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Tag B');
        await expect(page.locator('#analysisAdjustDelete')).toBeVisible();
        await expect(page.locator('[data-side="begin"]')).toBeVisible();
        await expect(page.locator('[data-side="mark"]')).toBeVisible();
        await expect(page.locator('[data-side="end"]')).toBeVisible();
        await expect(page.locator('[data-side="begin"] output')).toHaveText(/0:02/);
        await expect(page.locator('[data-side="mark"] output')).toHaveText(/0:04/);
        await expect(page.locator('[data-side="end"] output')).toHaveText(/0:06/);
        // 1 s later, saved: the scene moves along with the moment
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        const moved = await page.evaluate((id) => window.sportsDashcamApp.tagManager.getTag(id), info.b);
        expect(moved.tagTimestamp).toBe(info.start + 5000);
        expect(moved.preTagDuration).toBe(2);
        expect(moved.postTagDuration).toBe(2);
        await expect(page.locator(`#editorMarkers [data-tag-id="${info.b}"]`)).toHaveAttribute('style', /left: 50%/);

        // Long press on a tag circle in QuickEdit also opens its Adjust modal
        await page.locator(`#editorMarkers [data-tag-id="${info.b}"]`).dispatchEvent('contextmenu');
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Tag B');
        await page.locator('[data-side="begin"] [data-step="-1"]').click();
        await page.locator('[data-side="end"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        const resized = await page.evaluate((id) => window.sportsDashcamApp.tagManager.getTag(id), info.b);
        expect(resized.tagTimestamp).toBe(info.start + 5000);
        expect(resized.preTagDuration).toBe(3);
        expect(resized.postTagDuration).toBe(3);
        await page.locator(`#editorMarkers [data-tag-id="${info.b}"]`).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(2, 0);
        // QuickEdit shows the selected tag's time above its circle
        const moment = page.locator('#editorMarkerMoment');
        await expect(moment).toBeVisible();
        await expect(moment).toHaveText('Tag B: 0:05.00');
        await expect(moment.locator('.fsc-tag-moment-label')).not.toHaveClass(/flip/);

        // Cancel: nothing changes
        await openTagAdjust(page);
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustCancel').click();
        expect(await page.evaluate((id) => window.sportsDashcamApp.tagManager.getTag(id).tagTimestamp, info.b)).toBe(info.start + 5000);

        // Saved unchanged: nothing changes either
        await openTagAdjust(page);
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => window.sportsDashcamApp.tagManager.getTag(id).tagTimestamp, info.b)).toBe(info.start + 5000);

        // Delete: asked first; "No" keeps it
        await openTagAdjust(page);
        await page.locator('#analysisAdjustDelete').click();
        await expect(page.locator('#modalOk')).toHaveText('Delete');
        await page.locator('#modalCancel').click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#analysisAdjustDialog')).not.toHaveClass(/active/);
        await expect(page.locator('#editorMarkers .editor-tag-marker')).toHaveCount(1);
        await expect(moment).toBeHidden();
        expect(await page.evaluate((id) => window.sportsDashcamApp.tagManager.getTag(id), info.b)).toBeUndefined();
        // Near the right end (Tag C at 8 s): flips to the left of the circle
        await page.locator(`#editorMarkers [data-tag-id="${info.c}"]`).click();
        await expect(moment).toHaveText('Tag C: 0:08.00');
        await expect(moment.locator('.fsc-tag-moment-label')).toHaveClass(/flip/);

        // The row button: the tag left (C) opens too
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.remove('hidden');
            window.sportsDashcamApp.editorUI.updateControls();
        });
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'Adjust Tag C');
        await page.locator('#quickAdjust').click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Tag C');
        await page.locator('#analysisAdjustCancel').click();

        // Drawing in QuickEdit: Adjust button, overflow menu, and long press on the drawing circle open Adjust: Drawing
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.board.addDrawing(3);
            ui.seek(3);
        });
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
        // Narrow overflow menu also has "Adjust drawing ..."
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.add('hidden');
            document.getElementById('editorDrawingMore').classList.remove('hidden');
        });
        await page.locator('#editorDrawingMore').click();
        await page.locator('.context-menu-item', { hasText: 'Adjust drawing' }).click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Drawing');
        await page.locator('#analysisAdjustCancel').click();
        await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.removeDrawing(board.drawings[0]);
        });
        await expect(moment).toBeHidden();
    });

    test('a tag in its own clip: the moment moves in it; deleted, the clip is gone', async ({ page }) => {
        await ready(page);
        const id = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const list = [];
            for (let i = 0; i < 10; i++) list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            await app.cacheManager.storeClip('clip_q', 'cam1', list, { type: 'mjpeg-sequence', frameCount: 10, duration: 5 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'q', clipId: 'clip_q', tagTimestamp: 100000 });
            app.tagUI.renderTag(tag);
            await app.editorUI.open(tag);
            return tag.id;
        });
        await openTagAdjust(page);
        // No label: "A"; no time before: the clip starts with it
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Tag A');
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => {
            const { tagTimestamp, preTagDuration } = window.sportsDashcamApp.tagManager.getTag(id);
            return [tagTimestamp, preTagDuration, window.sportsDashcamApp.editorUI.tagHere().time];
        }, id)).toEqual([102000, 2, 2]);
        // Also when postTagDuration is set on a tag's own clip: moving the moment shifts both
        await page.evaluate((id) => window.sportsDashcamApp.tagManager.updateTag(id, { postTagDuration: 3 }), id);
        await openTagAdjust(page);
        await page.locator('[data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        expect(await page.evaluate((id) => {
            const { preTagDuration, postTagDuration } = window.sportsDashcamApp.tagManager.getTag(id);
            return [preTagDuration, postTagDuration];
        }, id)).toEqual([3, 2]);

        await openTagAdjust(page);
        await page.locator('#analysisAdjustDelete').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#editorEmpty')).toContainText('The tag was deleted.');
        expect(await page.evaluate(async () => [
            window.sportsDashcamApp.tagManager.getAllTags().length,
            Boolean(await window.sportsDashcamApp.cacheManager.getClip('clip_q'))
        ])).toEqual([0, false]);
    });

    test('no tag here: no entry, the button is off', async ({ page }) => {
        await ready(page);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            const list = [];
            for (let i = 0; i < 4; i++) list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            await app.cacheManager.storeClip('clip_none', 'cam1', list, { type: 'mjpeg-sequence', frameCount: 4, duration: 2 });
            await app.editorUI.open({ clipId: 'clip_none', filename: 'x', cameraName: 'Cam', timestamp: Date.now() });
        });
        await expect(page.locator('#quickAdjust')).toBeDisabled();
        await expect(page.locator('#quickAdjust small')).toHaveText('Adjust');
        await expect(page.locator('#quickAdjust')).toHaveAttribute('title', 'No drawing or tag here');
        await page.evaluate(() => {
            document.getElementById('quickMore').classList.add('hidden');
            document.getElementById('editorDrawingMore').classList.remove('hidden');
        });
        await page.locator('#editorDrawingMore').click();
        await expect(page.locator('.context-menu-item', { hasText: 'Export video' })).toBeVisible();
        await expect(page.locator('.context-menu-item', { hasText: 'move or delete' })).toHaveCount(0);
    });
});
