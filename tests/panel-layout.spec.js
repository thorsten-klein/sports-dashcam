const { test, expect } = require('./test-config');

// The layout editor of the sidebar tabs (PanelLayout). Each test is for a
// bug found while it was built: it must not come back.

const KEY = 'sportsDashcam_panelLayout';

/** The Studio with a video, the Scene tab open. */
async function studio(page, { width = 820, height = 1500, tablet = true, clear = true } = {}) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async ({ tablet, clear, KEY }) => {
        const app = window.sportsDashcamApp;
        if (clear) {
            localStorage.removeItem(KEY);
            app.editorUI.analysis.layout.saved = {};
        }
        app.settings.tabletMode = tablet;
        SettingsController.applyTabletMode(app.settings);
        if (!(await app.cacheManager.getClip('fv_layout'))) {
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frames = [];
            for (let i = 0; i < 20; i++) frames.push(window.__jpeg(c));
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fv_layout', 'cam1', frames, { type: 'mjpeg-full-video', frameCount: 20, duration: 2, startTime: start, endTime: start + 2000 });
            app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fv_layout', type: 'mjpeg-full-video', duration: 2, frameCount: 20 }, start);
        }
        const video = app.fullVideoManager.getAllFullVideos()[0];
        await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
        app.editorUI.analysis.openTab('tag', true);
    }, { tablet, clear, KEY });
    await expect(page.locator('#analysisButtons .analysis-type-btn').first()).toBeVisible();
}

test('a layout of an older version: the Events tab keeps it', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    const load = (saved) => page.evaluate(([key, value]) => {
        localStorage.setItem(key, JSON.stringify(value));
        return PanelLayout.load();
    }, [KEY, saved]);
    const layout = { ungrouped: true };
    expect(await load({ analysisPanelTag: layout, analysisPanelList: {} })).toEqual({ analysisPanelEvents: layout, analysisPanelList: {} });
    expect(await load({ analysisPanelEvents: layout })).toEqual({ analysisPanelEvents: layout });
});

const tab = '#analysisPanelEvents';
const button = (page, name) => page.locator(`${tab} button`, { hasText: name }).first();
const box = async (page, name) => button(page, name).boundingBox();
const edit = async (page) => {
    await page.locator(`${tab} .layout-edit-start`).click();
    await expect(page.locator(`${tab} .layout-edit-done`)).toBeVisible();
};

/** Drag from a point of a button (its corner, or near its top left) by dx, dy. */
async function drag(page, name, dx, dy, { corner = false } = {}) {
    const b = await box(page, name);
    const x = corner ? b.x + b.width - 4 : b.x + 12;
    const y = corner ? b.y + b.height - 4 : b.y + 12;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    await page.mouse.up();
}

/** Where the buttons are: { name: [x, y, width, height] }. */
const places = (page) => page.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll('#analysisButtons .analysis-type-btn, #analysisCourt button')].map(b => {
        const r = b.getBoundingClientRect();
        const copy = b.cloneNode(true);
        copy.querySelectorAll('.material-icons, kbd').forEach(el => el.remove());
        const name = copy.textContent.trim();
        return [name, [r.x, r.y, r.width, r.height].map(Math.round)];
    })));

test.describe('Layout editor of the sidebar tabs', () => {
    test('the edit bar sits above the boxes: Ungroup, Reset and Done are not covered', async ({ page }) => {
        await studio(page);
        await edit(page);
        const bar = await page.locator(`${tab} > .layout-edit-bar`).boundingBox();
        const marking = await page.locator('.analysis-marking').boundingBox();
        // Bug: the sticky box of the event buttons lay over the bar
        expect(bar.y + bar.height).toBeLessThanOrEqual(marking.y + 1);
        for (const name of ['group', 'reset', 'done']) {
            await expect(page.locator(`${tab} .layout-edit-${name}`)).toBeVisible();
        }
        await expect(page.locator(`${tab} .layout-edit-group`)).toHaveText('Ungroup');
        // The Done button gets the click (nothing lies over it)
        await page.locator(`${tab} .layout-edit-done`).click();
        await expect(page.locator(`${tab} .layout-edit-start`)).toBeVisible();
    });

    test('a first press on a button changes no place and no size', async ({ page, browserName }) => {
        await studio(page);
        await edit(page);
        const before = await places(page);
        // Bug: the row became a grid with other widths: all buttons got smaller
        const kick = await box(page, 'Kick-in');
        await page.mouse.move(kick.x + kick.width - 4, kick.y + kick.height - 4);
        await page.mouse.down();
        await page.mouse.up();
        const after = await places(page);
        const near = browserName === 'webkit' ? 12 : 5; // px, to the next grid line; the WebKit image in CI has other fonts
        for (const name of Object.keys(before)) {
            expect(Math.abs(after[name][0] - before[name][0]), name).toBeLessThanOrEqual(near);
            expect(Math.abs(after[name][2] - before[name][2]), name).toBeLessThanOrEqual(near);
        }
    });

    for (const [width, height, tablet] of [[820, 1500, true], [400, 860, true], [400, 860, false]]) {
        test(`portrait ${width}×${height}${tablet ? ', tablet mode' : ''}: a first press on a corner keeps the sizes, also of a long name`, async ({ page }) => {
            await studio(page, { width, height, tablet });
            await page.evaluate(() => {
                const b = [...document.querySelectorAll('#analysisButtons .analysis-type-btn')].find(x => x.textContent.includes('Kick-in'));
                [...b.childNodes].find(n => n.nodeType === 3 && n.textContent.trim()).textContent = ' Kick-in from the left side of the field';
            });
            await edit(page);
            const before = await places(page);
            // Bug: the grid had 4 columns for a button: widths jumped by a column, long texts wrapped and got higher
            const kick = await box(page, 'Kick-in');
            await page.mouse.move(kick.x + kick.width - 4, kick.y + kick.height - 4);
            await page.mouse.down();
            await page.mouse.up();
            const after = await places(page);
            for (const name of Object.keys(before)) {
                const [x, y, w, h] = before[name];
                expect(Math.abs(after[name][0] - x), `${name} left`).toBeLessThanOrEqual(10);
                // Not lower (a long name above may get a line less: then it is higher)
                expect(after[name][1], `${name} top`).toBeLessThanOrEqual(y);
                // One column of the grid at most: 12 px (twice the gap) and a bit
                expect(Math.abs(after[name][2] - w), `${name} width`).toBeLessThanOrEqual(13);
                // Not higher (the bug). The widths snap to the grid by a few px: with other fonts a long text can get a line less
                expect(after[name][3], `${name} height`).toBeLessThanOrEqual(h);
            }
        });
    }

    test('a smaller button leaves room: the next one moves into it; a button moves to a new line; kept; Reset', async ({ page }) => {
        await studio(page);
        await edit(page);
        const start = await places(page);
        await drag(page, 'Offense', -start.Offense[2] / 2, 0, { corner: true });
        let now = await places(page);
        expect(now.Offense[2]).toBeLessThan(start.Offense[2] * 0.6);
        expect(now.Defense[0]).toBe(start.Defense[0]); // the others stay
        // Bug: Defense could not go into the free half
        const o = await box(page, 'Offense');
        const d = await box(page, 'Defense');
        await drag(page, 'Defense', o.x + o.width + 15 - (d.x + 12), 0);
        now = await places(page);
        expect(now.Defense[0]).toBeLessThan(start.Defense[0] - 40);
        expect(now.Defense[1]).toBe(now.Offense[1]);
        // Down to a new line below the others
        const paused = await box(page, 'Paused');
        await drag(page, 'Paused', 0, paused.height + 12);
        now = await places(page);
        // Portrait: the sidebar is docked at the bottom and grows up, so compare with Offense
        expect(now.Paused[1] - now.Offense[1]).toBeGreaterThan(start.Paused[1] - start.Offense[1] + paused.height / 2);
        await page.locator(`${tab} .layout-edit-done`).click();
        expect(await page.evaluate((KEY) => Boolean(JSON.parse(localStorage.getItem(KEY)).analysisPanelEvents.cell), KEY)).toBe(true);

        await studio(page, { clear: false });
        await expect.poll(async () => (await places(page)).Defense[0]).toBe(now.Defense[0]);
        const kept = await places(page);
        expect(kept.Paused[1] - kept.Offense[1]).toBe(now.Paused[1] - now.Offense[1]);
        await edit(page);
        await page.locator(`${tab} .layout-edit-reset`).click();
        const reset = await places(page);
        expect(reset.Offense[2]).toBe(start.Offense[2]);
        expect(reset.Defense[0]).toBe(start.Defense[0]);
    });

    test('height: 1 or 2 lines; the buttons below go down; two buttons fit beside a high one', async ({ page }) => {
        await studio(page);
        await edit(page);
        const start = await places(page);
        const h = start.Defense[3];
        // Bug: the line below was full, so the height could not change at all
        await drag(page, 'Defense', 0, h * 3, { corner: true });
        const now = await places(page);
        expect(now.Defense[3]).toBeGreaterThan(h * 2); // 2 lines, not 4
        expect(now.Defense[3]).toBeLessThan(h * 2.5);
        await expect(page.locator(`${tab} .layout-selected`)).toHaveAttribute('data-layout-size', '1 × 2');
        // Left of it: Offense and Transition Defense, each 1 line high, one above the other
        expect(now.Offense[3]).toBe(h);
        expect(now['Transition Defense'][3]).toBe(h);
        expect(now['Transition Defense'][1]).toBeGreaterThan(now.Offense[1]);
        expect(now['Transition Defense'][1]).toBeLessThan(now.Defense[1] + now.Defense[3]);
        // Paused was under Defense: it went down a line
        expect(now.Paused[1]).toBeGreaterThanOrEqual(now.Defense[1] + now.Defense[3]);
        // Back to 1 line
        await drag(page, 'Defense', 0, -h, { corner: true });
        expect((await places(page)).Defense[3]).toBe(h);
    });

    test('a button 2 lines high in the last line gets its 2 lines', async ({ page }) => {
        await studio(page);
        await edit(page);
        const h = (await places(page)).Paused[3];
        await drag(page, 'Paused', 0, h + 12); // a line of its own, the last one
        await drag(page, 'Paused', 0, h, { corner: true });
        // Bug: the empty line below had no height
        expect((await places(page)).Paused[3]).toBeGreaterThan(h * 2);
    });

    test('after a click the corner stays; the selected button shows its size in grid columns', async ({ page }) => {
        await studio(page);
        await edit(page);
        const kick = await box(page, 'Kick-in');
        await page.mouse.click(kick.x + 20, kick.y + 10);
        const corner = await button(page, 'Kick-in').evaluate(b => {
            const s = getComputedStyle(b, '::after');
            return [s.content, s.width, s.display];
        });
        // Bug: the corner was a background; the look of a pressed button hid it
        expect(corner).toEqual(['""', '12px', 'block']);
        // Bug: the badge was only there while dragging, and it said 1 × 1
        // (Firefox gives the content as "attr(...)", Chromium as the text)
        const badge = await button(page, 'Kick-in').evaluate(b => [b.dataset.layoutSize, getComputedStyle(b, '::before').content]);
        expect(badge[0]).toBe('1 × 1'); // in buttons, not grid columns
        expect(['"1 × 1"', 'attr(data-layout-size)']).toContain(badge[1]);
        await expect(page.locator(`${tab} .layout-selected`)).toHaveCount(1);
        await page.locator(`${tab} .layout-edit-done`).click();
        await expect(page.locator(`${tab} .layout-selected`)).toHaveCount(0);
    });

    test('Phases, Events and On the court are boxes on one level; their holder has no frame', async ({ page }) => {
        await studio(page);
        await edit(page);
        // Bug: the holder around Phases and Events had a frame of its own
        await expect(page.locator('.analysis-marking')).not.toHaveClass(/layout-item/);
        const sections = page.locator('.analysis-marking .analysis-section.layout-item');
        await expect(sections).toHaveCount(3);
        const titles = () => page.evaluate(() => [...document.querySelectorAll('.analysis-marking .analysis-section')]
            .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
            .map(s => s.querySelector('h3').textContent));
        expect(await titles()).toEqual(['Phases', 'Events', 'On the court']);
        const court = await page.locator('.analysis-marking section:has(#analysisCourt)').boundingBox();
        const phases = await page.locator('#analysisButtons section').first().boundingBox();
        await page.mouse.move(court.x + court.width - 40, court.y + 8);
        await page.mouse.down();
        await page.mouse.move(phases.x + phases.width - 40, phases.y + 8, { steps: 10 });
        await page.mouse.up();
        expect(await titles()).toEqual(['On the court', 'Phases', 'Events']);
        await page.locator(`${tab} .layout-edit-done`).click();
        // The holder still is a box: it can stick to the bottom
        expect(await page.locator('.analysis-marking').evaluate(el => getComputedStyle(el).display)).toBe('flex');
        await studio(page, { clear: false });
        // The saved order comes with the next frame
        await expect.poll(titles).toEqual(['On the court', 'Phases', 'Events']);
    });

    test('Ungroup: the buttons of Phases, Events and On the court in one grid; Regroup brings the boxes back', async ({ page }) => {
        await studio(page);
        await edit(page);
        const group = page.locator(`${tab} .layout-edit-group`);
        await group.click();
        await expect(group).toHaveText('Regroup');
        // Bug: "On the court" stayed a box of its own
        await expect(page.locator('.analysis-marking .analysis-section-title:visible')).toHaveCount(0);
        await expect(page.locator('.analysis-marking')).toHaveAttribute('data-layout-grid', '1');
        // A button of the events goes up, next to a phase: End makes room for it
        const end = await box(page, 'End');
        await drag(page, 'End', -end.width / 2, 0, { corner: true });
        const e = await box(page, 'End');
        const g = await box(page, 'Goal');
        await drag(page, 'Goal', e.x + e.width + 12 - g.x, e.y - g.y);
        const now = await places(page);
        expect(now.Goal[1]).toBe(now.End[1]);
        expect(now.Goal[0]).toBeGreaterThan(now.End[0]);
        // Substitution can move too: it is in the same grid
        // Substitution can move too: it is in the same grid. Small, then into the free cell next to Foul.
        let sub = await box(page, 'Substitution');
        await drag(page, 'Substitution', -sub.width * 0.75, 0, { corner: true });
        sub = await box(page, 'Substitution');
        const foul = await box(page, 'Foul');
        await drag(page, 'Substitution', foul.x + foul.width + 12 - sub.x, foul.y - sub.y);
        const after = await places(page);
        expect(after.Substitution[1]).toBe(after.Foul[1]);
        await group.click();
        await expect(group).toHaveText('Ungroup');
        await expect(page.locator('.analysis-marking .analysis-section-title:visible')).toHaveCount(3);
    });

    test('tablet mode: rows of buttons are balanced (6 phases: 3 and 3); a wide screen gets no lonely last line', async ({ page }) => {
        await studio(page);
        const lines = () => page.evaluate(() => {
            const tops = [...document.querySelectorAll('#analysisButtons section:first-child .analysis-type-btn')].map(b => Math.round(b.getBoundingClientRect().top));
            const count = {};
            tops.forEach(t => { count[t] = (count[t] || 0) + 1; });
            return Object.values(count);
        });
        expect(await lines()).toEqual([3, 3]);
        await studio(page, { width: 1400, height: 900 });
        const wide = await lines();
        // Bug: 3, 3, 2, 1 in landscape
        expect(Math.max(...wide) - Math.min(...wide)).toBeLessThanOrEqual(1);
    });
    test('nothing changes: the layout does not run again (it ran on every frame, the Studio got slow)', async ({ page }) => {
        await studio(page);
        const runs = (ms, during = '') => page.evaluate(async ({ ms, during }) => {
            const ui = window.sportsDashcamApp.editorUI;
            const { layout } = ui.analysis;
            let n = 0;
            const apply = layout.apply;
            layout.apply = function (tab) {
                n++;
                return apply.call(this, tab);
            };
            if (during === 'play') ui.togglePlay();
            if (during === 'events') for (let i = 0; i < 10; i++) ui.analysis.change(a => a.addEvent('goal', 'team-a', i / 10));
            await new Promise(r => setTimeout(r, ms));
            ui.pause();
            layout.apply = apply;
            return n;
        }, { ms, during });
        await expect.poll(() => runs(300)).toBe(0); // all is loaded (WebKit: later)
        expect(await runs(1000)).toBe(0); // idle
        expect(await runs(1000, 'play')).toBeLessThanOrEqual(2); // playing: the time moves, the boxes do not
        expect(await runs(500, 'events')).toBeLessThanOrEqual(8); // 10 events at once: one round for each tab
    });
    test('a box: sized by its corner in quarters (½, 1¼), kept; back to its normal size', async ({ page }) => {
        await studio(page, { width: 1400, height: 900, tablet: false });
        const draw = '#analysisPanelDraw';
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('draw', true));
        await page.locator(`${draw} .layout-edit-start`).click();
        const section = page.locator(`${draw} section`, { has: page.locator('h3', { hasText: 'This drawing' }) });
        const sizeBy = async (dx) => {
            const b = await section.boundingBox();
            const [x, y] = [b.x + b.width - 3, b.y + b.height - 3]; // in its corner
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + dx, y, { steps: 6 });
            await page.mouse.up();
        };
        const normal = (await section.boundingBox()).width;
        await sizeBy(-normal / 2);
        await expect(section).toHaveAttribute('data-layout-size', '½ × 1');
        expect((await section.boundingBox()).width).toBeCloseTo(normal / 2, -1);
        await sizeBy(normal * 0.75);
        await expect(section).toHaveAttribute('data-layout-size', '1¼ × 1');
        // Kept
        await page.locator(`${draw} .layout-edit-done`).click();
        expect(await page.evaluate((KEY) => Object.values(JSON.parse(localStorage.getItem(KEY)).analysisPanelDraw.size), KEY)).toEqual([{ fw: 1.25, fh: 1 }]);
        // Its normal size again: no size kept
        await page.locator(`${draw} .layout-edit-start`).click();
        await sizeBy(-normal / 4);
        await expect(section).not.toHaveAttribute('data-layout-size');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.layout.saved.analysisPanelDraw.size)).toEqual({});
    });

    test('broken storage: an empty layout; a failed save is no error', async ({ page }) => {
        await page.goto('/');
        await page.evaluate((KEY) => localStorage.setItem(KEY, '{broken'), KEY);
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.layout.saved)).toEqual({});
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        expect(await page.evaluate(() => {
            Storage.prototype.setItem = () => { throw new Error('full'); };
            window.sportsDashcamApp.editorUI.analysis.layout.save();
            return true;
        })).toBe(true);
        expect(errors).toEqual([]);
    });

    test('a row without gaps gets 12 columns for a button; a layout saved before keeps its 4', async ({ page }) => {
        await studio(page);
        await edit(page);
        await page.evaluate(() => document.querySelectorAll('#analysisButtons .analysis-group').forEach(g => { g.style.columnGap = '0'; }));
        await drag(page, 'Goal', 0, 0);
        const saved = await page.evaluate((KEY) => JSON.parse(localStorage.getItem(KEY)).analysisPanelEvents, KEY);
        const grids = Object.values(saved.grid);
        expect(grids.some(g => g.sub === 12)).toBe(true);
        // Saved before: { cols } only. A button's size is in 4 columns then.
        await page.evaluate(({ KEY, saved }) => {
            for (const g of Object.values(saved.grid)) { g.cols = 20; delete g.sub; }
            for (const k of Object.keys(saved.cell)) saved.cell[k] = { ...saved.cell[k], w: 4, c: Math.min(saved.cell[k].c, 17) };
            const layout = window.sportsDashcamApp.editorUI.analysis.layout;
            layout.saved.analysisPanelEvents = saved;
            layout.apply(document.getElementById('analysisPanelEvents'));
        }, { KEY, saved });
        await expect(button(page, 'Goal')).toHaveAttribute('data-layout-size', '1 × 1');
        await drag(page, 'Goal', 0, 0);
        await expect(page.locator(`${tab} .layout-selected`)).toHaveAttribute('data-layout-size', '1 × 1');
    });

    for (const max of [false, true]) {
        test(`portrait${max ? ', fullscreen' : ''}: hidden bars leave no room below "Show bars"`, async ({ page }) => {
            await studio(page, { width: 800, height: 1280 });
            if (max) await page.evaluate(() => window.sportsDashcamApp.editorUI.setMaximized(true));
            await page.locator('#analysisLanesToggle').click();
            await expect(page.locator('#analysisLanes')).toHaveClass(/closed/);
            // The sidebar is docked over the page: the room is to the end of the page's content
            const room = () => page.evaluate(() => {
                const head = document.querySelector('#analysisLanes .analysis-lanes-head').getBoundingClientRect();
                const main = document.getElementById('editorMain');
                const end = Math.max(...[...main.children].filter(el => el.offsetParent && getComputedStyle(el).position !== 'fixed').map(el => el.getBoundingClientRect().bottom));
                return Math.round(end - head.bottom);
            });
            // Bug: 18 px fixed, and in fullscreen the free room of the screen went there too
            await expect.poll(room).toBeLessThanOrEqual(8);
        });
    }

    test('portrait, Options: the turned titles are left of their boxes, nothing under them', async ({ page }) => {
        await studio(page, { width: 400, height: 860 });
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.openTab('settings', true));
        const overlaps = await page.evaluate(() => [...document.querySelectorAll('#analysisPanelSettings .analysis-section')].filter(s => s.offsetParent).flatMap(section => {
            const title = section.querySelector(':scope > .analysis-section-title').getBoundingClientRect();
            return [...section.children].filter(c => !c.classList.contains('analysis-section-title') && c.offsetParent)
                .filter(c => { const r = c.getBoundingClientRect(); return r.left < title.right - 1 && r.top < title.bottom && r.bottom > title.top; })
                .map(c => `${section.querySelector('.analysis-section-title').textContent}: ${c.id || c.className}`);
        }));
        expect(overlaps).toEqual([]);
    });

    test('a new event type: its button gets a place in the grid of its row', async ({ page }) => {
        await studio(page);
        await edit(page);
        const start = await places(page);
        await drag(page, 'Goal', 0, 0); // the first press: the row is a grid now
        expect(await page.locator('#analysisButtons .analysis-group[data-layout-grid]').count()).toBeGreaterThan(0);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.editSetup(s => {
            s.types.push({ id: 'type-new', groupId: 'events', name: 'Rebound', color: '#94a3b8', key: null, pre: null, post: null, goal: false, ask: false, opposite: null });
        }));
        const rebound = page.locator(`${tab} button`, { hasText: 'Rebound' });
        await expect(rebound).toBeVisible();
        // It spans one button (the grid's columns for a button), below the others; nothing else moved
        const sub = await page.evaluate((KEY) => Object.values(JSON.parse(localStorage.getItem(KEY)).analysisPanelEvents.grid).map(g => Math.round(g.sub)), KEY);
        expect(await rebound.evaluate(b => b.style.gridColumn)).toBe(`span ${sub[0]}`);
        const now = await places(page);
        expect(now.Rebound[1]).toBeGreaterThanOrEqual(now.Highlight[1]);
        expect(Math.abs(now.Goal[0] - start.Goal[0])).toBeLessThanOrEqual(1); // rounded
    });

    test('Ungroup keeps a button 2 lines high where the line below is free', async ({ page }) => {
        await studio(page);
        await edit(page);
        const h = (await places(page)).Defense[3];
        await drag(page, 'Defense', 0, h * 1.6, { corner: true });
        await expect(page.locator(`${tab} .layout-selected`)).toHaveAttribute('data-layout-size', '1 × 2');
        await page.locator(`${tab} .layout-edit-group`).click();
        // Measured again in the joined grid: its width may change, its height stays
        const defense = button(page, 'Defense');
        await expect(defense).toHaveAttribute('data-layout-size', / × 2$/);
    });

    test('an order in a plain (block) box: it becomes a column, so the order works; Reset makes it plain again', async ({ page }) => {
        await studio(page, { width: 1400, height: 900, tablet: false });
        const result = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            ui.openTab('settings', true);
            const { layout } = ui;
            const tab = document.getElementById('analysisPanelSettings');
            const add = document.getElementById('analysisAddTeam');
            const box = layout.boxParent(tab, add);
            const display = () => getComputedStyle(box).display;
            const before = display();
            layout.layoutOf(tab).order[layout.key(tab, box)] = [PanelLayout.name(add)];
            layout.apply(tab);
            const ordered = [display(), box.style.flexDirection, add.style.order];
            delete layout.saved.analysisPanelSettings;
            layout.apply(tab);
            return { before, ordered, after: [display(), box.style.flexDirection] };
        });
        expect(result.before).toBe('block');
        expect(result.ordered).toEqual(['flex', 'column', '1']);
        expect(result.after).toEqual(['block', '']);
    });
});
