const { test, expect } = require('./test-config');

// Long press on a tag button while recording: event type, team and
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

        // Goal, a player of Team B (its team comes with it); the event tapped again: none, then again
        await chip(page, 'data-type="goal"').click();
        await expect(page.locator('#tagDetailsBody [data-phase]')).toHaveCount(0); // phases: in the Studio
        await chip(page, 'data-team="team-b"').click();
        await chip(page, 'data-player="team-b:7"').click();
        await chip(page, 'data-type="goal"').click();
        await chip(page, 'data-type="goal"').click();
        await page.locator('#tagDetailsOk').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        expect(await page.evaluate(() => window.__tagged)).toEqual([
            { at: 1234, details: { typeId: 'goal', teamId: 'team-b', players: ['team-b:7'] } }
        ]);

        // Cancel: no tag. A tap: the plain tag.
        await page.locator('#testTag').dispatchEvent('contextmenu');
        await expect(dialog(page)).toHaveClass(/active/);
        await page.locator('#tagDetailsCancel').click();
        expect(await page.evaluate(() => window.__tagged.length)).toBe(1);
        await page.locator('#testTag').click();
        expect(await page.evaluate(() => window.__clicks)).toBe(1);

        await page.keyboard.press('x'); // closed: keys are not its own
        await expect(dialog(page)).not.toHaveClass(/active/);
        // Keys: Escape cancels, Enter tags, other keys do nothing. A player of the other team: the picked ones start again.
        await page.locator('#testTag').dispatchEvent('contextmenu');
        await page.keyboard.press('a');
        await expect(dialog(page)).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).not.toHaveClass(/active/);
        await page.locator('#testTag').dispatchEvent('contextmenu');
        await chip(page, 'data-player="team-a:1"').click();
        await chip(page, 'data-player="team-a:2"').click();
        await chip(page, 'data-player="team-a:2"').click();
        await chip(page, 'data-team="team-b"').click();
        await chip(page, 'data-player="team-b:3"').click();
        await page.locator('#tagDetailsBody').click({ position: { x: 2, y: 2 } }); // the focus off the chips
        await page.keyboard.press('Enter');
        await expect(dialog(page)).not.toHaveClass(/active/);
        expect(await page.evaluate(() => window.__tagged[1].details)).toEqual({ typeId: null, teamId: 'team-b', players: ['team-b:3'] });

        // Without its own moment: now
        const now = await page.evaluate(async () => {
            const button = document.getElementById('testTag');
            const plain = button.cloneNode(true);
            plain.id = 'plainTag';
            button.after(plain);
            plain.style.top = '200px';
            TagDetails.attach(window.sportsDashcamApp, plain, 'C', (at) => window.__tagged.push({ at }));
            const before = Date.now();
            plain.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
            await new Promise(r => setTimeout(r, 50));
            document.getElementById('tagDetailsOk').click();
            await new Promise(r => setTimeout(r, 50));
            return window.__tagged[2].at >= before;
        });
        expect(now).toBe(true);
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
            tag('B', 4000, { typeId: 'goal', teamId: 'team-a', players: ['team-a:7', 'team-x:1'] });
            tag('C', 6000, { typeId: 'foul', teamId: 'team-x', players: [] }); // a team this setup has not
            tag('D', 7000, { typeId: 'unknown', teamId: 'team-b', players: [] }); // a type this setup has not
            tag('F', 9000, { typeId: 'offense', teamId: null, players: [] }); // a phase: not from a tag
            tag('A', 8000); // no details
            tag('E', 30000, { typeId: 'foul', teamId: null, players: [] }); // after the video
            app.tagManager.saveToStorage?.();
            const video = app.fullVideoManager.addFullVideo('cam1', 'Cam', { sessionId: 'fullvideo_cam1_d', type: 'mjpeg-full-video', duration: 10, frameCount: 20 }, start);
            await app.editorUI.open(app.fullVideoUI.playerItem(video), { tab: 'studio' });
            return 'fullvideo_cam1_d';
        });
        const events = () => page.evaluate(() => window.sportsDashcamApp.editorUI.analysis.analysis.events
            .map(e => `${e.typeId}/${e.teamId}@${e.time}[${e.players}]`));
        expect(await events()).toEqual(['goal/team-a@4[team-a:7]', 'foul/null@6[]']);

        // Studio bar order: Labels, Phases, Events, Drawings, Voice
        await page.evaluate(() => window.sportsDashcamApp.editorUI.board.addDrawing(9));
        await expect(page.locator('#analysisLanes .analysis-lane-label')).toHaveText(['Labels', 'Phases', 'Events', 'Drawings', 'Voice']);

        // The Labels bar: all tags made live in the video, with or without details; none above the progress bar
        await expect(page.locator('#editorMarkers .editor-tag-marker')).toHaveCount(0);
        const marks = page.locator('.analysis-labels .analysis-label-mark');
        await expect(marks).toHaveText(['B', 'C', 'D', 'A', 'F']);
        await marks.filter({ hasText: 'C' }).click();
        await expect(marks.filter({ hasText: 'C' })).toHaveClass(/selected/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(6, 0); // the event itself, not its start

        // Selected label in Info: Adjust opens the Adjust modal; Delete removes it after confirmation
        await page.locator('#analysisOpeners [data-panel-tab="info"]').click();
        await expect(page.locator('#analysisSelectedTitle')).toHaveText('Selected (Label)');
        const info = page.locator('#analysisSelected');
        await expect(info).toContainText('Tag C');
        await info.locator('.analysis-adjust-btn').click();
        await expect(page.locator('#analysisAdjustTitle')).toHaveText('Adjust: Tag C');
        await page.locator('#analysisAdjustDialog [data-side="mark"] [data-step="1"]').click();
        await page.locator('#analysisAdjustSave').click();
        await expect(info).toContainText('0:07');
        // Delete: cancel keeps it, confirm deletes it
        await info.locator('.analysis-delete').click();
        await page.locator('#modalCancel').click();
        await expect(marks).toHaveCount(5);
        await info.locator('.analysis-delete').click();
        await page.locator('#modalOk').click();
        await expect(marks).toHaveText(['B', 'D', 'A', 'F']);
        await expect(page.locator('#analysisInfoEmpty')).toBeVisible();

        // Jump to dialog and List sidebar: Labels tab and Labels section under All
        await page.locator('#editorJumpTo').click();
        await expect(page.locator('#analysisJumpTabs button')).toHaveText(['All', 'Labels', 'Events', 'Phases', 'Overlays']);
        await expect(page.locator('#analysisJump .analysis-tag-item')).toHaveCount(4);
        await page.locator('#analysisJumpTabs [data-tab="labels"]').click();
        await expect(page.locator('#analysisJumpFilters')).toBeHidden();
        await expect(page.locator('#analysisJump .analysis-tag-item')).toHaveText([/Tag B/, /Tag D/, /Tag A/, /Tag F/]);
        await page.locator('#analysisJump .analysis-tag-item', { hasText: 'Tag D' }).click();
        await expect(page.locator('#editorJumpDialog')).not.toHaveClass(/active/);
        await expect(marks.filter({ hasText: 'D' })).toHaveClass(/selected/);
        await expect.poll(() => page.evaluate(() => window.sportsDashcamApp.editorUI.player.time)).toBeCloseTo(7, 0);
        // Also in List sidebar Labels tab
        await page.locator('#analysisOpeners [data-panel-tab="list"]').click();
        await expect(page.locator('#analysisListTabs [data-tab="labels"]')).toHaveClass(/active/);
        await expect(page.locator('#analysisListRows .analysis-tag-item')).toHaveCount(4);

        // Opened again: not twice. A deleted one does not come back.
        await page.evaluate(async (id) => {
            const { editorUI } = window.sportsDashcamApp;
            const a = editorUI.analysis;
            a.analysis.removeEvent(a.analysis.events.find(e => e.typeId === 'foul').id);
            a.changed();
            editorUI.analysis.load(id);
        }, clipId);
        expect(await events()).toEqual(['goal/team-a@4[team-a:7]']);
    });

    test('a tag opened in its own clip: its details there too', async ({ page }) => {
        await ready(page);
        const events = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const c = document.createElement('canvas');
            c.width = 160;
            c.height = 90;
            const frames = [];
            for (let i = 0; i < 10; i++) frames.push(await new Promise(r => c.toBlob(r, 'image/jpeg')));
            await app.cacheManager.storeClip('clip_own', 'cam1', frames, { type: 'mjpeg-sequence', frameCount: 10, duration: 5 });
            const tag = app.tagManager.addTag('cam1', 'Cam', { filename: 'own', clipId: 'clip_own', label: 'B', preTagDuration: 3, details: { typeId: 'foul', teamId: null, players: [] } });
            app.tagManager.addTag('cam1', 'Cam', { filename: 'other', clipId: 'clip_other', label: 'C', preTagDuration: 1, details: { typeId: 'goal', teamId: null, players: [] } });
            await app.editorUI.open(tag, { tab: 'studio' });
            return app.editorUI.analysis.analysis.events.map(e => `${e.typeId}@${e.time}`);
        });
        expect(events).toEqual(['foul@3']);
    });
});
