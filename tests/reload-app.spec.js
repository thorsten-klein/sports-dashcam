const { test, expect } = require('./test-config');

// Settings → Developer: "Reload app" gets all program files new, then reloads.

test.describe('Reload app', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        await page.evaluate(() => {
            window.__fetched = [];
            window.__reloads = 0;
            const fetch = window.fetch;
            window.fetch = (url, options) => {
                window.__fetched.push([String(url), options?.cache]);
                return fetch(url, options);
            };
            SettingsController.reload = () => { window.__reloads++; };
        });
        await page.locator('#settingsBtn').click();
        await page.locator('#showDeveloperSettings').click();
    });

    test('gets each script and style new, then reloads; shows when it was loaded', async ({ page }) => {
        await expect(page.locator('#appLoadedAt')).toContainText('This version was loaded at');
        await page.locator('#reloadApp').click();
        // How far, then the result: it shows a moment before the reload
        await expect(page.locator('#reloadAppStatus')).toHaveText(/^(\d+) of \1 files new\. Starting again \.\.\.$/);
        await expect(page.locator('#reloadApp')).toBeDisabled();
        expect(await page.evaluate(() => window.__reloads)).toBe(0);
        await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
        const fetched = await page.evaluate(() => window.__fetched);
        const scripts = await page.evaluate(() => document.querySelectorAll('script[src]').length);
        expect(fetched.filter(([url]) => url.endsWith('.js')).length).toBe(scripts);
        expect(fetched.some(([url]) => url.endsWith('styles.css'))).toBe(true);
        expect(fetched.every(([, cache]) => cache === 'reload')).toBe(true);
    });

    test('while recording: asked first; Cancel keeps the app; a file that fails does not stop it', async ({ page }) => {
        await page.evaluate(() => {
            window.sportsDashcamApp.videoRecorders.set('cam_x', { isRecording: true });
            const fetch = window.fetch;
            window.fetch = (url, options) => {
                if (String(url).endsWith('utils.js')) return Promise.reject(new Error('offline'));
                if (String(url).endsWith('app.js')) return Promise.resolve(new Response('', { status: 404 }));
                return fetch(url, options);
            };
        });
        await page.locator('#reloadApp').click();
        await expect(page.locator('#modalOk')).toHaveText('Reload');
        await page.locator('#modalCancel').click();
        expect(await page.evaluate(() => window.__reloads)).toBe(0);
        await page.locator('#reloadApp').click();
        await page.locator('#modalOk').click();
        await expect(page.locator('#reloadAppStatus')).toHaveText(/^\d+ of \d+ files new \(2 failed\)\. Starting again \.\.\.$/);
        await expect.poll(() => page.evaluate(() => window.__reloads)).toBe(1);
        await page.evaluate(() => window.sportsDashcamApp.videoRecorders.delete('cam_x'));
    });
});

test('the page really reloads', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    await page.evaluate(() => { window.__old = true; });
    await Promise.all([page.waitForEvent('load'), page.evaluate(() => SettingsController.reload())]);
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    expect(await page.evaluate(() => window.__old)).toBeUndefined();
});
