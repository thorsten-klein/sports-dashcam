const { test, expect } = require('./test-config');

// Editor tab: open a video, play and step, draw, drawings, export.

// QuickEdit: press an entry of the "…" menu
async function menu(page, text) {
    await page.locator('#analysisRateMore').click();
    await page.locator('.context-menu-item', { hasText: text }).click();
}

// The play speed (QuickEdit: the list is hidden, the "…" menu steps through it)
const setSpeed = (page, speed) => page.evaluate((speed) => {
    const list = document.getElementById('editorSpeed');
    list.value = speed;
    list.dispatchEvent(new Event('change'));
}, speed);

async function ready(page) {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

// MJPEG tag: `frames` frames over `duration` seconds, each frame another color.
async function addMjpegTag(page, { frames = 20, duration = 2 } = {}) {
    return page.evaluate(async ({ frames, duration }) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        const list = [];
        for (let i = 0; i < frames; i++) {
            x.fillStyle = `hsl(${i * 17}, 80%, 50%)`;
            x.fillRect(0, 0, 160, 90);
            list.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        }
        await app.cacheManager.storeClip('clip_ed_m', 'cam1', list, { type: 'mjpeg-sequence', frameCount: frames, duration });
        const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Mjpeg-tag', clipId: 'clip_ed_m', label: 'A', isMjpeg: true, frameCount: frames, duration });
        app.tagUI.renderTag(tag);
        app.tagUI.updateTagsEmptyState();
        return tag.id;
    }, { frames, duration });
}

// WebM tag of about 1.5 s, with sound unless `sound` is false.
// Headless Firefox (no sound device) stalls videos with sound after the first one.
async function addWebmTag(page, { sound = true } = {}) {
    return page.evaluate(async (sound) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const x = c.getContext('2d');
        let n = 0;
        const t = setInterval(() => { x.fillStyle = `hsl(${n++ * 9},80%,50%)`; x.fillRect(0, 0, 160, 90); }, 33);
        const stream = c.captureStream(30);
        const ac = new AudioContext();
        const osc = ac.createOscillator();
        const dest = ac.createMediaStreamDestination();
        osc.connect(dest);
        osc.start();
        if (sound) dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
        const rec = new MediaRecorder(stream, { mimeType: 'video/webm' });
        const chunks = [];
        rec.ondataavailable = e => chunks.push(e.data);
        rec.start();
        await new Promise(r => setTimeout(r, 1500));
        await new Promise(r => { rec.onstop = r; rec.stop(); });
        clearInterval(t);
        const blob = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
        await app.cacheManager.storeClip('clip_ed_w', 'cam1', blob, { type: 'video' });
        const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Webm-tag', clipId: 'clip_ed_w', label: 'A', duration: 1.5, size: blob.size });
        app.tagUI.renderTag(tag);
        app.tagUI.updateTagsEmptyState();
        return tag.id;
    }, sound);
}

const openInEditor = (page, clipId) => page.evaluate((id) => {
    const app = window.sportsDashcamApp;
    const tag = app.tagManager.getAllTags().find(t => t.clipId === id);
    return app.editorUI.open(tag);
}, clipId);

const editorTime = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time);
// The progress bar shows the time with the freezes: where video time `t` is on it
const shownAt = (page, t) => page.evaluate((t) => String(Math.round(window.sportsDashcamApp.editorUI.shownTime(t) * 100) / 100), t);

// Drag on the drawing canvas, from/to as parts (0..1) of the canvas.
async function drag(page, from, to) {
    const box = await page.locator('#editorCanvas').boundingBox();
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * (from[0] + to[0]) / 2, box.y + box.height * (from[1] + to[1]) / 2);
    await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1]);
    await page.mouse.up();
}

test.describe('Editor', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
    });

    test('Editor tab is empty at first, "Open in ..." opens a video', async ({ page }) => {
        await page.locator('#editorTab').click();
        await expect(page.locator('#editorEmpty')).toBeVisible();
        await expect(page.locator('#editorMain')).toBeHidden();

        await addWebmTag(page, { sound: false });
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-open-in').first().click();
        await page.getByRole('menuitem', { name: /QuickEdit$/ }).click();
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Webm-tag');
        await expect(page.locator('#editorVideo')).toBeVisible();
        await expect(page.locator('#editorImage')).toBeHidden();
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.duration > 1);

        // Play and pause
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorPlay .material-icons')).toHaveText('pause');
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.time > 0.2);
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorPlay .material-icons')).toHaveText('play_arrow');

        // Seek, then step one frame (1/30 s) forward and back
        await page.locator('#editorSeek').fill('0.5');
        await expect.poll(() => editorTime(page)).toBeCloseTo(0.5, 1);
        await page.locator('#editorForward').click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(0.5 + 1 / 30, 2);
        await page.locator('#editorBack').click();
        await page.locator('#editorBack').click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(0.5 - 1 / 30, 2);
        await expect(page.locator('#editorTime')).toContainText('0:00.47 / 0:01.');

        // Speed
        await setSpeed(page, '0.25');
        expect(await page.locator('#editorVideo').evaluate(v => v.playbackRate)).toBe(0.25);

        // Leaving the tab pauses
        await page.locator('#editorPlay').click();
        await page.locator('#tagsTab').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.player.playing)).toBe(false);

        // Reload: the same video is open again
        await page.locator('#editorTab').click();
        await page.reload();
        await ready(page);
        await expect(page.locator('#editorTab')).toHaveClass(/active/);
        await expect(page.locator('#editorTitle')).toHaveText('Webm-tag');
    });

    test('MJPEG videos step frame by frame and play to the end', async ({ page }) => {
        await addMjpegTag(page, { frames: 10, duration: 1 });
        await openInEditor(page, 'clip_ed_m');
        await expect(page.locator('#editorImage')).toBeVisible();
        await expect(page.locator('#editorTime')).toHaveText('0:00.00 / 0:01.00 · Frame 1/10');

        await page.locator('#editorForward').click();
        await expect(page.locator('#editorTime')).toContainText('Frame 2/10');
        await page.locator('#editorBack').click();
        await page.locator('#editorBack').click(); // not below frame 1
        await expect(page.locator('#editorTime')).toContainText('Frame 1/10');

        await setSpeed(page, '2');
        await page.locator('#editorPlay').click();
        await setSpeed(page, '1.5'); // while playing
        await expect(page.locator('#editorTime')).toContainText('Frame 10/10', { timeout: 5000 });
        await expect(page.locator('#editorPlay .material-icons')).toHaveText('play_arrow');

        // Play at the end starts again from the beginning
        await page.locator('#editorPlay').click();
        await expect.poll(() => editorTime(page)).toBeLessThan(0.9);
        await page.locator('#editorPlay').click();
    });

    test('a missing video shows a message', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.editorUI.open({ clipId: 'nope', filename: 'x' }));
        await expect(page.locator('#editorEmpty')).toBeVisible();
        await expect(page.locator('#editorEmptyText')).toContainText('not found');
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_editorItem'))).toBeNull();
    });

    test('drawing tools: circle on the pitch, arrow, line, pen, undo, remove the moment', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.locator('#editorForward').click(); // frame 2, at 0.1 s

        // Select is the default tool; picking a drawing tool pauses
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.tool)).toBe('select');
        await expect(page.locator('[data-tool="select"]')).toHaveClass(/active/);
        await page.locator('#editorPlay').click();
        await page.locator('[data-tool="circle"]').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false);
        await expect(page.locator('#editorCanvas')).not.toHaveClass(/selecting/);
        await page.locator('#editorSeek').fill('0.1');

        // A click without moving draws nothing
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + 100, box.y + 100);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes.length)).toBe(0);

        // Circle: also adds a drawing with the default time
        await drag(page, [0.5, 0.5], [0.6, 0.5]);
        const state = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            return { tools: d.shapes.map(x => x.tool), drawings: d.drawings.map(f => [Math.round(f.time * 10) / 10, f.duration]) };
        });
        expect(state).toEqual({ tools: ['circle'], drawings: [[0.1, null]] }); // null: default time
        await expect(page.locator('.editor-drawing-value')).toHaveText('Default');
        await expect(page.locator('.editor-drawing')).toHaveCount(1);
        await expect(page.locator('.editor-drawing-shapes')).toHaveText('1 shape');
        await expect(page.locator('#editorMarkers .editor-marker')).toHaveCount(1);

        // Other tools and a color, on the same moment
        await page.locator('#editorColorBtn').click();
        await page.locator('.editor-color').nth(1).click();
        await expect(page.locator('.editor-color').nth(1)).toHaveClass(/active/);
        for (const tool of ['arrow', 'line', 'pen']) {
            await page.locator(`[data-tool="${tool}"]`).click();
            await drag(page, [0.2, 0.2], [0.4, 0.3]);
        }
        await expect(page.locator('.editor-drawing-shapes')).toHaveText('4 shapes');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[1].color)).toBe('#F44336');
        // Same tool again: back to Select
        await page.locator('[data-tool="pen"]').click();
        await expect(page.locator('[data-tool="select"]')).toHaveClass(/active/);
        await expect(page.locator('#editorCanvas')).toHaveClass(/selecting/);

        // Something is drawn on the canvas
        const painted = await page.evaluate(() => {
            const c = document.getElementById('editorCanvas');
            const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return true;
            return false;
        });
        expect(painted).toBe(true);

        // Other moment: nothing shows
        await page.locator('#editorSeek').fill(await shownAt(page, 1));
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.visible().length)).toBe(0);
        await page.locator('#editorSeek').fill('0.1');

        // Undo / redo: buttons and keys
        const count = () => page.locator('.editor-drawing-shapes');
        await page.locator('#editorUndo').click();
        await expect(count()).toHaveText('3 shapes');
        await page.keyboard.press('Control+z');
        await expect(count()).toHaveText('2 shapes');
        await page.keyboard.press('Control+y');
        await expect(count()).toHaveText('3 shapes');
        await page.locator('#editorRedo').click();
        await expect(count()).toHaveText('4 shapes');
        await expect(page.locator('#editorRedo')).toBeDisabled(); // nothing left to redo
        await expect(page.locator('#editorUndo')).toBeEnabled();

        // Removing the drawing (with its shapes) is one step too
        await expect(page.locator('#editorClear')).toHaveCount(0); // no extra "clear" button
        await menu(page, 'Jump to'); // the list is in "Jump to"
        await page.locator('.editor-drawing-remove').click();
        await expect(page.locator('.editor-drawing')).toHaveCount(0);
        await page.locator('#editorJumpClose').click(); // keys work again
        await page.keyboard.press('Control+z');
        await expect(count()).toHaveText('4 shapes');
        await page.keyboard.press('Control+Shift+Z');
        await expect(page.locator('.editor-drawing')).toHaveCount(0);

        // Keys do nothing in a text field, or on another tab
        await page.evaluate(() => {
            document.querySelector('.editor-speed').style.display = 'flex'; // hidden in the app
            document.getElementById('editorSpeed').focus();
        });
        await page.keyboard.press('Control+z');
        await page.locator('#editorSeek').focus();
        await page.locator('#tagsTab').click();
        await page.keyboard.press('Control+z');
        await page.keyboard.press('z'); // without Ctrl
        await page.locator('#editorTab').click();
        await expect(page.locator('.editor-drawing')).toHaveCount(0);

        // Undo all: the first undo step of the circle also removes its freeze
        while (await page.locator('#editorUndo').isEnabled()) await page.locator('#editorUndo').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings.length)).toBe(0);
        await page.locator('#editorRedo').click();
        expect(await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            return [d.drawings.length, d.shapes.length];
        })).toEqual([1, 1]);

        // Kept after reload
        await page.locator('[data-tool="line"]').click();
        await drag(page, [0.1, 0.1], [0.3, 0.1]);
        await page.reload();
        await ready(page);
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.board.shapes.length === 2);
    });

    test('default camera: circles are flatter with a low view angle and smaller far away', async ({ page }) => {
        const r = await page.evaluate(() => {
            const rect = { x: 0, y: 0, w: 1600, h: 900 };
            const size = (angle, center) => {
                const view = { field: EditorDrawing.defaultField(angle, 16 / 9) };
                const g = PitchField.toGround(view.field, center);
                const edge = PitchField.toPicture(view.field, [g[0] + 0.05, g[1]]);
                const outline = EditorDrawing.outline({ tool: 'circle', points: [center, edge] }, rect, view);
                const xs = outline.map(p => p[0]);
                const ys = outline.map(p => p[1]);
                return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
            };
            const top = size(90, [0.5, 0.5]);
            const low = size(30, [0.5, 0.5]);
            return {
                top: top.h / top.w,
                low: low.h / low.w,
                far: size(17, [0.5, 0.3]).w,
                near: size(17, [0.5, 0.9]).w,
                cached: EditorDrawing.defaultField(17, 16 / 9) === EditorDrawing.defaultField(17, 16 / 9)
            };
        });
        expect(r.top).toBeCloseTo(1, 1); // from above: round
        expect(r.low).toBeCloseTo(0.5, 1); // sin(30°) in the middle of the picture
        expect(r.far).toBeLessThan(r.near); // far away: smaller
        expect(r.cached).toBe(true);
    });

    test('Basic view angle: a circle has the same flat shape everywhere; Custom changes it', async ({ page }) => {
        const r = await page.evaluate(() => {
            const rect = { x: 0, y: 0, w: 1600, h: 900 };
            // Width and height of a circle around this picture point
            const shape = (field, center) => {
                const g = PitchField.toGround(field, center);
                const d = { tool: 'circle', points: [center, PitchField.toPicture(field, [g[0] + 0.05, g[1]])] };
                const outline = EditorDrawing.outline(d, rect, { field });
                const xs = outline.map(p => p[0]);
                const ys = outline.map(p => p[1]);
                return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
            };
            const basic = EditorDrawing.basicField(17, 16 / 9);
            const custom = EditorDrawing.defaultField(17, 16 / 9);
            const places = [[0.5, 0.5], [0.15, 0.5], [0.85, 0.5], [0.5, 0.2]];
            return {
                basic: places.map(p => shape(basic, p)),
                custom: places.map(p => shape(custom, p)),
                affine: basic.H[6] === 0 && basic.H[7] === 0
            };
        });
        expect(r.affine).toBe(true);
        // Basic: the same everywhere, and like Custom 17° in the middle
        r.basic.forEach(([w, h]) => {
            expect(w).toBeCloseTo(r.basic[0][0], 3);
            expect(h).toBeCloseTo(r.basic[0][1], 3);
        });
        expect(r.basic[0][0]).toBeCloseTo(r.custom[0][0], 0);
        expect(r.basic[0][1]).toBeCloseTo(r.custom[0][1], 0);
        expect(r.basic[0][1] / r.basic[0][0]).toBeLessThan(0.5); // flat
        // Custom: smaller far away (top)
        expect(r.custom[3][0]).toBeLessThan(r.custom[0][0] * 0.9);
    });

    test('what is in "…" is in the row when it fits: freeze, player detection, duration, export', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        const more = page.locator('#editorDrawingMore');
        const row = page.locator('#quickMore');
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(row).toBeVisible();
        await expect(more).toBeHidden();
        expect(await page.locator('.editor-tools-drawing').evaluate(el => el.offsetHeight)).toBeLessThan(40); // still one row
        await expect(row.locator('small')).toHaveText(['Freeze', 'Player Detection', 'Duration', 'Adjust', 'Export video']);
        // The label is above its control
        const [label, toggle] = [await row.locator('small').first().boundingBox(), await page.locator('#quickFreeze').boundingBox()];
        expect(label.y + label.height).toBeLessThanOrEqual(toggle.y + 1);

        // No drawing here: they are off
        const value = page.locator('#quickDuration output');
        await expect(page.locator('#quickFreeze')).toBeDisabled();
        await expect(value).toHaveText('–');
        await page.evaluate(() => {
            const { editorUI } = window.sportsDashcamApp;
            editorUI.openDrawing(editorUI.board.addDrawing(0.5));
        });
        const drawing = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings[0]);
        await expect(page.locator('#quickFreeze')).toBeChecked();
        await page.locator('#quickFreeze').uncheck();
        expect((await drawing()).freeze).toBe(false);
        await expect(value).toHaveText('2.0 s');
        await page.locator('#quickDuration [data-step="0.2"]').click();
        await expect(value).toHaveText('2.2 s');
        expect((await drawing()).duration).toBe(2.2);
        // Switched off: no freeze to choose
        await page.locator('#editorDrawingOff').click();
        await expect(page.locator('#quickFreeze')).toBeDisabled();

        // No room: "…" again. And back
        await page.setViewportSize({ width: 840, height: 800 });
        await expect(more).toBeVisible();
        await expect(row).toBeHidden();
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(row).toBeVisible();
    });

    test('Disable: only the drawing here is off, with its shapes; Enable and undo bring it back', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.setViewportSize({ width: 840, height: 800 }); // no room for the buttons: the menu of "…"
        const more = page.locator('#editorDrawingMore');
        const menu = page.locator('.context-menu');
        const button = page.locator('#editorDrawingOff');
        const value = menu.locator('output');
        const marks = page.locator('#editorMarkers .editor-marker');
        const on = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.effectiveFreezes().map(f => f.time));
        // Nothing here: Player Detection and the export in the menu
        await expect(button).toBeDisabled();
        await more.click();
        await expect(menu).toContainText('Player Detection');
        await expect(value).toHaveCount(0);
        // Clicking "..." again closes the menu instead of reopening it
        await more.click();
        await expect(menu).toBeHidden();
        // Clicking "..." a third time opens it again
        await more.click();
        await expect(menu).toBeVisible();
        await menu.locator('.context-menu-item', { hasText: 'Export video ...' }).click();
        await expect(page.locator('#exportDialog')).toHaveClass(/active/);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.exportDialog.close());
        await page.evaluate(() => [0.5, 1.5].forEach(t => window.sportsDashcamApp.editorUI.board.addDrawing(t)));
        await marks.nth(1).click();
        // The menu: freeze toggle (first entry) and duration. It stays open
        const bands = page.locator('#editorMarkers .editor-freeze-band');
        await expect(bands).toHaveCount(2);
        await more.click();
        await expect(menu.locator('.context-menu-item').first()).toContainText('Freeze');
        const freeze = menu.locator('#editorDrawingFreeze');
        await expect(freeze).toBeChecked();
        await freeze.uncheck();
        expect(await on()).toEqual([0.5]);
        await expect(bands).toHaveCount(1);
        await freeze.check();
        expect(await on()).toEqual([0.5, 1.5]);
        await expect(bands).toHaveCount(2);
        await expect(value).toHaveText('2.0 s');
        await menu.locator('[data-step="0.2"]').click();
        await expect(value).toHaveText('2.2 s');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawings.map(d => d.duration))).toEqual([null, 2.2]);
        await menu.locator('[data-step="-0.2"]').click();
        await expect(value).toHaveText('2.0 s');
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        // Disable and enable
        await expect(button).toHaveText('Disable');
        await button.click();
        expect(await on()).toEqual([0.5]);
        await expect(marks.nth(1)).toHaveClass(/off/);
        await expect(button).toHaveText('Enable');
        await button.click();
        expect(await on()).toEqual([0.5, 1.5]);
        await page.keyboard.press('Control+z'); // off again
        expect(await on()).toEqual([0.5]);
        // In the Studio it is in Info
        await page.locator('#studioTab').click();
        await expect(more).toBeHidden();
        await expect(button).toBeHidden();
    });

    test('from the Studio to QuickEdit: the drawings are on the bar at once', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.keyboard.press('f');
        const marks = page.locator('#editorMarkers .editor-marker');
        await expect(marks).toHaveCount(1);
        await page.locator('#studioTab').click();
        await expect(marks).toHaveCount(0); // they have their own bar there
        await page.locator('#editorTab').click();
        await expect(marks).toHaveCount(1);
    });

    test('drawings: add, change time in 0.2 s steps, remove, jump', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.locator('#editorSeek').fill('0.5');
        await page.keyboard.press('f');
        await page.keyboard.press('f'); // same moment: no second one
        await page.locator('#editorSeek').fill(await shownAt(page, 1.5)); // after the freeze at 0.5
        await page.keyboard.press('f');
        await expect(page.locator('.editor-drawing')).toHaveCount(2);
        // Their time in the video, without the freeze times
        await expect(page.locator('.editor-drawing-time')).toHaveText(['0:00.50', '0:01.50']);
        // The list is in the "Jump to" dialog; where the video stands is marked
        await menu(page, 'Jump to');
        await expect(page.locator('#editorJumpDialog')).toHaveClass(/active/);
        await expect(page.locator('.editor-drawing').nth(1)).toHaveClass(/current/);
        await expect(page.locator('.editor-drawing').first()).not.toHaveClass(/current/);

        // Duration: − Default +  (default 2 s, 0.2 s steps, at least 0.2 s)
        const first = page.locator('.editor-drawing').first();
        const value = first.locator('.editor-drawing-value');
        await expect(first.locator('.editor-drawing-duration')).toContainText('Duration:');
        await expect(value).toHaveText('Default');
        await first.locator('[data-step="-0.2"]').click();
        await expect(value).toHaveText('1.8s');
        await first.locator('[data-step="0.2"]').click();
        await expect(value).toHaveText('Default'); // back to the default time
        await first.locator('[data-step="0.2"]').click();
        await expect(value).toHaveText('2.2s');
        for (let i = 0; i < 11; i++) await first.locator('[data-step="-0.2"]').click();
        await expect(value).toHaveText('0.2s');
        await page.locator('.editor-drawing').nth(1).locator('[data-step="0.2"]').click();
        await expect(page.locator('.editor-drawing-value').nth(1)).toHaveText('2.2s');
        // A freeze with "Default" follows the default time
        await page.locator('#editorJumpClose').click(); // keys work again
        await page.keyboard.press('Control+z');
        await page.evaluate(() => { window.sportsDashcamApp.settings.editorFreezeSeconds = 4; });
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.effectiveFreezes().map(f => f.duration))).toEqual([0.2, 4]);

        // Jump by list (closes the dialog) and by timeline marker
        await menu(page, 'Jump to');
        await page.locator('.editor-drawing-time').first().click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        await expect.poll(() => editorTime(page)).toBeCloseTo(0.5, 1);
        await page.locator('#editorMarkers .editor-marker').nth(1).click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(1.5, 1);

        // Remove one (and its drawings)
        await page.locator('[data-tool="line"]').click();
        await drag(page, [0.1, 0.1], [0.3, 0.1]);
        await menu(page, 'Jump to');
        await page.locator('.editor-drawing-remove').nth(1).click();
        const left = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            return { drawings: d.drawings.length, shapes: d.shapes.length };
        });
        expect(left).toEqual({ drawings: 1, shapes: 0 });

        // Last one removed: nothing saved for this video
        await page.locator('.editor-drawing-remove').click();
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_editor')))).toEqual({});
        await expect(page.locator('#editorJumpEmpty')).toBeVisible(); // "No drawings yet"
        // Escape and a click beside it close the dialog too
        await page.keyboard.press('Escape');
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        await menu(page, 'Jump to');
        await page.locator('#editorJumpDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
    });

    test('playback stops at a drawing for its time', async ({ page }) => {
        await addMjpegTag(page, { frames: 20, duration: 2 });
        await openInEditor(page, 'clip_ed_m');
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.setDrawingDuration(d.addDrawing(0.5), 1);
        });
        await page.locator('#editorSeek').fill('0');
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorFreezeBadge')).toBeVisible({ timeout: 3000 });
        expect(await editorTime(page)).toBeCloseTo(0.5, 1);
        await expect(page.locator('#editorPlay .material-icons')).toHaveText('pause'); // still "running"
        await expect(page.locator('#editorFreezeBadge')).toBeHidden({ timeout: 3000 });
        await expect.poll(() => editorTime(page)).toBeGreaterThan(0.6);

        // Pause during a freeze ends it. (Back to 0 while playing: it plays on.)
        await page.locator('#editorSeek').fill('0');
        if (await page.evaluate(() => !window.sportsDashcamApp.editorUI.runner.active)) await page.locator('#editorPlay').click();
        await expect(page.locator('#editorFreezeBadge')).toBeVisible({ timeout: 3000 });
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorFreezeBadge')).toBeHidden();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false);
    });

    // "Export video ..." and then Download WebM
    const exportWebm = async (page) => {
        await menu(page, 'Export video ...');
        await page.locator('#exportDownloads [data-format="webm"]').click();
    };

    test('export makes a video with the drawing time added', async ({ page }) => {
        await addMjpegTag(page, { frames: 10, duration: 1 });
        await openInEditor(page, 'clip_ed_m');
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.setDrawingDuration(d.addDrawing(0.5), 1);
        });
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 20000 }),
            exportWebm(page)
        ]);
        expect(download.suggestedFilename()).toBe('Mjpeg-tag-analysis.webm');
        await expect(page.locator('#editorExportOverlay')).toBeHidden();
        const bytes = require('fs').readFileSync(await download.path());
        const seconds = await page.evaluate(async (data) => {
            const blob = new Blob([new Uint8Array(data)], { type: 'video/webm' });
            return Utils.videoDuration(blob);
        }, Array.from(bytes));
        // 1 s video + 1 s freeze
        expect(seconds).toBeGreaterThan(1.6);
        expect(seconds).toBeLessThan(2.8);
    });

    test('export of a WebM video with sound, and cancel', async ({ page }) => {
        await addWebmTag(page);
        await openInEditor(page, 'clip_ed_w');
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.duration > 1);
        // Without a drawing it would be the stored file
        await page.evaluate(() => { const { board } = window.sportsDashcamApp.editorUI; board.setDrawingDuration(board.addDrawing(0.5), 0.2); });
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 20000 }),
            exportWebm(page)
        ]);
        const bytes = require('fs').readFileSync(await download.path());
        const info = await page.evaluate(async (data) => {
            const blob = new Blob([new Uint8Array(data)], { type: 'video/webm' });
            const file = await WebmJoin.read(blob);
            return { seconds: await Utils.videoDuration(blob), clusters: file.clusters.length };
        }, Array.from(bytes));
        expect(info.seconds).toBeGreaterThan(1);
        expect(info.clusters).toBeGreaterThan(0);

        // Cancel: no download
        let downloads = 0;
        page.on('download', () => downloads++);
        await exportWebm(page);
        await expect(page.locator('#editorExportOverlay')).toBeVisible();
        await page.locator('#editorExportCancel').click();
        await expect(page.locator('#editorExportOverlay')).toBeHidden();
        await page.waitForTimeout(500);
        expect(downloads).toBe(0);
    });
});

test.describe('Editor tools and keys', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
    });

    const tool = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.board.tool);
    const shapes = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes.map(d => d.tool));

    test('keys pick tools; F sets a drawing; Esc drops the tool', async ({ page }) => {
        for (const [key, name] of [['s', 'select'], ['d', 'pen'], ['t', 'text'], ['a', 'arrow'], ['l', 'line'], ['r', 'rect'], ['C', 'circle']]) {
            await page.keyboard.press(key);
            expect(await tool(page)).toBe(name);
        }
        await page.keyboard.press('r');
        await page.keyboard.press('r'); // key again: tool stays
        expect(await tool(page)).toBe('rect');
        await expect(page.locator('[data-tool="rect"]')).toHaveClass(/active/);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false);

        await page.keyboard.press('f');
        await expect(page.locator('.editor-drawing')).toHaveCount(1);
        await page.keyboard.press('Escape'); // back to Select
        expect(await tool(page)).toBe('select');
        await page.keyboard.press('x'); // no tool key: nothing
        await page.keyboard.press('Alt+d');
        await page.keyboard.press('Delete'); // nothing selected
        expect(await tool(page)).toBe('select');

        // Tag hotkeys ("a" = tag A) do not run in the Editor
        expect(await page.evaluate(() => window.sportsDashcamApp.tagManager.getAllTags().length)).toBe(1);

        // Not while a dialog is open
        await page.locator('#settingsBtn').click();
        await page.keyboard.press('d');
        expect(await tool(page)).toBe('select');
    });

    test('rectangle, text, and select to move and delete', async ({ page }) => {
        await page.keyboard.press('r');
        await drag(page, [0.2, 0.2], [0.4, 0.5]);

        // Text: click, type, Enter
        await page.keyboard.press('t');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
        const input = page.locator('#editorTextInput');
        await expect(input).toBeVisible();
        await input.fill('Pressing');
        await page.keyboard.press('d'); // typing: no tool change
        expect(await tool(page)).toBe('text');
        await input.fill('Press now');
        await input.press('Enter');
        await expect(input).toBeHidden();
        expect(await shapes(page)).toEqual(['rect', 'text']);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[1].text)).toBe('Press now');

        // Escape and empty text add nothing
        await page.mouse.click(box.x + 50, box.y + 50);
        await input.fill('nope');
        await input.press('Escape');
        await page.mouse.click(box.x + 50, box.y + 50);
        await input.press('Enter');
        expect(await shapes(page)).toEqual(['rect', 'text']);

        // Select the text and move it
        await page.keyboard.press('s');
        const before = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[1].points[0]);
        const r = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.pictureRect());
        const at = (p) => [box.x + r.x + p[0] * r.w + 10, box.y + r.y + p[1] * r.h + 8];
        const [tx, ty] = at(before);
        await page.mouse.move(tx, ty);
        await page.mouse.down();
        await page.mouse.move(tx + 40, ty + 20);
        await page.mouse.up();
        const after = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[1].points[0]);
        expect(after[0]).toBeGreaterThan(before[0]);
        expect(after[1]).toBeGreaterThan(before[1]);

        // Moving is one undo step
        await page.keyboard.press('Control+z');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[1].points[0])).toEqual(before);
        await page.keyboard.press('Control+y');

        // Click on the selected drawing without moving: no undo step
        const steps = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.undoStack.length);
        const stepsBefore = await steps();
        const [mx, my] = at(after);
        await page.mouse.click(mx, my);
        expect(await steps()).toBe(stepsBefore);

        // Delete the selected one; click on empty space selects nothing
        await page.keyboard.press('Delete');
        expect(await shapes(page)).toEqual(['rect']);
        await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.selected)).toBe(null);

        // The rectangle can be selected by its area, then Backspace
        await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.35);
        await page.keyboard.press('Backspace');
        expect(await shapes(page)).toEqual([]);
    });

    test('moving and resizing a rectangle keeps its real shape', async ({ page }) => {
        await page.keyboard.press('r');
        await drag(page, [0.2, 0.4], [0.35, 0.7]);
        const groundSize = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            const [a, b] = d.shapes[0].points.map(p => PitchField.toGround(d.view().field, p));
            return [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
        });
        const before = await groundSize();
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.move(box.x + box.width * 0.27, box.y + box.height * 0.55);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.45);
        await page.mouse.up();
        const moved = await groundSize();
        expect(moved[0]).toBeCloseTo(before[0], 5);
        expect(moved[1]).toBeCloseTo(before[1], 5);
        await page.locator('#editorSizeControls [data-step="1"]').click();
        const bigger = await groundSize();
        expect(bigger[0]).toBeCloseTo(before[0] * 1.1, 5);
        expect(bigger[1]).toBeCloseTo(before[1] * 1.1, 5);
    });

    test('select finds lines, pens and circles', async ({ page }) => {
        await page.keyboard.press('l');
        await drag(page, [0.1, 0.8], [0.3, 0.8]);
        await page.keyboard.press('d');
        await drag(page, [0.5, 0.8], [0.7, 0.85]);
        await page.keyboard.press('c');
        await drag(page, [0.5, 0.3], [0.6, 0.3]);
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        const picked = async (x, y) => {
            await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
            return page.evaluate(() => (window.sportsDashcamApp.editorUI.board.selected || {}).tool || null);
        };
        expect(await picked(0.2, 0.8)).toBe('line');
        expect(await picked(0.6, 0.825)).toBe('pen');
        expect(await picked(0.5, 0.3)).toBe('circle');
        expect(await picked(0.2, 0.5)).toBe(null);
        // Other tool: selection gone
        await picked(0.5, 0.3);
        await page.keyboard.press('a');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.selected)).toBe(null);
    });

    test('− / + next to the selected drawing changes its size', async ({ page }) => {
        const controls = page.locator('#editorSizeControls');
        await page.keyboard.press('l');
        await drag(page, [0.3, 0.5], [0.5, 0.5]);
        await page.keyboard.press('c');
        await drag(page, [0.7, 0.3], [0.75, 0.3]);
        await page.keyboard.press('t');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.8);
        await page.locator('#editorTextInput').fill('Hi');
        await page.locator('#editorTextInput').press('Enter');
        await page.keyboard.press('s');
        await expect(controls).toBeHidden();

        const get = (i) => page.evaluate((n) => window.sportsDashcamApp.editorUI.board.shapes[n], i);

        // Line: around its middle
        const original = (await get(0)).points;
        const mid = (p) => (p[0][0] + p[1][0]) / 2;
        const length = (p) => p[1][0] - p[0][0];
        await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
        await expect(controls).toBeVisible();
        await controls.locator('[data-step="1"]').click();
        let line = await get(0);
        expect(length(line.points)).toBeCloseTo(length(original) * 1.1, 5);
        expect(mid(line.points)).toBeCloseTo(mid(original), 5);
        await controls.locator('[data-step="-1"]').click();
        line = await get(0);
        expect(line.points[0][0]).toBeCloseTo(original[0][0], 5); // − after + : the old size

        // Circle: center stays, radius on the ground grows
        const groundRadius = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            const [c, e] = d.shapes[1].points.map(p => PitchField.toGround(d.view().field, p));
            return Math.hypot(e[0] - c[0], e[1] - c[1]);
        });
        const before = (await get(1)).points;
        const radiusBefore = await groundRadius();
        await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.3);
        await controls.locator('[data-step="1"]').click();
        const circle = (await get(1)).points;
        expect(circle[0][0]).toBeCloseTo(before[0][0], 9);
        expect(circle[0][1]).toBeCloseTo(before[0][1], 9);
        expect(await groundRadius()).toBeCloseTo(radiusBefore * 1.1, 9);

        // Text: font size
        const widthBefore = (await get(2)).width;
        await page.mouse.click(box.x + box.width * 0.2 + 8, box.y + box.height * 0.8 + 8);
        await controls.locator('[data-step="1"]').click();
        expect((await get(2)).width).toBeCloseTo(widthBefore * 1.1);

        // One undo step per click; nothing selected: hidden
        await page.keyboard.press('Control+z');
        expect((await get(2)).width).toBeCloseTo(widthBefore);
        await expect(controls).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.resizeSelected(2)); // no selection: nothing
    });

    test('toolbar: tools on the left, actions on the right; time, play and "…" below the video', async ({ page }) => {
        await expect(page.locator('#editorFreeze')).toHaveCount(0); // F key instead
        const bar = await page.locator('#editorTools').boundingBox();
        const actions = await page.locator('.editor-tools-actions').boundingBox();
        const tools = await page.locator('.editor-tools-drawing').boundingBox();
        expect(Math.abs(actions.y + actions.height / 2 - (tools.y + tools.height / 2))).toBeLessThan(4); // same line
        expect(tools.x).toBeCloseTo(bar.x, 0);
        expect(actions.x + actions.width).toBeCloseTo(bar.x + bar.width, 0);

        // Below the video: the time, play in the center, drawings, loop and "…" at the right
        const box = (id) => page.locator(id).boundingBox();
        for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: 844 });
            const centers = async () => {
                const [stage, play] = [await box('#editorStage'), await box('#editorPlay')];
                return Math.abs(play.x + play.width / 2 - stage.x - stage.width / 2);
            };
            await expect.poll(centers).toBeLessThanOrEqual(2);
            const [row, time, back, more] = [await box('.editor-controls'), await box('#editorTime'), await box('.editor-transport'), await box('#analysisRateMore')];
            expect(time.x).toBeCloseTo(row.x, 0);
            expect(time.x + time.width).toBeLessThanOrEqual(back.x + 1);
            expect(more.x + more.width).toBeCloseTo(row.x + row.width, 0);
            for (const jump of ['-5', '-1', '1', '5']) await expect(page.locator(`.editor-transport [data-jump="${jump}"]`)).toBeVisible();
            // A phone has no room for these two: they are in the menu
            for (const id of ['#editorOverlays', '#editorLoop']) await expect(page.locator(id)).toBeVisible({ visible: width > 390 });
        }
        await page.locator('#analysisRateMore').click();
        await expect(page.locator('.context-menu-item')).toContainText(['Jump to…', 'Export frame', 'Export video ...', 'Overlays: On', 'Loop: Off', 'Court setting']);
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1280, height: 844 });
        await expect(page.locator('#editorLoop')).toBeVisible();
        expect((await box('#editorOverlays')).x).toBeLessThan((await box('#editorLoop')).x);
        expect((await box('#editorLoop')).x).toBeLessThan((await box('#analysisRateMore')).x);
        // 1 s forward and back
        await page.locator('[data-jump="1"]').click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(1, 1);
        await page.locator('[data-jump="-1"]').click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(0, 1);
        await expect(page.locator('[data-jump="1"]')).toHaveAttribute('title', '1 s forward'); // its key is only for the Studio
        // The other buttons are only in the menu
        for (const id of ['#editorJumpTo', '#editorExportFrame', '#editorExport', '#editorSettingsBtn', '#editorSpeed']) await expect(page.locator(id)).toBeHidden();
        await page.locator('#analysisRateMore').click();
        await expect(page.locator('.context-menu-item')).toHaveCount(4); // no drawings, no loop
        // Opens above "..." when near the bottom so "..." stays visible, and clicking "..." again closes it
        const [menuBox, moreBox] = [await box('.context-menu'), await box('#analysisRateMore')];
        expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(moreBox.y);
        await page.locator('#analysisRateMore').click();
        await expect(page.locator('.context-menu')).toBeHidden();
        await page.locator('#analysisRateMore').click();
        // Speed: the next one of the list, not past its ends
        const value = page.locator('.context-menu-speed-value');
        const step = (text) => page.locator('.context-menu-speed button', { hasText: text }).click();
        await expect(value).toHaveText('1×');
        for (const speed of ['0.5×', '0.25×', '0.1×', '0.1×']) {
            await step('−');
            await expect(value).toHaveText(speed);
        }
        for (const speed of ['0.25×', '0.5×', '1×', '1.5×', '2×', '2×']) {
            await step('+');
            await expect(value).toHaveText(speed);
        }
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.player.speed)).toBe(2);
        await page.keyboard.press('Escape');
        // The freeze list is not on the page any more (it is in "Jump to")
        await page.keyboard.press('f');
        await expect(page.locator('#editorJumpDialog .editor-drawing')).toHaveCount(1);
        await expect(page.locator('#editorMain .editor-drawing')).toHaveCount(0);
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
    });

    test('Remove next to the selected drawing deletes it', async ({ page }) => {
        const controls = page.locator('#editorSizeControls');
        await page.keyboard.press('l');
        await drag(page, [0.3, 0.5], [0.5, 0.5]);
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
        await page.locator('#editorRemoveShape').click();
        expect(await shapes(page)).toEqual([]);
        await expect(controls).toBeHidden();
        await page.keyboard.press('Control+z');
        expect(await shapes(page)).toEqual(['line']);
    });

    test('select: drag the start or the head of an arrow and a line', async ({ page }) => {
        const points = (i) => page.evaluate((n) => window.sportsDashcamApp.editorUI.board.shapes[n].points, i);
        await page.keyboard.press('a');
        await drag(page, [0.2, 0.3], [0.5, 0.3]);
        await page.keyboard.press('l');
        await drag(page, [0.2, 0.7], [0.5, 0.7]);
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];

        // Arrow: select it, then drag its head; the start stays
        const arrow = await points(0);
        await page.mouse.click(...at(0.35, 0.3));
        await page.mouse.move(...at(0.5, 0.3));
        await page.mouse.down();
        await page.mouse.move(...at(0.55, 0.2));
        await page.mouse.move(...at(0.6, 0.1));
        await page.mouse.up();
        let moved = await points(0);
        expect(moved[0]).toEqual(arrow[0]);
        expect(moved[1][0]).toBeGreaterThan(arrow[1][0] + 0.05);
        expect(moved[1][1]).toBeLessThan(arrow[1][1] - 0.1);
        // One undo step
        await page.keyboard.press('Control+z');
        expect(await points(0)).toEqual(arrow);

        // Line: drag its start; the end stays
        const line = await points(1);
        await page.mouse.click(...at(0.35, 0.7));
        await page.mouse.move(...at(0.2, 0.7));
        await page.mouse.down();
        await page.mouse.move(...at(0.15, 0.8));
        await page.mouse.up();
        moved = await points(1);
        expect(moved[1]).toEqual(line[1]);
        expect(moved[0][1]).toBeGreaterThan(line[0][1] + 0.05);

        // Drag in the middle still moves the whole line
        await page.mouse.move(...at(0.35, 0.75));
        const before = await points(1);
        await page.mouse.down();
        await page.mouse.move(...at(0.4, 0.75));
        await page.mouse.up();
        const after = await points(1);
        expect(after[0][0] - before[0][0]).toBeCloseTo(after[1][0] - before[1][0], 5);
        expect(after[0][0]).toBeGreaterThan(before[0][0]);
    });

    test('text tool: a click on a text edits it; a click outside is like Enter', async ({ page }) => {
        const input = page.locator('#editorTextInput');
        const texts = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes.map(d => d.text));
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.keyboard.press('t');

        // Type, then click outside: the text is added, no new text field
        await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
        await input.fill('Press');
        await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.7);
        await expect(input).toBeHidden();
        expect(await texts()).toEqual(['Press']);

        // Click on the text: edit it with its old text
        await page.mouse.click(box.x + box.width * 0.3 + 10, box.y + box.height * 0.3 + 8);
        await expect(input).toBeVisible();
        await expect(input).toHaveValue('Press');
        await input.fill('Press high');
        await input.press('Enter');
        expect(await texts()).toEqual(['Press high']);
        await page.keyboard.press('Control+z');
        expect(await texts()).toEqual(['Press']);

        // Escape keeps the old text; an empty text removes it
        await page.mouse.click(box.x + box.width * 0.3 + 10, box.y + box.height * 0.3 + 8);
        await input.fill('nope');
        await input.press('Escape');
        expect(await texts()).toEqual(['Press']);
        await page.mouse.click(box.x + box.width * 0.3 + 10, box.y + box.height * 0.3 + 8);
        await input.fill('');
        await input.press('Enter');
        expect(await texts()).toEqual([]);
    });

    test('arrows next to a selected rectangle move only that side, in small steps', async ({ page }) => {
        await page.keyboard.press('r');
        // Wide enough that the top arrows do not touch the − / + buttons above the corner
        await drag(page, [0.15, 0.4], [0.75, 0.7]);
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.55);
        await expect(page.locator('#editorSideControls [data-side="top"]')).toBeVisible();

        // Middle of each side on the picture, and the ground values of the rectangle
        const sides = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            const field = d.view().field;
            const { points, sides } = EditorDrawing.rectSides(d.shapes[0], field);
            const at = (name) => EditorDrawing.sideAt(sides, name).middle;
            return { top: at('top')[1], bottom: at('bottom')[1], left: at('left')[0], right: at('right')[0], ground: points.flat() };
        });
        const changed = (a, b) => a.ground.filter((v, i) => Math.abs(v - b.ground[i]) > 1e-9).length;

        let before = await sides();
        const checks = [['top', '-1', 'top', -1], ['bottom', '1', 'bottom', 1], ['left', '-1', 'left', -1], ['right', '1', 'right', 1]];
        for (const [side, move, key, sign] of checks) {
            await page.locator(`#editorSideControls [data-side="${side}"] [data-move="${move}"]`).click();
            const after = await sides();
            const step = (after[key] - before[key]) * sign;
            expect(step).toBeGreaterThan(0.004);
            expect(step).toBeLessThan(0.006);
            expect(changed(after, before)).toBe(1); // one ground value: one side
            before = after;
        }

        // Each click is one undo step
        await page.keyboard.press('Control+z');
        const undone = await sides();
        expect(undone.right).toBeLessThan(before.right);
    });

    test('colors: selecting a drawing makes its color active; a color click recolors it', async ({ page }) => {
        const swatches = page.locator('#editorColors .editor-color');
        await page.locator('#editorColorBtn').click();
        await expect(swatches).toHaveCount(7); // yellow, red, white, blue, orange, green, black
        await page.keyboard.press('Escape');
        await expect(page.locator('.context-menu')).toBeHidden();
        const active = () => page.locator('#editorColors .editor-color.active').getAttribute('data-color');
        const colors = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes.map(d => d.color));

        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors [data-color="#F44336"]').click(); // red
        await page.keyboard.press('l');
        await drag(page, [0.2, 0.3], [0.5, 0.3]);
        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors [data-color="#4CAF50"]').click(); // green
        await page.keyboard.press('a');
        await drag(page, [0.2, 0.7], [0.5, 0.7]);
        expect(await colors()).toEqual(['#F44336', '#4CAF50']);

        // Select the red line: red is active
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.3);
        expect(await active()).toBe('#F44336');

        await expect(page.locator('#editorColorNow')).toHaveCSS('background-color', 'rgb(244, 67, 54)');

        // Click black: the line is black, one undo step
        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors [data-color="#000000"]').click();
        expect(await colors()).toEqual(['#000000', '#4CAF50']);
        expect(await active()).toBe('#000000');
        await page.keyboard.press('Control+z');
        expect(await colors()).toEqual(['#F44336', '#4CAF50']);

        // Select the green arrow: green is active; nothing selected: a color click changes no drawing
        await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.7);
        expect(await active()).toBe('#4CAF50');
        await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.5);
        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors [data-color="#FF9800"]').click();
        expect(await colors()).toEqual(['#F44336', '#4CAF50']);
    });

    test('player: a click puts a turning ring on the pitch; drag sets its size', async ({ page }) => {
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.keyboard.press('p');
        expect(await tool(page)).toBe('player');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
        await drag(page, [0.3, 0.5], [0.4, 0.5]);
        const players = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes);
        expect(players.map(d => d.tool)).toEqual(['player', 'player']);
        expect(players[0].points[1][0] - players[0].points[0][0]).toBeCloseTo(0.025, 5);
        expect(players[1].points[1][0]).toBeGreaterThan(players[1].points[0][0] + 0.025);

        // It moves: the picture changes over time without any input
        const picture = () => page.evaluate(() => {
            const c = document.getElementById('editorCanvas');
            return c.toDataURL();
        });
        const first = await picture();
        await page.waitForTimeout(300);
        expect(await picture()).not.toBe(first);

        // Select it on its ring and make it bigger around its center
        await page.keyboard.press('s');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.selected.tool)).toBe('player');
        await page.locator('#editorSizeControls [data-step="1"]').click();
        const bigger = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[0].points);
        expect(bigger[0][0]).toBeCloseTo(players[0].points[0][0], 9);
        expect(bigger[0][1]).toBeCloseTo(players[0].points[0][1], 9);
    });

    test('a side arrow group on top of − / + / Remove is hidden', async ({ page }) => {
        // A flat, wide rectangle: the top arrows are right below the buttons
        await page.keyboard.press('r');
        await drag(page, [0.3, 0.45], [0.7, 0.5]);
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.47);
        await expect(page.locator('#editorSizeControls')).toBeVisible();

        // Move the size buttons onto the top arrows, as it can happen near the edge
        const state = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            const top = d.sideControls.querySelector('[data-side="top"]');
            const original = d.placeSideControls.bind(d);
            d.placeSideControls = (...args) => {
                d.sizeControls.style.left = top.style.left;
                d.sizeControls.style.top = top.style.top;
                original(...args);
            };
            d.render();
            const hidden = (side) => d.sideControls.querySelector(`[data-side="${side}"]`).classList.contains('hidden');
            const result = { top: hidden('top'), bottom: hidden('bottom') };
            d.placeSideControls = original;
            d.render();
            result.topAfter = hidden('top');
            return result;
        });
        expect(state).toEqual({ top: true, bottom: false, topAfter: false });

        // Never on top of each other in a normal layout
        const overlaps = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            const buttons = EditorDrawing.box(d.sizeControls);
            return [...d.sideControls.querySelectorAll('[data-side]:not(.hidden)')]
                .some(g => EditorDrawing.overlap(EditorDrawing.box(g), buttons));
        });
        expect(overlaps).toBe(false);
    });

    test('the ring handle of a circle or player changes its size; the center stays', async ({ page }) => {
        await page.keyboard.press('c');
        await drag(page, [0.5, 0.5], [0.56, 0.5]);
        await page.keyboard.press('s');
        const box = await page.locator('#editorCanvas').boundingBox();
        const before = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[0].points);
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5); // select
        const r = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.pictureRect());
        const handle = [box.x + r.x + before[1][0] * r.w, box.y + r.y + before[1][1] * r.h];
        await page.mouse.move(...handle);
        await page.mouse.down();
        await page.mouse.move(handle[0] + 40, handle[1]);
        await page.mouse.up();
        const after = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes[0].points);
        expect(after[0]).toEqual(before[0]);
        expect(after[1][0]).toBeGreaterThan(before[1][0] + 0.02);
    });

    test('fullscreen button: the Editor fills the screen, not playing yet; again: back', async ({ page }) => {
        // In the toolbar, right of Redo
        const redo = await page.locator('#editorRedo').boundingBox();
        const button = await page.locator('#editorFullscreen').boundingBox();
        expect(button.x).toBeGreaterThan(redo.x + redo.width - 1);
        expect(Math.abs(button.y - redo.y)).toBeLessThan(2);
        const stageBefore = await page.locator('.editor-stage').boundingBox();
        await page.locator('#editorFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorMain');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false); // does not start playing
        // An X closes the fullscreen
        await expect(page.locator('#editorFullscreen .material-icons')).toHaveText('close');
        await expect(page.locator('#editorFullscreen')).toHaveAttribute('title', 'Close fullscreen');
        // Not at the very end of the screen (curved edges)
        const x = await page.locator('#editorFullscreen').boundingBox();
        expect(await page.evaluate(() => innerWidth) - (x.x + x.width)).toBeGreaterThanOrEqual(30);
        // Left of the tools and the video: 20 px
        const first = await page.locator('#editorTools button').first().boundingBox();
        const area = await page.locator('#editorStage').boundingBox();
        expect([first.x, area.x]).toEqual([20, 20]);
        // Tools and controls stay; the picture is bigger; the freeze list is hidden
        await expect(page.locator('#editorTools')).toBeVisible();
        await expect(page.locator('#editorPlay')).toBeVisible();
        await expect(page.locator('#editorDrawingList')).toBeHidden();
        const stage = await page.locator('.editor-stage').boundingBox();
        expect(stage.height).toBeGreaterThan(stageBefore.height);

        await page.locator('#editorFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
        await expect(page.locator('#editorFullscreen .material-icons')).toHaveText('open_in_full'); // maximize
    });

    test('openFrom clears returnTab and returnThen if fullscreen is not allowed', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const ed = app.editorUI;
            const orig = ed.main.requestFullscreen;
            ed.main.requestFullscreen = () => Promise.reject(new Error('not allowed'));
            try {
                await ed.openFrom(ed.item, 'tags', () => {});
                return { returnTab: ed.returnTab, returnThen: ed.returnThen };
            } finally {
                ed.main.requestFullscreen = orig;
            }
        });
        expect(result).toEqual({ returnTab: null, returnThen: null });
    });

    test('openFrom a video that is gone: out of fullscreen, its message stays, no way back', async ({ page }) => {
        const exits = await page.evaluate(async () => {
            let count = 0;
            const exit = document.exitFullscreen.bind(document);
            document.exitFullscreen = () => { count++; return exit(); };
            await window.sportsDashcamApp.editorUI.openFrom({ clipId: 'gone', filename: 'Gone' }, 'tags', () => {});
            document.exitFullscreen = exit;
            return count;
        });
        expect(exits).toBe(1); // it was fullscreen, and left it
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
        await expect(page.locator('#editorEmptyText')).toContainText('not found');
        expect(await page.evaluate(() => [window.sportsDashcamApp.editorUI.returnTab, window.sportsDashcamApp.activeTab])).toEqual([null, 'editor']);
    });

    test('fullscreen button on the picture: only the video; a tap or Space plays and pauses, no drawing', async ({ page }) => {
        // A drawing to keep, and the Line tool: a tap must not draw
        await page.keyboard.press('l');
        await drag(page, [0.3, 0.5], [0.5, 0.5]);
        const active = () => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active);
        const count = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes.length);

        await page.locator('#editorStageFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorStage');
        expect(await active()).toBe(false); // does not start playing
        // The picture fills the screen
        const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]); // the screen in fullscreen
        const stage = await page.locator('#editorStage').boundingBox();
        expect(Math.abs(stage.width - width)).toBeLessThan(5);
        expect(Math.abs(stage.height - height)).toBeLessThan(5);

        // A tap plays, another pauses (no new drawing); Space plays again
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.3);
        await expect.poll(active).toBe(true);
        await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.3);
        await expect.poll(active).toBe(false);
        expect(await count()).toBe(1);
        await page.keyboard.press('Space');
        await expect.poll(active).toBe(true);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.tool)).toBe('line'); // Space did not pick a tool

        // Player controls: play / pause, time, seek; they hide while playing and nobody moves
        const bar = page.locator('#editorStageBar');
        await expect(bar).toBeVisible();
        await expect(page.locator('#editorStagePlay .material-icons')).toHaveText('pause');
        await page.locator('#editorStagePlay').click();
        await expect.poll(active).toBe(false);
        await expect(page.locator('#editorStagePlay .material-icons')).toHaveText('play_arrow');
        // The bar counts the 2 s freeze at 0 too (the drawing's), the time does not
        await page.locator('#editorStageSeek').fill(await shownAt(page, 0.5));
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(0.5, 1);
        await expect(page.locator('#editorStageTime')).toHaveText('0:00.50 / 0:02.00');
        await page.evaluate(() => { const s = document.getElementById('editorSpeed'); s.value = '0.25'; s.dispatchEvent(new Event('change')); });
        await page.locator('#editorStagePlay').click();
        await expect(page.locator('#editorStage')).toHaveClass(/idle/, { timeout: 5000 });
        // It fades out (0.3 s): wait until it is gone
        await expect.poll(() => bar.evaluate(el => Number(getComputedStyle(el).opacity))).toBeLessThan(0.01);
        await page.mouse.move(box.x + 50, box.y + 50);
        await expect(page.locator('#editorStage')).not.toHaveClass(/idle/);

        // The exit button of the controls leaves; drawing works again
        await page.locator('#editorStageExit').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
        // Firefox ends fullscreen before it sends "fullscreenchange": wait for it
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.board.viewOnly)).toBe(false);
    });

    test('Export frame saves the frame with its shapes as PNG', async ({ page }) => {
        await page.locator('#editorSeek').fill('0.5');
        await page.keyboard.press('r');
        await drag(page, [0.3, 0.3], [0.6, 0.7]);
        const [download] = await Promise.all([page.waitForEvent('download'), menu(page, 'Export frame')]);
        expect(download.suggestedFilename()).toBe('Mjpeg-tag-frame-0.50s.png');
        const bytes = require('fs').readFileSync(await download.path());
        const info = await page.evaluate(async (data) => {
            const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }));
            const c = document.createElement('canvas');
            c.width = bitmap.width;
            c.height = bitmap.height;
            const x = c.getContext('2d');
            x.drawImage(bitmap, 0, 0);
            // Compare with the plain frame: the drawing changed many pixels
            const plain = document.createElement('canvas');
            plain.width = c.width;
            plain.height = c.height;
            plain.getContext('2d').drawImage(document.getElementById('editorImage'), 0, 0);
            const a = x.getImageData(0, 0, c.width, c.height).data;
            const b = plain.getContext('2d').getImageData(0, 0, c.width, c.height).data;
            let changed = 0;
            for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) changed++;
            return { w: bitmap.width, h: bitmap.height, drawn: changed > 200 };
        }, Array.from(bytes));
        expect(info).toEqual({ w: 160, h: 90, drawn: true });
    });

    test('many drawings: the Jump to list scrolls', async ({ page }) => {
        await page.setViewportSize({ width: 800, height: 500 });
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            for (let i = 1; i <= 15; i++) d.addDrawing(i * 0.1);
        });
        await menu(page, 'Jump to');
        const last = page.locator('.editor-drawing').last();
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        await last.locator('.editor-drawing-time').click(); // reachable
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
    });
});

test.describe('Editor settings', () => {
    test('view angle preview, default drawing time in 0.5 s steps', async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        await page.locator('#settingsBtn').click();
        await page.locator('#editorSettingsTab').click();
        await expect(page.locator('#editorSettingsContent')).toBeVisible();
        // View angle: Basic at first (17°, no slider); None hides the slider and means 90°
        await expect(page.locator('[data-angle-mode="basic"]')).toHaveClass(/active/);
        await expect(page.locator('#editorViewAngle')).toBeHidden();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.settings().angle)).toBe(17);
        await page.locator('[data-angle-mode="none"]').click();
        await expect(page.locator('[data-angle-mode="none"]')).toHaveClass(/active/);
        await expect(page.locator('#editorViewAngle')).toBeHidden();
        await expect(page.locator('#editorAnglePreview')).toBeHidden();
        await page.locator('#saveSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.editorViewAngleMode)).toBe('none');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.settings().angle)).toBe(90);

        // Custom again: the old angle is back
        await page.locator('#settingsBtn').click();
        await page.locator('#editorSettingsTab').click();
        await expect(page.locator('[data-angle-mode="none"]')).toHaveClass(/active/);
        await page.locator('[data-angle-mode="custom"]').click();
        await expect(page.locator('#editorViewAngle')).toBeVisible();
        await expect(page.locator('#editorViewAngleValue')).toHaveText('17°');
        await expect(page.locator('#editorViewAngle')).toHaveAttribute('min', '5');
        await expect(page.locator('#editorFreezeSeconds')).toHaveValue('2');

        await page.locator('#editorViewAngle').fill('60');
        await expect(page.locator('#editorViewAngleValue')).toHaveText('60°');
        await page.locator('#editorFreezeSeconds').fill('1.4');
        await page.locator('#editorLineWidth').fill('6');
        await page.locator('#saveSettings').click();
        const s = await page.evaluate(() => window.sportsDashcamApp.settings);
        expect([s.editorViewAngleMode, s.editorViewAngle, s.editorFreezeSeconds, s.editorLineWidth]).toEqual(['custom', 60, 1.5, 6]);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.settings().angle)).toBe(60);

        // Bad value: not saved
        await page.locator('#settingsBtn').click();
        await page.locator('#editorSettingsTab').click();
        await page.locator('#editorLineWidth').fill('99');
        await page.locator('#saveSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.editorLineWidth)).toBe(6);
    });
});

test.describe('Editor field (true perspective)', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
    });

    // A field seen from the side: the far side (top) is shorter
    const SIDE_VIEW = { corners: [[0.3, 0.3], [0.7, 0.3], [0.95, 0.9], [0.05, 0.9]], length: 100, width: 60 };

    test('math: ground and picture map onto each other; view angle', async ({ page }) => {
        const r = await page.evaluate((side) => {
            const top = PitchField.create({ corners: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]], length: 100, width: 50 });
            const field = PitchField.create(side);
            const center = PitchField.toPicture(top, [50, 25]);
            const back = PitchField.toGround(field, PitchField.toPicture(field, [30, 20]));
            return {
                center,
                back,
                corner: PitchField.toPicture(field, [100, 60]),
                topAngle: PitchField.viewAngle(top, [50, 25], 2), // 2:1 picture: same scale both ways
                sideNear: PitchField.viewAngle(field, [50, 55], 16 / 9),
                sideFar: PitchField.viewAngle(field, [50, 5], 16 / 9),
                line: PitchField.create({ corners: [[0.1, 0.5], [0.3, 0.5], [0.6, 0.5], [0.9, 0.5]], length: 10, width: 10 }),
                twisted: PitchField.create({ corners: [[0.1, 0.1], [0.9, 0.9], [0.9, 0.1], [0.1, 0.9]], length: 10, width: 10 }),
                singular: PitchField.invert([1, 2, 3, 2, 4, 6, 1, 1, 1])
            };
        }, SIDE_VIEW);
        expect(r.center[0]).toBeCloseTo(0.5);
        expect(r.center[1]).toBeCloseTo(0.5);
        expect(r.back[0]).toBeCloseTo(30);
        expect(r.back[1]).toBeCloseTo(20);
        expect(r.corner[0]).toBeCloseTo(0.95);
        expect(r.corner[1]).toBeCloseTo(0.9);
        expect(r.topAngle).toBeGreaterThan(85); // from above: round
        expect(r.sideFar).toBeLessThan(r.sideNear); // far away: flatter
        expect(r.line).toBeNull();
        expect(r.singular).toBeNull();
        // Twisted corners still solve, but cross the horizon: no field
        expect(r.twisted).toBeNull();
    });

    test('math: bows bend the sides, corners stay, ground and picture still map back', async ({ page }) => {
        const r = await page.evaluate((side) => {
            const bows = [[0, -0.04], [0.02, 0], [0, 0.03], [0, 0]];
            const straight = PitchField.create(side);
            const bent = PitchField.create({ ...side, bows });
            const g = [30, 20];
            return {
                none: PitchField.create({ ...side, bows: [[0, 0], [0, 0], [0, 0], [0, 0]] }).bows,
                corner: PitchField.toPicture(bent, [100, 0]),
                cornerStraight: PitchField.toPicture(straight, [100, 0]),
                topMiddle: PitchField.toPicture(bent, [50, 0]),
                topStraight: PitchField.toPicture(straight, [50, 0]),
                back: PitchField.toGround(bent, PitchField.toPicture(bent, g))
            };
        }, SIDE_VIEW);
        expect(r.none).toBeNull(); // no bows: plain homography
        expect(r.corner[0]).toBeCloseTo(r.cornerStraight[0], 9);
        expect(r.corner[1]).toBeCloseTo(r.cornerStraight[1], 9);
        expect(r.topMiddle[1] - r.topStraight[1]).toBeCloseTo(-0.04, 9);
        expect(r.back[0]).toBeCloseTo(30, 4);
        expect(r.back[1]).toBeCloseTo(20, 4);
    });

    test('settings: field type, drag corners, enter size, save, None removes it', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await menu(page, 'Court setting');
        const dialog = page.locator('#editorFieldDialog');
        const type = (t) => page.locator(`.choice-btn[data-type="${t}"]`);
        await expect(dialog).toHaveClass(/active/);

        // No field yet: None, nothing to place
        await expect(type('none')).toHaveClass(/active/);
        await expect(page.locator('#fieldSetup')).toBeHidden();

        // Soccer: its size, and the field to place
        await type('soccer').click();
        await expect(type('soccer')).toHaveClass(/active/);
        await expect(page.locator('#fieldSetup')).toBeVisible();
        await expect(page.locator('#fieldLength')).toHaveValue('105');
        await expect(page.locator('#fieldWidth')).toHaveValue('68');
        await expect(page.locator('#fieldInfo')).toContainText('View angle at the center of the field');

        // Drag corner 1 by 0.05 of the video, to the right and up (after the dialog grew in)
        await page.locator('#editorFieldDialog .dialog').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        const screen = (p) => page.evaluate((point) => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            const box = d.canvas.getBoundingClientRect();
            const [x, y] = d.zoomed(d.toCanvas(point));
            return [box.left + x * box.width / d.canvas.width, box.top + y * box.height / d.canvas.height];
        }, p);
        const from = await screen([0.15, 0.35]);
        const to = await screen([0.2, 0.3]);
        await page.mouse.move(...from);
        await page.mouse.down();
        await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
        await page.mouse.move(...to);
        await page.mouse.up();
        // Click away from all points: nothing moves
        await page.mouse.click(...await screen([0.5, 0.6]));

        // Indoor: its size and its 3 m center circle
        await type('indoor').click();
        await expect(page.locator('#fieldLength')).toHaveValue('40');
        await expect(page.locator('#fieldWidth')).toHaveValue('20');
        const dialogValue = (fn) => page.evaluate(fn);
        expect(await dialogValue(() => window.sportsDashcamApp.editorUI.fieldDialog.centerCircleRadius())).toBe(3);

        // Another size: Custom; a wrong size is not saved
        await page.locator('#fieldLength').fill('0');
        await expect(type('custom')).toHaveClass(/active/);
        await expect(page.locator('#fieldInfo')).toContainText('do not make a field');
        await page.locator('#saveEditorField').click();
        await expect(page.locator('#fieldInfo')).toContainText('Not saved');
        await expect(dialog).toHaveClass(/active/);

        // Typing a preset size picks the preset
        await page.locator('#fieldLength').fill('40');
        await expect(type('indoor')).toHaveClass(/active/);
        await page.locator('#saveEditorField').click();
        await expect(dialog).not.toHaveClass(/active/);
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_editor')).clip_ed_m.calibration);
        expect(saved.length).toBe(40);
        expect(saved.width).toBe(20);
        expect(saved.corners[0][0]).toBeCloseTo(0.2, 2);
        expect(saved.corners[0][1]).toBeCloseTo(0.3, 2);
        expect(saved.corners[1]).toEqual([0.85, 0.35]);
        expect(await page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.board.field))).toBe(true);

        // Open again: the saved field; cancel and close keep it
        await menu(page, 'Court setting');
        await expect(type('indoor')).toHaveClass(/active/);
        await expect(page.locator('#fieldLength')).toHaveValue('40');
        await page.locator('#cancelEditorField').click();
        await menu(page, 'Court setting');
        await page.locator('#closeEditorField').click();
        expect(await page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.board.field))).toBe(true);

        // Kept after reload
        await page.reload();
        await ready(page);
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.board.field);

        // None and Save: no field
        await menu(page, 'Court setting');
        await type('none').click();
        await page.locator('#saveEditorField').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.calibration)).toBeNull();
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_editor'))).toBe('{}');
    });

    test('settings: zoom, corners outside the video, bow a side, loupe while dragging', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await menu(page, 'Court setting');
        await page.locator('.choice-btn[data-type="soccer"]').click();
        const level = page.locator('#fieldZoomLevel');
        await expect(level).toHaveText('100%');
        await page.locator('#fieldZoomOut').click();
        await expect(level).toHaveText('80%');
        await page.locator('#fieldZoomIn').click();
        await page.locator('#fieldZoomIn').click();
        await expect(level).toHaveText('120%');

        await page.locator('#editorFieldDialog .dialog').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        const screen = (p) => page.evaluate((point) => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            const box = d.canvas.getBoundingClientRect();
            const [x, y] = d.zoomed(d.toCanvas(point));
            return [box.left + x * box.width / d.canvas.width, box.top + y * box.height / d.canvas.height];
        }, p);
        const dialog = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            return { corners: d.corners, bows: d.bows, middle: d.middle(0), dragging: d.dragging };
        });

        // Corner 3 below the video (zoomed in: the drag still lands right)
        await page.locator('#fieldZoomReset').click();
        const corner = await screen([0.95, 0.9]);
        const below = await screen([1.05, 1.2]);
        await page.mouse.move(...corner);
        await page.mouse.down();
        await page.mouse.move(...below);
        // The loupe shows while dragging: white rim above the point
        const rim = await page.evaluate(([x, y]) => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            const box = d.canvas.getBoundingClientRect();
            const cx = (x - box.left) * d.canvas.width / box.width;
            const cy = (y - box.top) * d.canvas.height / box.height;
            const { radius } = EditorFieldDialog.LOUPE;
            const ly = cy - 80 - radius > 0 ? cy - 80 : cy + 80;
            // Near the side the loupe stays inside the canvas
            const lx = Math.min(d.canvas.width - radius - 6, Math.max(radius + 6, cx));
            // The 3 px rim around that row (positions are not whole pixels)
            return [-2, -1, 0, 1].map(dy => Array.from(d.ctx.getImageData(Math.round(lx), Math.round(ly - radius) + dy, 1, 1).data).slice(0, 3));
        }, below);
        expect(rim).toContainEqual([255, 255, 255]);
        await page.mouse.up();
        let state = await dialog();
        expect(state.dragging).toBe(-1);
        expect(state.corners[2][0]).toBeCloseTo(1.05, 2);
        expect(state.corners[2][1]).toBeCloseTo(1.2, 2);

        // Bow the top side: drag its middle point up
        await page.locator('#fieldZoomIn').click();
        const middle = await screen(state.middle);
        const up = await screen([state.middle[0], state.middle[1] - 0.05]);
        await page.mouse.move(...middle);
        await page.mouse.down();
        await page.mouse.move(...up);
        await page.mouse.up();
        state = await dialog();
        expect(state.bows[0][1]).toBeCloseTo(-0.05, 2);

        await page.locator('#saveEditorField').click();
        const field = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.field);
        expect(field.bows[0][1]).toBeCloseTo(-0.05, 2);
    });

    test('with a field: circles are smaller far away, rectangles follow the field lines', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        const r = await page.evaluate((side) => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.setCalibration(side);
            const view = d.view();
            const rect = { x: 0, y: 0, w: 1600, h: 900 };
            const f = d.field;
            const circleAt = (g) => ({ tool: 'circle', width: 4, points: [PitchField.toPicture(f, g), PitchField.toPicture(f, [g[0] + 4, g[1]])] });
            const size = (outline) => Math.max(...outline.map(p => p[0])) - Math.min(...outline.map(p => p[0]));
            const near = size(EditorDrawing.outline(circleAt([50, 55]), rect, view));
            const far = size(EditorDrawing.outline(circleAt([50, 5]), rect, view));
            const box = { tool: 'rect', width: 4, points: [PitchField.toPicture(f, [20, 10]), PitchField.toPicture(f, [40, 50])] };
            const corners = EditorDrawing.outline(box, rect, view)
                .map(([x, y]) => PitchField.toGround(f, [x / rect.w, y / rect.h]).map(v => Math.round(v)));
            return { near, far, corners };
        }, SIDE_VIEW);
        expect(r.far).toBeLessThan(r.near * 0.8);
        expect(r.corners).toEqual([[20, 10], [40, 10], [40, 50], [20, 50]]);

        // Drawing and selecting still work with a field
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.keyboard.press('c');
        await drag(page, [0.5, 0.6], [0.55, 0.6]);
        await page.keyboard.press('s');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
        expect(await page.evaluate(() => (window.sportsDashcamApp.editorUI.board.selected || {}).tool)).toBe('circle');
        await page.mouse.click(box.x + box.width * 0.05, box.y + box.height * 0.05);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.selected)).toBeNull();
    });
});

test.describe('Editor on a touch screen', () => {
    test.use({ hasTouch: true });

    test.beforeEach(async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'Finger drags are sent with the Chromium DevTools protocol');
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
    });

    // Real touch events: fingers are lists of [x, y] steps in page pixels, all moving together
    async function touch(page, fingers) {
        const cdp = await page.context().newCDPSession(page);
        const at = (k) => fingers.map((steps, id) => ({ x: steps[Math.min(k, steps.length - 1)][0], y: steps[Math.min(k, steps.length - 1)][1], id }));
        const count = Math.max(...fingers.map(f => f.length));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
        for (let k = 1; k < count; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(k) });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
    }
    const line = (from, to, steps = 6) => Array.from({ length: steps + 1 }, (_, k) => [from[0] + (to[0] - from[0]) * k / steps, from[1] + (to[1] - from[1]) * k / steps]);
    const shapes = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.board.shapes);

    test('a finger draws an arrow, picks it a bit beside the line, and drags its head', async ({ page }) => {
        const box = await page.locator('#editorCanvas').boundingBox();
        const p = (x, y) => [box.x + box.width * x, box.y + box.height * y];
        await page.keyboard.press('a');
        await touch(page, [line(p(0.3, 0.5), p(0.6, 0.5))]);
        let [arrow] = await shapes(page);
        expect(arrow.tool).toBe('arrow');

        // 15 px beside the line: too far for a mouse, near enough for a finger
        await page.keyboard.press('s');
        const [mx, my] = p(0.45, 0.5);
        await touch(page, [[[mx, my + 15]]]);
        expect(await page.evaluate(() => (window.sportsDashcamApp.editorUI.board.selected || {}).tool)).toBe('arrow');

        // The buttons do not cover the head
        const r = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.pictureRect());
        const head = [box.x + r.x + arrow.points[1][0] * r.w, box.y + r.y + arrow.points[1][1] * r.h];
        const controls = await page.locator('#editorSizeControls').boundingBox();
        const covered = head[0] > controls.x - 12 && head[0] < controls.x + controls.width + 12
            && head[1] > controls.y - 12 && head[1] < controls.y + controls.height + 12;
        expect(covered).toBe(false);

        // Drag the head, starting 15 px away from it: only the head moves
        await touch(page, [line([head[0] - 15, head[1] + 10], [head[0] + 20, head[1] + 80])]);
        const [moved] = await shapes(page);
        expect(moved.points[0]).toEqual(arrow.points[0]);
        expect(moved.points[1][1]).toBeGreaterThan(arrow.points[1][1] + 0.05);
    });

    test('a second finger while drawing is ignored', async ({ page }) => {
        const box = await page.locator('#editorCanvas').boundingBox();
        const p = (x, y) => [box.x + box.width * x, box.y + box.height * y];
        await page.keyboard.press('l');
        await touch(page, [line(p(0.2, 0.3), p(0.5, 0.3)), line(p(0.8, 0.8), p(0.7, 0.9))]);
        const all = await shapes(page);
        expect(all.length).toBe(1);
        const r = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.pictureRect());
        // The line follows the first finger only
        expect(box.y + r.y + all[0].points[1][1] * r.h).toBeCloseTo(p(0.5, 0.3)[1], -1);
    });
});

test.describe('Editor: tag markers on a full video', () => {
    test('each tag of the full video has a marker; a tap jumps to the tag start', async ({ page }) => {
        await page.goto('/');
        await ready(page);
        const info = await page.evaluate(async () => {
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
            // A 10 s full video; tags at 4 s (live, 2 s before) and at 8 s (scene, 3 s before)
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_x', 'cam1', list,
                { type: 'mjpeg-full-video', frameCount: 100, duration: 10, startTime: start, endTime: start + 10000 });
            const live = app.tagManager.addTag('cam1', 'Cam', { filename: 'a', clipId: 'c1', label: 'B', preTagDuration: 2 });
            live.tagTimestamp = start + 4000;
            const scene = app.tagManager.addTag('cam1', 'Cam', { filename: 'b', clipId: 'c2', label: 'C', preTagDuration: 3 });
            delete scene.tagTimestamp;
            scene.timestamp = new Date(start + 5000).toISOString();
            // Other camera and outside the video: no marker
            app.tagManager.addTag('cam2', 'Cam2', { filename: 'c', clipId: 'c3', label: 'A' }).tagTimestamp = start + 4000;
            app.tagManager.addTag('cam1', 'Cam', { filename: 'd', clipId: 'c4', label: 'A' }).tagTimestamp = start + 20000;
            await app.editorUI.open({ clipId: 'fullvideo_cam1_x', filename: 'Full', cameraName: 'Cam', timestamp: start });
            return { live: live.id, scene: scene.id };
        });
        const markers = page.locator('#editorMarkers .editor-tag-marker');
        await expect(markers).toHaveCount(2);
        await expect(markers.first()).toHaveCSS('border-radius', '50%');
        await expect(page.locator(`#editorMarkers [data-tag-id="${info.live}"]`)).toHaveText('B');
        await expect(page.locator(`#editorMarkers [data-tag-id="${info.live}"]`)).toHaveAttribute('style', /left: 40%/);
        await expect(page.locator(`#editorMarkers [data-tag-id="${info.scene}"]`)).toHaveText('C');
        await expect(page.locator(`#editorMarkers [data-tag-id="${info.scene}"]`)).toHaveAttribute('style', /left: 80%/);

        await page.locator(`#editorMarkers [data-tag-id="${info.live}"]`).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(2, 0);
        await page.locator(`#editorMarkers [data-tag-id="${info.scene}"]`).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(5, 0);

        // Studio: the List shows them too, in "All"; a tap jumps to the tag start
        await page.evaluate(() => window.sportsDashcamApp.switchTab('studio'));
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        const rows = page.locator('#analysisListRows .analysis-tag-item');
        await expect(rows).toHaveText([/0:04.*Tag B/, /0:08.*Tag C/]);
        await rows.first().click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(2, 0);
        // The same in its menu
        await rows.last().locator('xpath=..').locator('.analysis-list-menu').click();
        await page.locator('.context-menu-item', { hasText: 'Go to its start' }).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(5, 0);
    });

    test('a tag clip has no tag markers', async ({ page }) => {
        await page.goto('/');
        await ready(page);
        await addMjpegTag(page);
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            await app.editorUI.open(app.tagManager.getAllTags()[0]);
        });
        await expect(page.locator('#editorMarkers .editor-tag-marker')).toHaveCount(0);
    });
});
