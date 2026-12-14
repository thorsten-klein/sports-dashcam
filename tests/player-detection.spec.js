const { test, expect } = require('./test-config');

// Studio, tab Draw: Player Detection, the polygon tool, and the time a drawing stays.
// The real model is not loaded: a fake worker finds the colored figures of a test video.

const COLORS = [[230, 30, 30], [30, 30, 230], [240, 240, 240]];

// Where the figures stand at `time` (feet, in a picture of 640 × 360)
const place = (i, time) => [[100 + 45 * time, 150], [450 - 55 * time, 170], [300 + 15 * time, 280]][i];

/** Put the fake worker in the place of js/player-worker.js. window.fakeWorker changes how it answers. */
async function fakeWorker(page) {
    await page.addInitScript((colors) => {
        const RealWorker = window.Worker;
        window.fakeWorker = { mode: 'ok', made: 0, asked: 0, delay: 10 };
        class Fake {
            constructor() { window.fakeWorker.made++; }
            terminate() {}
            async postMessage({ id, picture }) {
                const fake = window.fakeWorker;
                fake.asked++;
                if (fake.mode === 'silent') return;
                if (fake.mode === 'crash') return this.onerror({ message: fake.message });
                if (fake.mode === 'error') return this.onmessage({ data: { id, error: 'No network' } });
                if (!picture) return this.onmessage({ data: { id, boxes: [] } });
                const { width, height } = picture;
                const c = new OffscreenCanvas(width, height);
                const x = c.getContext('2d');
                x.drawImage(picture, 0, 0);
                const { data } = x.getImageData(0, 0, width, height);
                const boxes = [];
                for (const color of colors) {
                    const b = [Infinity, Infinity, -1, -1];
                    for (let i = 0; i < data.length; i += 4) {
                        if (Math.abs(data[i] - color[0]) + Math.abs(data[i + 1] - color[1]) + Math.abs(data[i + 2] - color[2]) > 60) continue;
                        const px = (i / 4) % width;
                        const py = Math.floor(i / 4 / width);
                        b[0] = Math.min(b[0], px);
                        b[1] = Math.min(b[1], py);
                        b[2] = Math.max(b[2], px + 1);
                        b[3] = Math.max(b[3], py + 1);
                    }
                    if (b[2] > 0) boxes.push({ x: b[0] / width, y: b[1] / height, w: (b[2] - b[0]) / width, h: (b[3] - b[1]) / height, score: 0.8, name: 'person', color });
                }
                setTimeout(() => this.onmessage({ data: { id, boxes } }), fake.delay);
            }
        }
        window.Worker = function (url) {
            return String(url).includes('player-worker') ? new Fake() : new RealWorker(url);
        };
    }, COLORS);
}

/** Open a video of 3 s with the figures, in the Studio, tab Draw. */
async function openVideo(page, { webm = false } = {}) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async ({ colors, webm }) => {
        const app = window.sportsDashcamApp;
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        const x = c.getContext('2d');
        const draw = (t) => {
            x.fillStyle = '#2a8a3a';
            x.fillRect(0, 0, 640, 360);
            [[100 + 45 * t, 150], [450 - 55 * t, 170], [300 + 15 * t, 280]].forEach(([px, py], i) => {
                x.fillStyle = `rgb(${colors[i].join()})`;
                x.fillRect(px - 10, py - 50, 20, 50);
            });
        };
        let data = [];
        if (webm) {
            draw(0);
            const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
            rec.ondataavailable = e => data.push(e.data);
            rec.start();
            const start = performance.now();
            const timer = setInterval(() => draw((performance.now() - start) / 1000), 33);
            await new Promise(r => setTimeout(r, 1500));
            await new Promise(r => { rec.onstop = r; rec.stop(); });
            clearInterval(timer);
            data = await WebmJoin.join([new Blob(data, { type: 'video/webm' })], 'video/webm');
        } else {
            for (let f = 0; f < 45; f++) {
                draw(f / 15);
                data.push(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95)));
            }
        }
        await app.cacheManager.storeClip('pd', 'cam1', data, webm ? { type: 'video' } : { type: 'mjpeg-sequence', frameCount: 45, duration: 3 });
        await app.editorUI.open({ clipId: 'pd', filename: 'Match', cameraName: 'Cam', timestamp: Date.now() }, { tab: 'studio' });
    }, { colors: COLORS, webm });
    await page.locator('#analysisOpeners [data-panel-tab="draw"]').click();
    await page.waitForFunction(() => {
        const m = window.sportsDashcamApp.editorUI.media();
        return (m.videoWidth || m.naturalWidth) === 640;
    });
}

const info = (page) => page.locator('#playerDetectionInfo');
const shapes = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.sportsDashcamApp.editorUI.board.shapes)));

/** Screen place of a point of the picture (640 × 360). */
const onScreen = (page, point) => page.evaluate(([x, y]) => {
    const d = window.sportsDashcamApp.editorUI.board;
    const r = d.pictureRect();
    const b = d.canvas.getBoundingClientRect();
    return [b.left + r.x + (x / 640) * r.w, b.top + r.y + (y / 360) * r.h];
}, point);
const click = async (page, point) => page.mouse.click(...await onScreen(page, point));
async function drag(page, from, to) {
    await page.mouse.move(...await onScreen(page, from));
    await page.mouse.down();
    await page.mouse.move(...await onScreen(page, to), { steps: 4 });
    await page.mouse.up();
}
const polygonTool = (page) => page.locator('[data-tool="polygon"]').click();
const playerTool = (page, name) => page.locator(`#followTools [data-tool="follow-${name}"]`).click();
const setTime = async (page, id, seconds) => {
    await page.locator(id).fill(String(seconds));
    await page.locator(id).press('Enter');
};
const setStay = (page, seconds) => setTime(page, '#editorStay', seconds);
/** The Freeze toggle in the Info of the first drawing. Off: its shapes follow the players. */
const setFreeze = (page, on) => page.evaluate((on) => {
    const { board } = window.sportsDashcamApp.editorUI;
    board.setFreeze(board.drawings[0], on);
}, on);
/** The duration in the Info of the first drawing. */
const setDuration = (page, seconds) => page.evaluate((s) => {
    const { board } = window.sportsDashcamApp.editorUI;
    board.setDrawingDuration(board.drawings[0], s);
}, seconds);
const selectTool = (page) => page.locator('[data-tool="select"]').click();
async function detect(page) {
    await page.locator('#playerDetection').check();
    await expect(info(page)).toHaveText('3 players found');
}
const followed = (page, seconds) => page.waitForFunction((s) => {
    const { board, detection } = window.sportsDashcamApp.editorUI;
    return !detection.following && board.shapes.length > 0 && board.shapes.every(d => board.stayOf(d) === s && d.tracked >= s);
}, seconds);
/** The largest distance (px of the picture) of the corners from the figures. */
async function offBy(page, d, time) {
    const points = await page.evaluate(([d, time]) => EditorDrawing.placed(d, time).points, [d, time]);
    return Math.max(...points.map(([x, y], i) => Math.hypot(x * 640 - place(i, time)[0], y * 360 - place(i, time)[1])));
}

test.describe('Player detection and polygons', () => {
    test.beforeEach(async ({ page }) => {
        await fakeWorker(page);
    });

    test('a polygon on players moves with them for the duration of its drawing', async ({ page }) => {
        await openVideo(page);
        await detect(page);
        await playerTool(page, 'polygon');
        await expect(page.locator('#followHint')).toContainText('Click the players.');
        for (const i of [0, 1, 2]) await click(page, [place(i, 0)[0], place(i, 0)[1] - 25]);
        await click(page, place(0, 0)); // the first corner: done
        // The tool stays active, like the others
        await expect(page.locator('[data-tool="follow-polygon"]')).toHaveClass(/active/);
        await selectTool(page);
        await expect(page.locator('#followHint')).toHaveText('');
        await click(page, [(place(0, 0)[0] + place(1, 0)[0]) / 2, (place(0, 0)[1] + place(1, 0)[1]) / 2]); // selected
        // With a freeze it ends with the freeze: nobody is followed
        expect(await page.evaluate(() => {
            const { board, detection } = window.sportsDashcamApp.editorUI;
            return [detection.following, board.shapes[0].tracked ?? null, board.shown(0).length, board.shown(0.5).length];
        })).toEqual([false, null, 1, 0]);
        await setFreeze(page, false);
        await followed(page, 2); // the default time
        const [d] = await shapes(page);
        expect(d.players).toEqual([true, true, true]);
        for (const t of [0.5, 1, 1.8]) expect(await offBy(page, d, t)).toBeLessThan(5);

        // The time field above is not for it. The duration of the drawing is
        await expect(page.locator('#editorStayText')).toHaveText('New shapes stay');
        await setStay(page, 1);
        await followed(page, 2);
        expect((await shapes(page))[0].stay).toBeUndefined();
        await setDuration(page, 2.5); // longer: followed further
        await followed(page, 2.5);
        await setDuration(page, 1.5);
        await followed(page, 1.5);
        expect(await page.evaluate(() => [1, 1.4, 2].map(t => window.sportsDashcamApp.editorUI.board.shown(t).length))).toEqual([1, 1, 0]);

        // Tied: the size buttons are gone, and it cannot be moved as a whole
        await expect(page.locator('#editorSizeControls [data-step="1"]')).toBeHidden();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.resizeSelected(2));
        await drag(page, [290, 200], [320, 230]);
        expect((await shapes(page))[0].points).toEqual(d.points);

        // A bit later it can be selected, but not changed there
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(1));
        const feet = place(0, 1);
        await drag(page, [feet[0] + 4, feet[1] + 2], [feet[0] + 40, feet[1] + 40]);
        expect((await shapes(page))[0].points).toEqual(d.points);


        // It is kept
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp?.editorUI.board?.shapes.length === 1);
        expect((await shapes(page))[0].tracked).toBeGreaterThanOrEqual(1.5);
    });

    /** A polygon on all players, freeze off. The detection needs `delay` ms for a picture, like a slow device. */
    async function slowPolygon(page, delay) {
        await openVideo(page);
        await detect(page);
        await playerTool(page, 'polygon');
        for (const i of [0, 1, 2]) await click(page, [place(i, 0)[0], place(i, 0)[1] - 25]);
        await page.keyboard.press('Enter');
        await selectTool(page);
        await page.evaluate((ms) => { window.fakeWorker.delay = ms; }, delay);
        await setFreeze(page, false);
    }
    const playing = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.active);

    test('play right after Freeze is off: the polygon moves on the first play', async ({ page }) => {
        await slowPolygon(page, 150);
        await page.locator('#editorPlay').click();
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.time > 0.8);
        const { d, time } = await page.evaluate(() => {
            const { board, player } = window.sportsDashcamApp.editorUI;
            return { d: JSON.parse(JSON.stringify(board.shapes[0])), time: player.time };
        });
        expect(await offBy(page, d, time)).toBeLessThan(5);
    });

    test('play waits for the players; play again starts at once, a jump stops the waiting', async ({ page }) => {
        await slowPolygon(page, 250);
        const waiting = () => page.evaluate(() => Boolean(window.sportsDashcamApp.editorUI.runner.waiting));
        const play = page.locator('#editorPlay');
        await play.click();
        await expect(page.locator('.toast').last()).toContainText('Following the players');
        expect([await waiting(), await playing(page)]).toEqual([true, false]);
        // A jump: it does not start later by itself
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(0));
        expect(await waiting()).toBe(false);
        await followed(page, 2);
        expect(await playing(page)).toBe(false);
        // Longer: followed again. The second click does not wait
        await setDuration(page, 2.5);
        await play.click();
        expect([await waiting(), await playing(page)]).toEqual([true, false]);
        await play.click();
        expect([await waiting(), await playing(page)]).toEqual([false, true]);
    });

    test('Freeze off while the video stands in it: it plays on when the players are followed', async ({ page }) => {
        await slowPolygon(page, 50);
        await setFreeze(page, true);
        await page.evaluate(() => {
            const { editorUI } = window.sportsDashcamApp;
            editorUI.board.shapes.forEach(d => EditorDrawing.movePoints(d, d.points)); // not followed yet
            editorUI.togglePlay();
        });
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.runner.holding !== null);
        await page.evaluate(() => {
            const { editorUI } = window.sportsDashcamApp;
            editorUI.setFreeze(editorUI.board.drawings[0], false);
        });
        expect(await playing(page)).toBe(false);
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.time > 0.5);
        expect((await shapes(page))[0].tracked).toBe(2);
    });

    test('export right after Freeze is off: it waits for the players; Cancel works while it waits', async ({ page }) => {
        await slowPolygon(page, 100);
        const progress = page.locator('#editorExportProgress');
        // Cancelled while it waits: no video
        const cancelled = page.evaluate(() => window.sportsDashcamApp.editorUI.exportVideo('webm'));
        await expect(progress).toHaveText('Following the players first');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.exporter.cancel());
        expect(await cancelled).toBeNull();
        await followed(page, 2);
        // The recording begins only when they are followed. QuickEdit and Studio
        for (const studio of [false, true]) {
            await setDuration(page, studio ? 2.8 : 2.5);
            const tracked = await page.evaluate(async (studio) => {
                const { editorUI } = window.sportsDashcamApp;
                const { board, analysis } = editorUI;
                let seen = null;
                const look = async () => { seen = board.shapes[0].tracked; return null; };
                const run = [EditorExport.prototype.run, AnalysisExport.run, analysis.jobs];
                EditorExport.prototype.run = look;
                AnalysisExport.run = look;
                analysis.jobs = () => [];
                await (studio ? analysis.exportScenes() : editorUI.exportVideo('webm'));
                [EditorExport.prototype.run, AnalysisExport.run] = run;
                delete analysis.jobs;
                return seen;
            }, studio);
            expect(tracked).toBe(studio ? 2.8 : 2.5);
        }
    });

    test('another video is opened while players are followed: each drawing uses its own video', async ({ page }) => {
        await slowPolygon(page, 60);
        const asked = await page.evaluate(async () => {
            const { editorUI, cacheManager } = window.sportsDashcamApp;
            const { board, detection } = editorUI;
            await new Promise(r => setTimeout(r, 150)); // the first video is read now
            // The second video: the same pictures, with a drawing that was not followed yet
            const clip = await cacheManager.getClip('pd');
            await cacheManager.storeClip('pd2', 'cam1', clip.data, clip.metadata);
            const shape = { ...board.shapes[0], id: 'second' };
            delete shape.tracks;
            delete shape.tracked;
            const all = board.readAll();
            all.pd2 = { freezes: [{ ...board.drawings[0] }], drawings: [shape], calibration: null };
            localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(all));
            const opened = [];
            const { getClip } = cacheManager;
            const { open } = FrameReader.prototype;
            cacheManager.getClip = async (id) => Object.assign(await getClip.call(cacheManager, id), { askedId: id });
            FrameReader.prototype.open = function () { opened.push(this.clip.askedId); return open.call(this); };
            await editorUI.open({ clipId: 'pd2', filename: 'Second', cameraName: 'Cam', timestamp: Date.now() }, { tab: 'studio' });
            while (detection.following) await new Promise(r => setTimeout(r, 20));
            cacheManager.getClip = getClip;
            FrameReader.prototype.open = open;
            return { opened, id: board.shapes[0].id, tracked: board.shapes[0].tracked };
        });
        expect(asked).toEqual({ opened: ['pd2'], id: 'second', tracked: 2 });
    });

    test('moving a drawing with dynamic drawings asks first, and removes them', async ({ page }) => {
        await openVideo(page);
        await detect(page);
        await playerTool(page, 'line');
        await click(page, place(0, 0));
        await click(page, place(1, 0));
        await page.locator('[data-tool="line"]').click();
        await drag(page, [100, 50], [200, 50]); // a static one
        const state = () => page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            return [board.drawings.map(f => f.time), board.shapes.map(d => [d.time, Boolean(d.players)])];
        });
        const before = [[0], [[0, true], [0, false]]];
        await page.evaluate(() => {
            const { editorUI } = window.sportsDashcamApp;
            editorUI.openDrawing(editorUI.board.drawings[0]);
            editorUI.seek(1);
        });
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        const dialog = page.locator('#modalDialog');
        const moveHere = page.locator('#analysisSelected .analysis-move');
        const adjust = () => page.locator('#analysisSelected .analysis-adjust-btn').click();
        const adjustDialog = page.locator('#analysisAdjustDialog');
        // Cancel: nothing moves
        await moveHere.click();
        await expect(page.locator('#modalTitle')).toHaveText('Move drawing');
        await expect(page.locator('#modalMessage')).toHaveText('This drawing has 1 dynamic drawing. Moving it removes it.');
        await page.locator('#modalCancel').click();
        await expect(dialog).not.toHaveClass(/active/);
        expect(await state()).toEqual(before);
        // "Adjust…" asks before it opens
        await adjust();
        await expect(page.locator('#modalTitle')).toHaveText('Adjust drawing');
        await expect(page.locator('#modalMessage')).toHaveText('This drawing has 1 dynamic drawing. Changing its time removes it.');
        await expect(adjustDialog).not.toHaveClass(/active/);
        await page.locator('#modalCancel').click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect(adjustDialog).not.toHaveClass(/active/);
        // Closed without a change: nothing is removed
        await adjust();
        await page.locator('#modalOk').click();
        await page.locator('#analysisAdjustCancel').click();
        expect(await state()).toEqual(before);
        // Yes: the static one moves along, the dynamic one is gone. One step for Undo
        await adjust();
        await page.locator('#modalOk').click();
        await page.locator('#analysisAdjustMark').fill('2');
        await page.locator('#analysisAdjustSave').click();
        await expect.poll(state).toEqual([[2], [[2, false]]]);
        await page.keyboard.press('Control+z');
        await expect.poll(state).toEqual(before);
        // Two of them: the text fits. Without one it does not ask
        await page.evaluate(() => {
            const { editorUI } = window.sportsDashcamApp;
            editorUI.board.addShape({ ...editorUI.board.shapes[0], id: 'b' });
            editorUI.openDrawing(editorUI.board.drawings[0]);
            editorUI.seek(1);
        });
        await moveHere.click();
        await expect(page.locator('#modalMessage')).toHaveText('This drawing has 2 dynamic drawings. Moving it removes them.');
        await page.locator('#modalOk').click();
        await expect.poll(state).toEqual([[1], [[1, false]]]);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(2));
        await moveHere.click();
        await expect.poll(state).toEqual([[2], [[2, false]]]);
        await expect(dialog).not.toHaveClass(/active/);
    });

    test('the player palette: highlight, line and arrow, in the color from above', async ({ page }) => {
        await openVideo(page);
        const palette = page.locator('#dynamicDrawings');
        await expect(palette).toBeHidden();
        await detect(page);
        await expect(palette).toBeVisible();
        await expect(palette).toContainText('Dynamic drawings automatically follow the player in the video (if the drawing is configured to not freeze).');
        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors .editor-color').nth(1).click();
        // Not on a player: nothing happens
        await playerTool(page, 'line');
        await click(page, [600, 40]);
        await expect(page.locator('.toast').last()).toContainText('No player here');
        expect(await shapes(page)).toHaveLength(0);
        // Two players: done
        await click(page, place(0, 0));
        await click(page, place(1, 0));
        await setFreeze(page, false);
        await setDuration(page, 1);
        await playerTool(page, 'arrow');
        await click(page, place(1, 0));
        await click(page, place(2, 0));
        await playerTool(page, 'player');
        await click(page, place(2, 0));
        await followed(page, 1);
        const list = await shapes(page);
        expect(list.map(d => [d.tool, d.color, d.players])).toEqual([
            ['line', '#F44336', [true, true]], ['arrow', '#F44336', [true, true]], ['player', '#F44336', [true, false]]
        ]);
        // The ring moves with the player and keeps its size
        const ring = await page.evaluate((d) => [0, 1].map(t => EditorDrawing.placed(d, t).points), list[2]);
        expect(ring[1][0][0]).toBeGreaterThan(ring[0][0][0] + 0.01);
        expect(ring[1][1][0] - ring[1][0][0]).toBeCloseTo(ring[0][1][0] - ring[0][0][0], 5);
        // Its size can be changed
        await selectTool(page);
        await click(page, place(2, 0));
        await page.locator('#editorSizeControls [data-step="1"]').click();
        const bigger = (await shapes(page))[2];
        expect(bigger.points[1][0] - bigger.points[0][0]).toBeGreaterThan(ring[0][1][0] - ring[0][0][0]);
        expect(bigger.players).toEqual([true, false]);

        // Detection off: the palette and its tool are gone
        await playerTool(page, 'polygon');
        await page.locator('#playerDetection').uncheck();
        await expect(palette).toBeHidden();
        await expect(page.locator('[data-tool="select"]')).toHaveClass(/active/);
    });

    test('QuickEdit has the toggle and the player tools too', async ({ page }) => {
        await openVideo(page);
        await page.locator('#editorTab').click();
        // With room the toggle is in the row
        const quick = page.locator('#quickDetection');
        await quick.click();
        await expect(page.locator('#playerDetectionInfo')).toHaveText('3 players found');
        await quick.click();
        await expect(page.locator('#playerDetection')).not.toBeChecked();
        await expect(quick).not.toBeChecked();
        await page.setViewportSize({ width: 840, height: 900 });
        const more = page.locator('#editorDrawingMore');
        const toggle = page.locator('.context-menu .toggle-switch');
        const palette = page.locator('#quickPlayers #followTools');
        await expect(page.locator('#quickPlayers')).toBeHidden();
        // The toggle is in the "…" menu
        await more.click();
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await expect(page.locator('.context-menu')).toContainText('3 players found'); // it stays open
        await expect(palette).toBeVisible();
        await expect(more).toBeVisible(); // the row does not change under the open menu
        // Closed: the player tools made a second row, with room for the toggle and its text
        await page.keyboard.press('Escape');
        await expect(more).toBeHidden();
        await expect(quick).toBeChecked();
        await expect(page.locator('#quickMore #playerDetectionInfo')).toHaveText('3 players found');
        // Picking a player tool does not move the video
        const top = () => page.evaluate(() => document.getElementById('editorCanvas').getBoundingClientRect().top);
        const before = await top();
        await playerTool(page, 'line');
        expect(await top()).toBe(before);
        await click(page, place(0, 0));
        await click(page, place(1, 0));
        expect((await shapes(page)).map(d => [d.tool, d.players])).toEqual([['line', [true, true]]]);
        // A click on the open tab: the drawing is still there
        await page.locator('#editorTab').click();
        await expect.poll(() => page.evaluate(() => document.getElementById('editorCanvas').width)).toBeGreaterThan(0);
        // It stays on in the Studio, at its place there
        await page.locator('#studioTab').click();
        await expect(page.locator('#analysisPanelDraw #playerDetection')).toBeChecked();
        await expect(page.locator('#analysisPanelDraw #playerDetectionInfo')).toHaveText('3 players found');
        await expect(page.locator('#analysisPanelDraw #dynamicDrawings #followTools')).toBeVisible();
    });

    test('a corner is dragged from a player to a free place and back', async ({ page }) => {
        await openVideo(page);
        await detect(page);
        await playerTool(page, 'line');
        await click(page, place(0, 0));
        await click(page, place(1, 0));
        await setFreeze(page, false);
        await followed(page, 2);
        await selectTool(page);
        await click(page, [(place(0, 0)[0] + place(1, 0)[0]) / 2, (place(0, 0)[1] + place(1, 0)[1]) / 2]); // selected
        await drag(page, place(0, 0), [60, 60]);
        await followed(page, 2);
        let [d] = await shapes(page);
        expect(d.players).toEqual([false, true]);
        expect(d.tracks[0]).toBeNull();
        await drag(page, [60, 60], place(2, 0));
        await followed(page, 2);
        [d] = await shapes(page);
        expect(d.players).toEqual([true, true]);
        // Both free: a normal line. It has its own time and can be dragged as a whole
        await drag(page, place(2, 0), [60, 60]);
        await drag(page, place(1, 0), [160, 60]);
        [d] = await shapes(page);
        expect(d.players).toBeUndefined();
        expect(d.tracks).toBeUndefined();
        await expect(page.locator('#editorStayText')).toHaveText('This shape stays');
        await setStay(page, 1);
        expect((await shapes(page))[0].stay).toBe(1);
        await drag(page, [110, 60], [110, 100]);
        expect((await shapes(page))[0].points[0][1] * 360).toBeGreaterThan(90);
    });

    test('polygon without detection: keys, and leaving it', async ({ page }) => {
        await openVideo(page);
        const open = () => page.evaluate(() => window.sportsDashcamApp.editorUI.board.current?.points.length ?? null);
        await polygonTool(page);
        await click(page, [100, 100]);
        await click(page, [200, 100]);
        await page.mouse.move(...await onScreen(page, [200, 200]));
        await page.keyboard.press('Backspace');
        expect(await open()).toBe(1);
        await page.keyboard.press('x'); // not a key of the polygon
        expect(await open()).toBe(1);
        await page.keyboard.press('Control+z');
        expect(await open()).toBeNull();
        await click(page, [100, 100]);
        await page.keyboard.press('Escape');
        expect(await open()).toBeNull();
        // Only one corner: nothing is added
        await click(page, [100, 100]);
        await page.keyboard.press('Enter');
        expect(await shapes(page)).toHaveLength(0);
        // The video moves on: the polygon is dropped
        await click(page, [100, 100]);
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(1));
        expect(await open()).toBeNull();
        // A double-click on the last corner finishes it
        await click(page, [100, 100]);
        await click(page, [200, 100]);
        await page.mouse.dblclick(...await onScreen(page, [150, 200]));
        const [d] = await shapes(page);
        expect(d.points).toHaveLength(3);
        expect(d.players).toBeUndefined();
        // It can be picked inside and on a side, and changes its color
        await selectTool(page);
        await click(page, [150, 130]);
        await page.locator('#editorColorBtn').click();
        await page.locator('#editorColors .editor-color').nth(1).click();
        expect((await shapes(page))[0].color).toBe('#F44336');
        await click(page, [400, 300]);
        await click(page, [122, 145]); // just beside the side back to the first corner
        await expect(page.locator('#editorSizeControls')).toBeVisible();
    });

    test('QuickEdit has no time field, and its shapes do not get the time of the Studio', async ({ page }) => {
        await openVideo(page);
        await expect(page.locator('#editorStay')).toBeVisible();
        await setStay(page, 1);
        await page.locator('#editorTab').click();
        await expect(page.locator('[data-tool="line"]')).toBeVisible();
        await expect(page.locator('#editorStay')).toBeHidden();
        await page.locator('[data-tool="line"]').click();
        await drag(page, [100, 100], [200, 100]);
        const [d] = await shapes(page);
        expect(d.stay).toBeUndefined();
    });

    test('every drawing has a time to stay; switched off it does not', async ({ page }) => {
        await openVideo(page);
        await expect(page.locator('#editorStayText')).toHaveText('New shapes stay');
        await setStay(page, 1);
        await page.locator('[data-tool="line"]').click();
        await drag(page, [100, 100], [200, 100]);
        const shown = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            return [[0], [0.5], [1.2], [0, true], [0.5, true]].map(args => d.shown(...args).length);
        });
        expect(await shown()).toEqual([1, 1, 0, 1, 1]);
        await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.setDrawingOff(board.drawings[0], true);
        });
        expect(await shown()).toEqual([1, 0, 0, 0, 0]);
        // Limits, and the same time again is no new step
        const steps = await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.setTool(null);
            [board.selected] = board.shapes;
            const before = board.undoStack.length;
            board.setStay(100);
            board.setStay(60);
            board.setStay(NaN);
            return [board.undoStack.length - before, board.shapes[0].stay];
        });
        expect(steps).toEqual([2, 0]);
        // While it plays: no frame around the selected drawing
        await page.evaluate(() => window.sportsDashcamApp.editorUI.togglePlay());
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.time > 0.2);
        await expect(page.locator('#editorSizeControls')).toBeHidden();
    });

    test('the download shows 0 to 100 % beside the toggle', async ({ page }) => {
        await openVideo(page);
        await page.evaluate(() => { window.fakeWorker.mode = 'silent'; });
        await page.locator('#playerDetection').check();
        const progress = page.locator('#playerDetectionProgress');
        const send = (part) => page.evaluate((progress) =>
            window.sportsDashcamApp.editorUI.detection.worker.onmessage({ data: { progress } }), part);
        for (const [part, text] of [[0, '0%'], [0.42, '42%'], [1, '100%']]) {
            await send(part);
            await expect(progress).toHaveText(text);
        }
        await expect(info(page)).toHaveText('Loading the player detection…');
        // Loaded: the number goes away
        await page.evaluate(() => window.sportsDashcamApp.editorUI.detection.answer({ id: 1, boxes: [] }));
        await expect(progress).toHaveText('');
        // Switched off while loading: worker is terminated and late progress shows no number
        await page.locator('#playerDetection').uncheck();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.detection.answer({ progress: 0.5 }));
        await expect(progress).toHaveText('');
    });

    test('no network or a crash: it switches off and says so', async ({ page }) => {
        await openVideo(page);
        const toggle = page.locator('#playerDetection');
        await page.evaluate(() => { window.fakeWorker.mode = 'error'; });
        await toggle.click();
        await expect(info(page)).toContainText('did not work');
        await expect(toggle).not.toBeChecked();
        for (const message of ['Out of memory', '']) {
            await page.evaluate((message) => Object.assign(window.fakeWorker, { mode: 'crash', message }), message);
            await toggle.click();
            await expect(info(page)).toContainText('did not work');
        }
        // The picture fails, after the files were loaded
        await page.evaluate(() => { window.fakeWorker.mode = 'ok'; });
        await detect(page);
        await page.evaluate(() => {
            window.fakeWorker.mode = 'error';
            window.sportsDashcamApp.editorUI.seek(1);
        });
        await expect(info(page)).toContainText('did not work');
    });

    test('following fails: it says so, and off and on tries again', async ({ page }) => {
        await openVideo(page);
        await detect(page);
        await page.evaluate(() => { window.fakeWorker.mode = 'error'; });
        await playerTool(page, 'polygon');
        await click(page, place(0, 0));
        await click(page, place(1, 0));
        await page.keyboard.press('Enter');
        await setFreeze(page, false);
        await expect(info(page)).toContainText('Could not follow');
        await page.evaluate(() => { window.fakeWorker.mode = 'ok'; });
        await page.locator('#playerDetection').uncheck();
        await page.locator('#playerDetection').check();
        await followed(page, 2);
        // Removed while it is followed: it stops
        await page.evaluate(() => {
            const { board, detection } = window.sportsDashcamApp.editorUI;
            [board.selected] = board.shapes;
            board.setDrawingDuration(board.drawings[0], 2.5);
            board.setDrawingDuration(board.drawings[0], 3.5);
            [board.selected] = board.shapes;
            board.removeSelected();
            return detection.follow();
        });
        await page.waitForFunction(() => !window.sportsDashcamApp.editorUI.detection.following);
        expect(await shapes(page)).toHaveLength(0);
    });

    test('nobody stands at the corner: it stays where it is', async ({ page }) => {
        await openVideo(page);
        const tracks = await page.evaluate(async () => {
            const { detection, board } = window.sportsDashcamApp.editorUI;
            const d = { id: 'a', tool: 'polygon', time: 0, color: '#FFEB3B', width: 4, points: [[0.9, 0.9], [0.8, 0.9]], players: [true, false] };
            board.addShape(d);
            board.setFreeze(board.drawings[0], false);
            while (detection.following) await new Promise(r => setTimeout(r, 20));
            return board.shapes[0].tracks;
        });
        expect(tracks).toEqual([[[0, 0.9, 0.9]], null]);
        // Nothing left of the video to follow in
        expect(await page.evaluate(async () => {
            const { detection, board } = window.sportsDashcamApp.editorUI;
            const d = { ...board.shapes[0], time: 99 };
            board.shapes.push(d);
            return detection.followOne(d, detection.key(d));
        })).toEqual([null, null]);
    });

    test('a normal video is followed too', async ({ page }) => {
        await openVideo(page, { webm: true });
        await detect(page);
        await playerTool(page, 'polygon');
        for (const i of [0, 1, 2]) await click(page, [place(i, 0)[0], place(i, 0)[1] - 25]);
        await page.keyboard.press('Enter');
        await setFreeze(page, false);
        await setDuration(page, 1);
        await followed(page, 1);
        const [d] = await shapes(page);
        // The first figure runs to the right, the second one to the left
        const x = (track) => track[track.length - 1][1] - track[0][1];
        expect(x(d.tracks[0])).toBeGreaterThan(0.03);
        expect(x(d.tracks[1])).toBeLessThan(-0.03);
    });

    test('with a field: only who stands on it, and the ball', async ({ page }) => {
        await openVideo(page);
        const result = await page.evaluate(() => {
            const { detection, board } = window.sportsDashcamApp.editorUI;
            const box = (x, y, name = 'person') => ({ x: x - 0.01, y: y - 0.1, w: 0.02, h: 0.1, name });
            const boxes = [box(0.5, 0.6), box(0.5, 0.1), box(0.5, 0.1, 'sports ball')];
            const all = detection.onField(boxes).length;
            board.setCalibration({ corners: PitchField.DEFAULT_CORNERS, length: 40, width: 20 });
            const kept = detection.onField(boxes).map(b => b.name);
            // One player, a ball, and marks of both
            detection.on = true;
            detection.boxes = [box(0.5, 0.6), box(0.52, 0.6), box(0.7, 0.7, 'sports ball')];
            detection.found = detection.moment();
            detection.draw(board.ctx, board.pictureRect());
            const near = detection.playerAt([0.501, 0.55], board.pictureRect(), 8);
            detection.boxes = [box(0.5, 0.6)];
            return { all, kept, near: near.map(v => Math.round(v * 100) / 100), count: detection.count() };
        });
        expect(result).toEqual({ all: 3, kept: ['person', 'sports ball'], near: [0.5, 0.6], count: '1 player found' });
    });

    test('PlayerFinder: parts of the picture, and each player once', async ({ page }) => {
        await page.goto('/');
        const result = await page.evaluate(() => {
            const F = PlayerFinder;
            const part = { x: 100, y: 100, w: 200, h: 200 };
            const cut = (x, y, w, h, p = part) => F.isCut({ x, y, w, h }, p, 1000, 1000);
            const box = (x, y, w, h, score, name = 'person') => ({ x, y, w, h, score, name });
            return {
                wide: F.grid(1920, 1080).length,
                high: F.grid(1080, 1920)[1].y > F.grid(1080, 1920)[0].y,
                around: F.around([{ x: 0.5, y: 0.5, h: 0.05 }, { x: 0.51, y: 0.5, h: 0.05 }, { x: 0.02, y: 0.99, h: 0.05 }], 1920, 1080)
                    .map(p => [p.x >= 0, p.y + p.h <= 1080, Math.round(p.w)]),
                cut: [cut(101, 150, 20, 40), cut(150, 101, 20, 40), cut(280, 150, 20, 40), cut(150, 260, 20, 40), cut(150, 150, 20, 40),
                    cut(0, 0, 1000, 1000, { x: 0, y: 0, w: 1000, h: 1000 })],
                merged: F.merge([
                    box(0.1, 0.1, 0.1, 0.2, 0.5), box(0.1, 0.1, 0.1, 0.21, 0.9), // the same player
                    box(0.12, 0.15, 0.03, 0.05, 0.4), // a part of them
                    box(0.12, 0.15, 0.03, 0.05, 0.4, 'sports ball'),
                    box(0.18, 0.1, 0.1, 0.2, 0.6), // next to them
                    box(0.6, 0.1, 0.1, 0.2, 0.7), box(0.1, 0.7, 0.1, 0.2, 0.3)
                ]).map(b => b.score)
            };
        });
        expect(result).toEqual({
            wide: 7,
            high: true,
            around: [[true, true, 324], [true, true, 324]],
            cut: [true, true, true, true, false, false],
            merged: [0.9, 0.7, 0.6, 0.4, 0.3]
        });
    });

    test('PlayerTracker: the shirt color tells two players apart; a hidden one is found again', async ({ page }) => {
        await page.goto('/');
        const result = await page.evaluate(() => {
            const box = (x, y, color, h = 0.1) => ({ x: x - 0.01, y: y - h, w: 0.02, h, color });
            const red = [230, 30, 30];
            const blue = [30, 30, 230];
            // They run into each other and back
            const tracker = new PlayerTracker([[0.3, 0.5], [0.4, 0.5], null], 16 / 9);
            tracker.step(0, [box(0.3, 0.5, red), box(0.4, 0.5, blue)]);
            tracker.step(0.2, [box(0.33, 0.5, red), box(0.37, 0.5, blue)]);
            tracker.step(0.4, [box(0.35, 0.5, blue), box(0.36, 0.5, red)]);
            // Red is hidden. Another one far away, and a much bigger one, are not red
            tracker.step(0.6, [box(0.33, 0.5, blue), box(0.9, 0.5, red), box(0.36, 0.5, red, 0.4)]);
            tracker.step(0.8, [box(0.31, 0.5, blue), box(0.38, 0.5, red)]);
            const [a, b, c] = tracker.tracks;
            return {
                red: a.map(([t, x]) => [t, x]),
                blue: b.map(([, x]) => x),
                free: c,
                places: tracker.places(1).length,
                between: PlayerTracker.at(a, 0.6).map(v => Math.round(v * 100) / 100),
                ends: [PlayerTracker.at(a, -1)[0], PlayerTracker.at(a, 9)[0]]
            };
        });
        expect(result).toEqual({
            red: [[0, 0.3], [0.2, 0.33], [0.4, 0.36], [0.8, 0.38]],
            blue: [0.4, 0.37, 0.35, 0.33, 0.31],
            free: null,
            places: 2,
            between: [0.37, 0.5],
            ends: [0.3, 0.38]
        });
    });
});
