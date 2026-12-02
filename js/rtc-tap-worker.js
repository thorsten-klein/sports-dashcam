/**
 * Worker: taps the frames of a phone call as the phone encoded them
 * (RTCRtpScriptTransform). They go on unchanged, to be shown. While
 * recording, a StreamMux writes them into pieces: no new encoding.
 *
 * From the page: { type: 'start', id, codec, size, audio, keyEvery }, { type: 'stop', id }, { type: 'close', id }.
 * To the page: { type: 'piece', id, index, t0, mimeType, header, piece } and { type: 'stopped', id }.
 */
importScripts('webm-join.js', 'stream-mux.js');

const KEY_EVERY = 1000; // ms: ask the phone for a key frame, so pieces can be played from (default)
const taps = new Map(); // id -> { transformers: { video, audio }, mux, keyTimer }

function tapOf(id) {
    if (!taps.has(id)) taps.set(id, { transformers: {} });
    return taps.get(id);
}

onrtctransform = ({ transformer }) => {
    const { id, kind } = transformer.options;
    const tap = tapOf(id);
    tap.transformers[kind] = transformer;
    transformer.readable.pipeThrough(new TransformStream({
        transform(frame, controller) {
            if (tap.mux) feed(tap, kind, frame);
            controller.enqueue(frame);
        }
    })).pipeTo(transformer.writable).catch(() => {}); // ends with the call
};

function feed(tap, kind, frame) {
    const meta = frame.getMetadata();
    const sample = {
        data: new Uint8Array(frame.data).slice(), // a copy: the frame goes on to the decoder
        timestamp: meta.rtpTimestamp ?? frame.timestamp,
        arrival: performance.now(),
        wall: Date.now()
    };
    if (kind === 'video') tap.mux.addVideo({ ...sample, key: frame.type === 'key' });
    else tap.mux.addAudio(sample);
}

function askKeyFrame(tap) {
    const video = tap.transformers.video;
    if (!video || !video.sendKeyFrameRequest) return;
    video.sendKeyFrameRequest().catch(() => {}); // not possible: wait for the next one
}

onmessage = ({ data: message }) => {
    const { type, id } = message;
    const tap = tapOf(id);
    if (type === 'start') {
        tap.mux = new StreamMux(message.codec, message.size, message.audio, (out) => {
            const transfer = [out.piece.data.buffer, ...(out.header ? [out.header.buffer] : [])];
            postMessage({ type: 'piece', id, ...out }, transfer);
        });
        askKeyFrame(tap);
        tap.keyTimer = setInterval(() => askKeyFrame(tap), message.keyEvery || KEY_EVERY);
    } else if (type === 'stop') {
        clearInterval(tap.keyTimer);
        if (tap.mux) tap.mux.finish();
        tap.mux = null;
        postMessage({ type: 'stopped', id });
    } else if (type === 'close') {
        clearInterval(tap.keyTimer);
        taps.delete(id);
    }
};
