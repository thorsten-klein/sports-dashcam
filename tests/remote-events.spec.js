const { test, expect } = require('./test-config');
const { mockLibraries } = require('./fake-peerjs');

// The phone remote: the Scenes tab (phases and events), and the editable layout.

test.describe('base', () => {
    test('a phone adds phases and events to the videos being recorded', async ({ page }) => {
        await mockLibraries(page);
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const ids = await page.evaluate(() => ['Field', 'Goal'].map(name => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera(name, DemoCamera.URL, { type: 'demo' });
            app.cameraController.renderCamera(camera);
            return camera.id;
        }));
        await expect.poll(() => page.evaluate((ids) => ids.every(id => window.sportsDashcamApp.cameraReady.get(id)), ids), { timeout: 10000 }).toBe(true);
        await page.evaluate(() => { RemoteHub.CHECK_MS = 200; return window.sportsDashcamApp.remoteHub.start(); });
        await page.evaluate(() => {
            const hub = window.sportsDashcamApp.remoteHub;
            const conn = new window.__FakeConn(hub.baseId);
            conn.open = true;
            window.__phone = conn;
            hub.peer.emit('connection', conn);
            conn.emit('data', { type: 'hello', phone: 'phone-1', name: 'Anna' });
        });
        const setups = () => page.evaluate(() => window.__phone.sent.filter(m => m.type === 'tags').map(m => m.events));
        const send = (message) => page.evaluate((m) => {
            window.__phone.emit('data', { type: 'event', ...m });
            return window.__phone.sent.filter(s => s.type === 'event').at(-1);
        }, message);
        const saved = () => page.evaluate((ids) => {
            const all = Analysis.readAll();
            const videos = window.sportsDashcamApp.fullVideoManager.getAllFullVideos();
            return ids.map(id => (all[videos.find(v => v.cameraId === id).id]?.events || []).map(e => [e.typeId, e.teamId]));
        }, ids);

        // The phone gets the bars, their types and the teams
        const [first] = await setups();
        expect(first.groups.map(g => [g.id, g.kind])).toEqual([['phases', 'phase'], ['events', 'moment']]);
        expect(first.types).toHaveLength(14);
        expect(first.teams.map(t => [t.name, t.players.length])).toEqual([['Team A', 14], ['Team B', 14]]);
        // Nothing records
        expect(await send({ typeId: 'goal', teamId: 'team-a' })).toEqual({ type: 'event', result: 'none' });

        await page.evaluate((ids) => Promise.all(ids.map(id => window.sportsDashcamApp.recordingController.toggleRecording(id))), ids);
        const recording = () => page.evaluate(() => window.__phone.sent.filter(m => m.type === 'recording').map(m => m.on));
        await expect.poll(recording).toEqual([false, true]); // told at once, and when it starts
        await page.waitForTimeout(1500);
        // A goal: in the videos of both cameras; the base tells who, with Undo
        expect(await send({ typeId: 'goal', teamId: 'team-b' })).toEqual({ type: 'event', result: 'added', name: 'Goal', team: 'Team B' });
        expect(await saved()).toEqual([[['goal', 'team-b']], [['goal', 'team-b']]]);
        const toast = page.locator('.toast', { hasText: 'Added: Goal by Anna' });
        await expect(toast).toBeVisible();
        // Undo of the only event: nothing is left
        await toast.locator('button', { hasText: 'Undo' }).click();
        expect(await page.evaluate((ids) => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().map(v => Analysis.has(v.id)), ids)).toEqual([false, false]);
        await send({ typeId: 'goal', teamId: 'team-b' });
        // A double tap counts once
        expect(await send({ typeId: 'goal', teamId: 'team-b' })).toEqual({ type: 'event', result: 'already', name: 'Goal' });
        // A phase; it goes on; its end; no phase to end. No team: that is fine too
        expect((await send({ endGroup: 'phases' })).result).toBe('idle');
        expect(await send({ typeId: 'offense' })).toEqual({ type: 'event', result: 'added', name: 'Offense' });
        await page.waitForTimeout(1100);
        expect((await send({ typeId: 'offense' })).result).toBe('already');
        // Undo of the phase: what the base added later stays
        const live = (typeId) => page.evaluate(([id, typeId]) => {
            const { liveEvents } = window.sportsDashcamApp;
            if (!liveEvents.clipId) liveEvents.prepare(id, Date.now());
            liveEvents.change(a => a.addEvent(typeId, 'team-a', liveEvents.at));
        }, [ids[0], typeId]);
        await live('throw-in');
        await page.locator('.toast', { hasText: 'Added: Offense by Anna' }).locator('button', { hasText: 'Undo' }).click();
        expect(await saved()).toEqual(Array(2).fill([['goal', 'team-b'], ['throw-in', 'team-a']]));
        await send({ typeId: 'offense' });
        await page.waitForTimeout(200); // not at the same moment
        expect(await send({ endGroup: 'phases' })).toEqual({ type: 'event', result: 'added', name: 'End of the phase' });
        expect((await saved()).map(list => list.map(e => e[0]))).toEqual(Array(2).fill(['goal', 'throw-in', 'offense', 'end']));

        // The base has loaded the events before: its next one keeps the one of the phone
        await send({ typeId: 'foul', teamId: 'team-a' });
        await live('corner-kick');
        expect((await saved()).map(list => list.map(e => e[0]).sort())).toEqual(Array(2).fill(['corner-kick', 'end', 'foul', 'goal', 'offense', 'throw-in']));

        // With players (one that does not exist is left out), at the time of the tap: 1 s ago
        await send({ typeId: 'penalty', teamId: 'team-b', players: ['team-b:7', 'team-b:99'], ago: 1000 });
        const penalty = await page.evaluate((id) => {
            const video = window.sportsDashcamApp.fullVideoManager.getAllFullVideos().find(v => v.cameraId === id);
            const { time, players } = Analysis.load(video.id).events.find(e => e.typeId === 'penalty');
            return { players, ago: Date.now() - video.timestamp - time * 1000 };
        }, ids[0]);
        expect(penalty.players).toEqual(['team-b:7']);
        expect(penalty.ago).toBeGreaterThanOrEqual(1000);
        expect(penalty.ago).toBeLessThan(1900);

        // A substitution: in both videos, and the phone knows who is on the court. Again: they are on already
        const sub = { teamId: 'team-b', out: [], into: ['3', '4', '99'] };
        expect(await send(sub)).toEqual({ type: 'event', result: 'added', name: 'Substitution', team: 'Team B' });
        const courts = () => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos().map(v => Analysis.load(v.id).lineups.map(l => l.players)));
        expect(await courts()).toEqual([[['3', '4']], [['3', '4']]]);
        await expect.poll(async () => (await setups()).at(-1).lineups.map(l => l.players)).toEqual([['3', '4']]);
        expect(await send(sub)).toEqual({ type: 'event', result: 'already', name: 'Substitution' });
        expect((await send({ ...sub, teamId: 'nobody' })).result).toBe('unknown');
        await page.waitForTimeout(100);
        expect((await send({ teamId: 'team-b', out: ['3'], into: ['5'] })).result).toBe('added');
        expect((await courts())[0]).toEqual([['3', '4'], ['4', '5']]);
        await live('kick-off'); // the base keeps it with its next event
        expect((await courts())[0]).toHaveLength(2);

        // Linked to one camera: only its video
        await page.evaluate((id) => window.sportsDashcamApp.remoteHub._save('phone-1', { cameraId: id }), ids[1]);
        await send({ typeId: 'highlight', teamId: 'team-a' });
        expect((await saved()).map(list => list.some(e => e[0] === 'highlight'))).toEqual([false, true]);

        // Another event type: the phone gets its new buttons. One that is gone: it hears it
        const count = (await setups()).length;
        await page.evaluate(() => {
            const { liveEvents } = window.sportsDashcamApp;
            liveEvents.videos.forEach(({ id }) => {
                const a = Analysis.load(id);
                a.types.find(t => t.id === 'kick-in').name = 'Side line';
                a.save(id);
            });
        });
        await expect.poll(async () => (await setups()).at(-1).types.find(t => t.id === 'kick-in').name).toBe('Side line');
        expect(await send({ typeId: 'nothing' })).toEqual({ type: 'event', result: 'unknown' });
        expect((await setups()).length).toBeGreaterThan(count + 1);
        // Its camera stops, the other one still records: not recording for this phone
        await page.evaluate((id) => window.sportsDashcamApp.recordingController.toggleRecording(id), ids[1]);
        await expect.poll(recording).toEqual([false, true, false]);
        // Disabled: it adds nothing
        await page.evaluate(() => window.sportsDashcamApp.remoteHub.setDisabled('phone-1', true));
        expect((await send({ typeId: 'goal' })).result).toBe('none');
        // The link is closed meanwhile: no answer
        const sent = await page.evaluate(() => { window.__phone.open = false; return window.__phone.sent.length; });
        await send({ typeId: 'goal' });
        expect(await page.evaluate(() => window.__phone.sent.length)).toBe(sent);
    });
});

test.describe('phone', () => {
    const type = (id, groupId, name, color = '#22c55e') => ({ id, groupId, name, color });
    const phases = { id: 'phases', name: 'Phases', kind: 'phase' };
    const moments = { id: 'events', name: 'Events', kind: 'moment' };
    const types = [type('offense', 'phases', 'Offense'), type('defense', 'phases', 'Defense', '#ef4444'), type('goal', 'events', 'Goal', '#facc15'), type('foul', 'events', 'Foul')];
    const players = [{ number: '7', name: 'Mia' }, { number: '9', name: '' }];
    const teams = [{ id: 'team-a', name: 'Lions', color: '#0ea5e9', players }, { id: 'team-b', name: 'Tigers', color: '#f43f5e', players }];
    const events = { groups: [phases, moments], types, teams };
    const tiles = (page) => page.locator('#phoneRemoteButtons .phone-remote-tile');
    const tile = (page, id) => page.locator(`#phoneRemoteButtons [data-id="${id}"]`);
    const last = (page) => page.evaluate(() => window.__conns.at(-1).sent.at(-1));
    const emit = (page, message) => page.evaluate((m) => window.__conns.at(-1).emit('data', m), message);

    async function connect(page) {
        await page.waitForFunction(() => window.__conns && window.__conns.length === 1);
        await page.evaluate(() => { const c = window.__conns[0]; c.open = true; c.emit('open'); });
        await emit(page, { type: 'tags', tags: ['A', 'B', 'C', 'D'].map(label => ({ label, color: '#0ea5e9' })), events });
    }

    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('/?remote=sdc-base');
        await connect(page);
    });

    /** Drag a button (or its corner) to a place. */
    async function drag(page, id, corner, to) {
        const box = await tile(page, id).boundingBox();
        const x = corner ? box.x + box.width - 8 : box.x + box.width / 2;
        const y = corner ? box.y + box.height - 8 : box.y + box.height * 0.6; // not on its eye
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move((x + to.x) / 2, (y + to.y) / 2);
        await page.mouse.move(to.x, to.y, { steps: 4 });
        await page.mouse.up();
    }

    test('two tabs: a phase starts at once; an event asks for team and players; the answers', async ({ page }) => {
        await expect(page.locator('.phone-remote-tab.active')).toContainText('Scenes');
        await expect(tiles(page)).toHaveText(['Scene A', 'Scene B', 'Scene C', 'Scene D']);
        await page.locator('.phone-remote-tab', { hasText: 'Events' }).click();
        await expect(tiles(page)).toHaveText(['Offense', 'Defense', 'End phase', 'Goal', 'Foul', 'Substitution']);
        await expect(page.locator('#phoneRemoteChips')).toBeHidden();

        const dialog = page.locator('#analysisPickerDialog');
        await tile(page, 'offense').click();
        expect(await last(page)).toEqual({ type: 'event', typeId: 'offense', teamId: 'team-a' });
        await expect(dialog).not.toHaveClass(/active/);
        await tile(page, 'end:phases').click();
        expect(await last(page)).toEqual({ type: 'event', endGroup: 'phases' });
        // A goal: team and player. Its time is the time of the tap
        await tile(page, 'goal').click();
        await expect(dialog).toHaveClass(/active/);
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Who? Goal');
        await expect(page.locator('#analysisPickerTeams button')).toHaveText(['Lions', 'Tigers']);
        await page.waitForTimeout(500);
        await page.locator('#analysisPickerTeams button', { hasText: 'Tigers' }).click();
        await page.locator('#analysisPickerBody [data-player="7"]').click();
        await page.locator('#analysisPickerOk').click();
        await expect(dialog).not.toHaveClass(/active/);
        const goal = await last(page);
        expect(goal).toEqual({ type: 'event', typeId: 'goal', teamId: 'team-b', players: ['team-b:7'], ago: expect.any(Number) });
        expect(goal.ago).toBeGreaterThanOrEqual(500);
        // Cancel: no event. Nobody picked: that is fine
        await tile(page, 'foul').click();
        await page.locator('#analysisPickerCancel').click();
        expect((await last(page)).typeId).toBe('goal');
        await tile(page, 'foul').click();
        await page.locator('#analysisPickerOk').click();
        expect(await last(page)).toMatchObject({ typeId: 'foul', teamId: 'team-a', players: [] });
        // A team picked above the tabs: only its players are asked; phases are for it
        const team = page.locator('.phone-remote-team');
        await expect(team).toHaveText(['None', 'Lions', 'Tigers']);
        await expect(page.locator('#phoneRemoteTeamNote')).toContainText('None: each event asks for its team. Phases are for Lions.');
        await expect(page.locator('.phone-remote-team.active')).toHaveText('None');
        await team.filter({ hasText: 'Tigers' }).click();
        await expect(page.locator('.phone-remote-team.active')).toHaveText('Tigers');
        await tile(page, 'defense').click();
        expect(await last(page)).toEqual({ type: 'event', typeId: 'defense', teamId: 'team-b' });
        await tile(page, 'foul').click();
        await expect(page.locator('#analysisPickerTeams button')).toHaveText(['Tigers']);
        await page.locator('#analysisPickerBody [data-player="9"]').click();
        await page.locator('#analysisPickerOk').click();
        expect(await last(page)).toMatchObject({ typeId: 'foul', teamId: 'team-b', players: ['team-b:9'] });
        // A substitution of this team: out who is on the court, in who is not. Nobody picked, or Cancel: nothing
        await emit(page, { type: 'tags', tags: [], events: { ...events, lineups: [{ teamId: 'team-b', time: 3, players: ['7'] }] } });
        const sub = async (...players) => {
            await tile(page, 'substitution').click();
            await expect(page.locator('#analysisPickerTitle')).toHaveText('Substitution');
            for (const [kind, player] of players) await page.locator(`#analysisPickerBody [data-kind="${kind}"] [data-player="${player}"]`).click();
        };
        await sub();
        await page.locator('#analysisPickerOk').click();
        await sub();
        await page.locator('#analysisPickerCancel').click();
        expect((await last(page)).typeId).toBe('foul');
        await sub(['out', '7'], ['in', '9']);
        await page.locator('#analysisPickerOk').click();
        expect(await last(page)).toEqual({ type: 'event', teamId: 'team-b', out: ['7'], into: ['9'], ago: expect.any(Number) });
        // Do not ask for the players: with a team picked nothing is asked
        await page.locator('#settingsBtn').click();
        await page.locator('#phoneRemoteAskPlayers').click();
        await page.locator('#phoneRemoteSettingsDone').click();
        await tile(page, 'goal').click();
        expect(await last(page)).toEqual({ type: 'event', typeId: 'goal', teamId: 'team-b', ago: expect.any(Number) });
        await expect(dialog).not.toHaveClass(/active/);
        // Kept after a reload
        await page.reload();
        await page.evaluate(() => window.phoneRemotePage.addEvent({ id: 'goal', name: 'Goal' })); // too early
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Not connected');
        await expect(page.locator('#phoneRemoteStatus')).toHaveAttribute('data-state', 'off'); // no connection: red
        await connect(page);
        await expect(page.locator('.phone-remote-team.active')).toHaveText('Tigers');
        await team.first().click();
        await expect(page.locator('.phone-remote-team.active')).toHaveText('None');
        // No team picked: only the team is asked, a tap on it is all
        await expect(page.locator('#phoneRemoteAskPlayers')).not.toBeChecked();
        await tile(page, 'goal').click();
        await expect(page.locator('#analysisPickerTitle')).toHaveText('Which team? Goal');
        await expect(page.locator('#analysisPickerOk')).toBeHidden();
        await page.locator('#analysisPickerTeams button', { hasText: 'Tigers' }).click();
        expect(await last(page)).toMatchObject({ typeId: 'goal', teamId: 'team-b', players: [] });

        const status = page.locator('#phoneRemoteStatus');
        for (const [answer, text] of [
            [{ result: 'added', name: 'Goal', team: 'Tigers' }, 'Added: Goal · Tigers'],
            [{ result: 'added', name: 'End of the phase' }, 'Added: End of the phase'],
            [{ result: 'already', name: 'Offense' }, 'Already Offense'],
            [{ result: 'idle' }, 'No phase to end'],
            [{ result: 'unknown' }, 'Not added: this button is gone on the base'],
            [{ result: 'none' }, 'No scene saved: no camera is recording']
        ]) {
            await emit(page, { type: 'event', ...answer });
            await expect(status).toHaveText(text);
        }
        // The answer shows some seconds, then the state again
        await emit(page, { type: 'recording', on: false });
        await expect(status).toHaveText('Connected. Not recording.');
        await expect(status).toHaveAttribute('data-state', 'waiting'); // yellow
        await tile(page, 'goal').click(); // it does not ask then
        await expect(status).toHaveText('No scene saved: no camera is recording');
        await expect(dialog).not.toHaveClass(/active/);
        await emit(page, { type: 'recording', on: true });
        await expect(status).toHaveText('Connected and Recording. Ready for scenes.');
        await expect(status).toHaveAttribute('data-state', 'ready'); // green
        await page.evaluate(() => { PhoneRemotePage.BRIEF_MS = 300; });
        await emit(page, { type: 'withScenes', label: 'A', count: 1 });
        await expect(status).toHaveText('Scene saved: A (1 camera)');
        await expect(status).toHaveText('Connected and Recording. Ready for scenes.');
        await emit(page, { type: 'disabled', disabled: true });
        await emit(page, { type: 'event', result: 'none' });
        await expect(status).toHaveText('Disabled on the base');
        const before = await page.evaluate(() => window.__conns[0].sent.length);
        await tile(page, 'goal').click();
        await tile(page, 'substitution').click();
        await expect(dialog).not.toHaveClass(/active/);
        expect(await page.evaluate(() => window.__conns[0].sent.length)).toBe(before);

        // Two phase bars: each has its own end. No team: nothing to ask
        await emit(page, { type: 'disabled', disabled: false });
        const two = { groups: [phases, { ...phases, id: 'press', name: 'Pressing' }, moments], types, teams: [] };
        await emit(page, { type: 'tags', tags: [], events: two });
        await expect(team.first()).toBeHidden();
        await expect(tiles(page)).toHaveText(['Offense', 'Defense', 'End: Phases', 'End: Pressing', 'Goal', 'Foul']);
        await tile(page, 'offense').click();
        expect((await last(page)).teamId).toBeUndefined();
        await tile(page, 'goal').click();
        expect(await last(page)).toEqual({ type: 'event', typeId: 'goal', ago: expect.any(Number) });
    });

    test('the layout: a grid; move, trade places, resize, hide, Reset; kept for each tab', async ({ page }) => {
        const edit = page.locator('#phoneRemoteEdit');
        const done = page.locator('#phoneRemoteDone');
        const tab = (name) => page.locator('.phone-remote-tab', { hasText: name }).click();
        // Each button: [line, column, width, height] in the grid
        const cells = () => tiles(page).evaluateAll(list => Object.fromEntries(list.map(b => [b.dataset.id,
            [b.style.gridRowStart, b.style.gridColumnStart, b.style.gridColumnEnd, b.style.gridRowEnd].map(v => Number(v.replace('span ', '')))])));
        // Drag by columns and lines
        const by = async (id, corner, columns, lines) => {
            const [box, [, , w, h]] = [await tile(page, id).boundingBox(), (await cells())[id]];
            const from = corner ? [box.x + box.width - 8, box.y + box.height - 8] : [box.x + box.width / 2, box.y + box.height * 0.6];
            await drag(page, id, corner, { x: from[0] + columns * (box.width + 8) / w, y: from[1] + lines * (box.height + 8) / h });
        };
        // The grid needs a free place: no Substitution button here
        const hideSub = () => page.evaluate(() => window.phoneRemotePage.boxes.get('tags').setHidden(['substitution']));
        const normal = { offense: [1, 1, 4, 2], defense: [1, 5, 4, 2], 'end:phases': [3, 1, 4, 2], goal: [3, 5, 4, 2], foul: [5, 1, 4, 2] };
        await tab('Events');
        await hideSub();
        await expect(page.locator('#phoneRemoteEditBar')).toBeHidden();
        expect(await cells()).toEqual(normal);
        await edit.click();
        await expect(edit).toBeHidden();
        const sent = await page.evaluate(() => window.__conns[0].sent.length);

        // To a free place; between two columns of buttons too
        await by('foul', false, 2, 0);
        expect((await cells()).foul).toEqual([5, 3, 4, 2]);
        // On another button of the same size: they trade places
        await by('goal', false, -4, -2);
        expect(await cells()).toMatchObject({ goal: [1, 1, 4, 2], offense: [3, 5, 4, 2], defense: [1, 5, 4, 2] });
        // The corner: narrower, wider again, half as high
        await by('goal', true, -1, 0);
        expect((await cells()).goal).toEqual([1, 1, 3, 2]);
        // Wider and higher: what is in the way goes down
        await by('goal', true, 5, 1);
        expect(await cells()).toEqual({ goal: [1, 1, 8, 3], defense: [4, 5, 4, 2], offense: [6, 5, 4, 2], 'end:phases': [4, 1, 4, 2], foul: [8, 3, 4, 2] });
        await by('defense', true, 0, -1);
        expect((await cells()).defense).toEqual([4, 5, 4, 1]);
        // A bigger one on a smaller one: the smaller one goes down
        await by('goal', false, 0, 3);
        const moved = await cells();
        expect(moved.goal[2]).toBe(8);
        expect(moved.defense[0]).toBeGreaterThan(moved.goal[0]);
        await page.locator('#phoneRemoteReset').click();
        await hideSub();
        expect(await cells()).toEqual(normal);
        // Only a part is free there: narrower. Nothing is free: it stays
        await by('foul', false, 4, 0);
        await by('foul', true, -2, 0);
        expect((await cells()).foul).toEqual([5, 5, 2, 2]);
        await by('goal', false, -4, 2);
        expect((await cells()).goal).toEqual([5, 1, 4, 2]);

        // Hide: gone, and in the list of the hidden ones; a tap there brings it back
        await tile(page, 'foul').locator('.phone-remote-eye').click();
        await expect(tile(page, 'foul')).toHaveCount(0);
        await expect(page.locator('.phone-remote-hidden button')).toHaveText(['Foul', 'Substitution']);
        await tile(page, 'defense').locator('.phone-remote-eye').click();
        await page.locator('.phone-remote-hidden button', { hasText: 'Defense' }).click();
        await expect(tile(page, 'defense')).toBeVisible();
        // A press beside the buttons, and on a button: nothing is sent
        await page.locator('.phone-remote-grid').dispatchEvent('pointerdown');
        await tile(page, 'offense').click();
        expect(await page.evaluate(() => window.__conns[0].sent.length)).toBe(sent);
        await done.click();
        await expect(page.locator('.phone-remote-eye')).toHaveCount(0);
        const kept = await cells();

        // The Scenes tab has its own layout, and no eye: the letters above do that
        await tab('Scenes');
        await edit.click();
        await expect(page.locator('.phone-remote-eye')).toHaveCount(0);
        await expect(page.locator('.phone-remote-hidden')).toBeHidden();
        await by('D', false, -4, -2);
        expect(await cells()).toMatchObject({ D: [1, 1, 4, 2], A: [3, 5, 4, 2] });
        await done.click();

        // After a reload: the same tab and layout
        await tab('Events');
        await page.reload();
        await connect(page);
        await expect(page.locator('.phone-remote-tab.active')).toContainText('Events');
        expect(await cells()).toEqual(kept);
        // Sideways: a grid of its own, in the same order
        await page.setViewportSize({ width: 844, height: 390 });
        await expect.poll(async () => (await cells()).goal).not.toEqual(kept.goal);
        const first = Object.entries(await cells()).find(([, [r, c]]) => r === 1 && c === 1)[0];
        expect(first).toBe(Object.entries(kept).find(([, [r, c]]) => r === 1 && c === 1)[0]);
        await page.setViewportSize({ width: 390, height: 844 });

        // Another preset: a new button gets a free place. One whose place is taken then: another one
        const dunk = { groups: [phases, moments], types: [type('dunk', 'events', 'Dunk'), types[0]], teams };
        await emit(page, { type: 'tags', tags: [], events: dunk });
        expect(Object.keys(await cells()).sort()).toEqual(['dunk', 'end:phases', 'offense']);
        await edit.click();
        await by('dunk', true, 4, 4);
        await emit(page, { type: 'tags', tags: [], events: { ...events, types: [dunk.types[0], ...types] } });
        const boxes = await tiles(page).evaluateAll(list => list.map(b => b.getBoundingClientRect().toJSON()));
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach(b => expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)));

        // Reset: the normal layout again
        await emit(page, { type: 'tags', tags: [], events });
        await page.locator('#phoneRemoteReset').click();
        await hideSub();
        await done.click();
        expect(await cells()).toEqual(normal);
        expect(await page.evaluate(() => RemoteLayout.fitting(15, true))).toBe(5);
    });

    test('grouped: a box for each bar with its own layout; ungrouped again: one grid as before', async ({ page }) => {
        const boxes = () => page.locator('.phone-remote-box').evaluateAll(list => list.map(box => [
            box.querySelector('h3').textContent, ...[...box.querySelectorAll('.phone-remote-tile')].map(b => b.dataset.id)]));
        const group = async () => {
            await page.locator('#settingsBtn').click();
            await page.locator('#phoneRemoteGrouped').click();
            await page.locator('#phoneRemoteSettingsDone').click();
        };
        await page.locator('.phone-remote-tab', { hasText: 'Events' }).click();
        expect(await boxes()).toEqual([['', 'offense', 'defense', 'end:phases', 'goal', 'foul', 'substitution']]);
        await group();
        const grouped = [['Phases', 'offense', 'defense', 'end:phases'], ['Events', 'goal', 'foul', 'substitution']];
        expect(await boxes()).toEqual(grouped);
        // Trade places in one box; hide in the other
        await page.locator('#phoneRemoteEdit').click();
        const place = await tile(page, 'goal').boundingBox();
        await drag(page, 'foul', false, { x: place.x + 30, y: place.y + place.height * 0.6 });
        expect(await tile(page, 'foul').evaluate(b => b.style.gridColumnStart)).toBe('1');
        await tile(page, 'defense').locator('.phone-remote-eye').click();
        await expect(page.locator('.phone-remote-hidden:visible button')).toHaveText(['Defense']);
        await page.locator('#phoneRemoteDone').click();
        await expect(page.locator('.phone-remote-hidden:visible')).toHaveCount(0);
        // Kept after a reload; hidden is hidden in both ways
        await page.reload();
        await connect(page);
        await expect(page.locator('#phoneRemoteGrouped')).toBeChecked();
        expect(await tile(page, 'foul').evaluate(b => b.style.gridColumnStart)).toBe('1');
        await group();
        expect(await boxes()).toEqual([['', 'offense', 'end:phases', 'goal', 'foul', 'substitution']]);
        await group();
        await page.locator('#phoneRemoteEdit').click();
        await page.locator('#phoneRemoteReset').click();
        expect(await boxes()).toEqual(grouped);
        expect(await tile(page, 'goal').evaluate(b => b.style.gridColumnStart)).toBe('1');
    });
});
