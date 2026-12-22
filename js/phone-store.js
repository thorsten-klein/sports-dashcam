/**
 * PhoneStore - a copy of the video on the phone itself (phone settings:
 * "Keep a copy on this phone", off by default). The phone records what it
 * sends, in pieces of 1 s, into its own database. So a bad Wi-Fi link does
 * not spoil the video: the tablet can download the copy later
 * ("Import ..." → "From connected camera").
 *
 * Database "sportsDashcamPhone":
 *   videos: { id, name, start (ms, the phone's clock), end, type, size }
 *   pieces: { videoId, n, blob }
 */
class PhoneStore {
    static DB_NAME = 'sportsDashcamPhone';
    static PIECE_MS = 1000;

    constructor() {
        this.db = null;
        this.recorder = null;
        this.video = null; // the video being recorded
        this.files = new Map(); // id -> the whole file (made once, for downloads)
    }

    open() {
        if (this.db) return Promise.resolve(this.db);
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(PhoneStore.DB_NAME, 1);
            request.onupgradeneeded = () => {
                const db = request.result;
                db.createObjectStore('videos', { keyPath: 'id' });
                db.createObjectStore('pieces', { keyPath: ['videoId', 'n'] });
            };
            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async _run(store, mode, work) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const transaction = db.transaction([store], mode);
            const request = work(transaction.objectStore(store));
            transaction.oncomplete = () => resolve(request?.result);
            transaction.onerror = (event) => reject(event.target.error); // the failed request
        });
    }

    /** The stored videos, newest first. */
    async list() {
        const videos = await this._run('videos', 'readonly', s => s.getAll());
        return videos.sort((a, b) => b.start - a.start);
    }

    /** All of a video, as one file. */
    async file(id) {
        if (this.files.has(id)) return this.files.get(id);
        const video = await this._run('videos', 'readonly', s => s.get(id));
        if (!video) return null;
        const pieces = await this._run('pieces', 'readonly', s => s.getAll(IDBKeyRange.bound([id, 0], [id, Infinity])));
        const file = new Blob(pieces.sort((a, b) => a.n - b.n).map(p => p.blob), { type: video.type });
        // Only a finished video is kept as one file: a running one still grows
        if (this.video?.id !== id) this.files.set(id, file);
        return file;
    }

    async remove(id) {
        this.files.delete(id);
        await this._run('pieces', 'readwrite', s => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
        await this._run('videos', 'readwrite', s => s.delete(id));
    }

    /** Delete all copies, except the one being recorded. */
    async clear() {
        for (const video of await this.list()) {
            if (video.id !== this.video?.id) await this.remove(video.id);
        }
    }

    /** How many copies and their bytes: { count, bytes }. */
    async usage() {
        const videos = await this.list();
        return { count: videos.length, bytes: videos.reduce((sum, v) => sum + (v.size || 0), 0) };
    }

    /**
     * A type the phone can record: WebM where it can, else MP4 (iPhone).
     * Opus only with sound: Firefox records nothing at all with Opus and no sound.
     */
    static mimeType(sound) {
        const audio = sound ? ',opus' : '';
        const types = [`video/webm;codecs=vp9${audio}`, `video/webm;codecs=vp8${audio}`, 'video/webm', 'video/mp4'];
        return types.find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    }

    /** Record `stream` into a new video. A video still running ends first. */
    async start(stream, name = 'Phone video') {
        await this.stop();
        if (!stream || !window.MediaRecorder) return null;
        const type = PhoneStore.mimeType(stream.getAudioTracks().length > 0);
        const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
        const start = Date.now();
        const video = { id: `phone_${start}`, name, start, end: start, type: (recorder.mimeType || type || 'video/webm').split(';')[0], size: 0 };
        this.recorder = recorder;
        this.video = video;
        await this._run('videos', 'readwrite', s => s.put(video));
        let n = 0;
        this.writing = Promise.resolve(); // the pieces are stored one after the other
        recorder.ondataavailable = (event) => {
            if (!event.data || !event.data.size) return;
            video.end = Date.now();
            video.size += event.data.size;
            const piece = { videoId: video.id, n: n++, blob: event.data };
            const record = { ...video };
            this.writing = this.writing
                .then(() => this._run('pieces', 'readwrite', s => s.put(piece)))
                .then(() => this._run('videos', 'readwrite', s => s.put(record)))
                .catch(error => console.warn('PhoneStore: a piece was not stored:', error));
        };
        this.stopped = new Promise(resolve => { recorder.onstop = resolve; });
        recorder.start(PhoneStore.PIECE_MS);
        return video;
    }

    /** End the running video. Done once its last piece is stored. */
    async stop() {
        const { recorder } = this;
        this.recorder = null;
        if (!recorder) return;
        if (recorder.state !== 'inactive') {
            recorder.stop();
            await this.stopped;
        }
        await this.writing;
        this.video = null;
    }

    /** Recording, or still storing its last piece. */
    get recording() {
        return Boolean(this.recorder || this.video);
    }
}
