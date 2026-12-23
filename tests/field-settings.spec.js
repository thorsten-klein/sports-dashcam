const { test, expect } = require('./test-config');

// QuickDraw: press an entry of the "…" menu
async function menu(page, text) {
    await page.locator('#analysisRateMore').click();
    await page.locator('.context-menu-item', { hasText: text }).click();
}

// The field: placed in a full screen modal, for a camera (live), the
// Editor and each scene or full video. New videos get their camera's field.

const SOCCER = { corners: [[0.1, 0.3], [0.9, 0.3], [0.95, 0.9], [0.05, 0.9]], bows: [[0, 0], [0, 0], [0, 0], [0, 0]], length: 105, width: 68 };

test.describe('Field settings', () => {
    let id;

    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Cam', 'http://localhost:8900/stream');
            app.cameraController.renderCamera(camera);
            app.cameraController.updateEmptyState();
            return camera.id;
        });
        await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id)).toBe(true);
    });

    const dialog = (page) => page.locator('#editorFieldDialog');
    const size = (page, s) => page.locator(`#editorFieldDialog [data-size="${s}"]`);
    const corners = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.fieldDialog.corners.map(p => p.map(v => Math.round(v * 100) / 100)));

    test('Camera Settings: the field is placed on the live picture, full screen; saved with Save', async ({ page }) => {
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await expect(page.locator('#cameraFieldSummary')).toHaveText('None');
        await page.locator('#cameraFieldBtn').click();
        await expect(dialog(page)).toHaveClass(/active/);
        await expect(page.locator('#editorFieldTitle')).toHaveText('Field: Cam');

        // None: the picture shows, nothing to place
        await expect(page.locator('#editorFieldCanvas')).toBeVisible();
        await expect(size(page, 'none')).toHaveClass(/active/);
        await expect(page.locator('#fieldSetup')).toBeHidden();
        await expect(page.locator('#fieldReset')).toBeHidden();
        await expect(page.locator('#fieldInfo')).toHaveText('No field. Pick a size to place one.');

        // The modal fills the screen
        const view = await page.evaluate(() => [innerWidth, innerHeight]);
        await expect.poll(async () => {
            const box = await page.locator('#editorFieldDialog .dialog').boundingBox();
            return [Math.round(box.width), Math.round(box.height)];
        }).toEqual(view);

        // Live: the picture is drawn again and again
        const frames = await page.evaluate(async () => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            let n = 0;
            const draw = d.draw;
            d.draw = (c) => { n++; draw(c); };
            const end = Date.now() + 5000; // a slow computer draws fewer pictures
            while (n <= 3 && Date.now() < end) await new Promise(r => setTimeout(r, 50));
            return n;
        });
        expect(frames).toBeGreaterThan(3);

        await size(page, '105x68').click();
        await page.locator('#saveEditorField').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        await expect(page.locator('#cameraFieldSummary')).toHaveText('105m x 68m');

        // Cancel in Camera Settings: not saved
        await page.locator('#cancelCameraSettings').click();
        expect(await page.evaluate((i) => window.sportsDashcamApp.cameraManager.getCamera(i).field, id)).toBe(undefined);

        // Again, with Save
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        await size(page, '40x20').click();
        await page.locator('#saveEditorField').click();
        await page.locator('#saveCameraSettings').click();
        const field = await page.evaluate((i) => window.sportsDashcamApp.cameraManager.getCamera(i).field, id);
        expect([field.length, field.width]).toEqual([40, 20]);

        // Cancelled placing keeps the field; Camera Settings closed meanwhile: nothing
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await expect(page.locator('#cameraFieldSummary')).toHaveText('40m x 20m');
        await page.locator('#cameraFieldBtn').click();
        await page.locator('#closeEditorField').click();
        await expect(page.locator('#cameraFieldSummary')).toHaveText('40m x 20m');
        await page.evaluate(() => {
            const c = window.sportsDashcamApp.cameraController;
            const placing = c.placeCameraField();
            c.closeCameraSettingsDialog();
            window.sportsDashcamApp.editorUI.fieldDialog.save();
            return placing;
        });
        await expect(dialog(page)).not.toHaveClass(/active/);
    });

    test('the picture keeps its shape in the screen; a turned camera is placed turned', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'Firefox and WebKit take almost no frames of the test MJPEG stream');
        await page.evaluate((i) => window.sportsDashcamApp.cameraManager.updateCamera(i, { rotation: 90, mirrored: true }), id);
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        await size(page, '105x68').click();
        const sizes = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            return { frame: [d.frame.width, d.frame.height], video: [d.video.w, d.video.h] };
        });
        // Turned: taller than wide
        expect(sizes.frame[1]).toBeGreaterThan(sizes.frame[0]);
        expect(sizes.video[1]).toBeGreaterThan(sizes.video[0]);
        // A smaller window: it fits again
        await page.setViewportSize({ width: 700, height: 500 });
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.fieldDialog.canvas.height)).toBeLessThan(500);
        await page.locator('#cancelEditorField').click();
    });

    test('no picture yet: a black 16:9 frame; it fits when the picture comes', async ({ page }) => {
        const sizes = await page.evaluate(async () => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            let picture = false;
            const placing = d.edit({
                draw: (canvas) => {
                    if (!picture) return;
                    canvas.width = 400;
                    canvas.height = 400;
                },
                live: true
            });
            d.none = false;
            d.onSize();
            const before = d.aspect;
            picture = true;
            // It draws the picture again and again: wait for the new shape, at most 5 s
            for (let i = 0; i < 100 && d.aspect === before; i++) await new Promise(r => setTimeout(r, 50));
            const after = d.aspect;
            d.close();
            await placing;
            return { before: Math.round(before * 100) / 100, after };
        });
        expect(sizes).toEqual({ before: 1.78, after: 1 });
    });

    test('Reset, Undo and Redo in the field modal', async ({ page }) => {
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        await expect(page.locator('#fieldUndo')).toBeDisabled();
        await expect(page.locator('#fieldRedo')).toBeDisabled();
        await size(page, '40x20').click();
        await size(page, '40x20').click(); // the same again: no step
        const start = await corners(page);

        // Drag corner 1
        const screen = (p) => page.evaluate((point) => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            const box = d.canvas.getBoundingClientRect();
            const [x, y] = d.zoomed(d.toCanvas(point));
            return [box.left + x * box.width / d.canvas.width, box.top + y * box.height / d.canvas.height];
        }, p);
        const from = await screen(start[0]);
        await page.mouse.move(...from);
        await page.mouse.down();
        await page.mouse.move(from[0] + 40, from[1] - 30);
        await page.mouse.up();
        const dragged = await corners(page);
        expect(dragged[0]).not.toEqual(start[0]);
        // A click on no point: no step
        await page.mouse.click(5, 300);

        // A typed size is one step
        await page.locator('#fieldLength').focus();
        await page.locator('#fieldLength').fill('50');
        await page.locator('#fieldLength').blur();
        await expect(page.locator('#fieldLength')).toHaveValue('50');
        // Focus and leave without a change: no step
        await page.locator('#fieldWidth').focus();
        await page.locator('#fieldWidth').blur();

        // Reset: corners back, the size stays
        await page.locator('#fieldReset').click();
        expect(await corners(page)).toEqual(start);
        await expect(page.locator('#fieldLength')).toHaveValue('50');

        // Undo: the reset, the size, the drag, the picked size
        await page.locator('#fieldUndo').click();
        expect(await corners(page)).toEqual(dragged);
        await page.locator('#fieldUndo').click();
        await expect(page.locator('#fieldLength')).toHaveValue('40');
        await page.locator('#fieldUndo').click();
        expect(await corners(page)).toEqual(start);
        await page.locator('#fieldUndo').click();
        await expect(size(page, 'none')).toHaveClass(/active/);
        await expect(page.locator('#fieldUndo')).toBeDisabled();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.fieldDialog.undo()); // nothing left: nothing

        // Redo all
        for (let k = 0; k < 4; k++) await page.locator('#fieldRedo').click();
        expect(await corners(page)).toEqual(start);
        await expect(page.locator('#fieldLength')).toHaveValue('50');
        await expect(page.locator('#fieldRedo')).toBeDisabled();
        await page.evaluate(() => window.sportsDashcamApp.editorUI.fieldDialog.redo());

        // A new step after Undo: no Redo
        await page.locator('#fieldUndo').click();
        await size(page, '105x68').click();
        await expect(page.locator('#fieldRedo')).toBeDisabled();

        // Zoom + Move tool: disabled at 100%, enabled when zoomed, drags pan offset, Reset clears pan
        const moveBtn = page.locator('#fieldZoomMove');
        await expect(moveBtn).toBeDisabled();
        await page.locator('#fieldZoomIn').click();
        await page.locator('#fieldZoomIn').click();
        await expect(moveBtn).toBeEnabled();
        await moveBtn.click();
        await expect(moveBtn).toHaveClass(/active/);
        const beforeCorners = await corners(page);
        const canvasBox = await page.locator('#editorFieldCanvas').boundingBox();
        const midX = canvasBox.x + canvasBox.width / 2;
        const midY = canvasBox.y + canvasBox.height / 2;
        await page.mouse.move(midX, midY);
        await page.mouse.down();
        await page.mouse.move(midX + 80, midY + 40);
        await page.mouse.up();
        const pan = await page.evaluate(() => ({ ...window.sportsDashcamApp.editorUI.fieldDialog.pan }));
        expect(pan.x).toBeGreaterThan(20);
        expect(pan.y).toBeGreaterThan(10);
        expect(await corners(page)).toEqual(beforeCorners); // corners did not move while panning
        await page.locator('#fieldZoomReset').click();
        await expect(moveBtn).toBeDisabled();
        expect(await page.evaluate(() => ({ ...window.sportsDashcamApp.editorUI.fieldDialog.pan }))).toEqual({ x: 0, y: 0 });
        await page.locator('#cancelEditorField').click();
    });

    test('each size button sets its size, and shows it', async ({ page }) => {
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        const buttons = page.locator('#editorFieldDialog [data-size]');
        await expect(buttons.first()).toHaveText('None');
        await expect(buttons.nth(1)).toHaveText('105m x 68m');
        for (const button of (await buttons.all()).slice(1, -1)) {
            await button.click();
            await expect(button).toHaveClass(/active/);
            const [length, width] = await page.evaluate(() => Object.values(window.sportsDashcamApp.editorUI.fieldDialog.size()));
            await expect(button).toHaveText(`${length}m x ${width}m`);
        }
        // Custom: the size stays, and can be typed at once
        const custom = size(page, 'custom');
        await expect(custom).toHaveText('Custom');
        await custom.click();
        await expect(custom).toHaveClass(/active/);
        await expect(page.locator('#fieldLength')).toHaveValue('28');
        await page.keyboard.type('30');
        await expect(page.locator('#fieldLength')).toHaveValue('30');
        await expect(custom).toHaveClass(/active/);
        // Typed: always Custom, also the size of a button
        await size(page, '40x20').click();
        await page.locator('#fieldWidth').fill('21');
        await expect(custom).toHaveClass(/active/);
        await page.locator('#fieldWidth').fill('20');
        await expect(custom).toHaveClass(/active/);
        await page.locator('#cancelEditorField').click();
    });

    test('always a grid of 10 × 10 cells, for each size', async ({ page }) => {
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        const lines = () => page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            const drawn = [];
            const line = d.groundLine;
            d.groundLine = (field, a, b) => { drawn.push([a, b]); return line.call(d, field, a, b); };
            d.drawField(d.ctx);
            delete d.groundLine;
            const inside = drawn.slice(4); // after the 4 sides
            return { count: inside.length, first: inside.slice(0, 2) };
        });
        // 9 lines each way
        await size(page, '105x68').click();
        expect(await lines()).toEqual({ count: 18, first: [[[10.5, 0], [10.5, 68]], [[0, 6.8], [105, 6.8]]] });
        await size(page, '40x20').click();
        expect(await lines()).toEqual({ count: 18, first: [[[4, 0], [4, 20]], [[0, 2], [40, 2]]] });
        await page.locator('#cancelEditorField').click();
    });

    test('new scenes and full videos get the camera field; Video Settings change it, the name, category and notes', async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'Firefox and WebKit record too few frames of the test MJPEG stream');
        await page.evaluate(({ i, field }) => window.sportsDashcamApp.cameraManager.updateCamera(i, { field }), { i: id, field: SOCCER });
        await page.locator('#startRecordingBtn').click();
        await page.waitForTimeout(2500);
        await page.evaluate(() => window.sportsDashcamApp.recordingController.addSceneToAllCameras('A'));
        await page.waitForTimeout(2500);
        await page.locator('#startRecordingBtn').click();
        const ids = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return { scene: app.sceneManager.getAllScenes()[0], video: app.fullVideoManager.getAllFullVideos()[0] };
        });
        const fieldOf = (clipId) => page.evaluate((c) => EditorDrawing.calibrationOf(c), clipId);
        expect((await fieldOf(ids.scene.clipId)).length).toBe(105);
        expect((await fieldOf(ids.video.sessionId)).length).toBe(105);
        // Wait for the clip (after the post-scene time)
        await expect.poll(() => page.evaluate((c) => window.sportsDashcamApp.cacheManager.getClip(c).then(Boolean), ids.scene.clipId), { timeout: 10000 }).toBe(true);

        // Video Settings of the scene
        await page.locator('#scenesTab').click();
        await page.locator(`#scene-${ids.scene.id} .scene-settings`).click();
        await expect(page.locator('#itemSettingsDialog')).toHaveClass(/active/);
        await expect(page.locator('#itemSettingsName')).toHaveValue(ids.scene.filename);
        await expect(page.locator('#itemFieldSummary')).toHaveText('105m x 68m');
        await expect(page.locator('#itemSettingsCategoryGroup')).toBeVisible();
        // Place the field on a still of the video (MJPEG: its first frame)
        await page.locator('#itemFieldBtn').click();
        await expect(dialog(page)).toHaveClass(/active/);
        await size(page, 'none').click();
        await page.locator('#saveEditorField').click();
        await expect(page.locator('#itemFieldSummary')).toHaveText('None');
        await page.locator('#itemSettingsName').fill('Goal');
        await page.locator('#itemSettingsCategories .player-scene-btn', { hasText: 'B' }).click();
        await page.locator('#itemSettingsNotes').fill('Header by 9');
        await page.locator('#saveItemSettings').click();
        await expect(page.locator('#itemSettingsDialog')).not.toHaveClass(/active/);
        const scene = await page.evaluate((t) => window.sportsDashcamApp.sceneManager.getScene(t), ids.scene.id);
        expect([scene.filename, scene.label, scene.notes]).toEqual(['Goal', 'B', 'Header by 9']);
        expect(await fieldOf(ids.scene.clipId)).toBe(null);
        await expect(page.locator(`#scene-${ids.scene.id} .scene-notes span`).last()).toHaveText('Header by 9');
        await expect(page.locator(`#scene-${ids.scene.id} .scene-category-indicator`)).toHaveText('B');

        // Cancel, close, and a click next to it change nothing
        await page.locator(`#scene-${ids.scene.id} .scene-settings`).click();
        await page.locator('#itemSettingsName').fill('Nope');
        await page.locator('#cancelItemSettings').click();
        await page.locator(`#scene-${ids.scene.id} .scene-settings`).click();
        await page.locator('#closeItemSettings').click();
        await page.locator(`#scene-${ids.scene.id} .scene-settings`).click();
        await page.locator('#itemSettingsDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#itemSettingsDialog')).not.toHaveClass(/active/);
        await page.evaluate(() => window.sportsDashcamApp.itemSettings.save()); // closed: nothing
        expect((await page.evaluate((t) => window.sportsDashcamApp.sceneManager.getScene(t), ids.scene.id)).filename).toBe('Goal');

        // Video Settings of the full video: no category; an empty name keeps the old one
        await page.locator('#fullVideosTab').click();
        await page.locator(`#fullvideo-${ids.video.id} .scene-settings`).click();
        await expect(page.locator('#itemSettingsCategoryGroup')).toBeHidden();
        await page.locator('#itemSettingsName').fill('');
        await page.locator('#itemSettingsNotes').fill('First half');
        await page.locator('#saveItemSettings').click();
        const video = await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0]);
        expect([video.filename, video.notes]).toEqual([ids.video.filename, 'First half']);
        await expect(page.locator(`#fullvideo-${ids.video.id} .scene-notes span`).last()).toHaveText('First half');
    });

    test('Video Settings: the field of a WebM video, a missing video, a video that cannot play', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            // A short WebM clip
            const canvas = document.createElement('canvas');
            canvas.width = 64; canvas.height = 36;
            const ctx = canvas.getContext('2d');
            const draw = setInterval(() => { ctx.fillStyle = `hsl(${Math.random() * 360}, 80%, 50%)`; ctx.fillRect(0, 0, 64, 36); }, 30);
            const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
            const parts = [];
            recorder.ondataavailable = (e) => parts.push(e.data);
            const stopped = new Promise(r => { recorder.onstop = r; });
            recorder.start();
            await new Promise(r => setTimeout(r, 600));
            recorder.stop();
            await stopped;
            clearInterval(draw);
            const data = await WebmJoin.join([new Blob(parts, { type: 'video/webm' })], 'video/webm');
            const still = await ItemSettingsDialog.still({ data });
            const broken = await ItemSettingsDialog.still({ data: new Blob(['no video'], { type: 'video/webm' }) }).catch(e => e.message);

            // A scene whose video is gone
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'Gone', clipId: 'clip_gone', label: 'A' });
            app.itemSettings.open(scene);
            await app.itemSettings.placeField();
            const toast = document.getElementById('toastMessage').textContent;
            app.itemSettings.close();
            return { still: [still.width, still.height], broken, toast };
        });
        expect(result).toEqual({ still: [64, 36], broken: 'Cannot play this video', toast: 'The video was not found' });
    });

    test('Video Settings while the video is open in the Editor: the Editor shows the field at once', async ({ page }) => {
        const result = await page.evaluate(async (field) => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160; c.height = 90;
            const frames = [await new Promise(r => c.toBlob(r, 'image/jpeg'))];
            await app.cacheManager.storeClip('clip_open', 'cam1', frames, { type: 'mjpeg-sequence', frameCount: 1, duration: 0.1 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'Open', clipId: 'clip_open', label: 'A', isMjpeg: true });
            await app.editorUI.open(scene, { show: false });
            app.setClipField('clip_open', field);
            const shown = Boolean(app.editorUI.board.field);
            // Placing the field of a video that closed meanwhile: nothing changes
            app.itemSettings.open(scene);
            const placing = app.itemSettings.placeField();
            await new Promise(r => setTimeout(r, 200));
            app.itemSettings.close();
            app.editorUI.fieldDialog.save();
            await placing;
            return { shown, stored: EditorDrawing.calibrationOf('clip_open').length };
        }, SOCCER);
        expect(result).toEqual({ shown: true, stored: 105 });
    });

    test('a scene saved in a full video gets the field of the full video', async ({ page }) => {
        const field = await page.evaluate(async (soccer) => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160; c.height = 90;
            const frames = [];
            for (let i = 0; i < 30; i++) frames.push(window.__jpeg(c));
            await app.cacheManager.storeClip('fullvideo_x', 'cam1', frames, { type: 'mjpeg-full-video', frameCount: 30, duration: 3 });
            EditorDrawing.storeCalibration('fullvideo_x', soccer);
            const clip = await app.cacheManager.getClip('fullvideo_x');
            app.playerControls = { player: { time: 1 } };
            const source = { clipId: 'fullvideo_x', cameraName: 'Cam', timestamp: Date.now(), isFullVideo: true };
            const scene = await app.addFullVideoScene(source, clip, 'A');
            // Without a field: none
            EditorDrawing.storeCalibration('fullvideo_x', null);
            const plain = await app.addFullVideoScene(source, clip, 'B');
            return [EditorDrawing.calibrationOf(scene.clipId)?.length, EditorDrawing.calibrationOf(plain.clipId)];
        }, SOCCER);
        expect(field).toEqual([105, null]);
    });

    test('the Editor field: placed on the still of the open video', async ({ page }) => {
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160; c.height = 90;
            const frames = [await new Promise(r => c.toBlob(r, 'image/jpeg'))];
            await app.cacheManager.storeClip('clip_ed', 'cam1', frames, { type: 'mjpeg-sequence', frameCount: 1, duration: 0.1 });
            const scene = app.sceneManager.addScene('cam1', 'Cam', { filename: 'Ed', clipId: 'clip_ed', label: 'A', isMjpeg: true });
            await app.editorUI.open(scene);
        });
        await menu(page, 'Court setting');
        await expect(page.locator('#editorFieldTitle')).toHaveText('Field: Ed');
        await page.locator('#cancelEditorField').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.editorUI.board.calibration)).toBe(null);
        // No video open: nothing
        await page.evaluate(() => { window.sportsDashcamApp.editorUI.close(); return window.sportsDashcamApp.editorUI.openField(); });
        await expect(dialog(page)).not.toHaveClass(/active/);
    });

    test('a broken editor storage: the field is still saved', async ({ page }) => {
        const result = await page.evaluate((field) => {
            localStorage.setItem('sportsDashcam_editor', '{broken');
            const warnings = [];
            console.warn = (...a) => warnings.push(String(a[0]));
            EditorDrawing.storeCalibration('c1', field);
            const saved = EditorDrawing.calibrationOf('c1').length;
            EditorDrawing.storeCalibration('c1', null);
            const removed = EditorDrawing.calibrationOf('c1');
            const setItem = Storage.prototype.setItem;
            Storage.prototype.setItem = () => { throw new Error('full'); };
            EditorDrawing.storeCalibration('c2', field);
            Storage.prototype.setItem = setItem;
            return { saved, removed, warnings };
        }, SOCCER);
        expect(result).toEqual({ saved: 105, removed: null, warnings: ['Could not save editor data:'] });
    });
});
