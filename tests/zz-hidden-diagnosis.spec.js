const { test, expect, chromium } = require('@playwright/test');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Temporary: a normal Chrome (no Playwright emulation), with the app in a tab in the background.
for (const mode of ['visible', 'hidden']) {
    test(`diagnosis: ${mode}`, async ({ browserName }) => {
        test.skip(browserName !== 'chromium', 'Chrome only');
        test.setTimeout(120000);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-'));
        // The full browser (not the headless shell) has real tabs
        const child = spawn(chromium.executablePath(), ['--headless=new', '--no-sandbox', '--disable-audio-output', '--no-first-run',
            '--remote-debugging-pipe', `--user-data-dir=${dir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
        let next = 1;
        const waiting = new Map();
        let buffer = Buffer.alloc(0);
        child.stdio[4].on('data', (data) => {
            buffer = Buffer.concat([buffer, data]);
            for (let end = buffer.indexOf(0); end >= 0; end = buffer.indexOf(0)) {
                const message = JSON.parse(buffer.subarray(0, end).toString());
                buffer = buffer.subarray(end + 1);
                if (waiting.has(message.id)) waiting.get(message.id)(message);
            }
        });
        const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
            const id = next++;
            waiting.set(id, m => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
            child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
        });
        try {
            const { targetId } = await send('Target.createTarget', { url: 'http://localhost:8000/' });
            const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
            const run = async (fn, arg) => {
                const { result, exceptionDetails } = await send('Runtime.evaluate', {
                    expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true, userGesture: true
                }, sessionId);
                if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails).slice(0, 800));
                return result.value;
            };
            await new Promise(r => setTimeout(r, 3000));
            await run(async () => {
                await window.sportsDashcamApp.ready;
                RecordingController.CHECK_MS = 300;
                window.__trace = [];
                const make = Utils.thumbnailFromVideoBlob;
                const create = document.createElement.bind(document);
                Utils.thumbnailFromVideoBlob = (blob) => {
                    const start = performance.now();
                    const trace = [`${blob.type} ${blob.size} ${document.visibilityState}`];
                    window.__trace.push(trace);
                    document.createElement = (name) => {
                        const el = create(name);
                        if (name === 'video') for (const type of ['loadedmetadata', 'loadeddata', 'seeking', 'seeked', 'suspend', 'error']) {
                            el.addEventListener(type, () => trace.push(`${type}@${Math.round(performance.now() - start)} ready=${el.readyState}`));
                        }
                        return el;
                    };
                    const work = make.call(Utils, blob);
                    document.createElement = create;
                    return work.then(url => { trace.push(`drawn@${Math.round(performance.now() - start)}`); return url; });
                };
                const app = window.sportsDashcamApp;
                app.settings.fullVideoMinutes = 0.05;
                const camera = app.cameraManager.addCamera('Demo', DemoCamera.URL, { type: 'demo' });
                app.cameraController.renderCamera(camera);
                window.__id = camera.id;
                while (!app.cameraReady.get(camera.id)) await new Promise(r => setTimeout(r, 100));
                await app.recordingController.toggleRecording(camera.id);
            });
            let other = null;
            if (mode === 'hidden') other = await send('Target.createTarget', { url: 'about:blank' }).then(t => send('Target.activateTarget', { targetId: t.targetId }));
            await new Promise(r => setTimeout(r, 16000));
            const seen = await run(() => document.visibilityState);
            await send('Target.activateTarget', { targetId });
            await new Promise(r => setTimeout(r, 1000));
            const result = await run(async () => {
                const app = window.sportsDashcamApp;
                const before = document.visibilityState;
                await app.recordingController.toggleRecording(window.__id);
                while (app.fullVideoManager.getAllFullVideos().some(v => v.isRecording)) await new Promise(r => setTimeout(r, 200));
                const light = async (url) => {
                    if (!url) return null;
                    const img = new Image();
                    img.src = url;
                    await img.decode();
                    const c = document.createElement('canvas');
                    c.width = img.width; c.height = img.height;
                    const ctx = c.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    const { data } = ctx.getImageData(0, 0, c.width, c.height);
                    let sum = 0;
                    for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
                    return Math.round(sum / (data.length / 4) / 3);
                };
                const out = [];
                for (const v of app.fullVideoManager.getAllFullVideos().sort((a, b) => a.timestamp - b.timestamp)) {
                    const clip = await app.cacheManager.getClip(v.sessionId);
                    out.push({ type: v.type, duration: v.duration, saved: await light(v.thumbnail), again: clip ? await light(await Utils.thumbnailFromVideoBlob(clip.data)) : null });
                }
                return { before, out, trace: window.__trace };
            });
            const info = JSON.stringify({ mode, seen, other, result }, null, 1);
            console.log(`DIAGNOSIS ${info}\nDIAGNOSIS-END`);
            expect(seen).toBe(mode);
            for (const v of result.out) expect(v.saved, 'thumbnail').toBeGreaterThan(40);
        } finally {
            child.kill('SIGKILL');
        }
    });
}
