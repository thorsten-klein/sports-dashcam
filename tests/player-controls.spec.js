const { test, expect } = require('./test-config');
const { ready, addScene, player, state } = require('./player-helpers');

// The bar and the taps of the player.

test.describe('Player: the bar', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    const open = async (page, kind, options) => {
        await addScene(page, kind, options);
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return app.openVideoPlayer(app.sceneManager.getAllScenes()[0]);
        });
        await page.waitForFunction(() => window.sportsDashcamApp.playerControls?.player.duration > 0);
        await page.evaluate(() => window.sportsDashcamApp.playerControls.player.pause());
        await expect(page.locator('.fsc-play')).toHaveAttribute('title', 'Play');
    };
    const time = async (page) => (await state(page)).time;
    const seek = (page, t) => page.evaluate((t) => window.sportsDashcamApp.playerControls.player.seek(t), t);

    for (const kind of ['mjpeg', 'mp4']) {
        test(`${kind}: play, jumps, single frames, speed, progress`, async ({ page }) => {
            await open(page, kind, { seconds: 6 });
            await seek(page, 2);
            await page.locator('.fsc-transport [data-jump="1"]').click();
            await expect.poll(() => time(page)).toBeCloseTo(3, 1);
            await page.locator('.fsc-transport [data-jump="-5"]').click(); // not before the start
            await expect.poll(() => time(page)).toBeCloseTo(0, 1);
            await page.locator('.fsc-transport [data-jump="5"]').click();
            await page.locator('.fsc-transport [data-jump="-1"]').click();
            await expect.poll(() => time(page)).toBeCloseTo(4, 1);
            await page.locator('[data-frame="1"]').click();
            await expect.poll(() => time(page)).toBeGreaterThan(4.02);
            await page.locator('[data-frame="-1"]').click();
            await expect.poll(() => time(page)).toBeCloseTo(4, 1);
            await expect(page.locator('.fsc-time')).toHaveText(/^0:0[34]\.\d\d \/ 0:0[56]\.\d\d$/);

            await page.locator('.fsc-progress').evaluate(el => { el.value = '1'; el.dispatchEvent(new Event('input')); });
            await expect.poll(() => time(page)).toBeCloseTo(1, 1);
            await page.locator('.fsc-speed').selectOption('0.5');
            expect(await page.evaluate(() => window.sportsDashcamApp.playerControls.player.speed)).toBe(0.5);

            await page.locator('.fsc-play').click();
            await expect(page.locator('.fsc-play')).toHaveAttribute('title', 'Pause');
            await page.locator('.fsc-play').click();
            await expect(page.locator('.fsc-play')).toHaveAttribute('title', 'Play');
        });
    }

    test('pinned: the bar stays; else it hides, and a tap shows it. Both buttons are kept', async ({ page }) => {
        await open(page, 'mjpeg', { seconds: 3 });
        await page.evaluate(() => { FullscreenControls.HIDE_AFTER = 200; });
        const pin = page.locator('.fsc-pin');
        await pin.evaluate(b => b.click());
        await expect(pin).toHaveClass(/active/);
        await page.waitForTimeout(500);
        await expect(player(page)).not.toHaveClass(/fsc-hidden/);
        await pin.evaluate(b => b.click());
        await expect(player(page)).toHaveClass(/fsc-hidden/);
        // A touch on the bar: it stays a while
        await page.locator('.fsc-time').evaluate(el => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
        await expect(player(page)).toHaveClass(/fsc-hidden/);
        // While dragging the progress bar: time updates immediately and the unpinned bar never hides
        await page.evaluate(() => {
            const c = window.sportsDashcamApp.playerControls;
            c.player.preview = () => {}; // preview without synchronous video timeupdate
            c.moveTo(1.5);
        });
        await expect(page.locator('.fsc-time')).toContainText('0:01.50 /');
        await page.waitForTimeout(350);
        await expect(player(page)).not.toHaveClass(/fsc-hidden/);
        await page.evaluate(() => window.sportsDashcamApp.playerControls.endScrub());
        await expect(player(page)).toHaveClass(/fsc-hidden/);

        await page.locator('.fsc-repeat').evaluate(b => b.click());
        await pin.evaluate(b => b.click());
        expect(await page.evaluate(() => [FullscreenControls.PIN_KEY, FullscreenControls.REPEAT_KEY].map(key => localStorage.getItem(key)))).toEqual(['1', '1']);
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            return app.openVideoPlayer(app.sceneManager.getAllScenes()[0]);
        });
        await expect(pin).toHaveClass(/active/);
        await expect(page.locator('.fsc-repeat')).toHaveClass(/active/);
    });

    for (const kind of ['mjpeg', 'webm']) {
        test(`${kind}: repeat plays again at the end`, { tag: kind === 'webm' ? '@records' : [] }, async ({ page }) => {
            await page.evaluate(() => FullscreenControls.store(FullscreenControls.REPEAT_KEY, true));
            await open(page, kind);
            await page.evaluate(() => {
                window.__seeks = [];
                const { player } = window.sportsDashcamApp.playerControls;
                const seek = player.seek.bind(player);
                player.seek = (t) => { window.__seeks.push(t); seek(t); };
                player.play();
            });
            await expect.poll(() => page.evaluate(() => window.__seeks), { timeout: 8000 }).toContain(0);
            await expect(player(page)).toBeVisible();
        });
    }

    test('broken storage: pin and repeat are off, no error', async ({ page }) => {
        expect(await page.evaluate(() => {
            const { getItem, setItem } = Storage.prototype;
            Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error('no'); };
            FullscreenControls.store('x', true);
            const stored = FullscreenControls.stored('x');
            Object.assign(Storage.prototype, { getItem, setItem });
            return stored;
        })).toBe(false);
    });
});

// With a fake player: what the taps do does not depend on how fast a video is
test.describe('Player: taps on the picture', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
        await page.evaluate(() => {
            FullscreenControls.TAP_WINDOW = 100000; // ended by the test
            const wrapper = document.createElement('div');
            wrapper.style.cssText = 'position:fixed;left:0;top:0;width:1000px;height:500px;z-index:99999';
            document.body.appendChild(wrapper);
            const fake = {
                time: 30, duration: 60, playing: false, atEnd: false, left: 0,
                play() { this.playing = true; this.onUpdate(); },
                pause() { this.playing = false; this.onUpdate(); },
                seek(t) { this.time = t; this.onUpdate(); },
                destroy() { this.onUpdate(); } // a last update does nothing
            };
            window.__fake = fake;
            window.__controls = new FullscreenControls(wrapper, (onUpdate) => {
                fake.onUpdate = onUpdate;
                onUpdate(); // too early: ignored
                return fake;
            }, () => { fake.left++; });
            const send = (type, x) => wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 100, bubbles: true }));
            window.__send = send;
            window.__tap = (x, times = 1) => {
                const seen = [];
                for (let i = 0; i < times; i++) {
                    send('pointerdown', x);
                    send('pointerup', x);
                    seen.push(`${fake.playing ? 'plays' : 'paused'} ${fake.time}`);
                }
                return seen;
            };
            window.__start = (playing) => {
                window.__controls.gestures.taps = 0;
                Object.assign(fake, { time: 30, playing });
                fake.onUpdate();
            };
        });
    });

    test('center: each tap plays or pauses at once', async ({ page }) => {
        for (const x of [260, 500, 740]) {
            expect(await page.evaluate((x) => { window.__start(true); return window.__tap(x, 3); }, x)).toEqual(['paused 30', 'plays 30', 'paused 30']);
        }
    });

    test('the bar hidden: the first tap only shows it, it does not pause; the next tap pauses', async ({ page }) => {
        const hidden = () => page.evaluate(() => window.__controls.wrapper.classList.contains('fsc-hidden'));
        const hide = () => page.evaluate(() => window.__controls.wrapper.classList.add('fsc-hidden'));
        for (const x of [500, 900]) {
            await page.evaluate(() => window.__start(true));
            await hide();
            expect(await page.evaluate((x) => window.__tap(x), x)).toEqual(['plays 30']);
            expect(await hidden()).toBe(false);
            await page.evaluate(() => { window.__controls.gestures.taps = 0; });
            expect(await page.evaluate((x) => window.__tap(x), x)).toEqual(['paused 30']);
        }
        // Paused too: the first tap does not play
        await page.evaluate(() => window.__start(false));
        await hide();
        expect(await page.evaluate(() => window.__tap(500))).toEqual(['paused 30']);
        expect(await hidden()).toBe(false);
    });

    test('side, playing: pauses at once; more taps play on and jump 1, 5, 15 s', async ({ page }) => {
        expect(await page.evaluate(() => { window.__start(true); return window.__tap(900, 5); }))
            .toEqual(['paused 30', 'plays 31', 'plays 35', 'plays 45', 'plays 45']);
        await expect(page.locator('.fsc-flash').last()).toHaveText('+15 s');
        expect(await page.evaluate(() => { window.__start(true); return window.__tap(100, 4); }))
            .toEqual(['paused 30', 'plays 29', 'plays 25', 'plays 15']);
        // One tap only: it stays paused
        expect(await page.evaluate(() => { window.__start(true); window.__tap(100); window.__controls.endTaps(); return window.__fake.playing; })).toBe(false);
    });

    test('side, paused: one tap plays when no second one came; two taps jump and it stays paused', async ({ page }) => {
        expect(await page.evaluate(() => { window.__start(false); return window.__tap(100, 2); })).toEqual(['paused 30', 'paused 29']);
        const one = await page.evaluate(async () => {
            FullscreenControls.TAP_WINDOW = 50;
            window.__start(false);
            const [first] = window.__tap(900);
            await new Promise(r => setTimeout(r, 200));
            return [first, window.__fake.playing];
        });
        expect(one).toEqual(['paused 30', true]);
        // Left, then right: two single taps, not a double one
        expect(await page.evaluate(() => {
            FullscreenControls.TAP_WINDOW = 100000;
            window.__start(false);
            return [...window.__tap(100), ...window.__tap(900)];
        })).toEqual(['paused 30', 'paused 30']);
    });

    test('a swipe moves through the video, a small move is a tap, a move alone is nothing', async ({ page }) => {
        const result = await page.evaluate(() => {
            const send = window.__send;
            const list = [];
            window.__start(false);
            send('pointermove', 400);
            send('pointerup', 400);
            list.push(window.__fake.time);
            send('pointerdown', 400);
            send('pointermove', 405);
            list.push(window.__fake.time);
            send('pointermove', 500);
            list.push(window.__fake.time);
            send('pointermove', 300);
            list.push(window.__fake.time);
            send('pointerup', 300);
            list.push(window.__fake.playing);
            // A player that shows pictures on the way
            window.__fake.preview = (t) => { list.push(`preview ${t}`); };
            window.__controls.moveTo(99);
            return list;
        });
        expect(result).toEqual([30, 30, 36, 24, false, 'preview 60']);
    });

    test('the end: it closes; with repeat it starts again; no length yet; closing ends everything', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { __fake: fake, __controls: controls } = window;
            const end = () => { Object.assign(fake, { playing: true, time: 60 }); fake.onUpdate(); fake.atEnd = true; fake.pause(); };
            const list = [];
            controls.setRepeat(false);
            end();
            list.push(fake.left);
            controls.setRepeat(true);
            end();
            list.push(fake.left, fake.playing, fake.time);
            fake.duration = 0;
            fake.onUpdate();
            list.push(controls.progress.max);
            controls.destroy();
            list.push(document.querySelectorAll('.fsc-bar').length);
            return list;
        });
        expect(result).toEqual([1, 1, true, 0, '1', 0]);
    });
});
