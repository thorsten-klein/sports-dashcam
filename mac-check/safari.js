// Temporary. Plays the scene files in real Safari (safaridriver): node safari.js mac|ipad
// Writes a table and screenshots. Fails if a new file is wrong, or if Safari could not run.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const target = process.argv[2];
const OUT = path.join(__dirname, 'out');
const WEB = 8123;
const DRIVER = 4455;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const server = http.createServer((req, res) => {
    const file = path.join(OUT, path.basename(req.url));
    if (!req.url.endsWith('.mp4') || !fs.existsSync(file)) {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#fff"><video id=v muted playsinline style="width:640px;background:#888"></video>');
        return;
    }
    const data = fs.readFileSync(file);
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const from = range ? Number(range[1]) : 0;
    const to = range && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    res.writeHead(range ? 206 : 200, {
        'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1,
        ...(range ? { 'Content-Range': `bytes ${from}-${to}/${data.length}` } : {})
    });
    res.end(data.subarray(from, to + 1));
});

async function driver(method, url, body) {
    const res = await fetch(`http://127.0.0.1:${DRIVER}${url}`, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(240000) });
    const { value } = await res.json();
    if (value && value.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
}

// In the page: play a file from its start, then look at it at some times.
// A blue or red point is right. Green, black or another color: not the picture.
const inPage = function (name, done) {
    const v = document.getElementById('v');
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const event = (type, ms) => Promise.race([new Promise(r => v.addEventListener(type, () => r(true), { once: true })), wait(ms).then(() => false)]);
    const look = () => {
        const c = document.createElement('canvas');
        c.width = 160;
        c.height = 90;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(v, 0, 0, 160, 90);
        const d = g.getImageData(0, 0, 160, 90).data;
        const n = { picture: 0, green: 0, black: 0, other: 0 };
        for (let i = 0; i < d.length; i += 4) {
            const [r, gr, b] = [d[i], d[i + 1], d[i + 2]];
            if ((r > 120 && gr < 90) || (b > 120 && gr < 90) || (r > 180 && gr > 180 && b > 180)) n.picture++;
            else if (gr > 60 && r < 60 && b < 60) n.green++;
            else if (r < 30 && gr < 30 && b < 30) n.black++;
            else n.other++;
        }
        const percent = Object.fromEntries(Object.entries(n).map(([k, x]) => [k, Math.round(x / 144)]));
        const top = d[(9 * 160 + 40) * 4] > 120 ? 'red' : 'not red';
        return { size: `${v.videoWidth}x${v.videoHeight}`, ...percent, top };
    };
    (async () => {
        const loaded = event('loadeddata', 15000);
        v.src = '/' + name;
        v.load();
        const result = { loaded: await loaded, duration: v.duration };
        const ended = event('ended', 9000);
        const play = await v.play().then(() => 'ok', e => String(e));
        result.play = play;
        await ended;
        result.playedTo = v.currentTime;
        result.ended = v.ended;
        result.error = v.error && `${v.error.code} ${v.error.message}`;
        v.pause();
        for (const t of [1, 4.5]) {
            const seeked = event('seeked', 4000);
            v.currentTime = t;
            const ok = await seeked;
            await wait(400);
            result[`at${t}`] = { seeked: ok, ...look() };
        }
        done(result);
    })().catch(e => done({ failed: String(e) }));
};

(async () => {
    await new Promise(r => server.listen(WEB, r));
    const process_ = spawn('safaridriver', ['-p', String(DRIVER)], { stdio: 'inherit' });
    await sleep(3000);
    const capabilities = target === 'ipad'
        ? { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceType': 'iPad', ...(process.env.UDID ? { 'safari:deviceUDID': process.env.UDID } : {}) }
        : { browserName: 'safari' };
    let id = null;
    let bad = false;
    try {
        const session = await driver('POST', '/session', { capabilities: { alwaysMatch: capabilities } });
        id = session.sessionId;
        const c = session.capabilities;
        const about = `${c.platformName} ${c['safari:platformVersion'] || ''} Safari ${c.browserVersion} ${c['safari:deviceName'] || ''}`;
        await driver('POST', `/session/${id}/timeouts`, { script: 60000 });
        await driver('POST', `/session/${id}/url`, { url: `http://localhost:${WEB}/` });
        const rows = [`### ${target}: ${about}`, '', '| File | Length | Played to | Error | At 1 s | At 4.5 s |', '|---|---|---|---|---|---|'];
        const all = {};
        for (const file of fs.readdirSync(OUT).filter(f => f.endsWith('.mp4')).sort()) {
            const r = await driver('POST', `/session/${id}/execute/async`, { script: `(${inPage}).apply(null, arguments)`, args: [file] });
            all[file] = r;
            fs.writeFileSync(path.join(OUT, `${target}-${file}.png`), Buffer.from(await driver('GET', `/session/${id}/screenshot`), 'base64'));
            const show = (a) => a ? `${a.seeked ? '' : 'NO SEEK '}${a.size}, picture ${a.picture}%, green ${a.green}%, black ${a.black}%, other ${a.other}%, top ${a.top}` : '-';
            rows.push(`| ${file} | ${r.duration} | ${r.playedTo} | ${r.error || r.failed || (r.play === 'ok' ? '' : r.play)} | ${show(r.at1)} | ${show(r['at4.5'])} |`);
            const good = (a) => a && a.seeked && a.picture >= 95 && a.top === 'red';
            if (file.startsWith('new-') && !(r.playedTo > 5.5 && !r.error && good(r.at1) && good(r['at4.5']))) bad = true;
        }
        const table = rows.join('\n') + '\n';
        console.log(table, JSON.stringify(all, null, 1));
        fs.writeFileSync(path.join(OUT, `${target}.md`), table);
        if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table + '\n');
    } catch (error) {
        console.error(error);
        bad = true;
    } finally {
        if (id) await driver('DELETE', `/session/${id}`).catch(() => {});
        process_.kill();
        server.close();
    }
    process.exit(bad ? 1 : 0);
})();
