const { test, expect } = require('./test-config');

test.describe('Settings → Developer', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    const openTab = async (page) => {
        await page.locator('#settingsBtn').click();
        await page.locator('#developerSettingsTab').click();
        await expect(page.locator('#developerSettingsContent')).toBeVisible();
    };

    test('its own tab with switches; all values are saved and kept after a reload', async ({ page }) => {
        await openTab(page);
        await expect(page.locator('#developerSettingsTab')).toHaveClass(/active/);
        await expect(page.locator('#generalSettingsContent')).toBeHidden();
        // Debug is no longer in General
        await page.locator('#generalSettingsTab').click();
        await expect(page.locator('#generalSettingsContent #debugMode')).toHaveCount(0);
        await page.locator('#developerSettingsTab').click();

        // Defaults
        for (const id of ['debugMode', 'keepScreenFast', 'errorLogOnScreen']) {
            const input = page.locator(`#${id}`);
            expect(await input.getAttribute('role')).toBe('switch');
            await expect(input).toHaveClass(/toggle-switch/);
            await expect(input).not.toBeChecked();
        }
        await expect(page.locator('#liveBufferMs')).toHaveValue('0');
        await expect(page.locator('#keyFrameEvery')).toHaveValue('1000');

        // A switch: a click on its name turns it on, and it looks like a switch
        const before = await page.locator('#debugMode').evaluate(el => getComputedStyle(el).backgroundColor);
        await page.locator('label[for="debugMode"] span').click();
        await expect(page.locator('#debugMode')).toBeChecked();
        await expect.poll(() => page.locator('#debugMode').evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(before); // after its fade
        expect(await page.locator('#debugMode').evaluate(el => getComputedStyle(el).appearance)).toBe('none');

        await page.locator('#keepScreenFast').check();
        await page.locator('#liveBufferMs').selectOption('200');
        await page.locator('#keyFrameEvery').selectOption('4000');
        await page.locator('#saveSettings').click();

        await page.reload();
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const s = await page.evaluate(() => window.sportsDashcamApp.settings);
        expect([s.debug, s.keepScreenFast, s.liveBufferMs, s.keyFrameEvery, s.errorLogOnScreen]).toEqual([true, true, 200, 4000, false]);
        await openTab(page);
        await expect(page.locator('#debugMode')).toBeChecked();
        await expect(page.locator('#liveBufferMs')).toHaveValue('200');
        await expect(page.locator('#keyFrameEvery')).toHaveValue('4000');

        // Cancel keeps the old values
        await page.locator('#keepScreenFast').uncheck();
        await page.locator('#cancelSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.keepScreenFast)).toBe(true);
    });

    test('Debug: one switch per kind of event; a switched off kind is left out of the log', async ({ page }) => {
        await openTab(page);
        const toggles = page.locator('#debugEventToggles input');
        const kinds = await page.evaluate(() => Object.keys(LiveStats.EVENTS));
        await expect(toggles).toHaveCount(kinds.length);
        expect(kinds).toEqual(expect.arrayContaining(['GAP', 'KEY', 'PLAYER DROPPED', 'TIMER LATE']));
        // All on by default, each a switch with its meaning
        for (let i = 0; i < kinds.length; i++) {
            await expect(toggles.nth(i)).toBeChecked();
            expect(await toggles.nth(i).getAttribute('role')).toBe('switch');
        }
        const keyRow = page.locator('label[for="debugEvent-KEY"]');
        await expect(keyRow).toContainText('KEY');
        await expect(keyRow).toContainText('A key frame came from the phone');

        // KEY off: saved, and still off when opened again
        await page.locator('#debugEvent-KEY').uncheck();
        await page.locator('#debugEvent-PLAYER-DROPPED').uncheck();
        await page.locator('#saveSettings').click();
        expect(await page.evaluate(() => window.sportsDashcamApp.settings.debugHiddenEvents)).toEqual(['PLAYER DROPPED', 'KEY']);
        await openTab(page);
        await expect(page.locator('#debugEvent-KEY')).not.toBeChecked();
        await expect(page.locator('#debugEvent-GAP')).toBeChecked();
        await page.locator('#cancelSettings').click();

        // The log leaves out what is switched off
        const lines = await page.evaluate(() => {
            const stats = new LiveStats(null, () => null, document.body, { hidden: window.sportsDashcamApp.settings.debugHiddenEvents });
            stats.start();
            stats.log('KEY', '+1');
            stats.log('PLAYER DROPPED', '+3');
            stats.log('GAP', '366 ms');
            const events = [...stats.events];
            stats.stop();
            return events;
        });
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/^\d+\.\d\d GAP 366 ms$/);
    });

    test('error log: collects warnings and errors; on screen when on; Copy and Clear', async ({ page, context, browserName }) => {
        await page.evaluate(() => {
            console.warn('Careful', { type: 'network', message: 'lost' });
            console.error(new Error('Broken thing'));
        });
        await openTab(page);
        const list = page.locator('#devLogList');
        await expect(list).toContainText('WARN Careful network: lost');
        await expect(list).toContainText('ERROR Error: Broken thing');
        // Newest first
        expect((await list.textContent()).indexOf('Broken thing')).toBeLessThan((await list.textContent()).indexOf('Careful'));

        // Not on screen until switched on
        await expect(page.locator('#devLogBox')).toHaveCount(0);
        await page.locator('#errorLogOnScreen').check();
        await page.locator('#saveSettings').click();
        const box = page.locator('#devLogBox');
        await expect(box).toBeVisible();
        await expect(box).toContainText('Broken thing');
        await expect(box).toHaveClass(/has-error/);

        // An error nobody catches, and a failed promise, also show up
        await page.evaluate(() => {
            setTimeout(() => { throw new Error('Uncaught one'); }, 0);
            Promise.reject(new Error('Rejected one'));
        });
        await expect(box).toContainText('Uncaught one');
        await expect(box).toContainText('Unhandled: Error: Rejected one');
        // Only the last lines on screen
        await page.evaluate(() => { for (let i = 0; i < 10; i++) console.warn(`line ${i}`); });
        await expect(box).toContainText('line 9');
        await expect(box).not.toContainText('Broken thing');

        // Copy: all lines
        await openTab(page);
        if (browserName === 'chromium') {
            await context.grantPermissions(['clipboard-read', 'clipboard-write']);
            await page.locator('#devLogCopy').click();
            const copied = await page.evaluate(() => navigator.clipboard.readText());
            expect(copied).toContain('Broken thing');
            expect(copied).toContain('line 9');
        } else {
            // No clipboard here: the list is selected to copy by hand
            await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }); });
            await page.locator('#devLogCopy').click();
            expect(await page.evaluate(() => getSelection().toString())).toContain('line 9');
        }
        await expect(page.locator('#toast')).toContainText(/copied|Selected/);

        // Clear
        await page.locator('#devLogClear').click();
        await expect(list).toHaveText('No warnings or errors');
        await expect(box).toHaveText('No warnings or errors');
        await expect(box).not.toHaveClass(/has-error/);

        // Off again: the box goes
        await page.locator('#errorLogOnScreen').uncheck();
        await page.locator('#saveSettings').click();
        await expect(page.locator('#devLogBox')).toHaveCount(0);
    });

    test('live video buffer goes to every phone call, also to a running one', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const makeCall = () => {
                const receivers = [{ jitterBufferTarget: null }, { jitterBufferTarget: null }, {}]; // the last: an old browser
                const handlers = {};
                return {
                    receivers,
                    peerConnection: { getReceivers: () => receivers, addEventListener() {} },
                    on(event, fn) { handlers[event] = fn; },
                    emit(event, ...args) { if (handlers[event]) handlers[event](...args); },
                    answer() {},
                    close() {}
                };
            };
            const receiver = new PhoneReceiver('x', { onStream() {}, onEnd() {}, onStatus() {} });
            receiver.setBuffer(200);
            const call = makeCall();
            receiver._answer(call);
            call.emit('stream', new MediaStream());
            const atStream = call.receivers.map(r => r.jitterBufferTarget);

            // Changed in Settings while it runs
            const controller = window.sportsDashcamApp.cameraController;
            controller.phoneReceivers.set('cam', receiver);
            controller.setLiveBuffer(300);
            const changed = call.receivers.map(r => r.jitterBufferTarget);
            controller.setLiveBuffer(0);
            const off = call.receivers.map(r => r.jitterBufferTarget);
            controller.phoneReceivers.delete('cam');
            // No call yet: nothing to do, no error
            new PhoneReceiver('y', { onStream() {}, onEnd() {}, onStatus() {} }).setBuffer(100);
            return { atStream, changed, off, hasOldOne: 'jitterBufferTarget' in call.receivers[2] };
        });
        expect(result.atStream).toEqual([200, 200, undefined]);
        expect(result.changed).toEqual([300, 300, undefined]);
        expect(result.off).toEqual([null, null, undefined]);
        expect(result.hasOldOne).toBe(false);
    });

    test('Save gives the live video buffer to the phone cameras', async ({ page }) => {
        await page.evaluate(() => {
            const controller = window.sportsDashcamApp.cameraController;
            window.__buffers = [];
            controller.phoneReceivers.set('cam', { setBuffer: (ms) => window.__buffers.push(ms) });
        });
        await openTab(page);
        await page.locator('#liveBufferMs').selectOption('100');
        await page.locator('#saveSettings').click();
        expect(await page.evaluate(() => window.__buffers)).toEqual([100]);
        await page.evaluate(() => window.sportsDashcamApp.cameraController.phoneReceivers.delete('cam'));
    });

    test('key frame interval: used by the recorder and sent to the phone tap', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const settings = { ...window.sportsDashcamApp.settings };
            const recorder = new VideoRecorder(document.createElement('video'), 'cam', settings, null);
            const byDefault = recorder.keyFrameEvery;
            recorder.updateSettings({ ...settings, keyFrameEvery: 4000 });
            const set = recorder.keyFrameEvery;

            // The tap tells the worker
            const sent = [];
            const worker = PhoneTap.getWorker;
            PhoneTap.getWorker = () => ({ postMessage: (m) => sent.push(m) });
            const tap = Object.create(PhoneTap.prototype);
            Object.assign(tap, { id: 't1', pc: { getReceivers: () => [], getStats: async () => new Map() } });
            await tap.start({ width: 1, height: 1 }, () => {}, 4000);
            await tap.start({ width: 1, height: 1 }, () => {});
            PhoneTap.getWorker = worker;
            return { byDefault, set, keyEvery: sent.map(m => m.keyEvery) };
        });
        expect(result).toEqual({ byDefault: 1000, set: 4000, keyEvery: [4000, 1000] });
    });
});
