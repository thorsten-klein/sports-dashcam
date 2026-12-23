const { test, expect } = require('./test-config');

async function ready(page) {
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

test.describe('Language', () => {
    test('English by default; the German flag switches the app to German', async ({ page }) => {
        await page.goto('/');
        await ready(page);
        await expect(page.locator('#settingsBtn')).toHaveAttribute('title', 'Settings');
        await page.locator('#settingsBtn').click();
        await expect(page.locator('#appSettingsTab')).toHaveClass(/active/);
        await expect(page.locator('.lang-choice[data-lang="en"]')).toHaveClass(/active/);
        await Promise.all([page.waitForEvent('load'), page.locator('.lang-choice[data-lang="de"]').click()]); // reloads
        await ready(page);
        await expect(page.locator('html')).toHaveAttribute('lang', 'de');
        await expect(page.locator('#settingsBtn')).toHaveAttribute('title', 'Einstellungen');
        await page.locator('#settingsBtn').click();
        await expect(page.locator('#appSettingsTab')).toHaveText('Allgemein');
        await expect(page.locator('.lang-choice[data-lang="de"]')).toHaveClass(/active/);
        // The language names stay as they are
        await expect(page.locator('.lang-choice[data-lang="en"]')).toContainText('English');
        // Back to English
        await Promise.all([page.waitForEvent('load'), page.locator('.lang-choice[data-lang="en"]').click()]); // reloads
        await ready(page);
        await expect(page.locator('#settingsBtn')).toHaveAttribute('title', 'Settings');
    });

    test('the same language again does not reload; an unknown one is ignored', async ({ page }) => {
        await page.goto('/');
        await ready(page);
        await page.evaluate(() => { window.notReloaded = true; I18n.set('en'); I18n.set('xx'); });
        expect(await page.evaluate(() => [window.notReloaded, localStorage.getItem('sportsDashcam_language')])).toEqual([true, 'en']);
    });

    test('texts the app adds later, patterns and key hints are translated', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('sportsDashcam_language', 'de'));
        await page.goto('/');
        await ready(page);
        const out = await page.evaluate(async () => {
            const box = document.createElement('div');
            box.innerHTML = '<button title="Delete">Cancel</button><textarea placeholder="Add a note…">Delete</textarea><span data-no-i18n>Delete</span>';
            document.body.appendChild(box);
            await new Promise(r => setTimeout(r));
            const b = box.querySelector('button');
            b.firstChild.nodeValue = 'Save';
            b.title = 'Delete (Q)';
            await new Promise(r => setTimeout(r));
            return [b.textContent, b.title, box.querySelector('textarea').placeholder, box.querySelector('textarea').value,
                box.querySelector('span').textContent, I18n.t('Scene B: details'),
                I18n.t('  Cancel '), I18n.t(''), I18n.t(5)];
        });
        expect(out).toEqual(['Speichern', 'Löschen (Q)', 'Eine Notiz hinzufügen …', 'Delete', 'Delete', 'Szene B: Details', '  Abbrechen ', '', 5]);
    });
});

test.describe('Language of the browser', () => {
    test.use({ locale: 'de-DE' });

    // English always, until another language is chosen in the settings
    test('a German browser starts in English', async ({ page }) => {
        await page.goto('/');
        await ready(page);
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
        await expect(page.locator('#settingsBtn')).toHaveAttribute('title', 'Settings');
    });
});
