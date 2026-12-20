const { test, expect } = require('./test-config');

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

// Editor: moving the progress bar while the video plays keeps it playing.
// Paused, it stays paused.

test.describe('Editor: jump while playing', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        // MJPEG tag: 40 frames over 8 s
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const x = c.getContext('2d');
            const frames = [];
            for (let i = 0; i < 40; i++) {
                x.fillStyle = `hsl(${i * 9}, 80%, 50%)`;
                x.fillRect(0, 0, 160, 90);
                frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            }
            await app.cacheManager.storeClip('clip_sk', 'cam1', frames, { type: 'mjpeg-sequence', frameCount: 40, duration: 8 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Seek', clipId: 'clip_sk', label: 'A', isMjpeg: true, frameCount: 40, duration: 8 });
            await app.editorUI.open(tag);
            app.editorUI.board.addDrawing(6);
            app.editorUI.renderMarkers();
        });
        await page.locator('#editorTab').click();
    });

    const state = (page) => page.evaluate(() => {
        const ui = window.sportsDashcamApp.editorUI;
        return { playing: ui.runner.active, time: ui.player.time };
    });

    test('progress bar while playing: plays on from the new place', async ({ page }) => {
        await page.locator('#editorPlay').click();
        await expect.poll(async () => (await state(page)).playing).toBe(true);
        await page.locator('#editorSeek').fill('4');
        expect((await state(page)).playing).toBe(true);
        await expect.poll(async () => (await state(page)).time).toBeGreaterThan(4.3);
    });

    test('progress bar while paused: stays paused', async ({ page }) => {
        await page.locator('#editorSeek').fill('3');
        await page.waitForTimeout(400);
        expect(await state(page)).toEqual({ playing: false, time: 3 });
    });

    test('Play starts where the video stands, also with a drawing shortly before', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.addDrawing(3));
        const play = (time) => page.evaluate((time) => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.seek(time);
            ui.togglePlay();
        }, time);
        const held = () => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holdTime);
        await play(3.6);
        await page.waitForFunction(() => window.sportsDashcamApp.editorUI.player.time >= 4);
        expect(await held()).toBe(null);
        expect((await state(page)).playing).toBe(true);
        // A freeze right here is held
        await play(3);
        await expect.poll(held).toBe(3);
        expect((await state(page)).time).toBe(3);
        await page.locator('#editorPlay').click();
    });

    test('a drawing on the first frame is held on Play, also when Play starts over at the end', async ({ page }) => {
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            const drawing = ui.board.addDrawing(0);
            ui.board.setDrawingDuration(drawing || ui.board.drawings[0], 1);
        });
        const holding = () => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null);
        await page.locator('#editorSeek').fill('0');
        await page.locator('#editorPlay').click();
        // Holds at 0 first, then plays on
        await expect.poll(holding).toBe(true);
        expect((await state(page)).time).toBe(0);
        await page.waitForTimeout(500);
        expect((await state(page)).time).toBe(0);
        await expect.poll(async () => (await state(page)).time, { timeout: 4000 }).toBeGreaterThan(0.3);
        await page.locator('#editorPlay').click(); // pause

        // At the end: Play starts over, with the freeze at the start
        await page.locator('#editorSeek').fill(String(await page.evaluate(() => window.sportsDashcamApp.editorUI.totalTime())));
        await page.locator('#editorPlay').click();
        await expect.poll(holding).toBe(true);
        expect((await state(page)).time).toBe(0);
        await page.locator('#editorPlay').click();
    });

    test('progress bar while playing: at a drawing end it is not held again; at its start it is', async ({ page }) => {
        await page.locator('#editorPlay').click();
        await expect.poll(async () => (await state(page)).playing).toBe(true);
        await page.locator('#editorSeek').fill('6'); // the freeze at 6 starts here on the bar
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null)).toBe(true);
        await page.locator('#editorSeek').fill('9'); // 6 + 3 s: its end
        await page.waitForTimeout(300);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding)).toBeNull();
        await expect.poll(async () => (await state(page)).time).toBeGreaterThan(6.2);
    });

    test('Editor fullscreen: the settings button opens the Field dialog in it; it goes back after', async ({ page }) => {
        await page.locator('#editorFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorMain');
        await menu(page, 'Court setting');
        const dialog = page.locator('#editorFieldDialog');
        await expect(dialog).toHaveClass(/active/);
        await expect(dialog).toBeVisible();
        // Inside the fullscreen element, so it is shown
        await expect.poll(() => page.evaluate(() => document.fullscreenElement.contains(document.getElementById('editorFieldDialog')))).toBe(true);
        // On top: a click there hits the dialog
        const box = await page.locator('#closeEditorField').boundingBox();
        expect(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y).closest('#editorFieldDialog')), [box.x + box.width / 2, box.y + box.height / 2])).toBe(true);

        await page.locator('#closeEditorField').click();
        await expect(dialog).not.toHaveClass(/active/);
        await expect.poll(() => page.evaluate(() => document.getElementById('editorFieldDialog').parentNode === document.body)).toBe(true);
        // Still in fullscreen; open again, then leave fullscreen while it is open: back to its place
        await menu(page, 'Court setting');
        await expect(dialog).toBeVisible();
        await page.evaluate(() => document.exitFullscreen());
        await expect.poll(() => page.evaluate(() => document.getElementById('editorFieldDialog').parentNode === document.body)).toBe(true);
        await expect(dialog).toBeVisible();
        await page.locator('#closeEditorField').click();
    });

    test('a drawing is a circle and a bar over its time; easy to touch, also a short one', async ({ page }) => {
        const mark = page.locator('#editorMarkers .editor-marker');
        const bar = await page.locator('#editorSeek').boundingBox();
        let box = await mark.boundingBox();
        // 8 s video + a freeze at 6 (default time): from 6 to 6 + its time on the bar
        const hold = await page.evaluate(() => window.sportsDashcamApp.editorUI.board.drawingDuration(window.sportsDashcamApp.editorUI.board.drawings[0]));
        expect(Math.abs(box.x - (bar.x + bar.width * 6 / (8 + hold)))).toBeLessThan(12);
        expect(Math.abs(box.width - bar.width * hold / (8 + hold))).toBeLessThan(12);
        expect(box.height).toBeGreaterThanOrEqual(8);
        // Right on the track (12 px, after 20 px of clear touch area): no gap, no overlap
        expect(bar.height).toBe(46);
        expect(Math.abs(box.y + box.height - (bar.y + 20))).toBeLessThanOrEqual(1);
        // Half transparent, with a full circle at its start
        await expect(mark).toHaveCSS('background-color', 'rgba(255, 235, 59, 0.5)');
        expect(await mark.evaluate(el => {
            const s = getComputedStyle(el, '::before');
            return [s.borderRadius, s.backgroundColor, s.left, s.width];
        })).toEqual(['50%', 'rgb(255, 235, 59)', '-6px', '12px']);
        // 10 px above it: still the marker (its touch area)
        const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y).closest('.editor-marker')), { x: center.x, y: center.y - 10 })).toBe(true);
        await page.mouse.click(center.x, center.y - 10);
        await expect.poll(async () => (await state(page)).time).toBe(6);

        // A short freeze in a long video: a thin bar, and the circle to touch
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.board.setDrawingDuration(ui.board.drawings[0], 0.5);
            ui.player.knownDuration = 900; // as if 15 min
            Object.defineProperty(ui.player, 'duration', { get: () => 900, configurable: true });
            ui.renderMarkers();
        });
        box = await mark.boundingBox();
        expect(box.width).toBeLessThan(2);
        expect(await mark.evaluate(el => {
            const b = el.getBoundingClientRect();
            return document.elementFromPoint(b.left - 4, b.bottom - 5) === el;
        })).toBe(true);
    });

    test('drawings overlap: the circles are above all bars; Freeze off goes on through the freeze of another one', async ({ page }) => {
        const spans = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            const { board } = ui;
            const add = (time, seconds, freeze) => {
                const drawing = board.addDrawing(time);
                board.setDrawingDuration(drawing, seconds);
                board.setFreeze(drawing, freeze);
            };
            board.removeDrawing(board.drawings[0]);
            add(1, 4, false);
            add(2, 2, true);
            add(3, 20, false); // longer than the video
            ui.seek(0);
            // 8 s and a freeze of 2 s
            return board.drawings.map(d => Object.values(ui.drawingSpan(d)).map(v => Math.round(parseFloat(v))));
        });
        expect(spans).toEqual([[10, 60], [20, 20], [50, 50]]);
        // Each circle can be clicked
        expect(await page.locator('#editorMarkers .editor-marker').evaluateAll(marks => marks.map(el => {
            const b = el.getBoundingClientRect();
            return [-3, 3].every(x => document.elementFromPoint(b.left + x, b.bottom - 6) === el);
        }))).toEqual([true, true, true]);
    });

    test('the time runs on during a drawing; the total includes the drawings', async ({ page }) => {
        const label = page.locator('#editorTime');
        const seekMax = () => page.evaluate(() => Number(document.getElementById('editorSeek').max));
        await expect(label).toContainText('/ 0:08.00'); // video duration (matches list times)
        expect(await seekMax()).toBe(10); // 8 s + 2 s freeze on the timeline bar
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.board.setDrawingDuration(ui.board.drawings[0], 3); // 3 s from here on
        });
        expect(await seekMax()).toBe(11);
        const shown = () => page.evaluate(() => window.sportsDashcamApp.editorUI.shownTime());
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(6));
        expect(await shown()).toBe(6);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null)).toBe(true);
        // The picture stands still, the time and the bar run on
        const first = await shown();
        await page.waitForTimeout(600);
        const later = await shown();
        expect(later - first).toBeGreaterThan(0.4);
        expect((await state(page)).time).toBe(6);
        // Main time stays at the freeze start; yellow "+0:00.xx" below counts the freeze time
        await expect(label).toContainText('0:06.00 /');
        await expect(label.locator('.editor-freeze-elapsed')).toHaveText(/^\+0:00\.[4-9]\d|^\+0:0[1-3]\.\d\d$/);
        expect(Number(await page.locator('#editorSeek').inputValue())).toBeGreaterThan(6.3);
        // After the freeze: the 3 s count, the video goes on from 6
        await expect.poll(async () => (await state(page)).time, { timeout: 5000 }).toBeGreaterThan(6.1);
        expect(await shown()).toBeGreaterThan(9);
        await page.locator('#editorPlay').click();

        // On the bar, inside the freeze: its moment, held there
        const at = (s) => page.evaluate((s) => window.sportsDashcamApp.editorUI.videoTimeAt(s), s);
        expect(await at(7.5)).toEqual({ time: 6, inFreeze: true, into: 1.5 });
        expect(await at(10)).toEqual({ time: 7, inFreeze: false, into: 0 });
        expect(await at(6)).toEqual({ time: 6, inFreeze: false, into: 0 });
        expect(await at(9)).toEqual({ time: 6, inFreeze: true, into: 3 }); // its end: done
    });

    test('dragging the bar: the picture follows, the slider stays inside a drawing, then only the rest is held', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        const bar = page.locator('#editorSeek');
        await page.locator('#editorPlay').click();
        await page.evaluate(`${ui}.board.setDrawingDuration(${ui}.board.drawings[0], 3)`); // 8 s + 3 s
        const box = await bar.boundingBox();
        const x = (s) => box.x + box.width * s / 11; // 11 s on the bar
        const y = box.y + box.height / 2;
        await page.mouse.move(x(1), y);
        await page.mouse.down();
        expect(await page.evaluate(`${ui}.runner.active`)).toBe(false); // stops while dragging
        // Before the freeze: the picture shows that moment
        await page.mouse.move(x(4), y, { steps: 4 });
        await expect.poll(() => page.evaluate(`${ui}.player.time`)).toBeCloseTo(4, 0);
        // Inside the freeze (6..9 on the bar): the slider stays there, the picture is the drawing
        await page.mouse.move(x(7.5), y, { steps: 4 });
        await expect.poll(() => page.evaluate(`${ui}.player.time`)).toBe(6);
        const inside = Number(await bar.inputValue());
        expect(inside).toBeGreaterThan(7);
        expect(inside).toBeLessThan(8);
        await page.mouse.up();
        // It played: on again, with only the rest of the freeze (about 1.5 s)
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        expect(Number(await bar.inputValue())).toBeGreaterThan(7); // not back to the freeze start
        const held = await page.evaluate(`${ui}.runner.held()`);
        expect(held).toBeGreaterThan(1.2);
        const t0 = Date.now();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding`), { timeout: 4000, intervals: [50] }).toBeNull();
        expect(Date.now() - t0).toBeLessThan(2200);
        await page.locator('#editorPlay').click();

        // Paused, then dragged into the freeze: Play holds only the rest
        await page.evaluate(`${ui}.seek(0)`);
        await bar.fill('8');
        expect(await page.evaluate(`${ui}.shownTime()`)).toBeCloseTo(8, 1);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        expect(await page.evaluate(`${ui}.runner.held()`)).toBeGreaterThan(1.9);
        await page.locator('#editorPlay').click();
    });

    test('after a drawing the bar runs on evenly, also before the video moves again', async ({ page }) => {
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.board.setDrawingDuration(ui.board.drawings[0], 0.5);
            ui.seek(6);
        });
        await page.locator('#editorPlay').click();
        // Sample the bar every frame for 1.2 s: it never goes back, and never stands still long
        const samples = await page.evaluate(() => new Promise(resolve => {
            const bar = document.getElementById('editorSeek');
            const out = [];
            const start = performance.now();
            const step = () => {
                out.push([performance.now() - start, Number(bar.value)]);
                if (performance.now() - start < 1200) requestAnimationFrame(step);
                else resolve(out);
            };
            requestAnimationFrame(step);
        }));
        await page.locator('#editorPlay').click();
        let still = 0;
        let longest = 0;
        for (let i = 1; i < samples.length; i++) {
            expect(samples[i][1]).toBeGreaterThanOrEqual(samples[i - 1][1] - 0.001);
            still = samples[i][1] === samples[i - 1][1] ? still + (samples[i][0] - samples[i - 1][0]) : 0;
            longest = Math.max(longest, still);
        }
        expect(longest).toBeLessThan(150); // MJPEG at 5 fps alone would stand 200 ms
        // The steps are small: at most about one frame (or a smoothing catch-up)
        const steps = samples.slice(1).map((s, i) => s[1] - samples[i][1]);
        expect(Math.max(...steps)).toBeLessThan(0.15);
    });

    test('the bar is easy to hit: a clear area above the track (to the video) and below it', async ({ page }) => {
        const bar = await page.locator('#editorSeek').boundingBox();
        const stage = await page.locator('#editorStage').boundingBox();
        const buttons = await page.locator('.editor-controls').boundingBox();
        expect(bar.y - (stage.y + stage.height)).toBeLessThanOrEqual(1); // up to the video
        expect(buttons.y - (bar.y + bar.height)).toBeLessThanOrEqual(1); // down to the buttons
        // A tap high above the track, left of the freeze (no marker there): it goes there
        const shown = () => page.evaluate(() => window.sportsDashcamApp.editorUI.shownTime());
        const total = await page.evaluate(() => window.sportsDashcamApp.editorUI.totalTime());
        await page.mouse.click(bar.x + bar.width * 0.25, bar.y + 3);
        await expect.poll(shown).toBeCloseTo(total * 0.25, 0);
        // And low below the track
        await page.mouse.click(bar.x + bar.width * 0.1, bar.y + bar.height - 3);
        await expect.poll(shown).toBeCloseTo(total * 0.1, 0);
    });

    test('touch: up or down on the bar is ignored, also as a start; a slide or a tap moves the time', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        await page.evaluate(`${ui}.seek(1)`);
        // Touch pointer events on the bar's area, like a finger
        const touch = (points) => page.evaluate((points) => {
            const area = document.getElementById('editorSeek').parentElement;
            const r = document.getElementById('editorSeek').getBoundingClientRect();
            points.forEach(([type, fx, dy]) => area.dispatchEvent(new PointerEvent(type, {
                bubbles: true, pointerId: 7, pointerType: 'touch', isPrimary: true,
                clientX: r.left + r.width * fx, clientY: r.top + 20 + dy
            })));
        }, points);
        const shown = () => page.evaluate(`${ui}.shownTime()`);
        const total = await page.evaluate(`${ui}.totalTime()`);
        // The browser does not take a move up or down away from the bar
        expect(await page.locator('.editor-timeline').first().evaluate(el => getComputedStyle(el).touchAction)).toBe('none');

        // Swipe up from the middle of the bar: nothing changes
        await touch([['pointerdown', 0.5, 0], ['pointermove', 0.51, -15], ['pointermove', 0.52, -40], ['pointerup', 0.52, -40]]);
        expect(await shown()).toBeCloseTo(1, 2);
        // The browser takes a swipe over (it scrolls): nothing changes either
        await touch([['pointerdown', 0.5, 0], ['pointercancel', 0.5, -20]]);
        expect(await shown()).toBeCloseTo(1, 2);

        // Up first, then to the side: it slides from there on
        await touch([['pointerdown', 0.5, 0], ['pointermove', 0.5, -20], ['pointermove', 0.5, -35], ['pointermove', 0.6, -35]]);
        expect(await shown()).toBeCloseTo(total * 0.6, 1);
        await touch([['pointermove', 0.65, -40], ['pointerup', 0.65, -40]]);
        expect(await shown()).toBeCloseTo(total * 0.65, 1);

        // Slide to the side: the time follows the finger
        await touch([['pointerdown', 0.1, 0], ['pointermove', 0.15, 2], ['pointermove', 0.3, 3]]);
        expect(await shown()).toBeCloseTo(total * 0.3, 1);
        await touch([['pointerup', 0.3, 3]]);
        expect(await shown()).toBeCloseTo(total * 0.3, 1);

        // A tap
        await touch([['pointerdown', 0.2, 0], ['pointerup', 0.2, 0]]);
        expect(await shown()).toBeCloseTo(total * 0.2, 1);
    });

    test('a long press marks no text anywhere (the bar opens no menu); text fields still can', async ({ page }) => {
        const look = await page.evaluate(() => {
            const area = document.getElementById('editorSeek').parentElement;
            const style = (el) => getComputedStyle(el).userSelect;
            const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            const select = new Event('selectstart', { bubbles: true, cancelable: true });
            area.dispatchEvent(menu);
            area.dispatchEvent(select);
            return {
                bar: style(area), controls: style(document.querySelector('.editor-controls')),
                stage: style(document.getElementById('editorStageBar')),
                menu: menu.defaultPrevented, select: select.defaultPrevented
            };
        });
        // Firefox shows "auto" for the parts: that takes "none" from the page
        expect(look).toMatchObject({ menu: true, select: true });
        for (const value of [look.bar, look.controls, look.stage]) expect(['none', 'auto']).toContain(value);

        // Nowhere in the app; text fields and the phone link still can
        const app = await page.evaluate(() => {
            const style = (el) => getComputedStyle(el).userSelect;
            const field = document.createElement('input');
            document.body.appendChild(field);
            const link = document.createElement('div');
            link.className = 'camera-link';
            document.body.appendChild(link);
            const result = {
                body: style(document.body), header: style(document.querySelector('.app-header')),
                title: style(document.getElementById('editorTitle')),
                field: style(field), link: style(link)
            };
            field.remove();
            link.remove();
            return result;
        });
        expect(app).toMatchObject({ body: 'none', field: 'text', link: 'text' });
        // Dragging over text marks nothing (the time label, the title)
        for (const id of ['#editorTime', '#editorTitle']) {
            const box = await page.locator(id).boundingBox();
            await page.mouse.move(box.x + 1, box.y + box.height / 2);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
            await page.mouse.up();
            expect(await page.evaluate(() => getSelection().toString())).toBe('');
        }
        // Holding the mouse down a while, then up: nothing is marked
        const bar = await page.locator('#editorSeek').boundingBox();
        await page.mouse.move(bar.x + bar.width * 0.3, bar.y + bar.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(800);
        await page.mouse.move(bar.x + bar.width * 0.3, bar.y - 40, { steps: 5 }); // drags up over the video
        await page.mouse.up();
        expect(await page.evaluate(() => getSelection().toString())).toBe('');
    });

    test('Jump to shows each drawing at its time on the progress bar', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        // A second freeze at 7: its list time matches the video clock, while the bar includes the first freeze
        await page.evaluate(`${ui}.board.addDrawing(7)`);
        const first = await page.evaluate(`${ui}.board.drawingDuration(${ui}.board.drawings[0])`);
        await menu(page, 'Jump to');
        const times = page.locator('#editorJumpDialog .editor-drawing-time');
        await expect(times).toHaveText(['0:06.00', '0:07.00']);
        // Click: the time label matches the list time, and the bar sits after the first freeze
        await times.nth(1).click();
        await expect(page.locator('#editorTime')).toContainText('0:07.00 /');
        expect(Number(await page.locator('#editorSeek').inputValue())).toBeCloseTo(7 + first, 2);
        // The marker's tip too
        expect(await page.locator('#editorMarkers .editor-marker').nth(1).getAttribute('title')).toContain('0:07.00');
    });

    test('pause in a drawing: the time stays; Play holds only the rest', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        await page.evaluate(`${ui}.seek(6)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        await page.waitForTimeout(1000);
        await page.locator('#editorPlay').click(); // pause, about 1 s in
        const paused = await page.evaluate(`${ui}.shownTime()`);
        expect(paused).toBeGreaterThan(6.8);
        expect(Number(await page.locator('#editorSeek').inputValue())).toBeCloseTo(paused, 1);
        await page.waitForTimeout(300);
        expect(await page.evaluate(`${ui}.shownTime()`)).toBeCloseTo(paused, 2); // stands
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        expect(await page.evaluate(`${ui}.runner.held()`)).toBeGreaterThan(0.8); // not from 0
        await page.locator('#editorPlay').click();
    });

    test('loop button: at the end it starts over; kept after a reload', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        const loop = page.locator('#editorLoop');
        await expect(loop.locator('.material-icons')).toHaveText('repeat');
        await expect(loop).toHaveAttribute('aria-pressed', 'false');
        await loop.click();
        await expect(loop).toHaveClass(/active/);
        await expect(page.locator('#editorStageLoop')).toHaveClass(/active/); // both buttons
        // Near the end, after the freeze: it plays to the end and starts over
        await page.evaluate(`${ui}.seek(7.6)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.player.time`), { timeout: 4000 }).toBeLessThan(1);
        expect(await page.evaluate(`${ui}.runner.active`)).toBe(true);
        await page.locator('#editorPlay').click();
        expect(await page.evaluate(() => localStorage.getItem('sportsDashcam_editorLoop'))).toBe('1');
        // Off: it stops at the end
        await loop.click();
        await expect(loop).not.toHaveClass(/active/);
        await page.evaluate(`${ui}.seek(7.6)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.active`), { timeout: 4000 }).toBe(false);
        expect(await page.evaluate(`${ui}.player.time`)).toBeGreaterThan(7);
    });

    test('drawings off: it plays through; kept after a reload', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        const button = page.locator('#editorOverlays');
        const marker = page.locator('#editorMarkers .editor-marker');
        const picture = () => page.evaluate(() => {
            const c = document.getElementById('editorCanvas');
            return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v > 0);
        });
        await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.board;
            d.change(() => d.shapes.push({ id: 'x', tool: 'line', time: 6, color: '#FFFFFF', width: 4, points: [[0.2, 0.2], [0.8, 0.8]] }));
        });
        // Left of the loop button, on at first
        expect(await button.evaluate(b => b.nextElementSibling.id)).toBe('editorLoop');
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(button).toHaveAttribute('title', 'Disable Overlays (Drawings, Voice)');
        const total = await page.evaluate(`${ui}.totalTime()`);
        expect(total).toBeGreaterThan(8);
        await button.click();
        await expect(button).not.toHaveClass(/active/);
        await expect(button).toHaveAttribute('title', 'Enable Overlays (Drawings, Voice)');
        // Its time does not count. It is kept: a faint mark, and in the export
        expect(await page.evaluate(`${ui}.totalTime()`)).toBe(8);
        await expect(page.locator('#editorTime')).toContainText('0:08.00');
        await expect(marker).toHaveCount(1);
        await expect(marker).toHaveClass(/off/);
        expect(await marker.evaluate(el => getComputedStyle(el, '::before').opacity)).toBe('0.4');
        expect(await page.evaluate(`${ui}.board.effectiveFreezes().length`)).toBe(1);
        // It plays through, and the drawing does not flash
        await page.evaluate(`${ui}.seek(6)`);
        await expect.poll(picture).toBe(true);
        await page.locator('#editorPlay').click();
        await expect.poll(picture, { intervals: [20] }).toBe(false);
        await expect.poll(() => page.evaluate(`${ui}.player.time`), { timeout: 1500 }).toBeGreaterThan(6.4);
        expect(await page.evaluate(`${ui}.runner.holding`)).toBe(null);
        await page.locator('#editorPlay').click();
        // On again, held, then off: it plays on from there
        await button.click();
        expect(await page.evaluate(`${ui}.totalTime()`)).toBe(total);
        await page.evaluate(`${ui}.seek(6)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        await button.click();
        await expect(page.locator('#editorFreezeBadge')).toHaveClass(/hidden/);
        await expect.poll(() => page.evaluate(`${ui}.player.time`), { timeout: 1500 }).toBeGreaterThan(6.3);
        // Kept after a reload; also without a video
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        await page.evaluate(`${ui}.close(); ${ui}.setOverlaysOn(true)`);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
    });

    test('one drawing off: no stop there; held now: it plays on', async ({ page }) => {
        const ui = 'window.sportsDashcamApp.editorUI';
        await page.evaluate(`${ui}.board.addDrawing(2)`);
        const both = await page.evaluate(`${ui}.totalTime()`);
        await page.evaluate(`${ui}.seek(6)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        await page.evaluate(`${ui}.setDrawingOff(${ui}.board.drawings[1], true)`);
        await expect.poll(() => page.evaluate(`${ui}.player.time`), { timeout: 1500 }).toBeGreaterThan(6.3);
        await page.locator('#editorPlay').click();
        expect(await page.evaluate(`${ui}.totalTime()`)).toBe(both - 2);
        const markers = page.locator('#editorMarkers .editor-marker');
        await expect(markers.nth(0)).not.toHaveClass(/off/);
        await expect(markers.nth(1)).toHaveClass(/off/);
        await expect(markers.nth(1)).toHaveAttribute('title', /\(off\)$/);
        // It plays over it, no drawings there. The other one still stops
        await page.evaluate(`${ui}.seek(5.6)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.player.time`), { timeout: 2500 }).toBeGreaterThan(6.4);
        expect(await page.evaluate(`${ui}.runner.holding`)).toBe(null);
        await page.evaluate(`${ui}.seek(2)`);
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(`${ui}.runner.holding !== null`)).toBe(true);
        await page.locator('#editorPlay').click();
        // Saved; on again
        expect(await page.evaluate(`JSON.parse(${ui}.board.snapshot()).drawings.map(f => Boolean(f.off))`)).toEqual([false, true]);
        await page.evaluate(`${ui}.setDrawingOff(${ui}.board.drawings[1], false)`);
        expect(await page.evaluate(`${ui}.totalTime()`)).toBe(both);
    });

    test('speed 2x: a drawing also stands still only half as long', async ({ page }) => {
        await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI;
            ui.board.setDrawingDuration(ui.board.drawings[0], 2);
            ui.seek(6);
        });
        await setSpeed(page, '2');
        const t0 = Date.now();
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null)).toBe(true);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding), { timeout: 4000, intervals: [50] }).toBeNull();
        const took = Date.now() - t0;
        expect(took).toBeGreaterThan(800); // 2 s at 2x: about 1 s
        expect(took).toBeLessThan(1800);

        // Speed changed during a freeze: the rest goes at the new speed
        await page.locator('#editorPlay').click(); // pause
        await setSpeed(page, '1');
        await page.evaluate(() => window.sportsDashcamApp.editorUI.seek(6));
        const t1 = Date.now();
        await page.locator('#editorPlay').click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null)).toBe(true);
        await page.waitForTimeout(500); // 0.5 s at 1x done
        await setSpeed(page, '0.5'); // 1.5 s left: 3 s now
        await page.waitForTimeout(1000);
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding)).not.toBeNull();
        const held = await page.evaluate(() => window.sportsDashcamApp.editorUI.runner.held());
        // About 0.5 s at 1x, then 1 s at 0.5x: about 1 s (the test's own steps take time)
        expect(held).toBeGreaterThan(0.6);
        expect(held).toBeLessThan(1.3);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding), { timeout: 5000 }).toBeNull();
        expect(Date.now() - t1).toBeGreaterThan(3000);
        await page.locator('#editorPlay').click();
    });

    test('video fullscreen: its progress bar and a marker keep playing too', async ({ page }) => {
        await page.locator('#editorStageFullscreen').click();
        await expect.poll(() => page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)).toBe('editorStage');
        await page.locator('#editorStagePlay').click();
        await expect.poll(async () => (await state(page)).playing).toBe(true);

        await page.locator('#editorStageSeek').fill('2');
        expect((await state(page)).playing).toBe(true);
        await expect.poll(async () => (await state(page)).time).toBeGreaterThan(2.3);

        // A freeze marker: jumps there, shows the freeze (holds), then plays on
        await page.locator('#editorStageMarkers .editor-marker').click();
        expect((await state(page)).playing).toBe(true);
        // The hold starts with the player's next step
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.runner.holding !== null)).toBe(true);
        await expect.poll(async () => (await state(page)).time, { timeout: 8000 }).toBeGreaterThan(6.2);
        await page.evaluate(() => document.exitFullscreen());
    });
});
