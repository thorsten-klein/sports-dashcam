/**
 * MediaJobs - heavy media work. It runs in a worker (js/media-worker.js),
 * so the page stays smooth. Without workers it runs here.
 *
 * No DOM here: this file also runs in a worker.
 */
const MediaJobs = {
    splitters: new Map(), // recording id -> WebmSplitter

    /** Join recorded files (WebM, or fragmented MP4) into one. Others, or if that fails: just glue them. `onProgress`: 0 to 1. */
    async join({ blobs, type }, onProgress) {
        const joiner = type.includes('webm') ? WebmJoin : type.includes('mp4') ? Mp4Frag : null;
        if (!joiner) return new Blob(blobs, { type });
        try {
            return await joiner.join(blobs, type, onProgress);
        } catch (error) {
            console.warn('Could not join the video files:', error);
            return new Blob(blobs, { type });
        }
    },

    /** Cut the next part of a running recording into pieces (see WebmSplitter, Mp4Splitter). */
    async split({ id, blob, format = 'webm' }) {
        let splitter = this.splitters.get(id);
        if (!splitter) {
            splitter = format === 'mp4' ? new Mp4Splitter() : new WebmSplitter();
            this.splitters.set(id, splitter);
        }
        return splitter.push(new Uint8Array(await blob.arrayBuffer()));
    },

    /** The recording ended: forget its splitter. */
    async splitEnd({ id }) {
        this.splitters.delete(id);
    },

    /** Encode a picture as JPEG. */
    async jpeg({ bitmap, quality }) {
        try {
            if (!this._jpegCanvas || this._jpegCanvas.width !== bitmap.width || this._jpegCanvas.height !== bitmap.height) {
                this._jpegCanvas = new OffscreenCanvas(bitmap.width, bitmap.height);
                this._jpegCtx = this._jpegCanvas.getContext('2d');
            }
            this._jpegCtx.drawImage(bitmap, 0, 0);
            return await this._jpegCanvas.convertToBlob({ type: 'image/jpeg', quality });
        } finally {
            bitmap.close();
        }
    },

    /** Buffers in a result that can be moved to the page instead of copied. */
    transferables(result) {
        if (!result || !result.pieces) return [];
        const list = result.pieces.map(p => p.data.buffer);
        if (result.header) list.push(result.header.buffer);
        return list;
    }
};
