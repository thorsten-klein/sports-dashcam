const { test, expect } = require('./test-config');

const presets = (page) => page.evaluate(() => PresetLibrary.load().map(p => [p.name, p.groups.map(g => g.name).join('+'), p.types.length].join(' ')));
const card = (page, i) => page.locator('#presetList .preset-card').nth(i);

/** The Studio with a short video, and its presets in the settings. */
async function open(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(async () => {
        const app = window.sportsDashcamApp;
        await app.ready;
        const c = Object.assign(document.createElement('canvas'), { width: 160, height: 90 });
        const frames = [];
        for (let i = 0; i < 20; i++) frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
        const start = Date.now() - 60000;
        await app.cacheManager.storeClip('fv', 'cam1', frames, { type: 'mjpeg-full-video', frameCount: 20, duration: 20, startTime: start, endTime: start + 20000 });
        await app.editorUI.open({ clipId: 'fv', filename: 'Full', cameraName: 'Cam', timestamp: start }, { tab: 'studio' });
        app.editorUI.analysis.openTab('settings', true);
    });
    await page.locator('#analysisPresetManage').click();
    await expect(page.locator('#presetsSettingsTab')).toHaveClass(/active/);
    await expect(page.locator('#presetsSettingsContent')).toBeVisible();
}

const fill = async (input, text) => {
    await input.fill(text);
    await input.press('Tab');
};

test('Settings, Presets: Soccer / Futsal is there; a new one with own bars and types; the Studio takes it', async ({ page }) => {
    await open(page);
    expect(await presets(page)).toEqual(['Soccer / Futsal Phases+Events 14']);
    await expect(card(page, 0).locator('.preset-info')).toHaveText('Phases: 5 · Events: 9');
    await expect(page.locator('#presetRestore')).toBeHidden();
    // A new one opens. Its name is picked, to type another one
    await page.locator('#presetAdd').click();
    await page.keyboard.type('Handball');
    await page.keyboard.press('Tab');
    const mine = card(page, 1);
    const events = mine.locator('.analysis-setup-group').nth(1);
    await events.locator('.analysis-add-type').click();
    await expect(events.locator('.analysis-pre')).toBeVisible();
    await fill(events.locator('.analysis-setup-type .analysis-name'), 'Shot');
    await events.locator('.analysis-more').click();
    await expect(events.locator('.analysis-pre')).toBeHidden();
    await mine.locator('.preset-add-bar').click();
    await fill(mine.locator('.analysis-setup-group').nth(2).locator('.analysis-name'), 'Extra');
    expect(await presets(page)).toEqual(['Soccer / Futsal Phases+Events 14', 'Handball Phases+Events+Extra 1']);
    await expect(mine.locator('.preset-info')).toHaveText('Phases: 0 · Events: 1 · Extra: 0');
    // An empty bar goes at once, one with types is asked
    await mine.locator('.analysis-setup-group').nth(2).locator('.analysis-remove').first().click();
    await expect(mine.locator('.analysis-setup-group')).toHaveCount(2);
    await events.locator('.analysis-setup-row .analysis-remove').first().click();
    await expect(page.locator('#modalMessage')).toHaveText('Remove this bar and its event types from the preset?');
    await page.locator('#modalCancel').click();
    await expect(mine.locator('.analysis-setup-group')).toHaveCount(2);
    // It closes
    await mine.locator('.preset-open').click();
    await expect(mine.locator('.analysis-setup-group')).toHaveCount(0);

    // In the Studio: pick it
    await page.locator('#closeSettings').click();
    const select = page.locator('#analysisPreset');
    await expect(select).toHaveValue('soccer');
    await select.selectOption({ label: 'Handball' });
    const types = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.types.map(t => t.name));
    await expect.poll(types).toEqual(['Shot']);
    await expect(select.locator('option:checked')).toHaveText('Handball');
    // The preset changes: the video keeps its own, so it is Custom now
    await page.locator('#analysisPresetManage').click();
    await mine.locator('.preset-open').click();
    await fill(events.locator('.analysis-setup-type .analysis-name'), 'Throw');
    await page.locator('#closeSettings').click();
    expect(await types()).toEqual(['Shot']);
    await expect(select.locator('option:checked')).toHaveText('Custom');
});

test('Settings, Presets: copy, names, from the Studio, delete, restore; damaged data', async ({ page }) => {
    await open(page);
    // Two copies, their names differ
    await card(page, 0).locator('.preset-copy').click();
    await card(page, 0).locator('.preset-copy').click();
    expect(await presets(page)).toEqual(['Soccer / Futsal Phases+Events 14', 'Copy of Soccer / Futsal Phases+Events 14', 'Copy of Soccer / Futsal 2 Phases+Events 14']);
    // A used name gets a number; an empty one: the old name stays
    await fill(card(page, 1).locator('.preset-name'), ' Soccer /  Futsal ');
    await expect(card(page, 1).locator('.preset-name')).toHaveValue('Soccer / Futsal 2');
    await fill(card(page, 1).locator('.preset-name'), ' ');
    await expect(card(page, 1).locator('.preset-name')).toHaveValue('Soccer / Futsal 2');
    // From the Studio: with its keys. No video open: the ones used last
    await page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.change(a => { a.types.length = 6; a.types[5].key = 'h'; }));
    await page.locator('#presetFromStudio').click();
    expect(await page.evaluate(() => PresetLibrary.load().at(-1).types.map(t => t.key).join(''))).toBe('adqesh');
    await page.evaluate(() => window.sportsDashcamApp.editorUI.closeVideo());
    await page.locator('#presetFromStudio').click();
    expect((await presets(page)).slice(3)).toEqual(['My preset Phases+Events 6', 'My preset 2 Phases+Events 6']);
    // Delete: asked
    await card(page, 4).locator('.preset-remove').click();
    await expect(page.locator('#modalMessage')).toHaveText('Delete the preset "My preset 2"? Your videos keep their bars and events.');
    await page.locator('#modalCancel').click();
    await expect(page.locator('.preset-card')).toHaveCount(5);
    await card(page, 4).locator('.preset-remove').click();
    await page.locator('#modalOk').click();
    await expect(page.locator('.preset-card')).toHaveCount(4);
    // Soccer / Futsal deleted, then changed: it can come back
    const restore = page.locator('#presetRestore');
    await card(page, 0).locator('.preset-remove').click();
    await page.locator('#modalOk').click();
    await restore.click();
    await expect(card(page, 0).locator('.preset-name')).toHaveValue('Soccer / Futsal');
    await expect(restore).toBeHidden();
    await fill(card(page, 0).locator('.preset-name'), 'Soccer');
    await restore.click();
    await expect(page.locator('#modalMessage')).toHaveText('Your changes to the preset "Soccer / Futsal" will be lost.');
    await page.locator('#modalCancel').click();
    await expect(card(page, 0).locator('.preset-name')).toHaveValue('Soccer');
    await restore.click();
    await page.locator('#modalOk').click();
    await expect(card(page, 0).locator('.preset-name')).toHaveValue('Soccer / Futsal');
    await expect(page.locator('.preset-card')).toHaveCount(4);
    // Damaged data: the one from the start
    await page.evaluate(() => localStorage.setItem(PresetLibrary.KEY, '{'));
    expect(await presets(page)).toEqual(['Soccer / Futsal Phases+Events 14']);
});
