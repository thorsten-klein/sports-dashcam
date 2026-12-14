const { test, expect } = require('./test-config');
const { ready } = require('./player-helpers');

test.describe('Performance & memory fixes', () => {
    test.beforeEach(async ({ page }) => { await ready(page); });

    test('loadImage revokes its blob URL on both load and error', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const revoked = [];
            const origRevoke = URL.revokeObjectURL;
            URL.revokeObjectURL = (url) => { revoked.push(url); origRevoke(url); };
            try {
                // Valid 1x1 PNG
                const canvas = document.createElement('canvas');
                canvas.width = 1;
                canvas.height = 1;
                const validBlob = await new Promise(r => canvas.toBlob(r, 'image/png'));
                await app.loadImage(validBlob);
                // Invalid image blob triggers onerror
                let errored = false;
                try {
                    await app.loadImage(new Blob(['not-an-image'], { type: 'image/png' }));
                } catch {
                    errored = true;
                }
                return { count: revoked.length, errored };
            } finally {
                URL.revokeObjectURL = origRevoke;
            }
        });
        expect(result).toEqual({ count: 2, errored: true });
    });

    test('PhoneCamera.loadScript deduplicates concurrent loads and cleans up on error', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const url = 'js/toast-controller.js?dedup-test=1';
            const before = document.querySelectorAll(`script[src="${url}"]`).length;
            const p1 = PhoneCamera.loadScript(url, '__NonExistentGlobal1');
            const p2 = PhoneCamera.loadScript(url, '__NonExistentGlobal1');
            const during = document.querySelectorAll(`script[src="${url}"]`).length;
            await Promise.all([p1, p2]);
            // Failed script removes itself from in-flight map
            let failed = false;
            try {
                await PhoneCamera.loadScript('js/does-not-exist-404.js', '__NonExistentGlobal2');
            } catch {
                failed = true;
            }
            return { before, during, samePromise: p1 === p2, failed };
        });
        expect(result).toEqual({ before: 0, during: 1, samePromise: true, failed: true });
    });

    test('PhoneReceiver closes call.tap on call close and end', async ({ page }) => {
        const result = await page.evaluate(() => {
            let closed = 0;
            let tapClosed = 0;
            const receiver = new PhoneReceiver('peer-test', {
                onStream: () => {},
                onStatus: () => {},
                onEnd: () => {}
            });
            const callWithTap = {
                tap: { close: () => { tapClosed++; } },
                close: () => { closed++; }
            };
            receiver._closeCall(callWithTap);
            receiver._closeCall({ close: () => { closed++; } });
            return { closed, tapClosed };
        });
        expect(result).toEqual({ closed: 2, tapClosed: 1 });
    });

    test('PlayerDetection.setOn(false) terminates an active worker', async ({ page }) => {
        const result = await page.evaluate(() => {
            const det = window.sportsDashcamApp.editorUI.detection;
            let terminated = 0;
            det.worker = { terminate: () => { terminated++; } };
            det.setOn(false);
            return { terminated, worker: det.worker };
        });
        expect(result).toEqual({ terminated: 1, worker: null });
    });

    test('ItemSettingsDialog.showDownloads uses record.mimeType without reading IndexedDB', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const app = window.sportsDashcamApp;
            const dlg = app.itemSettings;
            let clipReads = 0;
            const origGetClip = app.cacheManager.getClip.bind(app.cacheManager);
            app.cacheManager.getClip = async (id) => { clipReads++; return origGetClip(id); };
            try {
                const record = { id: 'fv1', mimeType: 'video/mp4;codecs=avc1' };
                dlg.item = { isMjpeg: false };
                dlg.record = record;
                await dlg.showDownloads(record);
                return { text: document.getElementById('downloadVideoType').textContent, clipReads };
            } finally {
                app.cacheManager.getClip = origGetClip;
            }
        });
        expect(result).toEqual({ text: 'mp4', clipReads: 0 });
    });

    test('Analysis.wrongPhases detects consecutive duplicates in linear pass and resets on END', async ({ page }) => {
        const result = await page.evaluate(() => {
            const a = new Analysis();
            const phaseGroup = a.groups.find(g => g.kind === 'phase');
            const phaseType = a.types.find(t => t.groupId === phaseGroup.id);
            const team = a.teams[0];
            const e1 = a.addEvent(phaseType.id, team.id, 1);
            const e2 = a.addEvent(phaseType.id, team.id, 5); // duplicate
            a.endPhase(phaseGroup.id, 8);
            const e3 = a.addEvent(phaseType.id, team.id, 10); // not duplicate after END
            return {
                all: a.wrongPhases().map(e => e.id),
                byGroup: a.wrongPhases(phaseGroup.id).map(e => e.id),
                otherGroup: a.wrongPhases('nonexistent').map(e => e.id),
                e2Id: e2.id,
                e1Id: e1.id,
                e3Id: e3.id
            };
        });
        expect(result.all).toEqual([result.e2Id]);
        expect(result.byGroup).toEqual([result.e2Id]);
        expect(result.otherGroup).toEqual([]);
    });

    test('AnalysisExport.fastJoin cuts ranges[0] once for fragmented MP4 and supports cancel after first cut', async ({ page }) => {
        const result = await page.evaluate(async () => {
            let cutCalls = 0;
            const origCut = Mp4Frag.cut;
            const origJoin = Mp4Frag.join;
            Mp4Frag.cut = async () => { cutCalls++; return { blob: new Blob(['part'], { type: 'video/mp4' }) }; };
            Mp4Frag.join = async (parts) => new Blob(parts, { type: 'video/mp4' });
            try {
                const ranges = [{ from: 0, to: 2 }, { from: 4, to: 6 }];
                const blob = new Blob(['mp4'], { type: 'video/mp4' });
                const out = await AnalysisExport.fastJoin(blob, 'video/mp4', ranges, () => {}, () => false);
                const callsNormal = cutCalls;
                // Cancel immediately after first cut
                cutCalls = 0;
                const cancelled = await AnalysisExport.fastJoin(blob, 'video/mp4', ranges, () => {}, () => true);
                return { callsNormal, hasBlob: Boolean(out && out.blob), cancelled, callsAfterCancel: cutCalls };
            } finally {
                Mp4Frag.cut = origCut;
                Mp4Frag.join = origJoin;
            }
        });
        expect(result).toEqual({ callsNormal: 2, hasBlob: true, cancelled: null, callsAfterCancel: 1 });
    });

    test('MediaJobs.jpeg reuses OffscreenCanvas for same-size frames', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const c = document.createElement('canvas');
            c.width = 16;
            c.height = 16;
            const b1 = await createImageBitmap(c);
            const b2 = await createImageBitmap(c);
            await MediaJobs.jpeg({ bitmap: b1, quality: 0.8 });
            const canvas1 = MediaJobs._jpegCanvas;
            await MediaJobs.jpeg({ bitmap: b2, quality: 0.8 });
            const canvas2 = MediaJobs._jpegCanvas;
            return { reused: canvas1 === canvas2, width: canvas2.width, height: canvas2.height };
        });
        expect(result).toEqual({ reused: true, width: 16, height: 16 });
    });

    test('Utils.escapeHtml escapes HTML special characters and handles nullish values', async ({ page }) => {
        const result = await page.evaluate(() => [
            Utils.escapeHtml('<script>&"test"</script>'),
            Utils.escapeHtml(null),
            Utils.escapeHtml(undefined)
        ]);
        expect(result).toEqual(['&lt;script&gt;&amp;"test"&lt;/script&gt;', '', '']);
    });

    test('SettingsController only updates devLogList on DevLog change while open', async ({ page }) => {
        const result = await page.evaluate(() => {
            const sc = window.sportsDashcamApp.settingsController;
            const list = document.getElementById('devLogList');
            list.textContent = 'SENTINEL';
            console.warn('bg-warning-test');
            const whileClosed = list.textContent;
            sc.open();
            console.warn('open-warning-test');
            const whileOpen = list.textContent;
            sc.close();
            return { whileClosed, hasOpenWarning: whileOpen.includes('open-warning-test') };
        });
        expect(result).toEqual({ whileClosed: 'SENTINEL', hasOpenWarning: true });
    });

    test('AnalysisUI.change caps order history when undoStack exceeds MAX_UNDO', async ({ page }) => {
        const result = await page.evaluate(() => {
            const ui = window.sportsDashcamApp.editorUI.analysis;
            const origMax = AnalysisUI.MAX_UNDO;
            const origChanged = ui.changed.bind(ui);
            ui.analysis = new Analysis();
            ui.undoStack = [];
            ui.order = [];
            ui.changed = () => {};
            AnalysisUI.MAX_UNDO = 2;
            try {
                ui.change(() => {});
                ui.change(() => {});
                ui.change(() => {});
                return { undoLen: ui.undoStack.length, orderLen: ui.order.length };
            } finally {
                AnalysisUI.MAX_UNDO = origMax;
                ui.changed = origChanged;
            }
        });
        expect(result).toEqual({ undoLen: 2, orderLen: 2 });
    });
});
