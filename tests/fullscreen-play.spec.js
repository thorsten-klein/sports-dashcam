const { test, expect } = require('./test-config');
const { ready, addScene, player, fullscreenId, state } = require('./player-helpers');

// A click on a scene or full video plays it in the player. It fills the
// window; it never makes the browser fullscreen. It closes at the end.

const LISTS = [['#scenesTab', '#scenesList', false], ['#fullVideosTab', '#fullVideosList', true]];

test.describe('Player in fullscreen', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    const isAppFullscreen = (page) => page.evaluate(() => document.fullscreenElement === document.documentElement);
    const appFullscreen = async (page) => {
        await page.locator('#fullscreenBtn').click();
        await expect.poll(() => isAppFullscreen(page)).toBe(true);
    };
    const openScene = async (page) => {
        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-item .scene-title').click();
        await expect(player(page)).toBeVisible();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
    };
    // Repeat on: it does not close by itself while the test looks
    const keepOpen = (page) => page.evaluate(() => localStorage.setItem('sportsDashcam_playerRepeat', '1'));

    for (const kind of ['mjpeg', 'webm']) {
        for (const [tab, list, full] of LISTS) {
            test(`${kind}, ${list}: a click plays it once, filling the window, then it closes`, { tag: kind === 'webm' ? '@records' : [] }, async ({ page }) => {
                await addScene(page, kind, { full });
                await page.locator(tab).click();
                await page.locator(`${list} .scene-item .scene-title`).click();
                await expect(player(page)).toBeVisible();
                // Not the browser's fullscreen
                expect(await fullscreenId(page)).toBeNull();
                await expect(player(page)).toBeHidden({ timeout: 8000 });
                await expect(page.locator(`${list} .scene-item`)).toBeVisible();
            });
        }
    }

    test('"Last played": one badge in each list, on the newest played, also after a reload', async ({ page }) => {
        await keepOpen(page);
        await addScene(page, 'mjpeg');
        await addScene(page, 'mjpeg');
        await addScene(page, 'mjpeg', { full: true });
        const badges = (list) => page.locator(`${list} .last-played`);
        const play = async (tab, list, n) => {
            await page.locator(tab).click();
            await page.locator(`${list} .scene-item`).nth(n).locator('.scene-title').click();
            await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
            await page.locator('.fsc-close').click();
            await expect(player(page)).toBeHidden();
            await expect(badges(list)).toHaveCount(1);
            await expect(page.locator(`${list} .scene-item`).nth(n).locator('.last-played')).toHaveText('Last played');
        };
        await expect(page.locator('.last-played')).toHaveCount(0);
        await play('#scenesTab', '#scenesList', 0);
        await play('#scenesTab', '#scenesList', 1);
        await play('#scenesTab', '#scenesList', 1);
        await play('#fullVideosTab', '#fullVideosList', 0);
        await expect(badges('#scenesList')).toHaveCount(1); // each list has its own
        const last = await page.locator('#scenesList .scene-item').nth(1).getAttribute('id');
        await page.reload();
        await expect(page.locator(`#${last} .last-played`)).toHaveCount(1);
        await expect(badges('#scenesList')).toHaveCount(1);
        await expect(badges('#fullVideosList')).toHaveCount(1);

        // Storage full, or a video that is not in the list: no error
        await page.evaluate(() => {
            const { setItem } = Storage.prototype;
            Storage.prototype.setItem = () => { throw new Error('full'); };
            try {
                LastPlayed.set({ id: 'gone' });
            } finally {
                Storage.prototype.setItem = setItem;
            }
        });
        await expect(badges('#scenesList')).toHaveCount(0);
    });

    test('a double click: the second click does nothing', async ({ page }) => {
        await addScene(page, 'mjpeg', { seconds: 3 });
        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-item .scene-title').dblclick();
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
            await addScene(page, 'mjpeg');
            await page.locator('#scenesTab').click();
            await appFullscreen(page);
            await openScene(page);
            await page.locator(close).click();
            await expect(player(page)).toBeHidden();
            expect(await isAppFullscreen(page)).toBe(true);
        });
    }

    test('Escape closes it', { tag: '@records' }, async ({ page }) => {
        await keepOpen(page);
        await addScene(page, 'webm');
        await openScene(page);
        await page.keyboard.press('Escape');
        await expect(player(page)).toBeHidden();
        // Closing a closed one: nothing
        await page.evaluate(() => window.sportsDashcamApp.closeVideoPlayer());
    });

    test('the player fills the page', async ({ page }) => {
        await keepOpen(page);
        await addScene(page, 'mjpeg');
        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-item .scene-title').click();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls);
        // A fullscreen change elsewhere: not the player's
        await page.evaluate(() => document.dispatchEvent(new Event('fullscreenchange')));
        await expect(player(page)).toBeVisible();
        const size = await player(page).evaluate(el => [el.offsetWidth - document.documentElement.clientWidth, el.offsetHeight - document.documentElement.clientHeight]);
        expect(size).toEqual([0, 0]);
        await page.locator('.fsc-close').click();
        await expect(player(page)).toBeHidden();
    });

    test('closed while the clip loads: it stays closed', async ({ page }) => {
        await addScene(page, 'mjpeg');
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const scene = app.sceneManager.getAllScenes()[0];
            const opening = app.openVideoPlayer(scene);
            await app.closeVideoPlayer();
            await opening;
            return { controls: app.playerControls || null, hidden: app.playerLayer.classList.contains('hidden'), full: document.fullscreenElement };
        });
        expect(result).toEqual({ controls: null, hidden: true, full: null });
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
        expect(warnings).toContain('No clip ID available for this scene');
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
        await addScene(page, 'mp4');
        await page.evaluate(() => { HTMLMediaElement.prototype.play = () => Promise.reject(new Error('not allowed')); });
        await openScene(page);
        await expect(page.locator('.fsc-play')).toHaveAttribute('title', 'Play');
        expect(errors).toEqual([]);
    });

    test('messages show over the player, and after it again in the page', async ({ page }) => {
        await keepOpen(page);
        await addScene(page, 'mjpeg');
        await openScene(page);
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
        test(`${list}: QuickDraw and Studio`, async ({ page }) => {
            await addScene(page, 'mjpeg', { full });
            const id = full ? 'full_p' : 'clip_p';
            const entries = [['QuickDraw', false], ['Studio', true]];
            for (const [name, studio] of entries) {
                await page.locator(tab).click();
                await page.locator(`${list} .scene-item .scene-open-in`).click();
                await expect(page.locator('.context-menu-item')).toHaveText(entries.map(e => new RegExp(`${e[0]}$`)));
                await expect(player(page)).toBeHidden(); // the click plays nothing
                await page.getByRole('menuitem', { name: new RegExp(`${name}$`) }).click();
                await expect.poll(() => editor(page)).toEqual([id, studio]);
                // It fills the window (no tabs), without the browser's fullscreen
                await expect(page.locator('#editorMain')).toHaveClass(/maximized/);
                expect(await fullscreenId(page)).toBeNull();
                // Closing it: back at the list
                await page.keyboard.press('Escape');
                await expect(page.locator(tab)).toHaveClass(/active/);
                await expect(page.locator('#editorMain')).not.toHaveClass(/maximized/);
            }
        });
    }

    test('in the player too; a tap beside the menu only closes it', async ({ page }) => {
        await addScene(page, 'mjpeg', { seconds: 5 });
        await page.locator('#scenesTab').click();
        await page.locator('#scenesList .scene-item .scene-title').click();
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls && !window.sportsDashcamApp.playerLayer.classList.contains('opening'));
        const menu = page.locator('.context-menu');
        await page.locator('#playerOpenIn').click();
        await expect(menu).toBeVisible();
        const box = await player(page).boundingBox();
        await page.mouse.click(box.width / 2, box.height / 2);
        await expect(menu).toBeHidden();
        expect((await state(page)).playing).toBe(true); // not paused
        await page.locator('#playerOpenIn').click();
        await page.getByRole('menuitem', { name: /QuickDraw$/ }).click();
        await expect(player(page)).toBeHidden();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Scene');
    });

    test('the Studio from the live picture fills the window at once, before the video loads', async ({ page }) => {
        await addScene(page, 'mjpeg', { full: true });
        await page.evaluate(() => {
            const cache = window.sportsDashcamApp.cacheManager;
            const getClip = cache.getClip.bind(cache);
            window.__order = [];
            cache.getClip = async (id) => {
                window.__order.push(`load ${document.getElementById('editorMain').classList.contains('maximized')}`);
                await new Promise(resolve => setTimeout(resolve, 300));
                return getClip(id);
            };
        });
        await page.locator('#fullVideosTab').click();
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const item = app.fullVideoUI.playerItem(app.fullVideoManager.getAllFullVideos()[0]);
            app.recordingController.openSceneInEditor(item, null, 'studio');
        });
        await expect(page.locator('#editorMain')).toHaveClass(/maximized/);
        await expect(page.locator('#editorMain')).toHaveClass(/studio/);
        await expect.poll(() => page.evaluate(() => window.__order[0])).toBe('load true');
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.returnTab)).toBe('fullVideos');
        await page.keyboard.press('Escape');
        await expect(page.locator('#fullVideosTab')).toHaveClass(/active/);
    });
});

test.describe('Player on small screens', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('full video on a phone: all buttons are on the screen and not over each other', async ({ page }) => {
        await ready(page);
        await page.evaluate(() => {
            localStorage.setItem('sportsDashcam_playerPinned', '1');
        });
        await addScene(page, 'mjpeg', { seconds: 8, full: true });
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return app.fullVideoUI.openFullVideoPlayer(app.fullVideoManager.getAllFullVideos()[0]);
        });
        const boxes = await page.locator('#videoPlayerFullscreen button:visible').evaluateAll(list => list.map(b => {
            const { left, right, top, bottom } = b.getBoundingClientRect();
            return { left, right, top, bottom };
        }));
        expect(boxes.length).toBeGreaterThanOrEqual(16); // 12 in the bar and above, 4 scenes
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
