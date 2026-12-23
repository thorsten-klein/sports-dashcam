const { test, expect } = require('./test-config');

test('info button: the About dialog with the coffee link and the imprint; it closes', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
    const dialog = page.locator('#infoDialog');
    // Right of the settings button
    const settings = await page.locator('#settingsBtn').boundingBox();
    const info = await page.locator('#infoBtn').boundingBox();
    expect(info.x).toBeGreaterThan(settings.x);

    await page.locator('#infoBtn').click();
    await expect(dialog).toHaveClass(/active/);
    await expect(page.locator('#infoCoffee')).toHaveAttribute('href', 'https://buymeacoffee.com/thorsten.klein');
    await expect(page.locator('#infoCoffee')).toHaveAttribute('target', '_blank');
    await expect(dialog).toContainText('© by Thorsten Klein');
    await expect(page.locator('#infoReport')).toHaveAttribute('href', /^mailto:thorsten\.klein\.git@gmail\.com/);
    // ×, OK, Escape and a click beside it close it
    await page.locator('#infoClose').click();
    await expect(dialog).not.toHaveClass(/active/);
    await page.locator('#infoBtn').click();
    await page.locator('#infoOk').click();
    await expect(dialog).not.toHaveClass(/active/);
    await page.locator('#infoBtn').click();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toHaveClass(/active/);
    await page.keyboard.press('Escape'); // closed: nothing happens
    await page.locator('#infoBtn').click();
    await dialog.click({ position: { x: 5, y: 5 } });
    await expect(dialog).not.toHaveClass(/active/);
    // A click inside stays open
    await page.locator('#infoBtn').click();
    await page.locator('#infoTitle').click();
    await expect(dialog).toHaveClass(/active/);
});

test('the phone page: the info button opens the About dialog too', async ({ page }) => {
    await page.goto('/?send=pc-peer');
    await page.waitForFunction(() => window.phoneSenderPage);
    await page.locator('#infoBtn').click();
    await expect(page.locator('#infoDialog')).toHaveClass(/active/);
    await page.locator('#infoOk').click();
    await expect(page.locator('#infoDialog')).not.toHaveClass(/active/);
});
