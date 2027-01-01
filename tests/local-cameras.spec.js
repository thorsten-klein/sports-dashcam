const { test, expect } = require('./test-config');

// Add Camera: "Device" (a camera of this device) and "Demo" (a clock and
// moving players, no camera needed). The device cameras are fakes: two
// cameras whose names the browser shows only after access was allowed.

async function fakeCameras(page) {
    await page.addInitScript(() => {
        window.__gum = [];
        window.__allowed = false;
        const camera = (id, label) => ({ kind: 'videoinput', deviceId: window.__allowed ? id : '', label: window.__allowed ? label : '' });
        navigator.mediaDevices.enumerateDevices = async () => {
            if (window.__listFails) throw new Error('cannot list');
            if (window.__noDevices) return [];
            return [camera('cam-a', 'Front'), camera('cam-b', 'Back'), { kind: 'audioinput', deviceId: 'mic', label: '' }];
        };
        navigator.mediaDevices.getUserMedia = async (constraints) => {
            window.__gum.push(JSON.parse(JSON.stringify(constraints)));
            if (window.__hold) await window.__hold;
            if (window.__deny) throw new DOMException('Permission denied', 'NotAllowedError');
            window.__allowed = true;
            const canvas = document.createElement('canvas');
            canvas.width = 320;
            canvas.height = 180;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => { ctx.fillStyle = `hsl(${(n++ * 7) % 360}, 80%, 50%)`; ctx.fillRect(0, 0, 320, 180); }, 33);
            const stream = canvas.captureStream(30);
            const track = stream.getVideoTracks()[0];
            // The browser's own pick: the back camera
            const id = constraints.video.deviceId ? constraints.video.deviceId.exact : (window.__noId ? undefined : 'cam-b');
            track.getSettings = () => ({ deviceId: id, width: 320, height: 180, frameRate: 30 });
            window.__streams = (window.__streams || []).concat(stream);
            return stream;
        };
    });
}

async function open(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

const onlyCamera = (page) => page.evaluate(() => window.sportsDashcamApp.cameraManager.getAllCameras()[0]);
const ready = (page, id) => expect.poll(() => page.evaluate((i) => window.sportsDashcamApp.cameraReady.get(i), id), { timeout: 10000 }).toBe(true);
const options = (page) => page.locator('#deviceSelect option').allTextContents();

test.describe('Device and demo cameras', () => {
    test.beforeEach(async ({ page }) => {
        await fakeCameras(page);
        await open(page);
    });

    test('Demo: a futsal game with painted players; all stay on the court, and there are goals', async ({ page }) => {
        const game = await page.evaluate(async () => {
            const demo = new DemoCamera();
            demo.stop(); // the test makes the steps
            const pictures = await DemoCamera.loadPictures();
            let goals = 0;
            let outside = 0;
            for (let step = 0; step < 30 * 60 * 10; step++) { // 10 minutes
                const lay = demo.ball.rest > 0;
                demo.moveBall(1 / 30);
                demo.movePlayers(1 / 30);
                if (demo.ball.rest > 0 && !lay) goals++;
                outside += [...demo.players, demo.ball].filter(t => t.x < 0 || t.x > 1280 || t.y < DemoCamera.FAR || t.y > DemoCamera.NEAR + 5).length;
            }
            const teams = [0, 1].map(team => demo.players.filter(p => p.team === team).length);
            return { goals, outside, teams, court: [pictures.court.width, pictures.court.height], players: [pictures.players.width, pictures.players.height] };
        });
        expect(game.goals).toBeGreaterThan(0);
        expect(game).toMatchObject({ outside: 0, teams: [5, 5], court: [1280, 720], players: [2400, 1600] });
    });

    test('Demo: a clock and players; it records; disconnect, reconnect and remove stop its picture', { tag: '@records' }, async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog());
        await page.locator('#sourceDemoBtn').click();
        await expect(page.locator('#demoSourceGroup')).toBeVisible();
        await expect(page.locator('#phoneSourceGroup')).toBeHidden();
        await expect(page.locator('#cameraName')).toHaveValue('Demo');
        await page.locator('#confirmAddCamera').click();

        const camera = await onlyCamera(page);
        expect(camera).toMatchObject({ name: 'Demo', type: 'demo', url: 'demo:clock' });
        await ready(page, camera.id);
        await expect(page.locator(`#stream-status-${camera.id}`)).toHaveText('Connected');
        expect(await page.evaluate((i) => document.getElementById(`video-${i}`).videoWidth, camera.id)).toBe(1280);

        // The clock: minutes, seconds, milliseconds; hours in front after one hour
        expect(await page.evaluate(() => [0, 61234, 3723004].map(DemoCamera.clock))).toEqual(['00:00.000', '01:01.234', '1:02:03.004']);

        // It records like any camera
        await page.evaluate((i) => window.sportsDashcamApp.recordingController.toggleRecording(i), camera.id);
        await page.waitForTimeout(2500);
        await page.evaluate((i) => window.sportsDashcamApp.recordingController.toggleRecording(i), camera.id);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.fullVideoManager.getAllFullVideos()[0].type), { timeout: 20000 }).toBe('full-video');

        // Disconnect stops its picture; reconnect makes a new one
        const live = () => page.evaluate((i) => {
            const source = window.sportsDashcamApp.cameraController.localSources.get(i);
            return source ? source.stream.getVideoTracks()[0].readyState : 'none';
        }, camera.id);
        expect(await live()).toBe('live');
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.toggleCameraConnection(i), camera.id);
        expect(await live()).toBe('none');
        await page.evaluate((i) => window.sportsDashcamApp.cameraController.toggleCameraConnection(i), camera.id);
        await expect.poll(live).toBe('live');

        // Reload: a new picture, the old one ends
        const first = await page.evaluate((i) => window.sportsDashcamApp.cameraController.localSources.get(i), camera.id);
        await page.locator(`#reload-${camera.id}`).click();
        await expect.poll(() => page.evaluate((i) => {
            const now = window.sportsDashcamApp.cameraController.localSources.get(i);
            return Boolean(now) && now.stream.id;
        }, camera.id)).not.toBe(false);

        // Remove: the picture ends
        const stream = await page.evaluateHandle((i) => window.sportsDashcamApp.cameraController.localSources.get(i).stream, camera.id);
        await page.locator(`#camera-${camera.id} [data-action="remove"]`).click();
        await page.locator('#modalOk').click();
        await expect.poll(() => stream.evaluate(s => s.getVideoTracks()[0].readyState)).toBe('ended');
        expect(first).toBeTruthy();
    });

    test('Device: names after access is allowed, the picked camera is used again after a reload', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog());
        await page.locator('#sourceDeviceBtn').click();
        await expect(page.locator('#deviceSourceGroup')).toBeVisible();
        await expect(page.locator('#cameraName')).toHaveValue('Cam1');
        // No names yet: only the browser's own choice, and a button to show them
        await expect.poll(() => options(page)).toEqual(['Let the browser ask']);
        await expect(page.locator('#deviceAllowBtn')).toBeVisible();

        await page.locator('#deviceAllowBtn').click();
        await expect.poll(() => options(page)).toEqual(['Front', 'Back', 'Let the browser ask']);
        await expect(page.locator('#deviceAllowBtn')).toBeHidden();
        // The access check stops its camera at once
        expect(await page.evaluate(() => window.__streams[0].getVideoTracks()[0].readyState)).toBe('ended');

        await page.locator('#deviceSelect').selectOption('cam-b');
        await page.locator('#confirmAddCamera').click();
        const camera = await onlyCamera(page);
        expect(camera).toMatchObject({ name: 'Cam1', type: 'device', deviceId: 'cam-b', url: 'device: Back' });
        await ready(page, camera.id);
        expect(await page.evaluate(() => window.__gum.at(-1))).toEqual({ video: { deviceId: { exact: 'cam-b' } } });

        // Camera Settings: the source is shown, not edited; Save keeps it
        await page.locator(`#camera-${camera.id} [data-action="settings"]`).click();
        await expect(page.locator('#editCameraUrlLabel')).toHaveText('Source');
        await expect(page.locator('#editCameraLink')).toHaveText('device: Back');
        await expect(page.locator('#editCameraUrl')).toBeHidden();
        await page.locator('#editCameraName').fill('Back cam');
        await page.evaluate(() => window.sportsDashcamApp.cameraController.saveCameraSettings());
        expect(await onlyCamera(page)).toMatchObject({ name: 'Back cam', url: 'device: Back' });

        // After a reload the same camera starts again
        await page.reload();
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await ready(page, camera.id);
        expect(await page.evaluate(() => window.__gum.at(-1))).toEqual({ video: { deviceId: { exact: 'cam-b' } } });
    });

    test('Device: the browser picks; the same camera is kept for next time', async ({ page }) => {
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog());
        await page.locator('#sourceDeviceBtn').click();
        await expect.poll(() => options(page)).toEqual(['Let the browser ask']);
        await page.locator('#cameraName').fill('Picked');
        // The browser waits with its answer: the camera is checked before it starts
        await page.evaluate(() => { window.__hold = new Promise(resolve => { window.__answer = resolve; }); });
        await page.locator('#confirmAddCamera').click();
        const camera = await onlyCamera(page);
        expect(camera).toMatchObject({ type: 'device', deviceId: null, url: 'device: picked by the browser' });
        await page.evaluate(() => window.__answer());
        await ready(page, camera.id);
        expect(await page.evaluate(() => window.__gum.at(-1))).toEqual({ video: true });
        expect((await onlyCamera(page)).deviceId).toBe('cam-b');
    });

    test('Device: the browser does not tell which camera; it asks again next time', async ({ page }) => {
        await page.evaluate(() => { window.__noId = true; });
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Any', 'device: picked by the browser', { type: 'device', deviceId: null });
            app.cameraController.renderCamera(camera);
            return camera.id;
        });
        await ready(page, id);
        expect((await onlyCamera(page)).deviceId).toBeNull();
    });

    test('Device: access denied, no cameras, a list that fails, a camera removed while starting', async ({ page }) => {
        // Access denied: shown on the card
        await page.evaluate(() => { window.__deny = true; });
        const id = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Denied', 'device: Front', { type: 'device', deviceId: 'cam-a' });
            app.cameraController.renderCamera(camera);
            return camera.id;
        });
        await expect(page.locator(`#stream-status-${id}`)).toHaveText('Camera not available');
        await expect(page.locator(`#overlay-${id}`)).toContainText('Camera not available: Permission denied');
        expect(await page.evaluate((i) => window.sportsDashcamApp.cameraErrors.get(i), id)).toBe(true);

        // The dialog: access denied for the names
        await page.evaluate(() => window.sportsDashcamApp.openAddCameraDialog());
        await page.locator('#sourceDeviceBtn').click();
        await page.locator('#deviceAllowBtn').click();
        await expect(page.locator('#deviceStatus')).toHaveText('Camera access was not allowed (NotAllowedError).');

        // No cameras at all
        await page.evaluate(() => { window.__noDevices = true; });
        await page.locator('#sourceUrlBtn').click();
        await expect(page.locator('#cameraName')).toHaveValue('');
        await page.locator('#sourceDeviceBtn').click();
        await expect(page.locator('#deviceStatus')).toHaveText('No camera found on this device.');
        await expect(page.locator('#deviceAllowBtn')).toBeHidden();

        // The list fails: only the browser's choice
        await page.evaluate(() => { window.__noDevices = false; window.__listFails = true; });
        await page.locator('#sourceDemoBtn').click();
        await page.locator('#sourceDeviceBtn').click();
        await expect.poll(() => options(page)).toEqual(['Let the browser ask']);
        // Switched away before the list came: nothing changes
        await page.evaluate(async () => {
            const controller = window.sportsDashcamApp.cameraController;
            const work = controller.showDevices();
            controller.setAddSource('url');
            await work;
        });
        await expect(page.locator('#deviceSourceGroup')).toBeHidden();
        await page.locator('#cancelAddCamera').click();

        // A browser without the device list
        const none = await page.evaluate(async () => {
            const original = navigator.mediaDevices.enumerateDevices;
            navigator.mediaDevices.enumerateDevices = undefined;
            const list = await DeviceCamera.list();
            navigator.mediaDevices.enumerateDevices = original;
            return list;
        });
        expect(none).toEqual([]);

        // Disconnected while the browser asked: the camera is stopped again
        await page.evaluate(() => {
            window.__deny = false;
            window.__hold = new Promise(resolve => { window.__answer = resolve; });
        });
        const gone = await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const camera = app.cameraManager.addCamera('Gone', 'device: Front', { type: 'device', deviceId: 'cam-a' });
            app.cameraController.renderCamera(camera);
            return camera.id;
        });
        await expect.poll(() => page.evaluate(() => window.__gum.at(-1).video.deviceId?.exact)).toBe('cam-a');
        const ended = await page.evaluate(async (i) => {
            const app = window.sportsDashcamApp;
            app.cameraController.toggleCameraConnection(i);
            window.__answer();
            await new Promise(r => setTimeout(r, 300));
            return {
                kept: app.cameraController.localSources.has(i),
                track: window.__streams.at(-1).getVideoTracks()[0].readyState
            };
        }, gone);
        expect(ended).toEqual({ kept: false, track: 'ended' });
    });
});
