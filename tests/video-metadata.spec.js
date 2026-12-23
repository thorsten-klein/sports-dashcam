const { test, expect } = require('./test-config');
const fs = require('fs');

// Video Settings → Metadata: all the Studio has for a video, in one file.
// Saved on one device, loaded into the same video on another: the same
// Studio, with its live scenes, teams, drawings and voices. An offset puts it
// on another video of the same game.

const START = Date.UTC(2026, 11, 20, 15, 0, 0);

// A recorded full video (WebM, 3 s, camera cam2), with a Studio, a drawing,
// a voice, a team of the settings and a live scene with its own drawing.
const setup = async (page) => {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(async (START) => {
        const app = window.sportsDashcamApp;
        const canvas = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const ctx = canvas.getContext('2d');
        let n = 0;
        const timer = setInterval(() => { ctx.fillStyle = `hsl(${n++ * 9}, 80%, 50%)`; ctx.fillRect(0, 0, 160, 90); }, 33);
        const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
        const chunks = [];
        recorder.ondataavailable = e => chunks.push(e.data);
        recorder.start(250);
        await new Promise(r => setTimeout(r, 3000));
        await new Promise(r => { recorder.onstop = r; recorder.stop(); });
        clearInterval(timer);
        const blob = await WebmJoin.join([new Blob(chunks, { type: 'video/webm' })], 'video/webm');
        window.__blob = blob;
        await app.cacheManager.storeClip('fv_src', 'cam2', blob, { type: 'full-video', startTime: START, duration: 3 });
        const video = app.fullVideoManager.addFullVideo('cam2', 'Cam 2', { sessionId: 'fv_src', type: 'full-video', duration: 3, size: blob.size }, START);
        video.filename = 'Match';
        video.notes = 'Final';
        app.fullVideoManager.saveToStorage();
        window.__video = video;

        TeamLibrary.save([{ id: 'lib_e', name: 'Eagles', color: '#1e88e5', squad: [{ number: '7', name: 'Ann' }] }]);
        const a = Analysis.load('fv_src');
        a.teams = a.teams.slice(0, 1);
        Analysis.takeTeam(a.teams[0], TeamLibrary.team('lib_e'));
        const type = a.types.find(t => a.group(t.groupId)?.kind !== 'phase');
        a.addEvent(type.id, a.teams[0].id, 2).players = [`${a.teams[0].id}:7`];
        a.save('fv_src');
        const drawings = EditorDrawing.readStored();
        drawings.fv_src = { freezes: [{ id: 'f1', time: 2.5, duration: 1 }], drawings: [{ id: 'd1', tool: 'arrow', time: 2.5, color: '#FFFFFF', width: 4, points: [[0.1, 0.1], [0.5, 0.5]] }], calibration: null };
        // The live scene at 1.5 s, with its own drawing
        const scene = app.sceneManager.addScene('cam2', 'Cam 2', { filename: 'Goal', clipId: 'clip_t', duration: 1, preTagDuration: 0.5, postTagDuration: 0.5, label: 'B', details: { typeId: type.id, teamId: a.teams[0].id, players: [] } });
        scene.timestamp = new Date(START + 1000).toISOString();
        scene.notes = 'Header';
        app.sceneManager.saveToStorage();
        drawings.clip_t = { freezes: [], drawings: [{ id: 't1', tool: 'circle', time: 0.5, color: '#FFFFFF', width: 4, points: [[0.2, 0.2], [0.3, 0.3]] }], calibration: null };
        localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(drawings));
        await app.cacheManager.putVoice({ id: 'v1', clipId: 'fv_src', time: 1, duration: 1, blob: new Blob(['voice'], { type: 'audio/webm' }) });
        window.__sceneId = scene.id;
    }, START);
};

const openSettings = (page, sessionId) => page.evaluate((id) => {
    const app = window.sportsDashcamApp;
    app.itemSettings.open(app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === id), true);
}, sessionId);

const saveFile = async (page, testInfo) => {
    await openSettings(page, 'fv_src');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#saveMetadata').click()]);
    expect(download.suggestedFilename()).toBe('Match.metadata.json');
    const file = testInfo.outputPath('Match.metadata.json');
    await download.saveAs(file);
    await page.locator('#cancelItemSettings').click();
    return file;
};

// The video comes in by "From file (copy)" (as on another device)
const importCopy = (page) => page.evaluate(async () => {
    const app = window.sportsDashcamApp;
    await app.fullVideoUI.importVideos([new File([window.__blob], 'match.webm', { type: 'video/webm' })]);
    return app.fullVideoManager.getAllFullVideos().find(v => v.type === 'imported').sessionId;
});

const load = async (page, sessionId, file, { offset = null, ok = true } = {}) => {
    await openSettings(page, sessionId);
    if (offset !== null) {
        await page.locator('#metadataOffset').fill(offset);
        await page.locator('#metadataOffset').press('Tab');
    }
    await page.locator('#loadMetadataInput').setInputFiles(file);
    await expect(page.locator('#modalDialog')).toHaveClass(/active/);
    const message = await page.locator('#modalMessage').textContent();
    await page.locator(ok ? '#modalOk' : '#modalCancel').click();
    if (ok) await expect(page.locator('#toast')).toContainText('Loaded ', { timeout: 20000 });
    return message;
};

test.describe('Video metadata', () => {
    test('saved, then loaded into the imported video on another device: the same Studio', { tag: '@records' }, async ({ page }, testInfo) => {
        await setup(page);
        const file = await saveFile(page, testInfo);
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        expect(data).toMatchObject({ format: 'sports-dashcam-video', version: 1, video: { filename: 'Match', notes: 'Final', cameraId: 'cam2', start: START } });
        expect(data.tags.map(t => [t.label, t.notes, Boolean(t.own?.editor)])).toEqual([['B', 'Header', true]]);
        expect(data.teams.map(t => t.name)).toEqual(['Eagles']);
        expect(data.voices).toHaveLength(1);

        // "Another device": nothing of it here
        const before = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const kept = { analysis: Analysis.readAll().fv_src, editor: EditorDrawing.readStored().fv_src };
            await app.cacheManager.deleteVoices('fv_src');
            app.sceneManager.scenes = [];
            app.sceneManager.saveToStorage();
            TeamLibrary.save([]);
            localStorage.removeItem(Analysis.STORAGE_KEY);
            localStorage.removeItem(EditorDrawing.STORAGE_KEY);
            return kept;
        });
        const id = await importCopy(page);
        const message = await load(page, id, file);
        expect(message).toContain('The file is for "Match".');
        expect(message).toContain('Its 1 live scene is cut out of this video again.');
        await expect(page.locator('#toast')).toContainText('1 new team in the settings');
        await expect(page.locator('#toast')).toContainText('1 live scene');

        const after = await page.evaluate(async (id) => {
            const app = window.sportsDashcamApp;
            const video = app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === id);
            const scene = app.sceneManager.getAllScenes()[0];
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
            return {
                record: [video.filename, video.notes, video.cameraId, video.type, video.timestamp],
                analysis: Analysis.readAll()[id],
                editor: EditorDrawing.readStored()[id],
                voices: (await app.cacheManager.getVoices(id)).map(v => [v.time, v.id === 'v1']),
                library: TeamLibrary.load().map(t => t.name),
                scene: { id: scene.id, notes: scene.notes, label: scene.label, clip: Boolean(await app.cacheManager.getClip(scene.clipId)), own: EditorDrawing.readStored()[scene.clipId]?.drawings.length },
                events: app.editorUI.analysis.analysis.events.length
            };
        }, id);
        expect(after.record).toEqual(['Match', 'Final', 'cam2', 'full-video', START]);
        expect(after.analysis.events).toEqual(expect.arrayContaining(before.analysis.events));
        expect(after.analysis.teams).toEqual(before.analysis.teams);
        expect(after.editor).toEqual(before.editor);
        expect(after.voices).toEqual([[1, false]]); // a new id
        expect(after.library).toEqual(['Eagles']);
        expect(after.scene).toMatchObject({ notes: 'Header', label: 'B', clip: true, own: 1 });
        // Once the player knows its length
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.videoScenes().map(t => Math.round(t.time * 10) / 10))).toEqual([1.5]);
        // Its details are events once: the event of the file, and one from the scene
        expect(after.events).toBe(2);
        const again = await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()[0].id);
        expect(again).toBe(after.scene.id);

        // Loaded again: the scene is there already, nothing new
        await load(page, id, file);
        expect(await page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes().length)).toBe(1);
    });

    test('an offset: into another video of the game; times move, what is outside is left out', { tag: '@records' }, async ({ page }, testInfo) => {
        await setup(page);
        const file = await saveFile(page, testInfo);
        // A second camera's video of the game, MJPEG, 4 s, it began 1 s later
        await page.evaluate(async (START) => {
            const app = window.sportsDashcamApp;
            const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
            const frame = await new Promise(r => c.toBlob(r, 'image/jpeg'));
            await app.cacheManager.storeClip('fv_cam3', 'cam3', Array(40).fill(frame), { type: 'mjpeg-full-video', frameCount: 40, duration: 4, startTime: START + 1000 });
            const video = app.fullVideoManager.addFullVideo('cam3', 'Cam 3', { sessionId: 'fv_cam3', type: 'mjpeg-full-video', duration: 4, frameCount: 40 }, START + 1000);
            video.filename = 'Match';
            app.fullVideoManager.saveToStorage();
        }, START);
        const message = await load(page, 'fv_cam3', file, { offset: '-1' });
        expect(message).toContain('All times move by −1 s');
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const a = Analysis.readAll().fv_cam3;
            const scenes = app.sceneManager.getAllScenes().filter(t => t.cameraId === 'cam3');
            const video = app.fullVideoManager.getAllFullVideos().find(v => v.sessionId === 'fv_cam3');
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
            return {
                events: a.events.map(e => e.time),
                shapes: EditorDrawing.readStored().fv_cam3.drawings.map(d => d.time),
                voices: (await app.cacheManager.getVoices('fv_cam3')).map(v => v.time),
                tags: scenes.map(t => [t.id === window.__sceneId, a.imported.includes(t.id)]),
                lane: app.editorUI.videoScenes().map(t => Math.round(t.time * 10) / 10),
                type: video.type
            };
        });
        expect(result.events).toEqual([1]);
        expect(result.shapes).toEqual([1.5]);
        expect(result.voices).toEqual([0]);
        // The id is taken by the scene of the first video: a new one, its details are no new event
        expect(result.tags).toEqual([[false, true]]);
        expect(result.lane).toEqual([0.5]);
        expect(result.type).toBe('mjpeg-full-video');

        // Without the offset the scene is somewhere else here: cut again, but the cut fails
        await page.evaluate(() => {
            window.sportsDashcamApp.editorUI.close();
            window.sportsDashcamApp.cutSceneClip = async () => null;
        });
        await load(page, 'fv_cam3', file, { offset: '0' });
        await expect(page.locator('#toast')).toContainText('1 live scene could not be cut');

        // Much later: all of it is outside this video
        await load(page, 'fv_cam3', file, { offset: '-0:10' });
        await expect(page.locator('#toast')).toContainText('1 live scene is not in this video');
        expect(await page.evaluate(() => Analysis.readAll().fv_cam3.events)).toEqual([]);
    });

    test('the offset field: typed, the wheel, − and +; not a time: red, and loading stops', { tag: '@records' }, async ({ page }) => {
        await setup(page);
        await openSettings(page, 'fv_src');
        const input = page.locator('#metadataOffset');
        await expect(input).toHaveValue('00:00.00');
        await input.hover();
        await page.mouse.wheel(0, -100);
        await page.mouse.wheel(0, -100);
        await expect(input).toHaveValue('+00:02.00');
        await page.locator('#metadataOffsetMore').click();
        await expect(input).toHaveValue('+00:03.00');
        await page.locator('#metadataOffsetLess').click();
        await input.hover();
        await page.mouse.wheel(0, 100);
        await expect(input).toHaveValue('+00:01.00');
        await input.fill('72.23');
        await input.press('Tab');
        await expect(input).toHaveValue('+01:12.23');
        await input.fill('-12:52');
        await input.press('Tab');
        await expect(input).toHaveValue('-12:52.00');
        await input.fill('soon');
        await expect(input).toHaveClass(/invalid/);
        await page.locator('#loadMetadataInput').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
        await expect(page.locator('#modalMessage')).toContainText('The offset is not a time.');
        await page.locator('#modalOk').click();
        await input.press('Tab');
        await expect(input).toHaveValue('-12:52.00'); // the last good one
        await expect(input).not.toHaveClass(/invalid/);
        // Opened again: no offset
        await page.locator('#cancelItemSettings').click();
        await openSettings(page, 'fv_src');
        await expect(input).toHaveValue('00:00.00');
        expect(await page.evaluate(() => [VideoMetadata.parseOffset('+157'), VideoMetadata.parseOffset('2,5'), VideoMetadata.offsetText(-772), VideoMetadata.offsetText(5), VideoMetadata.clock(0)]))
            .toEqual([157, 2.5, '−12 min 52 s', '+5 s', '00:00.00']);
    });

    test('a wrong file: a clear message; Cancel changes nothing; another length is told', { tag: '@records' }, async ({ page }, testInfo) => {
        await setup(page);
        await openSettings(page, 'fv_src');
        for (const [text, message] of [['nope', 'no JSON'], ['{"format":"x"}', 'not a metadata file of a video'], ['{"format":"sports-dashcam-video","version":99}', 'newer version']]) {
            await page.locator('#loadMetadataInput').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(text) });
            await expect(page.locator('#modalMessage')).toContainText(message);
            await page.locator('#modalOk').click();
        }
        await page.locator('#cancelItemSettings').click();
        const file = testInfo.outputPath('long.json');
        fs.writeFileSync(file, JSON.stringify({ format: 'sports-dashcam-video', version: 1, video: { filename: 'Match', duration: 90 }, analysis: null, editor: null, voices: [], teams: [] }));
        const message = await load(page, 'fv_src', file, { ok: false });
        expect(message).toContain('That video is 1:30.00 long, this one 0:03.00');
        expect(await page.evaluate(() => Analysis.readAll().fv_src.events.length)).toBe(1);
        // Loaded: a file without a Studio and drawings takes them away
        fs.writeFileSync(file, JSON.stringify({ format: 'sports-dashcam-video', version: 1, video: { filename: 'Match', duration: 3 }, analysis: null, editor: null, voices: [], teams: [] }));
        await load(page, 'fv_src', file);
        expect(await page.evaluate(() => [Analysis.readAll().fv_src ?? null, EditorDrawing.readStored().fv_src ?? null])).toEqual([null, null]);
    });

    test('moved by an offset: a phase and the court from before the start begin at 0:00', { tag: '@records' }, async ({ page }) => {
        await setup(page);
        const result = await page.evaluate(() => {
            const a = Analysis.load('fv_src');
            const phase = a.types.find(t => a.group(t.groupId)?.kind === 'phase');
            const other = a.types.find(t => a.group(t.groupId)?.kind !== 'phase');
            a.events = [];
            a.addEvent(phase.id, null, 1);
            a.addEvent(other.id, null, 2);
            a.addEvent(other.id, null, 8);
            a.lineups = [{ teamId: a.teams[0].id, time: 0, players: ['7'] }, { teamId: a.teams[0].id, time: 3, players: ['8'] }];
            const moved = VideoMetadata.shiftAnalysis(a, -5, 2);
            return { events: moved.events.map(e => [e.typeId === phase.id ? 'phase' : 'other', e.time]), lineups: moved.lineups.map(l => [l.time, l.players]), same: VideoMetadata.shiftAnalysis(a, 0) === a };
        });
        expect(result.events).toEqual([['phase', 0]]);
        expect(result.lineups).toEqual([[0, ['8']]]);
        expect(result.same).toBe(true);
    });
});
