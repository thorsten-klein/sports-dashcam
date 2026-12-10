const { test, expect } = require('@playwright/test');

test.describe('Settings tabs on a phone', () => {
    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 700 });
        await page.goto('/');
        await page.click('#settingsBtn');
        await expect(page.locator('.settings-tabs')).toBeVisible();
    });

    test('the row scrolls; arrows show where more tabs are', async ({ page }) => {
        const row = page.locator('.settings-tabs');
        const left = page.locator('.settings-tabs-arrow.left');
        const right = page.locator('.settings-tabs-arrow.right');

        expect(await row.evaluate(r => r.scrollWidth > r.clientWidth)).toBe(true);
        await expect(left).toBeHidden();
        await expect(right).toBeVisible();

        await right.click();
        await expect.poll(() => row.evaluate(r => r.scrollLeft)).toBeGreaterThan(0);
        await expect(left).toBeVisible();

        await row.evaluate(r => { r.scrollLeft = r.scrollWidth; });
        await expect(right).toBeHidden();
        await left.click();
        await expect(right).toBeVisible();
    });

    test('the mouse wheel scrolls the row', async ({ page }) => {
        const row = page.locator('.settings-tabs');
        await row.hover();
        await page.mouse.wheel(0, 200);
        await expect.poll(() => row.evaluate(r => r.scrollLeft)).toBeGreaterThan(0);
    });

    test('a mouse drag scrolls the row and does not switch tabs', async ({ page }) => {
        const row = page.locator('.settings-tabs');
        const box = await row.boundingBox();
        await page.mouse.move(box.x + 250, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 100, box.y + box.height / 2, { steps: 5 });
        await page.mouse.up();
        await expect.poll(() => row.evaluate(r => r.scrollLeft)).toBeGreaterThan(0);
        await expect(page.locator('#generalSettingsTab')).toHaveClass(/active/);
    });
});

test.describe('Main tabs', () => {
    test('icon left of the text when wide, above it when narrow', async ({ page }) => {
        const tabs = page.locator('.main-tabs');
        await page.setViewportSize({ width: 1200, height: 700 });
        await page.goto('/');
        await expect(tabs).not.toHaveClass(/stacked/);

        await page.setViewportSize({ width: 375, height: 700 });
        await expect(tabs).toHaveClass(/stacked/);
        const tab = page.locator('#tagsTab');
        const icon = await tab.locator('.material-icons').boundingBox();
        const text = await tab.locator('span:not(.material-icons)').boundingBox();
        expect(icon.y + icon.height).toBeLessThanOrEqual(text.y + 1);
    });
});
