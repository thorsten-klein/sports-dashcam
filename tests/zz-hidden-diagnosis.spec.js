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
        // A real window on a virtual screen: there a second tab hides the first one
        const display = mode === 'visible' ? ':77' : ':78';
        const screen = spawn('Xvfb', [display, '-screen', '0', '1280x900x24'], { stdio: 'ignore' });
        await new Promise(r => setTimeout(r, 1500));
        const child = spawn(chromium.executablePath(), ['--no-sandbox', '--window-size=1200,850', '--disable-audio-output', '--no-first-run',
            '--remote-debugging-pipe', `--user-data-dir=${dir}`, 'about:blank'], { env: { ...process.env, DISPLAY: display }, stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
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
            const info = JSON.stringify({ mode, seen, before: result.before }) + '\n' + result.out.map(v => JSON.stringify(v)).join('\n') + '\n' + result.trace.map(t => t.join(' | ')).join('\n');
            console.log(`DIAGNOSIS ${info}\nDIAGNOSIS-END`);
            expect(seen).toBe(mode);
            for (const v of result.out) expect(v.saved, 'thumbnail').toBeGreaterThan(40);
        } finally {
            child.kill('SIGKILL');
            screen.kill('SIGKILL');
        }
    });
}

// Temporary: a phone camera (its own frames are stored), parts from the middle of the recording.
for (const [codec, audio] of [['H264', true], ['VP8', true], ['H264', false], ['VP8', false]]) {
    test(`diagnosis: phone ${codec}${audio ? ' with sound' : ''}`, async ({ page, browserName }) => {
        test.skip(browserName !== 'chromium', 'Chrome only');
        test.setTimeout(60000);
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
        const out = await page.evaluate(async ({ codec, audio }) => {
            const canvas = document.createElement('canvas');
            canvas.width = 640; canvas.height = 360;
            const ctx = canvas.getContext('2d');
            let n = 0;
            setInterval(() => { ctx.fillStyle = `hsl(${n++ * 7}, 80%, 50%)`; ctx.fillRect(0, 0, 640, 360); }, 33);
            const stream = canvas.captureStream(30);
            if (audio) {
                const ac = new AudioContext();
                const osc = ac.createOscillator();
                const dest = ac.createMediaStreamDestination();
                osc.connect(dest);
                osc.start();
                stream.addTrack(dest.stream.getAudioTracks()[0]);
            }
            const a = new RTCPeerConnection();
            const b = new RTCPeerConnection();
            a.onicecandidate = e => e.candidate && b.addIceCandidate(e.candidate);
            b.onicecandidate = e => e.candidate && a.addIceCandidate(e.candidate);
            stream.getTracks().forEach(t => a.addTrack(t, stream));
            const tap = new PhoneTap(b);
            const remote = new Promise(r => { b.ontrack = (e) => { tap.add(e.receiver); r(e.streams[0]); }; });
            const offer = await a.createOffer();
            offer.sdp = PhoneCamera.preferCodec(offer.sdp, codec);
            await a.setLocalDescription(offer);
            await b.setRemoteDescription(offer);
            const answer = await b.createAnswer();
            answer.sdp = PhoneCamera.preferCodec(answer.sdp, codec);
            await b.setLocalDescription(answer);
            await a.setRemoteDescription(answer);
            const received = await remote;
            const video = document.createElement('video');
            video.muted = true;
            video.srcObject = received;
            await video.play();
            await new Promise(r => setTimeout(r, 1000));
            const app = window.sportsDashcamApp;
            const rec = new TapRecorder(video, 'tapcam', app.settings, app.cacheManager, received, tap);
            await rec.start();
            await new Promise(r => setTimeout(r, 12000));
            rec.stop();
            await rec.stopped;
            await rec.written;
            const pieces = await app.cacheManager.getRecordingChunks('tapcam', 0, Date.now());
            const lines = [`${pieces[0].mimeType} pieces ${pieces.length} keys ${pieces.filter(p => p.key).length}`];
            const keys = pieces.map((p, i) => (p.key ? i : -1)).filter(i => i >= 0);
            for (const i of keys) {
                const blob = await VideoRecorder.buildVideo(pieces.slice(i, i + 3));
                const url = await Utils.thumbnailFromVideoBlob(blob).catch(e => e.message);
                let light = url;
                if (url.startsWith('data:')) {
                    const img = new Image();
                    img.src = url;
                    await img.decode();
                    const c = document.createElement('canvas');
                    c.width = 64; c.height = 36;
                    c.getContext('2d').drawImage(img, 0, 0, 64, 36);
                    const { data } = c.getContext('2d').getImageData(0, 0, 64, 36);
                    let sum = 0;
                    for (let k = 0; k < data.length; k += 4) sum += data[k] + data[k + 1] + data[k + 2];
                    light = Math.round(sum / (64 * 36) / 3);
                }
                lines.push(`piece ${i} at ${pieces[i].timestamp - pieces[0].timestamp} ms, ${blob.size} bytes: ${light}`);
            }
            return lines;
        }, { codec, audio });
        console.log(`DIAGNOSIS {phone ${codec} ${audio}\n${out.join('\n')}\nDIAGNOSIS-END`);
        for (const line of out.slice(1)) expect(Number(line.split(': ').pop()), line).toBeGreaterThan(40);
    });
}
