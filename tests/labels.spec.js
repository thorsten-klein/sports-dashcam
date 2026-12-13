const { test, expect } = require('./test-config');

// Free-text labels in the player, shown in lists and usable as filters.
// Also: the open tab is remembered after a reload.

async function ready(page) {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

test.describe('Labels', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        // Two MJPEG tags and one MJPEG full video, on the same day
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 16;
            c.height = 9;
            c.getContext('2d').fillRect(0, 0, 16, 9);
            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            for (const name of ['first', 'second']) {
                await app.cacheManager.storeClip(`clip_${name}`, 'cam1', [frame, frame], { type: 'mjpeg-sequence', frameCount: 2, duration: 1 });
                const tag = app.tagManager.addTag('cam1', 'Cam', { filename: name, clipId: `clip_${name}`, label: 'A', isMjpeg: true, frameCount: 2, duration: 1 });
                app.tagUI.renderTag(tag);
            }
            app.tagUI.updateTagsEmptyState();
            const start = Date.now();
            await app.cacheManager.storeClip('fullvideo_l', 'cam1', [frame, frame], { type: 'mjpeg-full-video', frameCount: 2, duration: 1 });
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fullvideo_l', duration: 1, type: 'mjpeg-full-video', frameCount: 2 }, start);
            app.fullVideoUI.renderFullVideo(video);
            app.fullVideoUI.updateFullVideosEmptyState();
        });
    });

    const tagItem = (page, name) => page.locator('#tagsList .tag-item').filter({ hasText: name });

    async function openTag(page, name) {
        await page.locator('#tagsTab').click();
        await tagItem(page, name).locator('.tag-title').click();
        // The click waits a moment: not the player of the tag before
        await expect(page.locator('#videoPlayerTitle .player-title-name')).toHaveText(name);
        await expect(page.locator('#playerLabelInput')).toBeVisible();
    }

    async function addLabel(page, label) {
        await page.locator('#playerLabelInput').fill(label);
        await page.locator('#playerLabelInput').press('Enter');
    }

    test('add and remove labels in the player', async ({ page }) => {
        await openTag(page, 'first');
        await expect(page.locator('.player-labels')).toContainText('Labels:');

        await addLabel(page, 'goal');
        await addLabel(page, ' Player 7 ');
        await addLabel(page, 'GOAL'); // same label, other case: ignored
        await addLabel(page, '   '); // empty: ignored
        await expect(page.locator('.player-labels .label-chip')).toHaveText(['goal×', 'Player 7×']);
        await expect(page.locator('#playerLabelInput')).toBeFocused();

        // Saved, and shown in the list
        expect(await page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags().find(t => t.filename === 'first').labels))
            .toEqual(['goal', 'Player 7']);
        await expect(tagItem(page, 'first').locator('.item-labels .label-chip')).toHaveText(['goal', 'Player 7']);

        // Remove one
        await page.locator('.player-labels .label-remove[data-label="goal"]').click();
        await expect(page.locator('.player-labels .label-chip')).toHaveText(['Player 7×']);
        await expect(tagItem(page, 'first').locator('.item-labels .label-chip')).toHaveText(['Player 7']);
    });

    test('used labels become filters in the tag list', async ({ page }) => {
        await openTag(page, 'first');
        await addLabel(page, 'goal');
        await page.locator('#closeVideoPlayer').click();
        await openTag(page, 'second');
        await addLabel(page, 'save');
        await page.locator('#closeVideoPlayer').click();

        const chips = page.locator('#tagLabelFilters .label-filter');
        await expect(chips).toHaveText(['goal', 'save']);

        // Only tags with "goal"
        await chips.filter({ hasText: 'goal' }).click();
        await expect(tagItem(page, 'first')).toBeVisible();
        await expect(tagItem(page, 'second')).toBeHidden();

        // "goal" or "save": both
        await chips.filter({ hasText: 'save' }).click();
        await expect(tagItem(page, 'second')).toBeVisible();

        // Category filter still applies on top
        await page.locator('.tag-filter[data-category="A"]').click();
        await expect(page.locator('#tagsList .tag-item:visible')).toHaveCount(0);
        await expect(page.locator('#tagsList .date-separator:visible')).toHaveCount(0);
        await page.locator('.tag-filter[data-category="A"]').click();

        // Selection survives a refresh of the chips
        await page.evaluate(() => window.sportsDashcamApp.tagUI.refreshLabelFilters());
        await expect(page.locator('#tagLabelFilters .label-filter.active')).toHaveText(['goal', 'save']);
    });

    test('full videos get labels and their own filter', async ({ page }) => {
        await page.locator('#fullVideosTab').click();
        await page.locator('#fullVideosList .tag-item .tag-title').first().click();
        await addLabel(page, 'match');
        await expect(page.locator('.player-labels .label-chip')).toHaveText(['match×']);
        // Suggestions include labels of tags and full videos
        await expect(page.locator('#playerLabelSuggestions option')).toHaveCount(1);
        await page.locator('#closeVideoPlayer').click();

        const chip = page.locator('#fullVideoLabelFilters .label-filter');
        await expect(chip).toHaveText(['match']);
        await expect(page.locator('#fullVideosList .tag-item .item-labels')).toHaveText('match');

        // A full video without the label hides when filtering
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fullvideo_other', duration: 1, type: 'full-video' }, Date.now());
            app.fullVideoUI.renderFullVideo(video);
        });
        await chip.click();
        await expect(page.locator('#fullVideosList .tag-item:visible')).toHaveCount(1);

        // Kept after reload
        await page.reload();
        await ready(page);
        await page.locator('#fullVideosTab').click();
        await expect(page.locator('#fullVideoLabelFilters .label-filter')).toHaveText(['match']);
    });
});

test.describe('Remember the open tab', () => {
    test('reload opens the same tab', async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        await page.locator('#fullVideosTab').click();
        await page.reload();
        await ready(page);
        await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
        await expect(page.locator('#fullVideosTabContent')).toBeVisible();

        // Unknown value: Cameras
        await page.evaluate(() => localStorage.setItem('sportsDashcam_activeTab', 'nonsense'));
        await page.reload();
        await ready(page);
        await expect(page.locator('#camerasTab')).toHaveClass(/active/);
    });

    test('works without storage', async ({ page }) => {
        await page.addInitScript(() => {
            const get = Storage.prototype.getItem;
            const set = Storage.prototype.setItem;
            Storage.prototype.getItem = function (key) {
                if (key === 'sportsDashcam_activeTab') throw new Error('blocked');
                return get.call(this, key);
            };
            Storage.prototype.setItem = function (key, value) {
                if (key === 'sportsDashcam_activeTab') throw new Error('blocked');
                return set.call(this, key, value);
            };
        });
        await page.goto('/');
        await ready(page);
        await expect(page.locator('#camerasTab')).toHaveClass(/active/);
        await page.locator('#tagsTab').click();
        await expect(page.locator('#tagsTab')).toHaveClass(/active/);
    });
});
