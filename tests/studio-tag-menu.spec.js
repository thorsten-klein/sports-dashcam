const { test, expect } = require('./test-config');

async function ready(page) {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

/** A 10 s full video with tag B at 4 s (2 s before, 1 s after) and tag C at 8 s. Studio open. */
async function studioWithTags(page) {
    await page.goto('/');
    await ready(page);
    const ids = await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        const list = [];
        for (let i = 0; i < 100; i++) {
            x.fillStyle = `hsl(${i * 7}, 80%, 50%)`;
            x.fillRect(0, 0, 160, 90);
            list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        }
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fullvideo_cam1_x', 'cam1', list,
            { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
        const b = app.tagManager.addTag('cam1', 'Cam', { filename: 'b', clipId: 'c1', label: 'B', preTagDuration: 2, postTagDuration: 1 });
        b.tagTimestamp = start + 4000;
        const c2 = app.tagManager.addTag('cam1', 'Cam', { filename: 'c', clipId: 'c2', label: 'C', preTagDuration: 3, postTagDuration: 1 });
        c2.tagTimestamp = start + 8000;
        await app.editorUI.open({ clipId: 'fullvideo_cam1_x', filename: 'Full', cameraName: 'Cam', timestamp: start }, { tab: 'studio' });
        return { b: b.id, c: c2.id };
    });
    await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
    return ids;
}

const time = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time);

/** Open the menu of the tag row `n` in the List. */
async function rowMenu(page, n) {
    await page.locator('#analysisListRows .analysis-tag-item').nth(n).locator('xpath=..').locator('.analysis-list-menu').click();
}

test.describe('Studio: the menu of a tag', () => {
    test('has all entries; go to start and to the tag', async ({ page }) => {
        await studioWithTags(page);
        await rowMenu(page, 0);
        await expect(page.locator('.context-menu-item')).toHaveText([/Go to start/, /Go to position/, /Rename/, /Adjust/, /Add to Collection/, /Delete/]);
        await page.locator('.context-menu-item', { hasText: 'Go to position' }).click();
        await expect.poll(() => time(page)).toBeCloseTo(4, 0);
        await rowMenu(page, 1);
        await page.locator('.context-menu-item', { hasText: 'Go to start' }).click();
        await expect.poll(() => time(page)).toBeCloseTo(5, 0);
    });

    test('the mark on the Labels bar opens the same menu', async ({ page }) => {
        const ids = await studioWithTags(page);
        await page.locator(`.analysis-label-mark[data-tag-id="${ids.c}"]`).click({ button: 'right' });
        await expect(page.locator('.context-menu-item')).toHaveCount(6);
        await page.locator('.context-menu-item', { hasText: 'Go to position' }).click();
        await expect.poll(() => time(page)).toBeCloseTo(8, 0);
    });

    test('rename: the name shows; empty: "Tag B" again', async ({ page }) => {
        const ids = await studioWithTags(page);
        const rows = page.locator('#analysisListRows .analysis-tag-item');
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await expect(page.locator('#modalInput')).toHaveValue('Tag B');
        await page.locator('#modalInput').fill('Fast break');
        await page.locator('#modalOk').click();
        await expect(rows.first()).toContainText('Fast break');
        await expect(page.locator(`.analysis-label-mark[data-tag-id="${ids.b}"]`)).toHaveAttribute('title', /^Fast break at/);
        expect(await page.evaluate((id) => window.sportsDashcamApp.tagManager.getTag(id).name, ids.b)).toBe('Fast break');
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await page.locator('#modalInput').fill('');
        await page.locator('#modalOk').click();
        await expect(rows.first()).toContainText('Tag B');
        // Cancel: no change
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await page.locator('#modalCancel').click();
        await expect(rows.first()).toContainText('Tag B');
    });

    test('adjust opens the Adjust dialog of the tag', async ({ page }) => {
        await studioWithTags(page);
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
    });

    test('add to a collection: it plays and exports there; remove it again', async ({ page }) => {
        const ids = await studioWithTags(page);
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Add to Collection' }).click();
        await expect(page.locator('#analysisCollectScene')).toContainText('Tag B');
        await page.locator('#analysisCollectName').fill('Tags');
        await page.locator('#analysisCollectCreate').click();
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        const rows = page.locator('#analysisCollectionsList .analysis-tag-item');
        await expect(rows).toHaveText([/0:04.*Tag B/]);
        // Its scene: 2 s before and 1 s after
        const scenes = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.collected().map(s => [s.from, s.to, s.event.id]));
        expect(scenes).toEqual([[2, 5, `tag:${ids.b}`]]);
        // Play: it starts at the scene
        await page.locator('#analysisCollectionPlay').click();
        await expect.poll(() => time(page)).toBeGreaterThanOrEqual(2);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.pause());
        // Export: the tag is in the results; a click goes to it
        await page.locator('#analysisCollectionExport').click();
        await expect(page.locator('#analysisResultsSummary')).toContainText('1 event');
        await page.locator('#analysisResultsList .analysis-result').click();
        await expect.poll(() => time(page)).toBeCloseTo(4, 0);
        // The dialog again: already in it
        await rows.first().locator('xpath=..').locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Add to Collection' }).click();
        await expect(page.locator('#analysisCollectList [data-collection]', { hasText: /^Tags$/ })).toBeDisabled();
        await page.locator('#analysisCollectCancel').click();
        // Remove from Collection
        await rows.first().locator('xpath=..').locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Remove from Collection' }).click();
        await expect(rows).toHaveCount(0);
    });

    test('delete: after a question, the tag and its place in collections are gone', async ({ page }) => {
        const ids = await studioWithTags(page);
        await page.evaluate((id) => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => a.collect(a.addCollection('Tags'), [`tag:${id}`]));
        }, ids.b);
        // No: it stays
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await page.locator('#modalCancel').click();
        await expect(page.locator('#analysisListRows .analysis-tag-item')).toHaveCount(2);
        // Yes
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#analysisListRows .analysis-tag-item')).toHaveText([/Tag C/]);
        const left = await page.evaluate((id) => ({
            tag: window.sportsDashcamApp.tagManager.getTag(id) || null,
            events: window.sportsDashcamApp.editorUI.analysis.analysis.collections[0].events
        }), ids.b);
        expect(left).toEqual({ tag: null, events: [] });
    });
});
