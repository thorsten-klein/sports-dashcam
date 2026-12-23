const { test, expect } = require('./test-config');

// On a phone the page itself must not scroll: the app is as high as the
// visible screen (100dvh, without the address bar). Lists scroll inside.

test.describe('No page scroll on phones', () => {
    test.use({ viewport: { width: 360, height: 640 } });

    const pageScrolls = (page) => page.evaluate(() => {
        const el = document.scrollingElement;
        return el.scrollHeight > el.clientHeight;
    });

    test('main app: as high as the visible screen', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const css = await page.evaluate(() => [...document.styleSheets].filter(s => (s.href || '').endsWith('css/styles.css')).flatMap(s => [...s.cssRules])
            .find(r => r.selectorText === '.app').style.height);
        expect(css).toBe('100dvh');
        for (const tab of ['#camerasTab', '#scenesTab', '#fullVideosTab']) {
            await page.locator(tab).click();
            expect(await pageScrolls(page)).toBe(false);
        }
    });

    test('top bar: room right of the last button (curved screen edges)', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const button = await page.locator('#infoBtn').boundingBox();
        expect(await page.evaluate(() => innerWidth) - (button.x + button.width)).toBeGreaterThanOrEqual(32);
    });

    test('phone sender page', async ({ page }) => {
        await page.goto('/?send=sdc-0123456789abcdef');
        await page.waitForFunction(() => window.phoneSenderPage);
        expect(await pageScrolls(page)).toBe(false);
    });
});
