const { test, expect } = require('./test-config');

// Gesture hotkeys know their input: touch, mouse or wheel. E.g. a remote
// that scrolls tags, while a finger swiping on the phone does not.

async function open(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.evaluate(() => window.sportsDashcamApp.ready);
    // Remember what would be tagged
    await page.evaluate(() => {
        window.__tagged = [];
        window.sportsDashcamApp.hotkeyController.tagWith = (hotkey) => window.__tagged.push(hotkey.tagLabel);
    });
}

// Gestures on an element: a swipe by mouse or finger, or a scroll
async function helpers(page) {
    await page.evaluate(() => {
        window.__swipe = (el, by, dx, dy) => {
            const [x, y] = [200, 200];
            if (by === 'mouse') {
                el.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, bubbles: true, cancelable: true }));
                el.dispatchEvent(new MouseEvent('mouseup', { clientX: x + dx, clientY: y + dy, bubbles: true }));
                return;
            }
            const start = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
            const end = new Touch({ identifier: 1, target: el, clientX: x + dx, clientY: y + dy });
            el.dispatchEvent(new TouchEvent('touchstart', { touches: [start], changedTouches: [start], bubbles: true, cancelable: true }));
            el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [end], bubbles: true }));
        };
        // One scroll: many small wheel events
        window.__scroll = (el, deltaY, events = 5) => {
            for (let i = 0; i < events; i++) el.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
        };
    });
}

test.describe('Gesture hotkeys: the input', () => {
    test.beforeEach(async ({ page, browserName }) => {
        test.skip(browserName === 'firefox', 'Desktop Firefox has no TouchEvent');
        await open(page);
        await helpers(page);
    });

    test('on the lock screen: each hotkey fires only for its input; a scroll tags once', async ({ page }) => {
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            app.settings.hotkeys = [
                { type: 'gesture', label: 'Swipe Down', tagLabel: 'A', gestureType: 'swipe', direction: 'down', pointerType: 'touch' },
                { type: 'gesture', label: 'Scroll Down', tagLabel: 'B', gestureType: 'scroll', direction: 'down', pointerType: 'wheel' },
                { type: 'gesture', label: 'Swipe Left', tagLabel: 'C', gestureType: 'swipe', direction: 'left', pointerType: 'mouse' },
                { type: 'gesture', label: 'Swipe Up', tagLabel: 'D', gestureType: 'swipe', direction: 'up' } // any input
            ];
            app.lockScreen();
        });
        const tagged = () => page.evaluate(() => window.__tagged.splice(0));
        const overlay = 'document.getElementById("lockScreenOverlay")';
        const run = (code) => page.evaluate(code);

        await run(`__swipe(${overlay}, 'touch', 0, 200)`);
        expect(await tagged()).toEqual(['A']);
        await expect(page.locator('.toast').last()).toContainText('Swipe Down · Touch');
        await run(`__swipe(${overlay}, 'mouse', 0, 200)`);
        expect(await tagged()).toEqual([]); // a finger only
        await run(`__swipe(${overlay}, 'mouse', -200, 0)`);
        expect(await tagged()).toEqual(['C']);
        await run(`__swipe(${overlay}, 'touch', -200, 0)`);
        expect(await tagged()).toEqual([]); // a mouse only
        await run(`__swipe(${overlay}, 'touch', 0, -200)`);
        await run(`__swipe(${overlay}, 'mouse', 0, -200)`);
        expect(await tagged()).toEqual(['D', 'D']); // any input

        // A scroll: once, though it sends many events; up is another gesture
        await run(`__scroll(${overlay}, 30, 8)`);
        expect(await tagged()).toEqual(['B']);
        await expect(page.locator('.toast').last()).toContainText('Scroll Down · Wheel');
        await page.waitForTimeout(500);
        await run(`__scroll(${overlay}, -30, 8)`);
        expect(await tagged()).toEqual([]);
        // A tiny scroll does nothing
        await page.waitForTimeout(500);
        await run(`__scroll(${overlay}, 5, 2)`);
        expect(await tagged()).toEqual([]);

        // Unlocked: no gestures
        await page.evaluate(() => window.sportsDashcamApp.unlockScreen());
        await page.waitForTimeout(500);
        await run(`__scroll(document.body, 30, 8)`);
        await page.evaluate(() => window.sportsDashcamApp.hotkeyController.gestureHandlers.wheel(new WheelEvent('wheel', { deltaY: 100 })));
        expect(await tagged()).toEqual([]);
    });

    test('learning a gesture keeps its input; the list shows it and can change it; inputs do not clash', async ({ page }) => {
        await page.evaluate(() => {
            window.sportsDashcamApp.settings.hotkeys = [];
            window.sportsDashcamApp.openSettingsDialog();
        });
        await page.locator('#hotkeySettingsTab').click();
        const learn = async (label, code) => {
            await page.evaluate((l) => window.sportsDashcamApp.hotkeyController.startGestureDetection(l), label);
            await page.evaluate(code);
            await expect(page.locator('#gestureDetector')).toBeHidden();
        };
        const overlay = 'document.querySelector("#gestureDetector .detector-overlay")';
        await learn('A', `__swipe(${overlay}, 'touch', 0, 200)`);
        await learn('B', `__swipe(${overlay}, 'mouse', 0, 200)`); // the same swipe by mouse: no clash
        await page.waitForTimeout(500);
        await learn('C', `__scroll(${overlay}, 40, 6)`);
        const hotkeys = () => page.evaluate(() => window.sportsDashcamApp.settings.hotkeys.map(h => [h.tagLabel, h.label, h.pointerType || null]));
        expect(await hotkeys()).toEqual([['A', 'Swipe Down', 'touch'], ['B', 'Swipe Down', 'mouse'], ['C', 'Scroll Down', 'wheel']]);

        // The list: a picker for swipes, "Wheel" for a scroll
        const inputs = page.locator('#tagHotkeysList .hotkey-input');
        await expect(inputs).toHaveCount(3);
        await expect(inputs.nth(0)).toHaveValue('touch');
        await expect(inputs.nth(2)).toHaveText('Wheel');
        await inputs.nth(0).selectOption('');
        expect((await hotkeys())[0]).toEqual(['A', 'Swipe Down', null]);
        await inputs.nth(0).selectOption('mouse');
        expect((await hotkeys())[0]).toEqual(['A', 'Swipe Down', 'mouse']);
        expect(JSON.parse(await page.evaluate(() => localStorage.getItem('sportsDashcam_settings'))).hotkeys[0].pointerType).toBe('mouse');

        // Now A and B both listen to the mouse: the same swipe clashes
        const clash = await page.evaluate(() => {
            const hc = window.sportsDashcamApp.hotkeyController;
            const swipe = (pointerType, tagLabel) => ({ type: 'gesture', gestureType: 'swipe', direction: 'down', tagLabel, pointerType });
            return {
                mouse: Boolean(hc.findConflictingHotkey(swipe('mouse', 'D'))),
                touch: Boolean(hc.findConflictingHotkey(swipe('touch', 'D'))),
                any: Boolean(hc.findConflictingHotkey(swipe(undefined, 'D'))),
                scroll: Boolean(hc.findConflictingHotkey({ type: 'gesture', gestureType: 'scroll', direction: 'down', tagLabel: 'D', pointerType: 'wheel' }))
            };
        });
        expect(clash).toEqual({ mouse: true, touch: false, any: true, scroll: true });

        // A tap on Cancel in the detector is not a gesture
        await page.evaluate(() => window.sportsDashcamApp.hotkeyController.startGestureDetection('D'));
        await page.evaluate(() => {
            const btn = document.getElementById('cancelDetectGesture');
            const t = new Touch({ identifier: 2, target: btn, clientX: 1, clientY: 1 });
            btn.dispatchEvent(new TouchEvent('touchstart', { touches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
            btn.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t], bubbles: true }));
        });
        expect((await hotkeys()).length).toBe(3);
        await page.evaluate(() => window.sportsDashcamApp.hotkeyController.cancelGestureDetection());
    });
});
