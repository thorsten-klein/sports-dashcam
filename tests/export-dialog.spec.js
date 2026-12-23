const { test, expect } = require('./test-config');
const { ready, addScene } = require('./player-helpers');

// QuickDraw: "Export video ..." downloads the video or shares it.

test.describe('Export video ...', () => {
    test.beforeEach(async ({ page }) => {
        await ready(page);
        await page.evaluate(() => {
            window.__shared = [];
            navigator.canShare = () => true;
            navigator.share = async ({ files: [file], title }) => { window.__shared.push([file.name, file.type, title]); };
        });
    });

    const dialog = (page) => page.locator('#exportDialog');
    const open = (page) => page.evaluate(() => {
        const app = window.sportsDashcamApp;
        return app.editorUI.open(app.sceneManager.getAllScenes()[0]);
    });
    const openDialog = async (page) => {
        // In the row, or in the menu of "…" of the player when there is no room
        if (await page.locator('#editorExport').isVisible()) {
            await page.locator('#editorExport').click();
        } else {
            await page.locator('#analysisRateMore').click();
            await page.locator('.context-menu-item', { hasText: 'Export video ...' }).click();
        }
        await expect(dialog(page)).toHaveClass(/active/);
    };
    const download = async (page, format) => {
        const [file] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.locator(`#exportDownloads [data-format="${format}"]`).click()]);
        return file.suggestedFilename();
    };
    // Only WebM can be recorded, or (faked) also MP4
    const canRecord = (page, mp4) => page.evaluate((mp4) => { EditorExport.formats = () => (mp4 ? ['mp4', 'webm'] : ['webm']); }, mp4);

    test('no drawings: the stored file, at once', { tag: '@records' }, async ({ page }) => {
        await addScene(page, 'mp4');
        await open(page);
        await openDialog(page);
        await expect(page.locator('#exportHint')).toHaveText('The video is ready.');
        await expect(page.locator('#exportDownloads button')).toHaveText([/Download MP4/]);
        expect(await download(page, 'mp4')).toBe('Scene.mp4');
        await expect(page.locator('.toast')).toContainText('Exported Scene.mp4');
        await expect(dialog(page)).not.toHaveClass(/active/);

        await openDialog(page);
        await page.locator('#exportShare').click();
        await expect(dialog(page)).not.toHaveClass(/active/);
        expect(await page.evaluate(() => window.__shared)).toEqual([['Scene.mp4', 'video/mp4', 'Scene']]);
    });

    test('with drawings: recorded first; Share comes back with the ready video', { tag: '@records' }, async ({ page }) => {
        await addScene(page, 'mjpeg');
        await canRecord(page, false);
        await open(page);
        await page.evaluate(() => {
            const { board } = window.sportsDashcamApp.editorUI;
            board.setDrawingDuration(board.addDrawing(0.5), 1);
        });
        await openDialog(page);
        await expect(page.locator('#exportHint')).toContainText('recorded with its drawings first');
        await page.locator('#exportShare').click();
        await expect(page.locator('#editorExportOverlay')).toBeVisible();
        await expect(page.locator('#exportHint')).toHaveText('The video is ready. Tap Share again.', { timeout: 20000 });
        await expect(dialog(page)).toHaveClass(/active/);
        expect(await page.evaluate(() => window.__shared)).toEqual([]);
        await page.locator('#exportShare').click();
        await expect.poll(() => page.evaluate(() => window.__shared)).toEqual([['Scene-analysis.webm', 'video/webm', 'Scene']]);

        await openDialog(page);
        expect(await download(page, 'webm')).toBe('Scene-analysis.webm');
        // Cancel: no file, for Download and for Share
        for (const button of ['#exportDownloads button', '#exportShare']) {
            await openDialog(page);
            await page.locator(button).click();
            await page.locator('#editorExportCancel').click();
            await expect(page.locator('#editorExportOverlay')).toBeHidden();
            await expect(dialog(page)).not.toHaveClass(/active/);
        }
        expect(await page.evaluate(() => window.__shared.length)).toBe(1);
    });

    test('MP4 where the browser can record it: the first choice, also for Share', { tag: '@records' }, async ({ page }) => {
        const result = await page.evaluate(async () => {
            const supported = MediaRecorder.isTypeSupported;
            const stream = (sound) => ({ getAudioTracks: () => (sound ? [1] : []) });
            MediaRecorder.isTypeSupported = () => true;
            const all = [EditorExport.formats(), EditorExport.mimeType(stream(true), 'mp4'), EditorExport.mimeType(stream(false), 'mp4'), EditorExport.mimeType(stream(true)), EditorExport.mimeType(stream(false))];
            MediaRecorder.isTypeSupported = () => false;
            const none = [EditorExport.formats(), EditorExport.mimeType(stream(false))];
            MediaRecorder.isTypeSupported = supported;
            return { all, none };
        });
        expect(result.all[0]).toEqual(['mp4', 'webm']);
        expect(result.all.slice(1, 3).every(type => type.startsWith('video/mp4;codecs=avc1'))).toBe(true);
        expect(result.all.slice(3).every(type => type.startsWith('video/webm'))).toBe(true);
        expect(result.none).toEqual([['webm'], '']);

        await addScene(page, 'mjpeg');
        await canRecord(page, true);
        await open(page);
        // The recorder of this browser may have no MP4: record WebM, join it as "MP4"
        await page.evaluate(() => {
            const type = EditorExport.mimeType;
            EditorExport.mimeType = (stream) => type.call(EditorExport, stream, 'webm');
            Mp4Frag.join = async ([blob]) => {
                window.__joined = blob.size > 0;
                return new Blob(['mp4'], { type: 'video/mp4' });
            };
        });
        await openDialog(page);
        await expect(page.locator('#exportDownloads button')).toHaveText([/Download MP4/, /Download WebM/]);
        expect(await download(page, 'mp4')).toBe('Scene-analysis.mp4');
        expect(await page.evaluate(() => window.__joined)).toBe(true);
    });

    test('a browser without sharing; a failed or cancelled share; closing', { tag: '@records' }, async ({ page }) => {
        await addScene(page, 'mp4');
        await open(page);
        for (const known of [false, true]) {
            await page.evaluate((known) => { navigator.canShare = known ? () => false : undefined; }, known);
            await openDialog(page);
            await expect(page.locator('#exportShare')).toBeDisabled();
            await expect(page.locator('#exportHint')).toContainText('This browser cannot share videos.');
            await page.locator('#closeExportDialog').click();
            await expect(dialog(page)).not.toHaveClass(/active/);
        }
        await page.evaluate(() => {
            navigator.canShare = () => true;
            navigator.share = async () => { throw new DOMException('closed', 'AbortError'); };
        });
        await openDialog(page);
        await page.locator('#exportShare').click();
        await expect(dialog(page)).toHaveClass(/active/); // can try again
        await expect(page.locator('.toast')).not.toContainText('Share failed');
        await page.evaluate(() => { navigator.share = async () => { throw new Error('no app'); }; });
        await page.locator('#exportShare').click();
        await expect(page.locator('.toast')).toContainText('Share failed: no app');
        // A click beside it closes it, one inside not
        await page.locator('#exportHint').click();
        await expect(dialog(page)).toHaveClass(/active/);
        await dialog(page).click({ position: { x: 5, y: 5 } });
        await expect(dialog(page)).not.toHaveClass(/active/);
    });
});
