const { test, expect } = require('./test-config');

// Long press on a tag button while recording: event type, phase, team and
// players. The Studio makes events of them when it opens the video.

async function ready(page) {
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.waitForFunction(() => window.sportsDashcamApp);
    await page.evaluate(() => window.sportsDashcamApp.ready);
}

const dialog = (page) => page.locator('#tagDetailsDialog');
const chip = (page, data) => page.locator(`#tagDetailsBody [${data}]`);

test.describe('Tag details', () => {
    test('a long press opens the details; picked ones come with the moment of the press', async ({ page }) => {
        await ready(page);
        await page.evaluate(() => {
            const app = window.sportsDashcamApp;
            const button = document.createElement('button');
            button.id = 'testTag';
            button.textContent = 'B';
            button.style.cssText = 'position: fixed; top: 100px; left: 100px; width: 60px; height: 40px; z-index: 99999';
            document.body.appendChild(button);
            window.__tagged = [];
            window.__clicks = 0;
            button.addEventListener('click', () => window.__clicks++);
            TagDetails.attach(app, button, 'B', (at, details) => window.__tagged.push({ at, details }), () => 1234);
        });
        // A long press: the dialog, no plain tag
        const box = await page.locator('#testTag').boundingBox();
        await page.mouse.move(box.x + 5, box.y + 5);
        await page.mouse.down();
        await expect(dialog(page)).toHaveClass(/active/);
        await page.mouse.up();
        expect(await page.evaluate(() => window.__clicks)).toBe(0);
        await expect(page.locator('#tagDetailsTitle')).toHaveText('Tag B: details');

        // Goal, Offense, a player of Team B (its team comes with it); the event tapped again: none, then again
        await chip(page, 'data-type="goal"').click();
        await chip(page, 'data-phase="offense"').click();
        await chip(page, 'data-team="team-b"').click();
        await chip(page, 'data-player="team-b:7"').click();
        await chip(page, 'data-type="goal"').click();
        await chip(page, 'data-type="goal"').click();
        await page.locator('#tagDetailsOk').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        expect(await page.evaluate(() => window.__tagged)).toEqual([
            { at: 1234, details: { typeId: 'goal', phaseId: 'offense', teamId: 'team-b', players: ['team-b:7'] } }
        ]);

        // Cancel: no tag. A tap: the plain tag.
        await page.locator('#testTag').dispatchEvent('contextmenu');
        await expect(dialog(page)).toHaveClass(/active/);
        await page.locator('#tagDetailsCancel').click();
        expect(await page.evaluate(() => window.__tagged.length)).toBe(1);
        await page.locator('#testTag').click();
        expect(await page.evaluate(() => window.__clicks)).toBe(1);
    });

    test('the Studio makes events of them, once', async ({ page }) => {
        await ready(page);
        const clipId = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const x = c.getContext('2d');
            const frames = [];
            for (let i = 0; i < 20; i++) {
                x.fillStyle = `hsl(${i * 17}, 80%, 50%)`;
                x.fillRect(0, 0, 160, 90);
                frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            }
            const start = Date.now() - 60000;
            await app.cacheManager.storeClip('fullvideo_cam1_d', 'cam1', frames,
                { type: 'mjpeg-full-video', frameCount: 20, duration: 10, startTime: start, endTime: start + 10000 });
            const tag = (label, ms, details) => Object.assign(app.tagManager.addTag('cam1', 'Cam', { filename: label, clipId: `c_${label}`, label, details, preTagDuration: 2 }), { tagTimestamp: start + ms });
            tag('B', 4000, { typeId: 'goal', phaseId: 'offense', teamId: 'team-a', players: ['team-a:7', 'team-x:1'] });
            tag('C', 6000, { typeId: null, phaseId: 'defense', teamId: 'team-b', players: [] });
            tag('D', 7000, { typeId: 'unknown', phaseId: null, teamId: null, players: [] }); // a type this setup has not
            tag('A', 8000); // no details
            tag('E', 30000, { typeId: 'foul', phaseId: null, teamId: null, players: [] }); // after the video
            app.tagManager.saveToStorage?.();
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fullvideo_cam1_d', type: 'mjpeg-full-video', duration: 10, frameCount: 20 }, start);
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
            return 'fullvideo_cam1_d';
        });
        const events = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events
            .map(e => `${e.typeId}/${e.teamId}@${e.time}[${e.players}]`));
        expect(await events()).toEqual(['offense/team-a@4[]', 'goal/team-a@4[team-a:7]', 'defense/team-b@6[]']);

        // The Labels bar: all tags made live in the video, with or without details
        const marks = page.locator('.analysis-labels .analysis-label-mark');
        await expect(marks).toHaveText(['B', 'C', 'D', 'A']);
        await marks.filter({ hasText: 'C' }).click();
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(4, 0); // its start: 2 s before

        // Opened again: not twice. A deleted one does not come back.
        await page.evaluate(async (id) => {
            const { editorUI } = window.sportsDashcamApp;
            const a = editorUI.analysis;
            a.analysis.removeEvent(a.analysis.events.find(e => e.typeId === 'defense').id);
            a.changed();
            editorUI.analysis.load(id);
        }, clipId);
        expect(await events()).toEqual(['offense/team-a@4[]', 'goal/team-a@4[team-a:7]']);
    });
});
