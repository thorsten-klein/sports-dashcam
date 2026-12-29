// Temporary. Makes scene files from H.264 frames with the app's code: node scenes.js <old commit>
// old: before the fix. new: this branch. The way of js/phone-tap.js and VideoRecorder.buildVideo.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });

function load(read) {
    const context = vm.createContext({ Blob, DataView, Uint8Array, console, setTimeout });
    for (const file of ['js/webm-join.js', 'js/mp4-frag.js', 'js/stream-mux.js']) vm.runInContext(read(file), context);
    return vm.runInContext('({ StreamMux, Mp4Frag })', context);
}

/** The frames of a file: each starts with an access unit marker (00 00 00 01 09). */
function frames(size) {
    const bytes = fs.readFileSync(path.join(__dirname, `${size}.h264`));
    const marker = Buffer.from([0, 0, 0, 1, 9]);
    const starts = [];
    for (let at = bytes.indexOf(marker); at >= 0; at = bytes.indexOf(marker, at + 5)) starts.push(at);
    return starts.map((s, i) => new Uint8Array(bytes.subarray(s, starts[i + 1])));
}

// 6 s each. `start`: the size of the picture when the recording started
const CASES = {
    'gets-smaller': { start: [1280, 720], parts: [['1280x720', 0, 60], ['768x432', 60, 180]] },
    'gets-bigger': { start: [320, 180], parts: [['320x180', 0, 60], ['768x432', 60, 180]] },
    // The phone got smaller before the scene begins: 60% of the size in the file
    'small-all-the-time': { start: [1280, 720], parts: [['768x432', 0, 180]] }
};

(async () => {
    const versions = {
        old: load(f => execFileSync('git', ['show', `${process.argv[2]}:${f}`], { cwd: path.join(__dirname, '..') }).toString()),
        new: load(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))
    };
    for (const [version, { StreamMux, Mp4Frag }] of Object.entries(versions)) {
        for (const [name, { start, parts }] of Object.entries(CASES)) {
            const files = [];
            const mux = new StreamMux('H264', { width: start[0], height: start[1] }, false, ({ header, index, piece }) => {
                files[index] = files[index] || [header];
                files[index].push(piece.data);
            });
            let n = 0;
            for (const [size, from, to] of parts) {
                for (const data of frames(size).slice(from, to)) {
                    mux.addVideo({ data, timestamp: n * 3000, key: n % 30 === 0, arrival: n * 33, wall: n * 33 });
                    n++;
                }
            }
            mux.finish();
            const scene = await Mp4Frag.join(files.map(f => new Blob(f)), 'video/mp4');
            fs.writeFileSync(path.join(OUT, `${version}-${name}.mp4`), Buffer.from(await scene.arrayBuffer()));
        }
    }
})();
