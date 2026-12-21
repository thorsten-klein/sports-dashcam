const { test, expect } = require('./test-config');
const { ready, addTag, player, fullscreenId, state } = require('./player-helpers');

// A click on a tag or full video plays it in fullscreen. It closes at the end.

const LISTS = [['#tagsTab', '#tagsList', false], ['#fullVideosTab', '#fullVideosList', true]];

test.describe('Player in fullscreen', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    const isAppFullscreen = (page) => page.evaluate(() => document.fullscreenElement === document.documentElement);
    const appFullscreen = async (page) => {
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => isAppFullscreen(page)).toBe(true);
    };
    const openTag = async (page) => {
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item .tag-title').click();
        await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
    };
    // Repeat on: it does not close by itself while the test looks
    const keepOpen = (page) => page.evaluate(() => localStorage.setItem('sportsDashcam_playerRepeat', '1'));

    for (const kind of ['mjpeg', 'webm']) {
        for (const [tab, list, full] of LISTS) {
            test(`${kind}, ${list}: a click plays it once in fullscreen, then it closes`, async ({ page }) => {
                await addTag(page, kind, { full });
                await page.locator(tab).click();
                await page.locator(`${list} .tag-item .tag-title`).click();
                await expect(player(page)).toBeVisible();
                await expect.poll(() => fullscreenId(page)).toBe('videoPlayerFullscreen');
                await expect(player(page)).toBeHidden({ timeout: 8000 });
                // Leaving fullscreen finishes a moment later
                await expect.poll(() => fullscreenId(page)).toBeNull();
                await expect(page.locator(`${list} .tag-item`)).toBeVisible();
            });
        }
    }

    test('a double click: the second click does nothing', async ({ page }) => {
        await addTag(page, 'mjpeg', { seconds: 3 });
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item .tag-title').dblclick();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
        await expect.poll(async () => (await state(page)).playing).toBe(true);
        await page.waitForTimeout(500);
        expect((await state(page)).playing).toBe(true);
        // While it opens, a tap on the player does nothing either
        await page.evaluate(() => {
            const layer = window.sportsDashcamApp.playerLayer;
            layer.classList.add('opening');
            for (const type of ['pointerdown', 'pointerup']) layer.dispatchEvent(new PointerEvent(type, { clientX: 500, clientY: 300, bubbles: true }));
            layer.classList.remove('opening');
        });
        expect((await state(page)).playing).toBe(true);
    });

    for (const close of ['.fsc-close', '.fsc-leave']) {
        test(`app in fullscreen: ${close} keeps the app fullscreen`, async ({ page }) => {
            await keepOpen(page);
            await addTag(page, 'mjpeg');
            await page.locator('#tagsTab').click();
            await appFullscreen(page);
            await openTag(page);
            await page.locator(close).click();
            await expect(player(page)).toBeHidden();
            expect(await isAppFullscreen(page)).toBe(true);
        });
    }

    test('leaving fullscreen (Back, Escape) closes it', async ({ page }) => {
        await keepOpen(page);
        await addTag(page, 'webm');
        await openTag(page);
        await page.evaluate(() => document.exitFullscreen());
        await expect(player(page)).toBeHidden();
        // Closing a closed one: nothing
        await page.evaluate(() => window.sportsDashcamApp.closeVideoPlayer());
    });

    test('the browser leaves all fullscreen at once (Back): the app goes back into its own', async ({ page }) => {
        await keepOpen(page);
        await addTag(page, 'mjpeg');
        await page.locator('#tagsTab').click();
        await appFullscreen(page);
        await openTag(page);
        const requests = await page.evaluate(async () => {
            const list = [];
            const request = Element.prototype.requestFullscreen;
            Element.prototype.requestFullscreen = function () {
                list.push(this === document.documentElement);
                return Promise.reject(new Error('no')); // refused: ignored
            };
            Object.defineProperty(document, 'fullscreenElement', { get: () => null, configurable: true });
            document.dispatchEvent(new Event('fullscreenchange'));
            // Until the app asked again (slow machines need longer), at most 2 s
            for (let waited = 0; list.length === 0 && waited < 2000; waited += 20) await new Promise(r => setTimeout(r, 20));
            await new Promise(r => setTimeout(r, 50)); // not a second time
            delete document.fullscreenElement;
            Element.prototype.requestFullscreen = request;
            return list;
        });
        expect(requests).toEqual([true]);
        await expect(player(page)).toBeHidden();
    });

    test('no fullscreen: the player fills the page', async ({ page }) => {
        await keepOpen(page);
        await addTag(page, 'mjpeg');
        await page.evaluate(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('no')); });
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item .tag-title').click();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
        // Another element changes its fullscreen: not ours
        await page.evaluate(() => document.dispatchEvent(new Event('fullscreenchange')));
        await expect(player(page)).toBeVisible();
        const size = await player(page).evaluate(el => [el.offsetWidth - document.documentElement.clientWidth, el.offsetHeight - document.documentElement.clientHeight]);
        expect(size).toEqual([0, 0]);
        await page.locator('.fsc-close').click();
        await expect(player(page)).toBeHidden();
    });

    test('closed before fullscreen began, and closed while the clip loads', async ({ page }) => {
        await addTag(page, 'mjpeg');
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.getAllTags()[0];
            let enter;
            let exits = 0;
            app.playerLayer.requestFullscreen = () => new Promise(r => { enter = r; });
            const exit = document.exitFullscreen;
            document.exitFullscreen = async () => { exits++; };
            const opening = app.openVideoPlayer(tag);
            await app.closeVideoPlayer();
            enter();
            await opening;
            const controls = app.playerControls;
            // Leaving fullscreen fails: it is closed all the same
            document.exitFullscreen = () => Promise.reject(new Error('no'));
            const open = app.openVideoPlayer(tag);
            Object.defineProperty(document, 'fullscreenElement', { get: () => app.playerLayer, configurable: true });
            await app.closeVideoPlayer();
            delete document.fullscreenElement;
            document.exitFullscreen = exit;
            await open;
            return { exits, controls: controls || null, hidden: app.playerLayer.classList.contains('hidden') };
        });
        expect(result).toEqual({ exits: 1, controls: null, hidden: true });
    });

    test('no clip ID, a missing clip, a clip that fails to load: a message', async ({ page }) => {
        // Caught in the page: Firefox may pass console messages on late, or not at all
        const warnings = await page.evaluate(async () => {
            const warn = console.warn;
            const caught = [];
            console.warn = (...args) => caught.push(String(args[0]));
            try {
                await window.sportsDashcamApp.openVideoPlayer({ filename: 'none' });
            } finally {
                console.warn = warn;
            }
            return caught;
        });
        expect(warnings).toContain('No clip ID available for this tag');
        await expect(player(page)).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.openVideoPlayer({ clipId: 'gone', filename: 'x' }));
        await expect(page.locator('#playerContent')).toHaveText('Clip not found in cache');
        // Space: nothing plays yet
        await page.keyboard.press('Space');
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            app.cacheManager.getClip = async () => { throw new Error('broken'); };
            await app.openVideoPlayer({ clipId: 'x', filename: 'x' });
        });
        await expect(page.locator('#playerContent')).toHaveText('Error loading clip: broken');
        await page.locator('.fsc-close').click();
        await expect(player(page)).toBeHidden();
    });

    test('a browser that does not let it play: no error', async ({ page }) => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await addTag(page, 'mp4');
        await page.evaluate(() => { HTMLMediaElement.prototype.play = () => Promise.reject(new Error('not allowed')); });
        await openTag(page);
        await expect(page.locator('.fsc-play')).toHaveAttribute('title', 'Play');
        expect(errors).toEqual([]);
    });

    test('messages show over the player, and after it again in the page', async ({ page }) => {
        await keepOpen(page);
        await addTag(page, 'mjpeg');
        await openTag(page);
        const inPlayer = () => page.evaluate(() => Boolean(document.getElementById('toast').closest('#videoPlayerFullscreen')));
        expect(await inPlayer()).toBe(true);
        await page.locator('.fsc-close').click();
        await expect(player(page)).toBeHidden();
        expect(await inPlayer()).toBe(false);
    });
});

test.describe('"Open in ..."', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    const editor = (page) => page.evaluate(() => {
        const { editorUI } = window.sportsDashcamApp;
        return [editorUI.item?.clipId, editorUI.main.classList.contains('studio')];
    });

    for (const [tab, list, full] of LISTS) {
        test(`${list}: QuickEdit and Studio, each also in fullscreen`, async ({ page }) => {
            await addTag(page, 'mjpeg', { full });
            const id = full ? 'full_p' : 'clip_p';
            const entries = [['QuickEdit', false, false], ['QuickEdit (Fullscreen)', false, true], ['Studio', true, false], ['Studio (Fullscreen)', true, true]];
            for (const [name, studio, fullscreen] of entries) {
                await page.locator(tab).click();
                await page.locator(`${list} .tag-item .tag-open-in`).click();
                await expect(page.locator('.context-menu-item')).toContainText(entries.map(e => e[0]));
                await expect(player(page)).toBeHidden(); // the click plays nothing
                await page.getByRole('menuitem', { name: new RegExp(`${name.replace(/[()]/g, '\\$&')}$`) }).click();
                await expect.poll(() => editor(page)).toEqual([id, studio]);
                if (fullscreen) {
                    await expect.poll(() => fullscreenId(page)).toBe('editorMain');
                    // Closing its fullscreen: back at the list
                    await page.evaluate(() => document.exitFullscreen());
                    await expect(page.locator(tab)).toHaveClass(/active/);
                } else {
                    await expect(page.locator(studio ? '#studioTab' : '#editorTab')).toHaveClass(/active/);
                    expect(await fullscreenId(page)).toBeNull();
                }
            }
        });
    }

    test('in the player too; a tap beside the menu only closes it', async ({ page }) => {
        await addTag(page, 'mjpeg', { seconds: 5 });
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item .tag-title').click();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls && !window.sportsDashcamApp.playerLayer.classList.contains('opening'));
        const menu = page.locator('.context-menu');
        await page.locator('#playerOpenIn').click();
        await expect(menu).toBeVisible();
        const box = await player(page).boundingBox();
        await page.mouse.click(box.width / 2, box.height / 2);
        await expect(menu).toBeHidden();
        expect((await state(page)).playing).toBe(true); // not paused
        await page.locator('#playerOpenIn').click();
        await page.getByRole('menuitem', { name: /QuickEdit$/ }).click();
        await expect(player(page)).toBeHidden();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Scene');
    });

    test('Studio (Fullscreen) asks for fullscreen at once, before the video loads', async ({ page }) => {
        // Browsers allow fullscreen only right after the click: a slow load must not come first
        await addTag(page, 'mjpeg', { full: true });
        await page.evaluate(() => {
            const cache = window.sportsDashcamApp.cacheManager;
            const getClip = cache.getClip.bind(cache);
            window.__order = [];
            cache.getClip = async (id) => {
                window.__order.push('load');
                await new Promise(resolve => setTimeout(resolve, 300));
                return getClip(id);
            };
            const request = Element.prototype.requestFullscreen;
            Element.prototype.requestFullscreen = function (...args) {
                window.__order.push(`fullscreen ${this.id}`);
                return request.apply(this, args);
            };
        });
        await page.locator('#fullVideosTab').click();
        await page.locator('#fullVideosList .tag-item .tag-open-in').click();
        await page.getByRole('menuitem', { name: /Studio \(Fullscreen\)$/ }).click();
        await expect.poll(() => fullscreenId(page)).toBe('editorMain');
        await expect(page.locator('#editorMain')).toHaveClass(/studio/);
        expect(await page.evaluate(() => window.__order)).toEqual(['fullscreen editorMain', 'load']);
        // Closing its fullscreen: back at the list (it knows the list once its fullscreen began)
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.returnTab)).toBe('fullVideos');
        await page.evaluate(() => document.exitFullscreen());
        await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
    });
});

test.describe('Player on small screens', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('full video on a phone: all buttons are on the screen and not over each other', async ({ page }) => {
        await ready(page);
        await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_playerPinned', '1');
            // Headless Firefox's real fullscreen resizes the window away from the 390×844 phone viewport
            Element.prototype.requestFullscreen = () => Promise.reject(new Error('phone viewport'));
        });
        await addTag(page, 'mjpeg', { seconds: 8, full: true });
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return app.fullVideoUI.openFullVideoPlayer(app.fullVideoManager.getAllFullVideos()[0]);
        });
        const boxes = await page.locator('#videoPlayerFullscreen button:visible').evaluateAll(list => list.map(b => {
            const { left, right, top, bottom } = b.getBoundingClientRect();
            return { left, right, top, bottom };
        }));
        expect(boxes.length).toBeGreaterThanOrEqual(16); // 12 in the bar and above, 4 tags
        boxes.forEach((a, i) => {
            expect(a.left).toBeGreaterThanOrEqual(0);
            expect(a.right).toBeLessThanOrEqual(390);
            expect(a.bottom).toBeLessThanOrEqual(844);
            for (const b of boxes.slice(i + 1)) {
                const over = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
                expect(over).toBe(false);
            }
        });
    });
});
