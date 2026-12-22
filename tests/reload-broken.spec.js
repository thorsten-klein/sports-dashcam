const { test, expect } = require('./test-config');

// The app does not start (e.g. old and new files mixed after an update):
// the page fetches its files fresh and loads again, once per tab.

test.describe('The app did not start', () => {
    test('it loads again once, with fresh files; then it runs', async ({ page }) => {
        let served = 0;
        await page.route('**/js/app.js', (route) => {
            served++;
            return served === 1 ? route.fulfill({ contentType: 'text/javascript', body: 'this is broken(' }) : route.continue();
        });
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp, null, { timeout: 15000 });
        expect(served).toBeGreaterThanOrEqual(2);
        // Started: a later failure may try again
        await expect.poll(() => page.evaluate(() => sessionStorage.getItem('sportsDashcam_reloaded')), { timeout: 6000 }).toBeNull();
    });

    test('still broken: only one try, no endless loop', async ({ page }) => {
        let loads = 0;
        page.on('load', () => loads++);
        await page.route('**/js/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'this is broken(' }));
        await page.goto('/');
        await expect.poll(() => loads, { timeout: 10000 }).toBe(2);
        await page.waitForTimeout(4500);
        expect(loads).toBe(2);
    });
});
