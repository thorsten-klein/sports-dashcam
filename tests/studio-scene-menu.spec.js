const { test, expect } = require('./test-config');

async function ready(page) {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

/** A 10 s full video with scene B at 4 s (2 s before, 1 s after) and scene C at 8 s. Studio open. */
async function studioWithScenes(page) {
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
            list.push(window.__jpeg(c));
        }
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fullvideo_cam1_x', 'cam1', list,
            { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
        const b = app.sceneManager.addScene('cam1', 'Cam', { filename: 'b', clipId: 'c1', label: 'B', preTagDuration: 2, postTagDuration: 1 });
        b.tagTimestamp = start + 4000;
        const c2 = app.sceneManager.addScene('cam1', 'Cam', { filename: 'c', clipId: 'c2', label: 'C', preTagDuration: 3, postTagDuration: 1 });
        c2.tagTimestamp = start + 8000;
        await app.editorUI.open({ clipId: 'fullvideo_cam1_x', filename: 'Full', cameraName: 'Cam', timestamp: start }, { tab: 'studio' });
        return { b: b.id, c: c2.id };
    });
    await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
    return ids;
}

const time = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time);

/** Open the menu of the scene row `n` in the List. */
async function rowMenu(page, n) {
    await page.locator('#analysisListRows .analysis-saved-scene').nth(n).locator('xpath=..').locator('.analysis-list-menu').click();
}

test.describe('Studio: the menu of a scene', () => {
    test('has all entries; go to start and to the scene', async ({ page }) => {
        await studioWithScenes(page);
        await rowMenu(page, 0);
        await expect(page.locator('.context-menu-item')).toHaveText([/Go to start/, /Go to position/, /Rename/, /Adjust/, /Add to Collection/, /Delete/]);
        await page.locator('.context-menu-item', { hasText: 'Go to position' }).click();
        await expect.poll(() => time(page)).toBeCloseTo(4, 0);
        await rowMenu(page, 1);
        await page.locator('.context-menu-item', { hasText: 'Go to start' }).click();
        await expect.poll(() => time(page)).toBeCloseTo(5, 0);
    });

    test('the mark on the Scenes bar opens the same menu', async ({ page }) => {
        const ids = await studioWithScenes(page);
        await page.locator(`.analysis-label-mark[data-scene-id="${ids.c}"]`).click({ button: 'right' });
        await expect(page.locator('.context-menu-item')).toHaveCount(6);
        await page.locator('.context-menu-item', { hasText: 'Go to position' }).click();
        await expect.poll(() => time(page)).toBeCloseTo(8, 0);
    });

    test('rename: the name shows; empty: "Scene B" again', async ({ page }) => {
        const ids = await studioWithScenes(page);
        const rows = page.locator('#analysisListRows .analysis-saved-scene');
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await expect(page.locator('#modalInput')).toHaveValue('Scene B');
        await page.locator('#modalInput').fill('Fast break');
        await page.locator('#modalOk').click();
        await expect(rows.first()).toContainText('Fast break');
        await expect(page.locator(`.analysis-label-mark[data-scene-id="${ids.b}"]`)).toHaveAttribute('title', /^Fast break at/);
        expect(await page.evaluate((id) => window.sportsDashcamApp.sceneManager.getScene(id).name, ids.b)).toBe('Fast break');
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await page.locator('#modalInput').fill('');
        await page.locator('#modalOk').click();
        await expect(rows.first()).toContainText('Scene B');
        // Cancel: no change
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Rename' }).click();
        await page.locator('#modalCancel').click();
        await expect(rows.first()).toContainText('Scene B');
    });

    test('adjust opens the Adjust dialog of the scene', async ({ page }) => {
        await studioWithScenes(page);
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Adjust' }).click();
        await expect(page.locator('#analysisAdjustDialog')).toHaveClass(/active/);
    });

    test('add to a collection: it plays and exports there; remove it again', async ({ page }) => {
        const ids = await studioWithScenes(page);
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Add to Collection' }).click();
        await expect(page.locator('#analysisCollectScene')).toContainText('Scene B');
        await page.locator('#analysisCollectName').fill('Scenes');
        await page.locator('#analysisCollectCreate').click();
        await page.locator('#analysisOpeners [data-panel-tab="collections"]').click();
        const rows = page.locator('#analysisCollectionsList .analysis-saved-scene');
        await expect(rows).toHaveText([/0:04.*Scene B/]);
        // Its scene: 2 s before and 1 s after
        const scenes = await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.collected().map(s => [s.from, s.to, s.event.id]));
        expect(scenes).toEqual([[2, 5, `tag:${ids.b}`]]);
        // Play: it starts at the scene
        await page.locator('#analysisCollectionPlay').click();
        await expect.poll(() => time(page)).toBeGreaterThanOrEqual(2);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.pause());
        // Export: the scene is in the results; a click goes to it
        await page.locator('#analysisCollectionExport').click();
        await expect(page.locator('#analysisResultsSummary')).toContainText('1 event');
        await page.locator('#analysisResultsList .analysis-result').click();
        await expect.poll(() => time(page)).toBeCloseTo(4, 0);
        // The dialog again: already in it
        await rows.first().locator('xpath=..').locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Add to Collection' }).click();
        await expect(page.locator('#analysisCollectList [data-collection]', { hasText: /^Scenes$/ })).toBeDisabled();
        await page.locator('#analysisCollectCancel').click();
        // Drop from collection
        await rows.first().locator('xpath=..').locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Drop from collection' }).click();
        await expect(rows).toHaveCount(0);
    });

    test('delete: after a question, the scene and its place in collections are gone', async ({ page }) => {
        const ids = await studioWithScenes(page);
        await page.evaluate((id) => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.change(a => a.collect(a.addCollection('Scenes'), [`tag:${id}`]));
        }, ids.b);
        // No: it stays
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await page.locator('#modalCancel').click();
        await expect(page.locator('#analysisListRows .analysis-saved-scene')).toHaveCount(2);
        // Yes
        await rowMenu(page, 0);
        await page.locator('.context-menu-item', { hasText: 'Delete' }).click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#analysisListRows .analysis-saved-scene')).toHaveText([/Scene C/]);
        const left = await page.evaluate((id) => ({
            scene: window.sportsDashcamApp.sceneManager.getScene(id) || null,
            events: window.sportsDashcamApp.editorUI.analysis.analysis.collections[0].events
        }), ids.b);
        expect(left).toEqual({ scene: null, events: [] });
    });

    test('arrow up and down go through all in the bars; with Shift through the phases', async ({ page }) => {
        const ids = await studioWithScenes(page); // scenes at 4 s and 8 s
        const names = await page.evaluate(({ b, c }) => {
            const { editorUI } = window.sportsDashcamApp;
            const ui = editorUI.analysis;
            const names = { [b]: 'B', [c]: 'C', v1: 'voice' };
            ui.change(a => {
                [['offense', 1], ['goal', 2], ['defense', 3], ['foul', 6]].forEach(([type, time]) => { names[a.addEvent(type, 'team-a', time).id] = type; });
                names[a.endPhase('phases', 7).id] = 'end';
                a.substitute('team-a', 5, [], ['1', '2']);
            });
            editorUI.board.addDrawing(4); // the same moment as scene B
            editorUI.voices.setItems([{ id: 'v1', time: 9, duration: 0.5, freeze: false, off: true, blob: new Blob() }]);
            ui.select(null);
            editorUI.seek(0);
            return names;
        }, ids);
        const press = async (key, times) => {
            const seen = [];
            for (let i = 0; i < times; i++) {
                await page.keyboard.press(key);
                seen.push(await page.evaluate((names) => {
                    const { analysis, player } = window.sportsDashcamApp.editorUI;
                    const s = analysis.selected;
                    const name = names[s.eventId || s.sceneId || s.voiceId] || (s.drawing !== undefined ? 'drawing' : 'court');
                    return `${name} ${Math.round(player.time)}`;
                }, names));
            }
            return seen;
        };
        const all = ['goal 2', 'B 4', 'drawing 4', 'court 5', 'foul 6', 'C 8', 'voice 9'];
        expect(await press('ArrowDown', 8)).toEqual([...all, 'voice 9']); // the last one: stays
        expect(await press('ArrowUp', 7)).toEqual([...all.slice(0, -1).reverse(), 'goal 2']);
        expect(await press('Shift+ArrowDown', 3)).toEqual(['defense 3', 'end 7', 'end 7']);
        expect(await press('Shift+ArrowUp', 2)).toEqual(['defense 3', 'offense 1']);
        // Moved away from the selected one: from the time now
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(5.5));
        expect(await press('ArrowDown', 1)).toEqual(['foul 6']);
    });
});
