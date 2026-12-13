/**
 * Worker for PlayerDetection: finds players and the ball in a picture.
 * Gets { id, picture, parts } (parts: see PlayerFinder, null: all of it).
 * Without a picture it only loads the model.
 * Answers { id, boxes } or { id, error }. While loading it also sends
 * { progress }: 0 to 1, all files together.
 *
 * The model is YOLOX nano (Apache 2.0). ONNX Runtime Web (MIT) runs it on the
 * processor: no graphics card needed. Both come from the internet. The picture
 * stays here. The files are kept on the device (CACHE), so they are downloaded
 * only once. Their addresses hold the version: a new one is a new download.
 */
importScripts('player-finder.js');

const LIBRARY = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';
const MODEL = 'https://huggingface.co/hr16/yolox-onnx/resolve/a124b32c3b7c5cebda1c7cd96178f0f9d2050125/yolox_nano.onnx';
const FILES = [`${LIBRARY}/ort.wasm.min.js`, `${LIBRARY}/ort-wasm-simd-threaded.mjs`, `${LIBRARY}/ort-wasm-simd-threaded.wasm`, MODEL];
// Size of all files. Not from the server: it tells the packed size.
const BYTES = 53796 + 24738 + 14848852 + 3659407;
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm' };
const CACHE = 'player-detection';
const SIZE = 416; // px: the model's picture
// What to look for: the number in the model, and how sure it must be
const KINDS = [{ name: 'person', index: 0, score: 0.2 }, { name: 'sports ball', index: 32, score: 0.3 }];
const VALUES = 85; // for each place: x, y, width, height, "something is here", 80 kinds

let loading = null;
const canvas = new OffscreenCanvas(SIZE, SIZE);
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const small = new OffscreenCanvas(4, 4);
const smallCtx = small.getContext('2d', { willReadFrequently: true });

/** The kept files, or null: the browser has no such store here (http, private window). */
async function store() {
    try {
        return await caches.open(CACHE);
    } catch (error) {
        return null;
    }
}

/** A file from the device, else from the internet (then it is kept). */
async function file(kept, url, onBytes) {
    const old = kept && await kept.match(url);
    if (old) {
        const blob = await old.blob();
        onBytes(blob.size);
        return blob;
    }
    const blob = await download(url, onBytes);
    try {
        if (kept) await kept.put(url, new Response(blob));
    } catch (error) {
        console.warn('Could not keep the player detection on this device:', error); // e.g. it is full
    }
    return blob;
}

/** Delete the files of older versions. */
async function tidy(kept, urls) {
    for (const request of await kept.keys()) {
        if (!urls.includes(request.url)) await kept.delete(request);
    }
}

/** Download a file. `onBytes(n)`: n more bytes are here. */
async function download(url, onBytes) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
    const reader = response.body.getReader();
    const pieces = [];
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return new Blob(pieces, { type: TYPES[url.split('.').pop()] || '' });
        pieces.push(value);
        onBytes(value.length);
    }
}

async function load() {
    let bytes = 0;
    let sent = -1;
    const count = (n) => {
        bytes += n;
        const percent = Math.min(100, Math.floor((bytes / BYTES) * 100));
        if (percent === sent) return; // each percent once
        sent = percent;
        postMessage({ progress: percent / 100 });
    };
    count(0);
    const kept = await store();
    const [library, helper, engine, model] = await Promise.all(FILES.map(url => file(kept, url, count)));
    if (kept) await tidy(kept, FILES);
    postMessage({ progress: 1 });
    const libraryUrl = URL.createObjectURL(library);
    try {
        importScripts(libraryUrl);
    } finally {
        URL.revokeObjectURL(libraryUrl);
    }
    ort.env.wasm.numThreads = 1; // more need special headers from the server
    const helperUrl = URL.createObjectURL(helper);
    ort.env.wasm.wasmPaths = { mjs: helperUrl };
    ort.env.wasm.wasmBinary = await engine.arrayBuffer();
    try {
        return await ort.InferenceSession.create(await model.arrayBuffer(), { executionProviders: ['wasm'] });
    } finally {
        URL.revokeObjectURL(helperUrl);
    }
}

const inputValues = new Float32Array(3 * SIZE * SIZE);

/** The color of the shirt: the middle of the upper body. */
function shirt(picture, box) {
    smallCtx.drawImage(picture, box.x + box.w * 0.3, box.y + box.h * 0.2, Math.max(1, box.w * 0.4), Math.max(1, box.h * 0.3), 0, 0, 4, 4);
    const { data } = smallCtx.getImageData(0, 0, 4, 4);
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i++) if (i % 4 < 3) sum[i % 4] += data[i] / 16;
    return sum.map(Math.round);
}

/** One part of the picture as the model wants it: first all blue, then green, then red values. */
function input(picture, part, scale) {
    ctx.fillStyle = 'rgb(114, 114, 114)';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.drawImage(picture, part.x, part.y, part.w, part.h, 0, 0, part.w * scale, part.h * scale);
    const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
    const n = SIZE * SIZE;
    for (let i = 0; i < n; i++) {
        inputValues[i] = data[i * 4 + 2];
        inputValues[n + i] = data[i * 4 + 1];
        inputValues[2 * n + i] = data[i * 4];
    }
    return new ort.Tensor('float32', inputValues, [1, 3, SIZE, SIZE]);
}

/** The model's answer as boxes in its picture: { name, score, x, y, w, h }. */
function read(data) {
    const boxes = [];
    let at = 0;
    for (const step of [8, 16, 32]) { // three grids: for small, middle and big things
        const cells = SIZE / step;
        for (let row = 0; row < cells; row++) {
            for (let column = 0; column < cells; column++, at += VALUES) {
                for (const { name, index, score: least } of KINDS) {
                    const score = data[at + 4] * data[at + 5 + index];
                    if (score < least) continue;
                    const w = Math.exp(data[at + 2]) * step;
                    const h = Math.exp(data[at + 3]) * step;
                    boxes.push({ name, score, x: (data[at] + column) * step - w / 2, y: (data[at + 1] + row) * step - h / 2, w, h });
                }
            }
        }
    }
    return boxes;
}

async function find(session, picture, parts) {
    const { width, height } = picture;
    const boxes = [];
    for (const part of parts || PlayerFinder.grid(width, height)) {
        const scale = SIZE / Math.max(part.w, part.h);
        const answer = await session.run({ [session.inputNames[0]]: input(picture, part, scale) });
        for (const { name, score, ...b } of read(answer[session.outputNames[0]].data)) {
            const box = { x: part.x + b.x / scale, y: part.y + b.y / scale, w: b.w / scale, h: b.h / scale };
            if (PlayerFinder.isCut(box, part, width, height)) continue;
            boxes.push({ x: box.x / width, y: box.y / height, w: box.w / width, h: box.h / height, score, name, box });
        }
    }
    // The color only for the boxes that are left
    return PlayerFinder.merge(boxes).map(({ box, ...found }) => ({ ...found, color: shirt(picture, box) }));
}

onmessage = async ({ data: { id, picture, parts } }) => {
    try {
        loading = loading || load();
        const session = await loading.catch((error) => {
            loading = null; // the next picture tries again
            throw error;
        });
        postMessage({ id, boxes: picture ? await find(session, picture, parts) : [] });
    } catch (error) {
        postMessage({ id, error: error.message || String(error) });
    } finally {
        if (picture) picture.close();
    }
};
