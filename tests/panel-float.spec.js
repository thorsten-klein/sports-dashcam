const { test, expect } = require('./test-config');

// Tabs of the Studio sidebar can float, each in its own window: the small
// button under the pin detaches the open tab. The window's top bar moves it,
// its corner sizes it, −/+ make its buttons smaller or bigger, and its last
// button puts it back. The other tabs stay in the sidebar. All is kept.

test.describe('Studio: floating tabs of the sidebar', () => {
    const open = async (page) => {
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            if (!(await app.cacheManager.getClip('fv'))) {
                const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
                const frames = [];
                for (let i = 0; i < 20; i++) frames.push(window.__jpeg(c));
                const start = Date.now() - 60000;
                await app.cacheManager.storeClip('fv', 'cam1', frames, { type: 'mjpeg-full-video', frameCount: 20, duration: 2, startTime: start, endTime: start + 2000 });
                app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv', type: 'mjpeg-full-video', duration: 2, frameCount: 20 }, start);
            }
            const video = app.fullVideoManager.getAllFullVideos()[0];
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
        });
    };
    const box = (page, selector) => page.locator(selector).boundingBox();
    const win = (tab) => `.analysis-float[data-float="${tab}"]`;
    const opener = (tab) => `[data-panel-tab="${tab}"].analysis-opener`;

    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto('/');
        await open(page);
    });

    test('Scene and Draw float; Info and List stay in the sidebar; moved, sized, kept', async ({ page }) => {
        // Scene is open: detached, in its own window. The sidebar shows the first other tab.
        await page.locator('#analysisPanelDetach').click();
        await expect(page.locator(win('tag'))).toBeVisible();
        await expect(page.locator(`${win('tag')} #analysisButtons`)).toBeAttached();
        await expect(page.locator('#analysisPanel #analysisPanelInfo')).toBeVisible();
        await expect(page.locator(opener('tag'))).toHaveClass(/floating/);
        const studio = await box(page, '#studioHost');
        let scene = await box(page, win('tag'));
        expect(scene.width).toBeGreaterThanOrEqual(240);
        expect(scene.y).toBeGreaterThanOrEqual(studio.y); // not over the top bar
        // Bug: the "Edit" button of the layout covered the title bar of the window
        const head = await box(page, `${win('tag')} .analysis-float-bar`);
        const edit = await box(page, `${win('tag')} .layout-edit-start`);
        expect(edit.y).toBeGreaterThanOrEqual(head.y + head.height - 1);

        // Draw too: a second window, a bit apart
        await page.locator(opener('draw')).click();
        await page.locator('#analysisPanelDetach').click();
        await expect(page.locator(win('draw'))).toBeVisible();
        expect((await box(page, win('draw'))).y).toBeGreaterThan(scene.y);
        // List in the sidebar still opens there
        await page.locator(opener('list')).click();
        await expect(page.locator('#analysisPanel #analysisPanelList')).toBeVisible();
        await expect(page.locator(opener('list'))).toHaveClass(/active/);

        // Move the Scene window by its top bar
        const bar = await box(page, `${win('tag')} .analysis-float-bar`);
        await page.mouse.move(bar.x + 60, bar.y + 10);
        await page.mouse.down();
        await page.mouse.move(bar.x + 260, bar.y + 60, { steps: 4 });
        await page.mouse.up();
        const moved = await box(page, win('tag'));
        expect(moved.x).toBeCloseTo(scene.x + 200, 0);
        expect(moved.y).toBeCloseTo(scene.y + 50, 0);
        // Size it by its corner; never smaller than the least size
        const corner = await box(page, `${win('tag')} .analysis-float-corner`);
        await page.mouse.move(corner.x + 12, corner.y + 12);
        await page.mouse.down();
        await page.mouse.move(corner.x + 72, corner.y - 28, { steps: 4 });
        await page.mouse.up();
        scene = await box(page, win('tag'));
        expect(scene.width).toBeCloseTo(moved.width + 60, 0);
        expect(scene.height).toBeCloseTo(moved.height - 40, 0);
        const c2 = await box(page, `${win('tag')} .analysis-float-corner`);
        await page.mouse.move(c2.x + 12, c2.y + 12);
        await page.mouse.down();
        await page.mouse.move(c2.x - 300, c2.y - 300, { steps: 2 }); // more than it can shrink
        await page.mouse.up();
        const least = await box(page, win('tag'));
        expect([least.width, least.height]).toEqual([240, 160]);

        // Its opener hides and shows the window; also when the sidebar is closed
        await page.locator(opener('tag')).click();
        await expect(page.locator(win('tag'))).toBeHidden();
        // Opened from elsewhere (a double click on an event opens Info): its window shows
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('tag', true));
        await expect(page.locator(win('tag'))).toBeVisible();
        await page.locator(opener('tag')).click();
        await expect(page.locator(win('tag'))).toBeHidden();
        await expect(page.locator(opener('tag'))).not.toHaveClass(/floating/);
        await page.locator(opener('list')).click(); // the sidebar closes
        await expect(page.locator('#editorMain')).toHaveClass(/panel-closed/);
        await expect(page.locator(win('draw'))).toBeVisible();

        // Kept: after a reload both float again, Scene hidden at its place
        await page.reload();
        await open(page);
        await expect(page.locator(win('draw'))).toBeVisible();
        await expect(page.locator(win('tag'))).toBeHidden();
        await page.locator(opener('tag')).click();
        await expect.poll(async () => (await box(page, win('tag'))).x).toBeCloseTo(least.x, 0);

        // Back into the sidebar: open there, its window gone
        await page.locator(`${win('tag')} .analysis-float-attach`).click();
        await expect(page.locator(win('tag'))).toHaveCount(0);
        await expect(page.locator('#analysisPanel #analysisPanelEvents')).toBeVisible();
        await expect(page.locator(opener('tag'))).toHaveClass(/active/);
        expect(Object.keys(await page.evaluate(() => JSON.parse(localStorage.getItem(PanelFloat.KEY))))).toEqual(['draw']);
    });

    test('Draw in its window: a press draws; hidden: a tap plays', async ({ page }) => {
        await page.locator(opener('draw')).click();
        await page.locator('#analysisPanelDetach').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.gesturesOn())).toBe(false);
        await page.locator(opener('draw')).click(); // its window hides
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.gesturesOn())).toBe(true);
    });

    test('−/+: buttons in a window smaller or bigger, at most to the ends; kept', async ({ page }) => {
        await page.locator('#analysisPanelDetach').click(); // Scene
        const width = () => page.locator('#analysisButtons button').first().evaluate(e => e.getBoundingClientRect().width);
        const before = await width();
        await page.locator('.analysis-float-bigger').click();
        expect(await width()).toBeGreaterThan(before * 1.1);
        for (let i = 0; i < 5; i++) await page.locator('.analysis-float-bigger').click({ force: true });
        await expect(page.locator('.analysis-float-bigger')).toBeDisabled();
        for (let i = 0; i < 6; i++) await page.locator('.analysis-float-smaller').click({ force: true });
        await expect(page.locator('.analysis-float-smaller')).toBeDisabled();
        expect(await width()).toBeLessThan(before);
        await page.reload();
        await open(page);
        expect(await page.locator(win('tag')).evaluate(e => e.style.getPropertyValue('--panel-zoom'))).toBe('0.8');
    });

    test('all tabs float: the sidebar hides; a smaller screen moves windows back in; bad saves', async ({ page }) => {
        for (const tab of ['tag', 'info', 'draw', 'list', 'collections', 'settings']) {
            await page.evaluate((t) => window.sportsDashcamApp.editorUI.analysis.float.detach(t), tab);
        }
        await expect(page.locator('#editorMain')).toHaveClass(/panel-closed/);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.panelTab)).toBeNull();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.float.detach('tag')); // twice: nothing
        await page.setViewportSize({ width: 1024, height: 700 });
        await expect.poll(async () => {
            const all = await page.locator('.analysis-float').evaluateAll(els => els.map(e => e.getBoundingClientRect()));
            return all.every(r => r.x + 60 <= 1024 && r.y + 40 <= 700);
        }).toBe(true);
        const result = await page.evaluate(() => {
            const float = window.sportsDashcamApp.editorUI.analysis.float;
            float.attach('nothing'); // not floating: nothing
            // A lost "up": the next move without a button ends the drag, the window stays
            const w = float.windows.get('tag');
            const bar = w.win.querySelector('.analysis-float-bar');
            const at = { ...w.rect };
            const ev = (type, x, buttons) => bar.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 50, buttons, pointerId: 1, bubbles: true }));
            ev('pointerdown', 100, 1);
            ev('pointermove', 150, 0);
            ev('pointermove', 300, 1);
            if (w.rect.x !== at.x) throw new Error('moved after a lost up');
            localStorage.setItem(PanelFloat.KEY, '{bad');
            const bad = PanelFloat.load();
            localStorage.setItem(PanelFloat.KEY, '5');
            return [bad, PanelFloat.load()];
        });
        expect(result).toEqual([{}, {}]);
    });

    test('all buttons of a group in one line: its title left of them, else above', async ({ page }) => {
        await page.locator('#analysisPanelDetach').click(); // Scene
        const rows = async (width) => {
            await page.evaluate((w) => {
                const float = window.sportsDashcamApp.editorUI.analysis.float;
                const scene = float.windows.get('tag');
                scene.rect = { x: 40, y: 140, w, h: 420 };
                float.place(scene);
            }, width);
            return page.locator('#analysisButtons .analysis-inline').evaluateAll(sections => sections.map(s => {
                const title = s.querySelector('.analysis-section-title').getBoundingClientRect();
                const first = s.querySelector('.analysis-group button').getBoundingClientRect();
                return first.top < title.bottom; // the same line
            }));
        };
        expect((await rows(1100))[0]).toBe(true); // Phases fit in one line
        expect(await rows(380)).toEqual([false, false]); // narrow: above
    });

    test('over the window: a window may use all of it; the rail is near the edge', async ({ page }) => {
        await page.locator('#analysisPanelDetach').click();
        await page.locator('#editorFullscreen').click();
        await expect(page.locator('#editorMain')).toHaveClass(/maximized/);
        const rail = await box(page, opener('settings'));
        expect(1280 - (rail.x + rail.width)).toBeLessThan(12);
        await page.evaluate(() => {
            const float = window.sportsDashcamApp.editorUI.analysis.float;
            const w = float.windows.get('tag');
            w.rect = { x: 0, y: 0, w: 300, h: 300 };
            float.place(w);
        });
        expect((await box(page, win('tag'))).y).toBe(0);
    });
});
