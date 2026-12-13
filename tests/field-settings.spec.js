const { test, expect } = require('./test-config');

// QuickEdit: press an entry of the "…" menu
async function menu(page, text) {
    await page.locator('#analysisRateMore').click();
    await page.locator('.context-menu-item', { hasText: text }).click();
}

// The field: placed in a full screen modal, for a camera (live), the
// Editor and each tag or full video. New videos get their camera's field.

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
    const type = (page, t) => page.locator(`#editorFieldDialog .choice-btn[data-type="${t}"]`);
    const corners = (page) => page.evaluate(() => window.sportsDashcamApp.editorUI.fieldDialog.corners.map(p => p.map(v => Math.round(v * 100) / 100)));

    test('Camera Settings: the field is placed on the live picture, full screen; saved with Save', async ({ page }) => {
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await expect(page.locator('#cameraFieldSummary')).toHaveText('None');
        await page.locator('#cameraFieldBtn').click();
        await expect(dialog(page)).toHaveClass(/active/);
        await expect(page.locator('#editorFieldTitle')).toHaveText('Field: Cam');

        // None: the picture shows, nothing to place
        await expect(page.locator('#editorFieldCanvas')).toBeVisible();
        await expect(page.locator('#fieldSetup')).toBeHidden();
        await expect(page.locator('#fieldReset')).toBeHidden();
        await expect(page.locator('#fieldInfo')).toHaveText('No field. Pick a field type to place one.');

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
            await new Promise(r => setTimeout(r, 300));
            return n;
        });
        expect(frames).toBeGreaterThan(3);

        await type(page, 'soccer').click();
        await page.locator('#saveEditorField').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        await expect(page.locator('#cameraFieldSummary')).toHaveText('Soccer (105 × 68 m)');

        // Cancel in Camera Settings: not saved
        await page.locator('#cancelCameraSettings').click();
        expect(await page.evaluate((i) => window.sportsDashcamApp.cameraManager.getCamera(i).field, id)).toBe(undefined);

        // Again, with Save
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        await type(page, 'indoor').click();
        await page.locator('#saveEditorField').click();
        await page.locator('#saveCameraSettings').click();
        const field = await page.evaluate((i) => window.sportsDashcamApp.cameraManager.getCamera(i).field, id);
        expect([field.length, field.width]).toEqual([40, 20]);

        // Cancelled placing keeps the field; Camera Settings closed meanwhile: nothing
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await expect(page.locator('#cameraFieldSummary')).toHaveText('Indoor (40 × 20 m)');
        await page.locator('#cameraFieldBtn').click();
        await page.locator('#closeEditorField').click();
        await expect(page.locator('#cameraFieldSummary')).toHaveText('Indoor (40 × 20 m)');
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
        test.skip(browserName === 'firefox', 'Firefox takes almost no frames of the test MJPEG stream');
        await page.evaluate((i) => window.sportsDashcamApp.cameraManager.updateCamera(i, { rotation: 90, mirrored: true }), id);
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        await type(page, 'soccer').click();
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
            d.setType('soccer');
            const before = d.aspect;
            picture = true;
            await new Promise(r => setTimeout(r, 200));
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
        await type(page, 'custom').click();
        await type(page, 'custom').click(); // the same again: no step
        await expect(page.locator('#fieldReset')).toBeVisible();
        await expect(page.locator('#fieldSetup')).toBeVisible();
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

        // Reset: corners back, type and size stay
        await page.locator('#fieldReset').click();
        expect(await corners(page)).toEqual(start);
        await expect(type(page, 'custom')).toHaveClass(/active/);
        await expect(page.locator('#fieldLength')).toHaveValue('50');

        // Undo: the reset, the size, the drag, the type
        await page.locator('#fieldUndo').click();
        expect(await corners(page)).toEqual(dragged);
        await page.locator('#fieldUndo').click();
        await expect(page.locator('#fieldLength')).toHaveValue('105');
        await page.locator('#fieldUndo').click();
        expect(await corners(page)).toEqual(start);
        await page.locator('#fieldUndo').click();
        await expect(type(page, 'none')).toHaveClass(/active/);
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
        await type(page, 'soccer').click();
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

    test('Custom: a grid of square cells, no center circle', async ({ page }) => {
        const steps = await page.evaluate(() => [[105, 68], [40, 20], [12, 8], [500, 300], [3, 2]].map(([l, w]) => EditorFieldDialog.gridStep(l, w)));
        expect(steps).toEqual([10, 5, 1, 50, 1]);
        await page.locator(`#camera-${id} [data-action="settings"]`).click();
        await page.locator('#cameraFieldBtn').click();
        await type(page, 'custom').click();
        const lines = await page.evaluate(() => {
            const d = window.sportsDashcamApp.editorUI.fieldDialog;
            const count = { moveTo: 0, arcs: 0 };
            const ctx = d.ctx;
            const moveTo = ctx.moveTo;
            ctx.moveTo = function (...a) { count.moveTo++; return moveTo.apply(this, a); };
            d.render();
            ctx.moveTo = moveTo;
            return count.moveTo;
        });
        // 105 × 68 m, 10 m cells: 10 lines across, 6 along
        expect(lines).toBe(16);
        expect(await page.evaluate(() => EditorFieldDialog.describe({ length: 50, width: 30 }))).toBe('Custom (50 × 30 m)');
        await page.locator('#cancelEditorField').click();
    });

    test('new tags and full videos get the camera field; Video Settings change it, the name, category and notes', async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox records too few frames of the test MJPEG stream');
        await page.evaluate(({ i, field }) => window.sportsDashcamApp.cameraManager.updateCamera(i, { field }), { i: id, field: SOCCER });
        await page.locator('#startRecordingBtn').click();
        await page.waitForTimeout(2500);
        await page.evaluate(() => window.sportsDashcamApp.recordingController.tagAllRecordingCameras('A'));
        await page.waitForTimeout(2500);
        await page.locator('#startRecordingBtn').click();
        const ids = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return { tag: app.tagManager.getAllTags()[0], video: app.fullVideoManager.getAllFullVideos()[0] };
        });
        const fieldOf = (clipId) => page.evaluate((c) => EditorDrawing.calibrationOf(c), clipId);
        expect((await fieldOf(ids.tag.clipId)).length).toBe(105);
        expect((await fieldOf(ids.video.sessionId)).length).toBe(105);
        // Wait for the clip (after the post-tag time)
        await expect.poll(() => page.evaluate((c) => window.sportsDashcamApp.cacheManager.getClip(c).then(Boolean), ids.tag.clipId), { timeout: 10000 }).toBe(true);

        // Video Settings of the tag
        await page.locator('#tagsTab').click();
        await page.locator(`#tag-${ids.tag.id} .tag-settings`).click();
        await expect(page.locator('#itemSettingsDialog')).toHaveClass(/active/);
        await expect(page.locator('#itemSettingsName')).toHaveValue(ids.tag.filename);
        await expect(page.locator('#itemFieldSummary')).toHaveText('Soccer (105 × 68 m)');
        await expect(page.locator('#itemSettingsCategoryGroup')).toBeVisible();
        // Place the field on a still of the video (MJPEG: its first frame)
        await page.locator('#itemFieldBtn').click();
        await expect(dialog(page)).toHaveClass(/active/);
        await type(page, 'none').click();
        await page.locator('#saveEditorField').click();
        await expect(page.locator('#itemFieldSummary')).toHaveText('None');
        await page.locator('#itemSettingsName').fill('Goal');
        await page.locator('#itemSettingsCategories .player-tag-btn', { hasText: 'B' }).click();
        await page.locator('#itemSettingsNotes').fill('Header by 9');
        await page.locator('#saveItemSettings').click();
        await expect(page.locator('#itemSettingsDialog')).not.toHaveClass(/active/);
        const tag = await page.evaluate((t) => window.sportsDashcamApp.tagManager.getTag(t), ids.tag.id);
        expect([tag.filename, tag.label, tag.notes]).toEqual(['Goal', 'B', 'Header by 9']);
        expect(await fieldOf(ids.tag.clipId)).toBe(null);
        await expect(page.locator(`#tag-${ids.tag.id} .tag-notes span`).last()).toHaveText('Header by 9');
        await expect(page.locator(`#tag-${ids.tag.id} .tag-category-indicator`)).toHaveText('B');

        // Cancel, close, and a click next to it change nothing
        await page.locator(`#tag-${ids.tag.id} .tag-settings`).click();
        await page.locator('#itemSettingsName').fill('Nope');
        await page.locator('#cancelItemSettings').click();
        await page.locator(`#tag-${ids.tag.id} .tag-settings`).click();
        await page.locator('#closeItemSettings').click();
        await page.locator(`#tag-${ids.tag.id} .tag-settings`).click();
        await page.locator('#itemSettingsDialog').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('#itemSettingsDialog')).not.toHaveClass(/active/);
        await page.evaluate(() => window.sportsDashcamApp.itemSettings.save()); // closed: nothing
        expect((await page.evaluate((t) => window.sportsDashcamApp.tagManager.getTag(t), ids.tag.id)).filename).toBe('Goal');

        // Video Settings of the full video: no category; an empty name keeps the old one
        await page.locator('#fullVideosTab').click();
        await page.locator(`#fullvideo-${ids.video.id} .tag-settings`).click();
        await expect(page.locator('#itemSettingsCategoryGroup')).toBeHidden();
        await page.locator('#itemSettingsName').fill('');
        await page.locator('#itemSettingsNotes').fill('First half');
        await page.locator('#saveItemSettings').click();
        const video = await page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0]);
        expect([video.filename, video.notes]).toEqual([ids.video.filename, 'First half']);
        await expect(page.locator(`#fullvideo-${ids.video.id} .tag-notes span`).last()).toHaveText('First half');
    });

    test('Video Settings: labels in use show grey; a click puts one on or off; + makes a new one', async ({ page }) => {
        const tagId = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const other = app.tagManager.addTag('cam1', 'Cam', { filename: 'Other', clipId: 'c_other', label: 'A' });
            app.tagManager.updateTag(other.id, { labels: ['Goal', 'Corner'] });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Mine', clipId: 'c_mine', label: 'A' });
            app.tagManager.updateTag(tag.id, { labels: ['Corner'] });
            app.tagUI.renderTag(app.tagManager.getTag(other.id));
            app.tagUI.renderTag(app.tagManager.getTag(tag.id));
            app.tagUI.refreshLabelFilters();
            app.tagUI.updateTagsEmptyState();
            return tag.id;
        });
        await page.locator('#tagsTab').click();
        await page.locator(`#tag-${tagId} .tag-settings`).click();
        const chips = page.locator('#itemSettingsLabels .label-filter');
        await expect(chips).toHaveText(['Corner', 'Goal']);
        await expect(chips.nth(0)).toHaveClass(/active/);
        await expect(chips.nth(1)).not.toHaveClass(/active/);

        // On and off
        await chips.nth(1).click();
        await expect(chips.nth(1)).toHaveClass(/active/);
        await chips.nth(0).click();
        await expect(chips.nth(0)).not.toHaveClass(/active/);

        // + : a new label; a known one in other case is used as it is; empty or cancelled: nothing
        const add = async (text) => {
            await page.locator('#itemLabelAdd').click();
            await expect(page.locator('#modalDialog')).toHaveClass(/active/);
            if (text === null) {
                await page.locator('#modalCancel').click();
            } else {
                await page.locator('#modalInput').fill(text);
                await page.locator('#modalOk').click();
            }
            await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
        };
        await add('  Free kick ');
        await add('corner');
        await add('Goal'); // already on: stays once
        await add('   ');
        await add(null);
        await expect(chips).toHaveText(['Corner', 'Free kick', 'Goal']);
        await expect(page.locator('#itemSettingsLabels .label-filter.active')).toHaveText(['Corner', 'Free kick', 'Goal']);
        // Switched off and used nowhere else: gone at once
        await add('Wrong');
        await chips.filter({ hasText: 'Wrong' }).click();
        await expect(chips).toHaveText(['Corner', 'Free kick', 'Goal']);

        await page.locator('#saveItemSettings').click();
        const labels = await page.evaluate((t) => window.sportsDashcamApp.tagManager.getTag(t).labels, tagId);
        expect(labels).toEqual(['Goal', 'Free kick', 'Corner']);
        // The filters know the new label
        await expect(page.locator('#tagLabelFilters .label-filter')).toHaveText(['Corner', 'Free kick', 'Goal']);

        // Only this tag has "Free kick": off, it is gone. "Goal" is used by the other tag: it stays
        await page.locator(`#tag-${tagId} .tag-settings`).click();
        await chips.filter({ hasText: 'Free kick' }).click();
        await chips.filter({ hasText: 'Goal' }).click();
        await expect(chips).toHaveText(['Corner', 'Goal']);
        await page.locator('#cancelItemSettings').click();

        // Dialog closed while the label is typed: nothing
        await page.locator(`#tag-${tagId} .tag-settings`).click();
        await page.locator('#itemLabelAdd').click();
        await page.evaluate(() => window.sportsDashcamApp.itemSettings.close());
        await page.locator('#modalInput').fill('Late');
        await page.locator('#modalOk').click();
        expect(await page.evaluate((t) => window.sportsDashcamApp.tagManager.getTag(t).labels, tagId)).not.toContain('Late');
    });

    test('project labels: made in Settings → Project; filters and Video Settings offer them', async ({ page }) => {
        const tagId = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'T', clipId: 'c_t', label: 'A' });
            app.tagUI.renderTag(tag);
            app.tagUI.updateTagsEmptyState();
            return tag.id;
        });
        const add = async (text) => {
            await page.locator('#projectLabelAdd').click();
            if (text === null) {
                await page.locator('#modalCancel').click();
            } else {
                await page.locator('#modalInput').fill(text);
                await page.locator('#modalOk').click();
            }
            await expect(page.locator('#modalDialog')).not.toHaveClass(/active/);
        };
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await add('Training');
        await add(' Match ');
        await add('training'); // known: not twice
        await add('');
        await add(null);
        await add('Old');
        const chips = page.locator('#projectLabels .label-chip');
        await expect(chips).toHaveText(['Match×', 'Old×', 'Training×']);
        await chips.nth(1).locator('.label-remove').click();
        await expect(chips).toHaveText(['Match×', 'Training×']);
        await page.locator('#saveSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.labels)).toEqual(['Match', 'Training']);
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sportsDashcam_settings')).labels)).toEqual(['Match', 'Training']);

        // Filters show them, before any video has them
        await expect(page.locator('#tagLabelFilters .label-filter')).toHaveText(['Match', 'Training']);
        await expect(page.locator('#fullVideoLabelFilters .label-filter')).toHaveText(['Match', 'Training']);
        // Video Settings offers them grey
        await page.locator('#tagsTab').click();
        await page.locator(`#tag-${tagId} .tag-settings`).click();
        await expect(page.locator('#itemSettingsLabels .label-filter')).toHaveText(['Match', 'Training']);
        await expect(page.locator('#itemSettingsLabels .label-filter.active')).toHaveCount(0);
        await page.locator('#cancelItemSettings').click();

        // Cancel in Settings: no change
        await page.locator('#settingsBtn').click();
        await page.locator('#projectSettingsTab').click();
        await add('Nope');
        await page.locator('#cancelSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.labels)).toEqual(['Match', 'Training']);
    });

    test('Video Settings: the field of a WebM video, a missing video, a video that cannot play', async ({ page }) => {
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

            // A tag whose video is gone
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Gone', clipId: 'clip_gone', label: 'A' });
            app.itemSettings.open(tag);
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
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Open', clipId: 'clip_open', label: 'A', isMjpeg: true });
            await app.editorUI.open(tag, { show: false });
            app.setClipField('clip_open', field);
            const shown = Boolean(app.editorUI.board.field);
            // Placing the field of a video that closed meanwhile: nothing changes
            app.itemSettings.open(tag);
            const placing = app.itemSettings.placeField();
            await new Promise(r => setTimeout(r, 200));
            app.itemSettings.close();
            app.editorUI.fieldDialog.save();
            await placing;
            return { shown, stored: EditorDrawing.calibrationOf('clip_open').length };
        }, SOCCER);
        expect(result).toEqual({ shown: true, stored: 105 });
    });

    test('a scene tagged in a full video gets the field of the full video', async ({ page }) => {
        const field = await page.evaluate(async (soccer) => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160; c.height = 90;
            const frames = [];
            for (let i = 0; i < 30; i++) frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            await app.cacheManager.storeClip('fullvideo_x', 'cam1', frames, { type: 'mjpeg-full-video', frameCount: 30, duration: 3 });
            EditorDrawing.storeCalibration('fullvideo_x', soccer);
            const clip = await app.cacheManager.getClip('fullvideo_x');
            app.playerControls = { player: { time: 1 } };
            const source = { clipId: 'fullvideo_x', cameraName: 'Cam', timestamp: Date.now(), isFullVideo: true };
            const tag = await app.tagFullVideoScene(source, clip, 'A');
            // Without a field: none
            EditorDrawing.storeCalibration('fullvideo_x', null);
            const plain = await app.tagFullVideoScene(source, clip, 'B');
            return [EditorDrawing.calibrationOf(tag.clipId)?.length, EditorDrawing.calibrationOf(plain.clipId)];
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
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'Ed', clipId: 'clip_ed', label: 'A', isMjpeg: true });
            await app.editorUI.open(tag);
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
