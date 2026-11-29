const { test, expect } = require('./test-config');

// Editor tab: open a video, play and step, draw, freeze moments, export.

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

// WebM tag of about 1.5 s with sound.
async function addWebmTag(page) {
    return page.evaluate(async () => {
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
        dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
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
    });
}

const openInEditor = (page, clipId) => page.evaluate((id) => {
    const app = window.sportsDashcamApp;
    const tag = app.tagManager.getAllTags().find(t => t.clipId === id);
    return app.editorUI.open(tag);
}, clipId);

const editorTime = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time);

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

    test('Editor tab is empty at first, "Open in Editor" opens a video', async ({ page }) => {
        await page.locator('#editorTab').click();
        await expect(page.locator('#editorEmpty')).toBeVisible();
        await expect(page.locator('#editorMain')).toBeHidden();

        await addWebmTag(page);
        await page.locator('#tagsTab').click();
        await page.locator('#tagsList .tag-item').first().click({ position: { x: 300, y: 20 } });
        await page.locator('#openInEditor').click();
        await expect(page.locator('#videoPlayerDialog')).not.toHaveClass(/active/);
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
        await page.locator('#editorSpeed').selectOption('0.25');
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

        await page.locator('#editorSpeed').selectOption('2');
        await page.locator('#editorPlay').click();
        await page.locator('#editorSpeed').selectOption('1.5'); // while playing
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

    test('drawing tools: circle on the pitch, arrow, line, pen, undo, clear', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.locator('#editorForward').click(); // frame 2, at 0.1 s

        // Select is the default tool; picking a drawing tool pauses
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.tool)).toBe('select');
        await expect(page.locator('[data-tool="select"]')).toHaveClass(/active/);
        await page.locator('#editorPlay').click();
        await page.locator('[data-tool="circle"]').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false);
        await expect(page.locator('#editorCanvas')).not.toHaveClass(/selecting/);
        await page.locator('#editorSeek').fill('0.1');

        // A click without moving draws nothing
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.click(box.x + 100, box.y + 100);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings.length)).toBe(0);

        // Circle: also adds a freeze moment with the default time
        await drag(page, [0.5, 0.5], [0.6, 0.5]);
        const state = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            return { tools: d.drawings.map(x => x.tool), freezes: d.freezes.map(f => [Math.round(f.time * 10) / 10, f.duration]) };
        });
        expect(state).toEqual({ tools: ['circle'], freezes: [[0.1, null]] }); // null: default time
        await expect(page.locator('.editor-freeze-value')).toHaveText('Default');
        await expect(page.locator('.editor-freeze')).toHaveCount(1);
        await expect(page.locator('.editor-freeze-drawings')).toHaveText('1 drawing');
        await expect(page.locator('.editor-marker')).toHaveCount(1);

        // Other tools and a color, on the same moment
        await page.locator('.editor-color').nth(1).click();
        await expect(page.locator('.editor-color').nth(1)).toHaveClass(/active/);
        for (const tool of ['arrow', 'line', 'pen']) {
            await page.locator(`[data-tool="${tool}"]`).click();
            await drag(page, [0.2, 0.2], [0.4, 0.3]);
        }
        await expect(page.locator('.editor-freeze-drawings')).toHaveText('4 drawings');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings[1].color)).toBe('#F44336');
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
        await page.locator('#editorSeek').fill('1');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.visible().length)).toBe(0);
        await page.locator('#editorSeek').fill('0.1');

        // Undo / redo: buttons and keys
        const count = () => page.locator('.editor-freeze-drawings');
        await page.locator('#editorUndo').click();
        await expect(count()).toHaveText('3 drawings');
        await page.keyboard.press('Control+z');
        await expect(count()).toHaveText('2 drawings');
        await page.keyboard.press('Control+y');
        await expect(count()).toHaveText('3 drawings');
        await page.locator('#editorRedo').click();
        await expect(count()).toHaveText('4 drawings');
        await page.locator('#editorRedo').click(); // nothing left to redo
        await expect(count()).toHaveText('4 drawings');

        // Clear is one step too
        await page.locator('#editorClear').click();
        await expect(count()).toHaveText('0 drawings');
        await page.locator('#editorClear').click(); // nothing to clear
        await page.keyboard.press('Control+z');
        await expect(count()).toHaveText('4 drawings');
        await page.keyboard.press('Control+Shift+Z');
        await expect(count()).toHaveText('0 drawings');

        // Keys do nothing in a text field, or on another tab
        await page.locator('#editorSpeed').focus();
        await page.keyboard.press('Control+z');
        await page.locator('#editorSeek').focus();
        await page.locator('#tagsTab').click();
        await page.keyboard.press('Control+z');
        await page.keyboard.press('z'); // without Ctrl
        await page.locator('#editorTab').click();
        await expect(count()).toHaveText('0 drawings');

        // Undo all: the first undo step of the circle also removes its freeze
        for (let i = 0; i < 10; i++) await page.locator('#editorUndo').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.freezes.length)).toBe(0);
        await page.locator('#editorRedo').click();
        expect(await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            return [d.freezes.length, d.drawings.length];
        })).toEqual([1, 1]);

        // Kept after reload
        await page.locator('[data-tool="line"]').click();
        await drag(page, [0.1, 0.1], [0.3, 0.1]);
        await page.reload();
        await ready(page);
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.drawing.drawings.length === 2);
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

    test('freeze moments: add, change time in 0.5 s steps, remove, jump', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.locator('#editorSeek').fill('0.5');
        await page.locator('#editorFreeze').click();
        await page.locator('#editorFreeze').click(); // same moment: no second one
        await page.locator('#editorSeek').fill('1.5');
        await page.locator('#editorFreeze').click();
        await expect(page.locator('.editor-freeze')).toHaveCount(2);
        await expect(page.locator('.editor-freeze-time')).toHaveText(['0:00.50', '0:01.50']);

        // Freeze Duration: − Default +  (default 2 s, 0.5 s steps, at least 0.5 s)
        const first = page.locator('.editor-freeze').first();
        const value = first.locator('.editor-freeze-value');
        await expect(first.locator('.editor-freeze-duration')).toContainText('Freeze Duration:');
        await expect(value).toHaveText('Default');
        await first.locator('[data-step="-0.5"]').click();
        await expect(value).toHaveText('1.5s');
        await first.locator('[data-step="0.5"]').click();
        await expect(value).toHaveText('2.0s');
        for (let i = 0; i < 5; i++) await first.locator('[data-step="-0.5"]').click();
        await expect(value).toHaveText('0.5s');
        await page.locator('.editor-freeze').nth(1).locator('[data-step="0.5"]').click();
        await expect(page.locator('.editor-freeze-value').nth(1)).toHaveText('2.5s');
        // A freeze with "Default" follows the default time
        await page.keyboard.press('Control+z');
        await page.evaluate(() => { window.sportsDashcamApp.settings.editorFreezeSeconds = 3; });
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.effectiveFreezes().map(f => f.duration))).toEqual([0.5, 3]);

        // Jump by list and by timeline marker
        await page.locator('.editor-freeze-time').first().click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(0.5, 1);
        await page.locator('.editor-marker').nth(1).click();
        await expect.poll(() => editorTime(page)).toBeCloseTo(1.5, 1);

        // Remove one (and its drawings)
        await page.locator('[data-tool="line"]').click();
        await drag(page, [0.1, 0.1], [0.3, 0.1]);
        await page.locator('.editor-freeze-remove').nth(1).click();
        const left = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            return { freezes: d.freezes.length, drawings: d.drawings.length };
        });
        expect(left).toEqual({ freezes: 1, drawings: 0 });

        // Last one removed: nothing saved for this video
        await page.locator('.editor-freeze-remove').click();
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_editor')))).toEqual({});
    });

    test('playback stops at a freeze moment for its time', async ({ page }) => {
        await addMjpegTag(page, { frames: 20, duration: 2 });
        await openInEditor(page, 'clip_ed_m');
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            d.setFreezeDuration(d.addFreeze(0.5), 1);
        });
        await page.locator('#editorSeek').fill('0');
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorFreezeBadge')).toBeVisible({ timeout: 3000 });
        expect(await editorTime(page)).toBeCloseTo(0.5, 1);
        await expect(page.locator('#editorPlay .material-icons')).toHaveText('pause'); // still "running"
        await expect(page.locator('#editorFreezeBadge')).toBeHidden({ timeout: 3000 });
        await expect.poll(() => editorTime(page)).toBeGreaterThan(0.6);

        // Pause during a freeze ends it
        await page.locator('#editorSeek').fill('0');
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorFreezeBadge')).toBeVisible({ timeout: 3000 });
        await page.locator('#editorPlay').click();
        await expect(page.locator('#editorFreezeBadge')).toBeHidden();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false);
    });

    test('export makes a video with the freeze time added', async ({ page }) => {
        await addMjpegTag(page, { frames: 10, duration: 1 });
        await openInEditor(page, 'clip_ed_m');
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            d.setFreezeDuration(d.addFreeze(0.5), 1);
        });
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 20000 }),
            page.locator('#editorExport').click()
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
        const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 20000 }),
            page.locator('#editorExport').click()
        ]);
        const bytes = require('fs').readFileSync(await download.path());
        const info = await page.evaluate(async (data) => {
            const blob = new Blob([new Uint8Array(data)], { type: 'video/webm' });
            const file = WebmJoin.parse(new Uint8Array(data));
            return { seconds: await Utils.videoDuration(blob), clusters: file.clusters.length };
        }, Array.from(bytes));
        expect(info.seconds).toBeGreaterThan(1);
        expect(info.clusters).toBeGreaterThan(0);

        // Cancel: no download
        let downloads = 0;
        page.on('download', () => downloads++);
        await page.locator('#editorExport').click();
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

    const tool = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.tool);
    const drawings = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings.map(d => d.tool));

    test('keys pick tools; F sets a freeze; Esc drops the tool', async ({ page }) => {
        await page.locator('#editorPlay').focus(); // Space must not press this button
        for (const [key, name] of [[' ', 'select'], ['d', 'pen'], ['t', 'text'], ['a', 'arrow'], ['l', 'line'], ['r', 'rect'], ['C', 'circle']]) {
            await page.keyboard.press(key === ' ' ? 'Space' : key);
            expect(await tool(page)).toBe(name);
        }
        await page.keyboard.press('r');
        await page.keyboard.press('r'); // key again: tool stays
        expect(await tool(page)).toBe('rect');
        await expect(page.locator('[data-tool="rect"]')).toHaveClass(/active/);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active)).toBe(false);

        await page.keyboard.press('f');
        await expect(page.locator('.editor-freeze')).toHaveCount(1);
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
        expect(await drawings(page)).toEqual(['rect', 'text']);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings[1].text)).toBe('Press now');

        // Escape and empty text add nothing
        await page.mouse.click(box.x + 50, box.y + 50);
        await input.fill('nope');
        await input.press('Escape');
        await page.mouse.click(box.x + 50, box.y + 50);
        await input.press('Enter');
        expect(await drawings(page)).toEqual(['rect', 'text']);

        // Select the text and move it
        await page.keyboard.press('Space');
        const before = await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings[1].points[0]);
        const r = await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.pictureRect());
        const at = (p) => [box.x + r.x + p[0] * r.w + 10, box.y + r.y + p[1] * r.h + 8];
        const [tx, ty] = at(before);
        await page.mouse.move(tx, ty);
        await page.mouse.down();
        await page.mouse.move(tx + 40, ty + 20);
        await page.mouse.up();
        const after = await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings[1].points[0]);
        expect(after[0]).toBeGreaterThan(before[0]);
        expect(after[1]).toBeGreaterThan(before[1]);

        // Moving is one undo step
        await page.keyboard.press('Control+z');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.drawings[1].points[0])).toEqual(before);
        await page.keyboard.press('Control+y');

        // Click on the selected drawing without moving: no undo step
        const steps = () => page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.undoStack.length);
        const stepsBefore = await steps();
        const [mx, my] = at(after);
        await page.mouse.click(mx, my);
        expect(await steps()).toBe(stepsBefore);

        // Delete the selected one; click on empty space selects nothing
        await page.keyboard.press('Delete');
        expect(await drawings(page)).toEqual(['rect']);
        await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.selected)).toBe(null);

        // The rectangle can be selected by its area, then Backspace
        await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.35);
        await page.keyboard.press('Backspace');
        expect(await drawings(page)).toEqual([]);
    });

    test('moving and resizing a rectangle keeps its real shape', async ({ page }) => {
        await page.keyboard.press('r');
        await drag(page, [0.2, 0.4], [0.35, 0.7]);
        const groundSize = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            const [a, b] = d.drawings[0].points.map(p => PitchField.toGround(d.view().field, p));
            return [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
        });
        const before = await groundSize();
        await page.keyboard.press('Space');
        const box = await page.locator('#editorCanvas').boundingBox();
        await page.mouse.move(box.x + box.width * 0.27, box.y + box.height * 0.55);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.45);
        await page.mouse.up();
        const moved = await groundSize();
        expect(moved[0]).toBeCloseTo(before[0], 5);
        expect(moved[1]).toBeCloseTo(before[1], 5);
        await page.locator('#editorSizeControls [data-scale="1.25"]').click();
        const bigger = await groundSize();
        expect(bigger[0]).toBeCloseTo(before[0] * 1.25, 5);
        expect(bigger[1]).toBeCloseTo(before[1] * 1.25, 5);
    });

    test('select finds lines, pens and circles', async ({ page }) => {
        await page.keyboard.press('l');
        await drag(page, [0.1, 0.8], [0.3, 0.8]);
        await page.keyboard.press('d');
        await drag(page, [0.5, 0.8], [0.7, 0.85]);
        await page.keyboard.press('c');
        await drag(page, [0.5, 0.3], [0.6, 0.3]);
        await page.keyboard.press('Space');
        const box = await page.locator('#editorCanvas').boundingBox();
        const picked = async (x, y) => {
            await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
            return page.evaluate(() => (window.sportsDashcamApp.editorUI.drawing.selected || {}).tool || null);
        };
        expect(await picked(0.2, 0.8)).toBe('line');
        expect(await picked(0.6, 0.825)).toBe('pen');
        expect(await picked(0.5, 0.3)).toBe('circle');
        expect(await picked(0.2, 0.5)).toBe(null);
        // Other tool: selection gone
        await picked(0.5, 0.3);
        await page.keyboard.press('a');
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.selected)).toBe(null);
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
        await page.keyboard.press('Space');
        await expect(controls).toBeHidden();

        const get = (i) => page.evaluate((n) => window.sportsDashcamApp.editorUI.drawing.drawings[n], i);

        // Line: around its middle
        const original = (await get(0)).points;
        const mid = (p) => (p[0][0] + p[1][0]) / 2;
        const length = (p) => p[1][0] - p[0][0];
        await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
        await expect(controls).toBeVisible();
        await controls.locator('[data-scale="1.25"]').click();
        let line = await get(0);
        expect(length(line.points)).toBeCloseTo(length(original) * 1.25, 5);
        expect(mid(line.points)).toBeCloseTo(mid(original), 5);
        await controls.locator('[data-scale="0.8"]').click();
        line = await get(0);
        expect(line.points[0][0]).toBeCloseTo(original[0][0], 5); // − after + : the old size

        // Circle: center stays, radius on the ground grows
        const groundRadius = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            const [c, e] = d.drawings[1].points.map(p => PitchField.toGround(d.view().field, p));
            return Math.hypot(e[0] - c[0], e[1] - c[1]);
        });
        const before = (await get(1)).points;
        const radiusBefore = await groundRadius();
        await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.3);
        await controls.locator('[data-scale="1.25"]').click();
        const circle = (await get(1)).points;
        expect(circle[0][0]).toBeCloseTo(before[0][0], 9);
        expect(circle[0][1]).toBeCloseTo(before[0][1], 9);
        expect(await groundRadius()).toBeCloseTo(radiusBefore * 1.25, 9);

        // Text: font size
        const widthBefore = (await get(2)).width;
        await page.mouse.click(box.x + box.width * 0.2 + 8, box.y + box.height * 0.8 + 8);
        await controls.locator('[data-scale="1.25"]').click();
        expect((await get(2)).width).toBeCloseTo(widthBefore * 1.25);

        // One undo step per click; nothing selected: hidden
        await page.keyboard.press('Control+z');
        expect((await get(2)).width).toBeCloseTo(widthBefore);
        await expect(controls).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.resizeSelected(2)); // no selection: nothing
    });

    test('Export frame saves the frame with its drawings as PNG', async ({ page }) => {
        await page.locator('#editorSeek').fill('0.5');
        await page.keyboard.press('r');
        await drag(page, [0.3, 0.3], [0.6, 0.7]);
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#editorExportFrame').click()]);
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

    test('the Editor tab scrolls', async ({ page }) => {
        await page.setViewportSize({ width: 800, height: 500 });
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.drawing;
            for (let i = 1; i <= 15; i++) d.addFreeze(i * 0.1);
        });
        const scrolled = await page.evaluate(() => {
            const editor = document.querySelector('#editorTabContent .editor');
            editor.scrollTop = 10000;
            return { canScroll: editor.scrollHeight > editor.clientHeight, top: editor.scrollTop };
        });
        expect(scrolled.canScroll).toBe(true);
        expect(scrolled.top).toBeGreaterThan(0);
        await expect(page.locator('.editor-freeze').last()).toBeInViewport();
    });
});

test.describe('Editor settings', () => {
    test('view angle preview, default freeze time in 0.5 s steps', async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await ready(page);
        await page.locator('#settingsBtn').click();
        await page.locator('#editorSettingsTab').click();
        await expect(page.locator('#editorSettingsContent')).toBeVisible();
        await expect(page.locator('#editorViewAngleValue')).toHaveText('17°');
        await expect(page.locator('#editorViewAngle')).toHaveAttribute('min', '5');
        await expect(page.locator('#editorFreezeSeconds')).toHaveValue('2');

        await page.locator('#editorViewAngle').fill('60');
        await expect(page.locator('#editorViewAngleValue')).toHaveText('60°');
        await page.locator('#editorFreezeSeconds').fill('1.4');
        await page.locator('#editorLineWidth').fill('6');
        await page.locator('#saveSettings').click();
        const s = await page.evaluate(() => window.sportsDashcamApp.settings);
        expect([s.editorViewAngle, s.editorFreezeSeconds, s.editorLineWidth]).toEqual([60, 1.5, 6]);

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

    test('settings button: drag corners, enter size, save, remove', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        await page.locator('#editorSettingsBtn').click();
        const dialog = page.locator('#editorFieldDialog');
        await expect(dialog).toHaveClass(/active/);
        await expect(page.locator('#fieldLength')).toHaveValue('105');
        await expect(page.locator('#fieldWidth')).toHaveValue('68');
        await expect(page.locator('#fieldInfo')).toContainText('View angle at the center of the field');

        // Drag corner 1 (default at 0.15, 0.35)
        const box = await page.locator('#editorFieldCanvas').boundingBox();
        await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.35);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.4);
        await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
        await page.mouse.up();
        // Click away from all corners: nothing moves
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);

        // A wrong size is not saved
        await page.locator('#fieldLength').fill('0');
        await expect(page.locator('#fieldInfo')).toContainText('do not make a field');
        await page.locator('#saveEditorField').click();
        await expect(page.locator('#fieldInfo')).toContainText('Not saved');
        await expect(dialog).toHaveClass(/active/);

        await page.locator('#fieldLength').fill('40');
        await page.locator('#fieldWidth').fill('20');
        await page.locator('#saveEditorField').click();
        await expect(dialog).not.toHaveClass(/active/);
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_editor')).clip_ed_m.calibration);
        expect(saved.length).toBe(40);
        expect(saved.width).toBe(20);
        expect(saved.corners[0][0]).toBeCloseTo(0.2, 1);
        expect(saved.corners[0][1]).toBeCloseTo(0.3, 1);
        expect(saved.corners[1]).toEqual([0.85, 0.35]);
        expect(await page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.drawing.field))).toBe(true);

        // Open again: the saved field; cancel and close keep it
        await page.locator('#editorSettingsBtn').click();
        await expect(page.locator('#fieldLength')).toHaveValue('40');
        await page.locator('#cancelEditorField').click();
        await page.locator('#editorSettingsBtn').click();
        await page.locator('#closeEditorField').click();
        expect(await page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.drawing.field))).toBe(true);

        // Kept after reload
        await page.reload();
        await ready(page);
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.drawing.field);

        // Remove
        await page.locator('#editorSettingsBtn').click();
        await page.locator('#removeEditorField').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.calibration)).toBeNull();
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_editor'))).toBe('{}');
    });

    test('with a field: circles are smaller far away, rectangles follow the field lines', async ({ page }) => {
        await addMjpegTag(page);
        await openInEditor(page, 'clip_ed_m');
        const r = await page.evaluate((side) => {
            const d = window.sportsDashcamApp.editorUI.drawing;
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
        await page.keyboard.press('Space');
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
        expect(await page.evaluate(() => (window.sportsDashcamApp.editorUI.drawing.selected || {}).tool)).toBe('circle');
        await page.mouse.click(box.x + box.width * 0.05, box.y + box.height * 0.05);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.drawing.selected)).toBeNull();
    });
});
