const { test, expect } = require('./test-config');

// Tags and full videos: big thumbnails (240 × 180). Text next to it, or
// below it when the screen is too narrow.

const SHOTS = process.env.SHOTS_DIR;

test.describe('Big thumbnails in the lists', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.addTag('cam1', 'Corner', {
                filename: 'Corner-20261130-101500-at-10s', clipId: 'clip_x', label: 'A', duration: 12, size: 1500000
            });
            app.tagUI.renderTag(tag);
            app.tagUI.updateTagsEmptyState();
            const video = app.fullVideoManager.addFullVideo('cam1', 'Corner',
                { sessionId: 'fv1', duration: 95, size: 25000000, width: 1280, height: 720, frameRate: 30 }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
    });

    const layout = (page, list) => page.evaluate((list) => {
        const item = document.querySelector(`#${list} .tag-item`);
        const box = (sel) => item.querySelector(sel).getBoundingClientRect();
        return { thumb: box('.tag-thumbnail'), header: box('.tag-header'), info: box('.tag-info') };
    }, list);

    for (const [tab, list] of [['#tagsTab', 'tagsList'], ['#fullVideosTab', 'fullVideosList']]) {
        test(`${list}: double size; text next to it, or below on a phone`, async ({ page }) => {
            await page.locator(tab).click();

            // Wide screen: text right of the thumbnail
            let { thumb, header, info } = await layout(page, list);
            expect([thumb.width, thumb.height]).toEqual([240, 180]);
            expect(header.left).toBeGreaterThanOrEqual(thumb.right);
            expect(info.left).toBeGreaterThanOrEqual(thumb.right);
            if (SHOTS) await page.locator(`#${list} .tag-item`).first().screenshot({ path: `${SHOTS}/${list}-wide.png` });

            // Phone: the title row above the thumbnail, the text below it
            await page.setViewportSize({ width: 360, height: 800 });
            ({ thumb, header, info } = await layout(page, list));
            expect([thumb.width, thumb.height]).toEqual([240, 180]);
            expect(header.bottom).toBeLessThanOrEqual(thumb.top);
            expect(info.top).toBeGreaterThanOrEqual(thumb.bottom);
            if (SHOTS) await page.locator(`#${list} .tag-item`).first().screenshot({ path: `${SHOTS}/${list}-phone.png` });
        });
    }

    test('phones: the buttons are below the text, not over it', async ({ page }) => {
        await page.evaluate(() => document.querySelectorAll('.tag-item .tag-info').forEach(info => {
            info.insertAdjacentHTML('beforeend', Utils.notesRow('A long note about this scene, over the whole width of the item'));
        }));
        for (const width of [320, 360, 412, 600, 800]) {
            await page.setViewportSize({ width, height: 800 });
            for (const [tab, list] of [['#tagsTab', 'tagsList'], ['#fullVideosTab', 'fullVideosList']]) {
                await page.locator(tab).click();
                // All in one measure, again until the new width is laid out: no buttons
                // over the text, none outside the item
                await expect.poll(() => page.evaluate((list) => {
                    const item = document.querySelector(`#${list} .tag-item`);
                    const box = item.getBoundingClientRect();
                    const info = item.querySelector('.tag-info').getBoundingClientRect();
                    return [...item.querySelectorAll('.tag-item-actions button')].filter(b => {
                        const r = b.getBoundingClientRect();
                        return r.y < info.bottom - 0.5 || r.x < box.x - 0.5 || r.right > box.right + 0.5;
                    }).length;
                }, list), `${list} at ${width}`).toBe(0);
            }
        }
    });

    test('big delete button in both lists, inside the item', async ({ page }) => {
        for (const [tab, list] of [['#tagsTab', 'tagsList'], ['#fullVideosTab', 'fullVideosList']]) {
            await page.locator(tab).click();
            const item = page.locator(`#${list} .tag-item`).first();
            const button = await item.locator('.tag-delete').boundingBox();
            const icon = await item.locator('.tag-delete .material-icons').evaluate(e => getComputedStyle(e).fontSize);
            const box = await item.boundingBox();
            expect([button.width, button.height, icon]).toEqual([40, 40, '26px']);
            expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width);
            expect(button.y).toBeGreaterThanOrEqual(box.y);
            if (SHOTS) await item.screenshot({ path: `${SHOTS}/${list}-delete.png` });
        }
    });

    test('new thumbnails are made at twice the shown size', async ({ page }) => {
        const size = await page.evaluate(async () => {
            const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
            canvas.getContext('2d').fillRect(0, 0, 1280, 720);
            const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg'));
            const url = await Utils.thumbnailFromImageBlob(blob);
            const img = new Image();
            img.src = url;
            await img.decode();
            return [img.width, img.height];
        });
        expect(size).toEqual([480, 270]); // twice the shown size: sharp on phones
    });
});
