const { test, expect } = require('./test-config');
const { mockLibraries } = require('./fake-peerjs');

// Settings → Remote control: gamepads and phone remotes scene, and each scene
// says which device made it. The scene list can be filtered by device.

// Fake gamepads: window.__pads (a place per pad number, null: empty)
async function fakeGamepads(page) {
    await page.addInitScript(() => {
        window.__pads = [];
        navigator.getGamepads = () => window.__pads;
        window.__connectPad = (index, id) => {
            window.__pads[index] = { index, id, buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
            window.dispatchEvent(new Event('gamepadconnected'));
        };
        window.__press = (index, button, pressed = true) => { window.__pads[index].buttons[button].pressed = pressed; };
        window.__dropPad = (index) => {
            window.__pads[index] = null;
            window.dispatchEvent(new Event('gamepaddisconnected'));
        };
    });
}

async function open(page, path = '/') {
    await page.goto(path);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

async function addDemo(page, name) {
    const id = await page.evaluate((n) => {
        const app = window.sportsDashcamApp;
        const camera = app.cameraManager.addCamera(n, DemoCamera.URL, { type: 'demo' });
        app.cameraController.renderCamera(camera);
        return camera.id;
    }, name);
    await expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 10000 }).toBe(true);
    return id;
}

const scenes = (page) => page.evaluate(() => window.sportsDashcamApp.sceneManager.getAllScenes()
    .map(t => ({ label: t.label, camera: t.cameraName, by: t.taggedBy || null }))
    .sort((a, b) => (a.label + a.camera).localeCompare(b.label + b.camera)));
const openRemoteTab = async (page) => {
    await page.evaluate(() => window.sportsDashcamApp.openSettingsDialog());
    await page.locator('#remoteSettingsTab').click();
};

test.describe('Remote control: gamepads', () => {
    test.beforeEach(async ({ page }) => {
        await fakeGamepads(page);
        await mockLibraries(page);
        await open(page);
    });

    test('each pad scenes with its name; a pad linked to a camera scenes only that one; filter by device', async ({ page }) => {
        const field = await addDemo(page, 'Field');
        const goal = await addDemo(page, 'Goal');
        await page.evaluate(() => { window.__connectPad(0, 'Xbox Controller'); window.__connectPad(1, 'Xbox Controller'); });

        // Settings: both pads, the same model, told apart by their number
        await openRemoteTab(page);
        const rows = page.locator('#gamepadList .remote-row');
        await expect(rows).toHaveCount(2);
        await expect(page.locator('#gamepadEmpty')).toBeHidden();
        await expect(rows.nth(0).locator('.remote-name')).toHaveValue('Pad 1');
        await expect(rows.nth(1).locator('.remote-name')).toHaveValue('Pad 2');
        // A button shows which pad is which
        await page.evaluate(() => window.__press(1, 3));
        await expect(rows.nth(1).locator('.remote-pressed')).toHaveText('Button 4 → Scene D');
        await page.evaluate(() => window.__press(1, 3, false));
        await page.evaluate(() => window.__press(1, 12));
        await expect(rows.nth(1).locator('.remote-pressed')).toHaveText('Button 13');
        // The list is shown again (e.g. the server answered): the button stays
        await page.evaluate(() => window.sportsDashcamApp.remoteControl.render());
        await expect(rows.nth(1).locator('.remote-pressed')).toHaveText('Button 13');
        await page.evaluate(() => window.__press(1, 12, false));
        await rows.nth(1).locator('.remote-name').fill('Coach');
        await rows.nth(1).locator('.remote-camera').selectOption(goal);
        await page.locator('#closeSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.gamepads)).toEqual({
            0: { name: 'Pad 1', cameraId: null },
            1: { name: 'Coach', cameraId: goal }
        });

        // Not recording: nothing is saved
        await page.evaluate(() => window.__press(0, 0));
        await page.waitForTimeout(200);
        await page.evaluate(() => window.__press(0, 0, false));
        expect(await scenes(page)).toEqual([]);

        await page.evaluate(([a, b]) => {
            const rc = window.sportsDashcamApp.recordingController;
            return Promise.all([rc.toggleRecording(a), rc.toggleRecording(b)]);
        }, [field, goal]);
        await page.waitForTimeout(1500);
        // Pad 1, button 1: scene A on all recording cameras. Held down: only once.
        await page.evaluate(() => window.__press(0, 0));
        await page.waitForTimeout(300);
        await page.evaluate(() => window.__press(0, 0, false));
        // Coach, button 2: scene B only on its camera
        await page.evaluate(() => window.__press(1, 1));
        await page.waitForTimeout(300);
        await page.evaluate(() => window.__press(1, 1, false));
        // Here (a scene button): no device. Twice at the same time: a double press, once.
        await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const at = Date.now();
            await app.addSceneToAllCameras('C', at);
            await app.addSceneToAllCameras('C', at);
        });
        await expect.poll(() => scenes(page)).toEqual([
            { label: 'A', camera: 'Field', by: 'Pad 1' },
            { label: 'A', camera: 'Goal', by: 'Pad 1' },
            { label: 'B', camera: 'Goal', by: 'Coach' },
            { label: 'C', camera: 'Field', by: null },
            { label: 'C', camera: 'Goal', by: null }
        ]);

        // A letter that is off (J) does not save scenes
        await page.evaluate(() => window.__press(0, 9));
        await page.waitForTimeout(200);
        expect((await scenes(page)).length).toBe(5);

        // The scene list: who saved, and a filter for each device
        await page.locator('#scenesTab').click();
        const coachScene = page.locator('.scene-item', { hasText: 'Coach' });
        await expect(coachScene).toHaveCount(1);
        await expect(page.locator('#sceneDeviceFilters .label-filter')).toHaveText(['Coach', 'Here', 'Pad 1']);
        await page.locator('#sceneDeviceFilters .label-filter', { hasText: 'Coach' }).click();
        await expect(page.locator('.scene-item:visible')).toHaveCount(1);
        await page.locator('#sceneDeviceFilters .label-filter', { hasText: 'Here' }).click();
        await expect(page.locator('.scene-item:visible')).toHaveCount(3);
        await page.locator('#sceneDeviceFilters .label-filter', { hasText: 'Coach' }).click();
        await page.locator('#sceneDeviceFilters .label-filter', { hasText: 'Here' }).click();
        await expect(page.locator('.scene-item:visible')).toHaveCount(5);

        // A pad linked to a camera that does not record: no scene
        await page.evaluate((g) => window.sportsDashcamApp.recordingController.toggleRecording(g), goal);
        await page.evaluate(() => window.__press(1, 1));
        await page.waitForTimeout(300);
        expect((await scenes(page)).length).toBe(5);

        // All pads gone: no more checks
        await page.evaluate(() => { window.__dropPad(0); window.__dropPad(1); });
        expect(await page.evaluate(() => window.sportsDashcamApp.gamepads.timer)).toBeNull();
    });

    test('a double press counts once, also over the change of a second; 1 s later it counts', async ({ page }) => {
        const field = await addDemo(page, 'Field');
        await page.evaluate((id) => window.sportsDashcamApp.recordingController.toggleRecording(id), field);
        await page.waitForTimeout(1500);
        const counts = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const at = Date.now();
            const out = [];
            // 999 ms apart: nearly always in two different seconds
            for (const time of [at - 999, at, at + 1]) out.push(await app.addSceneToAllCameras('C', time));
            return out;
        });
        expect(counts).toEqual([1, 0, 1]);
        expect(await scenes(page)).toHaveLength(2);
    });

    test('no gamepad API; a removed camera; a list without the dialog', async ({ page }) => {
        const result = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const original = navigator.getGamepads;
            navigator.getGamepads = undefined;
            const none = app.gamepads.pads();
            navigator.getGamepads = original;
            // A pad linked to a camera that was removed: all recording cameras
            app.settings.gamepads = { 0: { name: '', cameraId: 'gone' } };
            window.__connectPad(0, 'Pad');
            return { none, config: app.gamepads.config(0) };
        });
        expect(result.none).toEqual([]);
        expect(result.config).toEqual({ name: 'Pad 1', cameraId: 'gone' });
        await openRemoteTab(page);
        await expect(page.locator('#gamepadList .remote-camera')).toHaveValue('');
        await expect(page.locator('#gamepadList .remote-name')).toHaveValue('Pad 1');
        // A new pad while the user types: the typed name stays
        await page.locator('#gamepadList .remote-name').fill('Typing');
        await page.evaluate(() => window.__connectPad(1, 'Other pad'));
        await expect(page.locator('#gamepadList .remote-name')).toHaveCount(2);
        await expect(page.locator('#gamepadList .remote-name').nth(0)).toHaveValue('Typing');
        await expect(page.locator('#gamepadList .remote-name').nth(1)).toHaveValue('Pad 2');
    });
});

test.describe('Remote control: phone remotes', () => {
    test.beforeEach(async ({ page }) => {
        await mockLibraries(page);
    });

    // The base's peer, once it listens
    const basePeer = (page) => page.waitForFunction(() => {
        const id = window.sportsDashcamApp.settings.remotePeerId;
        return id && window.__peers.some(p => p.id === id && !p.destroyed);
    });

    // A phone connects to the base: returns nothing; the connection is window.__phone
    const connectPhone = (page, phone, name) => page.evaluate(([phone, name]) => {
        const id = window.sportsDashcamApp.settings.remotePeerId;
        const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
        const conn = new window.__FakeConn(id);
        conn.open = true;
        window.__phone = conn;
        peer.emit('connection', conn);
        conn.emit('data', { type: 'hello', phone, name });
    }, [phone, name]);
    const sent = (page) => page.evaluate(() => window.__phone.sent);

    test('base: a QR code; a phone connects, gets the scene buttons, scenes; names are synced both ways', async ({ page }) => {
        await open(page);
        const cam = await addDemo(page, 'Field');
        await openRemoteTab(page);
        await basePeer(page);
        const baseId = await page.evaluate(() => window.sportsDashcamApp.settings.remotePeerId);
        // "Add phone remote": the code in a dialog over the settings
        await page.locator('#addPhoneRemoteBtn').click();
        await expect(page.locator('#addRemoteDialog')).toHaveClass(/active/);
        await expect(page.locator('#remoteLink')).toHaveText(`http://localhost:8000/?remote=${baseId}`);
        await expect(page.locator('#remoteQr svg')).toHaveAttribute('data-text', `http://localhost:8000/?remote=${baseId}`);
        await expect(page.locator('#remoteHint')).toBeVisible(); // localhost: a phone cannot open it
        await expect(page.locator('#remoteStatus')).toHaveText('Ready: scan the code with a phone.');
        await expect(page.locator('#phoneRemoteEmpty')).toBeVisible();

        await connectPhone(page, 'phone-1', 'Anna');
        await expect(page.locator('#remoteStatus')).toHaveText('Anna is connected.');
        // Connected: the dialog closes by itself
        await expect(page.locator('#addRemoteDialog')).not.toHaveClass(/active/);
        await expect(page.locator('.toast').last()).toContainText('Anna is connected');
        await page.locator('#addPhoneRemoteBtn').click();
        await page.locator('#doneAddRemote').click();
        await expect(page.locator('#addRemoteDialog')).not.toHaveClass(/active/);
        // The scene letters switched on (A to D by default), with their colors
        const letters = (await sent(page))[0];
        expect(letters.type).toBe('tags');
        expect(letters.tags.map(t => t.label)).toEqual(['A', 'B', 'C', 'D']);
        expect(letters.tags.every(t => /^#/.test(t.color))).toBe(true);
        const row = page.locator('#phoneRemoteList .remote-row');
        await expect(row.locator('.remote-name')).toHaveValue('Anna');
        await expect(row.locator('.remote-state')).toHaveText('Connected');

        // Not recording: the phone hears that nothing was saved
        await page.evaluate(() => window.__phone.emit('data', { type: 'tag', label: 'A' }));
        await expect.poll(async () => (await sent(page)).at(-1)).toEqual({ type: 'withScenes', label: 'A', count: 0 });
        await page.evaluate((c) => window.sportsDashcamApp.recordingController.toggleRecording(c), cam);
        await page.waitForTimeout(1500);
        await page.evaluate(() => window.__phone.emit('data', { type: 'tag', label: 'B' }));
        await expect.poll(async () => (await sent(page)).at(-1)).toEqual({ type: 'withScenes', label: 'B', count: 1 });
        expect(await scenes(page)).toEqual([{ label: 'B', camera: 'Field', by: 'Anna' }]);
        // A letter that is off, or not a letter: nothing
        await page.evaluate(() => window.__phone.emit('data', { type: 'tag', label: 'J' }));
        await expect.poll(async () => (await sent(page)).at(-1)).toEqual({ type: 'withScenes', label: 'J', count: 0 });
        await page.evaluate(() => { window.__phone.emit('data', null); window.__phone.emit('data', { type: 'hello' }); });

        // Renamed on the phone: the base takes it
        await page.evaluate(() => window.__phone.emit('data', { type: 'name', phone: 'phone-1', name: '  Anna B  ' }));
        await expect(row.locator('.remote-name')).toHaveValue('Anna B');
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].name)).toBe('Anna B');

        // Renamed at the base: the phone gets it; the letters are sent again
        await row.locator('.remote-name').fill('Coach Anna');
        await page.locator('#closeSettings').click();
        expect((await sent(page)).slice(-2)).toEqual([{ type: 'name', name: 'Coach Anna' }, expect.objectContaining({ type: 'tags' })]);
        // An empty name keeps the old one
        await openRemoteTab(page);
        await page.locator('#phoneRemoteList .remote-name').fill('');
        await page.locator('#closeSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].name)).toBe('Coach Anna');

        // Disabled: stays connected, its taps do not save scenes; the phone hears it
        await openRemoteTab(page);
        await page.locator('#phoneRemoteList .remote-disable').click();
        await expect(page.locator('#phoneRemoteList .remote-state')).toHaveText('Connected · Disabled');
        await expect(page.locator('#phoneRemoteList .remote-disable')).toHaveText('Enable');
        await expect(page.locator('#phoneRemoteList .remote-row')).toHaveClass(/remote-disabled/);
        expect((await sent(page)).at(-1)).toEqual({ type: 'disabled', disabled: true });
        await page.evaluate(() => window.__phone.emit('data', { type: 'tag', label: 'A' }));
        await expect.poll(async () => (await sent(page)).at(-1)).toEqual({ type: 'withScenes', label: 'A', count: 0 });
        expect((await scenes(page)).length).toBe(1);
        // Saving the settings keeps it disabled
        await page.locator('#closeSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].disabled)).toBe(true);

        // The same phone again: the old connection is closed; it hears it is disabled
        const first = await page.evaluateHandle(() => window.__phone);
        await connectPhone(page, 'phone-1', '');
        expect(await first.evaluate(c => c.closed)).toBe(true);
        expect(await sent(page)).toContainEqual({ type: 'disabled', disabled: true });
        await openRemoteTab(page);
        await page.locator('#phoneRemoteList .remote-disable').click();
        await expect(page.locator('#phoneRemoteList .remote-disable')).toHaveText('Disable');
        expect((await sent(page)).at(-1)).toEqual({ type: 'disabled', disabled: false });

        // Only one scene button on this phone: it gets just that; other letters do not save scenes
        const chips = page.locator('#phoneRemoteList .remote-chip');
        await expect(chips).toHaveText(['A', 'B', 'C', 'D']);
        await expect(page.locator('#phoneRemoteList .remote-chip.on')).toHaveCount(4);
        const buttons = async () => (await sent(page)).filter(m => m.type === 'tags').at(-1).tags.map(t => t.label);
        for (const label of ['A', 'C', 'D']) await chips.filter({ hasText: label }).click();
        expect(await buttons()).toEqual(['B']);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].tags)).toEqual(['B']);
        await page.evaluate(() => window.__phone.emit('data', { type: 'tag', label: 'A' }));
        await expect.poll(async () => (await sent(page)).at(-1)).toEqual({ type: 'withScenes', label: 'A', count: 0 });
        // Saving the settings keeps it; the list shows it again
        await page.locator('#closeSettings').click();
        expect(await buttons()).toEqual(['B']);
        await openRemoteTab(page);
        await expect(page.locator('#phoneRemoteList .remote-chip.on')).toHaveText(['B']);
        // A letter switched off at the base is gone from the phone too
        await page.evaluate(() => { const app = window.sportsDashcamApp; app.settings.enabledTags = ['A', 'C']; app.remoteHub.sendScenes(); });
        expect(await buttons()).toEqual([]);
        await page.evaluate(() => { const app = window.sportsDashcamApp; app.settings.enabledTags = ['A', 'B', 'C', 'D']; app.remoteHub.sendScenes(); });
        // All chosen again: all letters (also ones switched on later)
        for (const label of ['A', 'C', 'D']) await chips.filter({ hasText: label }).click();
        expect(await buttons()).toEqual(['A', 'B', 'C', 'D']);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].tags)).toBeNull();
        // Chosen on the phone: the base takes it (only letters switched on) and shows it
        await page.evaluate(() => window.__phone.emit('data', { type: 'letters', tags: ['C', 'Z'] }));
        expect(await buttons()).toEqual(['C']);
        expect((await sent(page)).at(-1).all.map(t => t.label)).toEqual(['A', 'B', 'C', 'D']);
        await expect(page.locator('#phoneRemoteList .remote-chip.on')).toHaveText(['C']);
        await page.evaluate(() => window.__phone.emit('data', { type: 'letters', tags: ['A', 'B', 'C', 'D'] }));
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].tags)).toBeNull();
        await page.evaluate(() => window.__phone.emit('data', { type: 'letters', tags: ['D'] }));
        await page.evaluate(() => window.__phone.emit('data', { type: 'letters', tags: 'all' }));
        expect(await buttons()).toEqual(['A', 'B', 'C', 'D']);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes['phone-1'].name)).toBe('Coach Anna');
        // The old one closing later changes nothing
        await first.evaluate(c => c.emit('close'));
        await openRemoteTab(page);
        await expect(page.locator('#phoneRemoteList .remote-state')).toHaveText('Connected');

        // Gone: shown as not connected; Remove forgets it
        await page.evaluate(() => window.__phone.close());
        await expect(page.locator('#phoneRemoteList .remote-state')).toHaveText('Not connected');
        // Not connected: nobody to tell
        await page.evaluate(() => window.sportsDashcamApp.remoteHub.setDisabled('phone-1', false));
        await page.evaluate(() => window.sportsDashcamApp.remoteHub.setScenes('phone-1', null));
        // A connection that never said hello closes without a trace
        await page.evaluate(() => {
            const id = window.sportsDashcamApp.settings.remotePeerId;
            const peer = window.__peers.filter(p => p.id === id && !p.destroyed).pop();
            const conn = new window.__FakeConn(id);
            peer.emit('connection', conn);
            conn.emit('data', { type: 'tag', label: 'A' });
            conn.close();
        });
        await page.locator('#phoneRemoteList .remote-forget').click();
        await expect(page.locator('#phoneRemoteList .remote-row')).toHaveCount(0);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotes)).toEqual({});
        // Not connected: a rename has no one to tell
        await page.evaluate(() => window.sportsDashcamApp.remoteHub.rename('nobody', 'x'));

        // The same code after a reload; known phones make the base listen at once
        await connectPhone(page, 'phone-2', 'Ben');
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.remotePeerId)).toBe(baseId);
        await basePeer(page);
    });

    test('base: the handshake server fails, then works; PeerJS does not load', async ({ page }) => {
        await open(page);
        await openRemoteTab(page);
        await basePeer(page);
        await page.evaluate(() => {
            const hub = window.sportsDashcamApp.remoteHub;
            hub.peer.emit('disconnected');
            const old = hub.peer;
            old.emit('error', { type: 'unavailable-id' });
            old.emit('error', { type: 'network' }); // the old peer: ignored
        });
        await page.locator('#addPhoneRemoteBtn').click();
        await expect(page.locator('#remoteStatus')).toHaveText('Connecting to handshake server...');
        await page.locator('#closeAddRemote').click();
        await expect.poll(() => page.evaluate(() => window.__peers.filter(p => !p.destroyed).length), { timeout: 8000 }).toBe(1);
        // Started already: nothing new
        await page.evaluate(() => window.sportsDashcamApp.remoteHub.start());
        expect(await page.evaluate(() => window.__peers.filter(p => !p.destroyed).length)).toBe(1);
        await page.locator('#closeSettings').click();

        await page.unroute('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js');
        await page.route('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js', route => route.abort());
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await openRemoteTab(page);
        await page.locator('#addPhoneRemoteBtn').click();
        await expect(page.locator('#remoteStatus')).toHaveText('Could not load PeerJS. Check the internet connection.');
    });

    test('phone: big scene buttons; scenes, shows the answer; its name goes to the base and back', async ({ page }) => {
        await page.goto('/?remote=sdc-base');
        await page.evaluate(() => localStorage.clear());
        await page.addInitScript(() => { window.__remoteRetry = true; });
        await page.reload();
        await expect(page.locator('#phoneRemote')).toBeVisible();
        await expect(page.locator('.main-content')).toBeHidden();
        await page.waitForFunction(() => window.__conns && window.__conns.length === 1);
        const conn = () => page.evaluate(() => window.__conns.at(-1).sent);

        // Tapped before the link is up
        await page.evaluate(() => window.phoneRemotePage.scene('A'));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Not connected');

        await page.evaluate(() => { const c = window.__conns[0]; c.open = true; c.emit('open'); });
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Connected. Not recording.');
        const hello = (await conn())[0];
        expect(hello).toEqual({ type: 'hello', phone: expect.stringMatching(/^phone-/), name: 'Phone' });

        await page.evaluate(() => window.__conns[0].emit('data', { type: 'tags', tags: [{ label: 'A', color: '#f00' }, { label: 'B' }] }));
        await expect(page.locator('.phone-remote-tile')).toHaveText(['Scene A', 'Scene B']);
        await page.locator('.phone-remote-tile', { hasText: 'Scene B' }).click();
        expect((await conn()).at(-1)).toEqual({ type: 'tag', label: 'B' });
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'withScenes', label: 'B', count: 2 }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Scene saved: B (2 cameras)');
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'withScenes', label: 'B', count: 1 }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Scene saved: B (1 camera)');
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'withScenes', label: 'B', count: 0 }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('No scene saved: no camera is recording');
        await page.evaluate(() => { window.__conns[0].emit('data', null); window.__conns[0].emit('data', { type: 'other' }); });
        // Below the status: a chip per letter; a tap asks the base for other buttons
        await expect(page.locator('#phoneRemoteChips .remote-chip')).toHaveText(['A', 'B']); // an old base: just its buttons
        const all = [{ label: 'A', color: '#f00' }, { label: 'B' }, { label: 'C', color: '#0f0' }];
        await page.evaluate((all) => window.__conns[0].emit('data', { type: 'tags', tags: [all[1]], all }), all);
        await expect(page.locator('.phone-remote-tile')).toHaveText(['Scene B']);
        await expect(page.locator('#phoneRemoteChips .remote-chip')).toHaveText(['A', 'B', 'C']);
        await expect(page.locator('#phoneRemoteChips .remote-chip.on')).toHaveText(['B']);
        await page.locator('#phoneRemoteChips .remote-chip', { hasText: 'A' }).click();
        expect((await conn()).at(-1)).toEqual({ type: 'letters', tags: ['A', 'B'] });
        await page.locator('#phoneRemoteChips .remote-chip', { hasText: 'C' }).click();
        expect((await conn()).at(-1)).toEqual({ type: 'letters', tags: null });
        // Disabled on the base: dimmed, and said so; on again
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'disabled', disabled: true }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Disabled on the base');
        await expect(page.locator('#phoneRemoteButtons')).toHaveClass(/disabled/);
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'withScenes', label: 'B', count: 0 }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Disabled on the base');
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'disabled', disabled: false }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Connected. Not recording.');
        await expect(page.locator('#phoneRemoteButtons')).not.toHaveClass(/disabled/);

        // Renamed here: sent to the base and kept
        await page.locator('#settingsBtn').click();
        await page.locator('#phoneRemoteName').fill('Anna');
        await page.locator('#phoneRemoteName').dispatchEvent('change');
        expect((await conn()).at(-1)).toEqual({ type: 'name', phone: hello.phone, name: 'Anna' });
        // Empty: back to the old name
        await page.locator('#phoneRemoteName').fill('  ');
        await page.locator('#phoneRemoteName').dispatchEvent('change');
        await expect(page.locator('#phoneRemoteName')).toHaveValue('Anna');
        // Renamed at the base
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'name', name: 'Coach' }));
        await expect(page.locator('#phoneRemoteName')).toHaveValue('Coach');

        // The key and the name stay after a reload
        await page.evaluate(() => { PhoneRemotePage.RETRY_MS = 50; });
        await page.reload();
        await page.waitForFunction(() => window.__conns && window.__conns.length === 1);
        await page.evaluate(() => { const c = window.__conns[0]; c.open = true; c.emit('open'); });
        expect((await conn())[0]).toEqual({ type: 'hello', phone: hello.phone, name: 'Coach' });
        await page.evaluate(() => window.__conns[0].emit('data', { type: 'tags', tags: [{ label: 'A' }], all: [{ label: 'A' }, { label: 'B' }] }));

        // The link drops: it connects again
        await page.evaluate(() => { PhoneRemotePage.RETRY_MS = 50; window.__conns[0].close(); });
        await expect(page.locator('#phoneRemoteStatus')).toHaveText(/Reconnecting|Connecting/);
        // Not connected: a chip tap asks nobody
        // (the old connection: a new one may already be there, retry is 50 ms)
        const sentOnOld = () => page.evaluate(() => window.__conns[0].sent.length);
        const before = await sentOnOld();
        await page.locator('#phoneRemoteChips .remote-chip', { hasText: 'B' }).click();
        expect(await sentOnOld()).toBe(before);
        await page.waitForFunction(() => window.__conns.length === 2);
        // An old connection closing changes nothing
        await page.evaluate(() => window.__conns[0].emit('close'));
        // The base is not there; other errors
        await page.evaluate(() => window.phoneRemotePage.peer.emit('error', { type: 'peer-unavailable' }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Waiting for the base...');
        await page.evaluate(() => window.phoneRemotePage.peer.emit('error', { type: 'network' }));
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Connection error. Retrying...');
        await page.evaluate(() => window.phoneRemotePage.peer.emit('disconnected'));
        expect(await page.evaluate(() => window.phoneRemotePage.peer.reconnects)).toBe(1);
        // Stopped: no new connection
        const count = await page.evaluate(() => { window.phoneRemotePage.stopped = true; window.phoneRemotePage.connect(); return window.__conns.length; });
        expect(count).toBeGreaterThan(1);
    });

    test('phone: the default name is the device\'s, as far as the browser tells', async ({ page }) => {
        await page.goto('/?remote=sdc-base');
        const names = await page.evaluate(async () => {
            const name = (nav) => PhoneRemotePage.deviceName(nav);
            const chrome = (model, userAgent = '') => ({ userAgent, userAgentData: { getHighEntropyValues: async () => ({ model }) } });
            return [
                await name(chrome('Pixel 7')),
                await name(chrome('', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36')), // reduced: kind only
                await name({ userAgent: 'Mozilla/5.0 (Linux; Android 9; SM-G960F Build/PPR1.180610.011) AppleWebKit/537.36' }),
                await name({ userAgent: 'Mozilla/5.0 (Linux; U; Android 4.4; de-de; GT-I9505) AppleWebKit/534.30' }),
                await name({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15' }),
                await name({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }),
                await name({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }),
                await name({})
            ];
        });
        expect(names).toEqual(['Pixel 7', 'Android', 'SM-G960F', 'GT-I9505', 'iPhone', 'iPad', 'Phone', 'Phone']);

        // A new phone takes it, unless the user typed a name first
        await page.addInitScript(() => {
            const model = new URLSearchParams(location.search).get('model');
            Object.defineProperty(navigator, 'userAgentData', { configurable: true, get: () => ({ getHighEntropyValues: () => new Promise(r => setTimeout(() => r({ model }), 300)) }) });
        });
        await page.evaluate(() => localStorage.clear());
        await page.goto('/?remote=sdc-base&model=Pixel%208');
        await expect(page.locator('#phoneRemoteName')).toHaveValue('Pixel 8');
        expect(JSON.parse(await page.evaluate(() => localStorage.getItem('sportsDashcam_remote'))).name).toBe('Pixel 8');
        await page.evaluate(() => localStorage.clear());
        await page.goto('/?remote=sdc-base&model=Pixel%209');
        await page.evaluate(() => window.phoneRemotePage.setName('Ben', true));
        await page.waitForTimeout(500);
        await expect(page.locator('#phoneRemoteName')).toHaveValue('Ben');
    });

    test('phone: broken saved data; PeerJS does not load', async ({ page }) => {
        await page.goto('/?remote=sdc-base');
        await page.evaluate(() => localStorage.setItem('sportsDashcam_remote', '{broken'));
        await page.unroute('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js');
        await page.route('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js', route => route.abort());
        await page.reload();
        await expect(page.locator('#phoneRemoteStatus')).toHaveText('Could not load PeerJS. Check the internet connection.');
        await expect(page.locator('#phoneRemoteName')).toHaveValue('Phone');
        await page.evaluate(() => localStorage.setItem('sportsDashcam_remote', 'null'));
        await page.reload();
        await expect(page.locator('#phoneRemoteName')).toHaveValue('Phone');
    });
});

test.describe('Remote control: phone buttons', () => {
    test('the top bar: fullscreen, which toggles, and the settings with the name', async ({ page }) => {
        await mockLibraries(page);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto('/?remote=sdc-base');
        await expect(page.locator('.app-header')).toBeVisible();
        await expect(page.locator('.header-actions > :visible')).toHaveCount(2);
        const settings = page.locator('#phoneRemoteSettings');
        await page.locator('#settingsBtn').click();
        await expect(page.locator('#phoneRemoteName')).toBeVisible();
        await page.locator('#phoneRemoteSettingsDone').click();
        await expect(settings).not.toHaveClass(/active/);
        await page.locator('#settingsBtn').click();
        await settings.click({ position: { x: 5, y: 5 } }); // beside it
        await expect(settings).not.toHaveClass(/active/);
        const icon = page.locator('#fullscreenBtn .material-icons');
        await page.locator('#fullscreenBtn').click();
        await expect(icon).toHaveText('fullscreen_exit');
        await expect(page.locator('#fullscreenBtn')).toHaveAttribute('title', 'Exit Fullscreen');
        await page.locator('#fullscreenBtn').click();
        await expect(icon).toHaveText('fullscreen');
        // Browser refuses: no crash
        await page.evaluate(async () => {
            document.documentElement.requestFullscreen = () => Promise.reject(new Error('no'));
            await window.phoneRemotePage.toggleFullscreen();
        });
        await expect(icon).toHaveText('fullscreen');
    });

    test('a grid by the number of letters: 4 → 2 × 2, filling the screen; sideways 2 rows', async ({ page }) => {
        await mockLibraries(page);
        await page.setViewportSize({ width: 390, height: 844 }); // a phone
        await page.goto('/?remote=sdc-base');
        await page.waitForFunction(() => window.__conns && window.__conns.length === 1);
        const send = (n) => page.evaluate((n) => window.__conns[0].emit('data', {
            type: 'tags', tags: SportsDashcamApp.SCENE_LETTERS.slice(0, n).map(label => ({ label }))
        }), n);
        const grid = () => page.evaluate(() => {
            const boxes = [...document.querySelectorAll('.phone-remote-tile')].map(b => b.getBoundingClientRect());
            return {
                columns: new Set(boxes.map(b => Math.round(b.left))).size,
                rows: new Set(boxes.map(b => Math.round(b.top))).size,
                // The grid reaches the right and bottom edge (16 px margin)
                right: Math.round(window.innerWidth - Math.max(...boxes.map(b => b.right))),
                bottom: Math.round(window.innerHeight - Math.max(...boxes.map(b => b.bottom)))
            };
        });
        await send(4);
        expect(await grid()).toEqual({ columns: 2, rows: 2, right: 16, bottom: 16 });
        await send(1);
        expect((await grid()).columns).toBe(1);
        await send(10);
        expect(await grid()).toMatchObject({ columns: 3, rows: 4 });
        // Turned sideways: 5 × 2
        await page.setViewportSize({ width: 844, height: 390 });
        await expect.poll(async () => (await grid()).columns).toBe(5);
        expect(await grid()).toMatchObject({ rows: 2, right: 16, bottom: 16 });
        expect(await page.evaluate(() => [3, 6].map(n => RemoteLayout.fitting(n, false)))).toEqual([2, 2]);
    });
});
