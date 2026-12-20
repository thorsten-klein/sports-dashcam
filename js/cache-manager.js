/**
 * CacheManager - Handles IndexedDB storage for video recordings
 */
class CacheManager {
    constructor() {
        this.dbName = 'SportsDashcamDB';
        this.version = 6; // 2: store "thumbnails"; 3: recordings by camera and time; 4: store "handles"; 5: store "voices"; 6: store "frames"
        this.db = null;
    }

    /**
     * Initialize the database
     */
    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.version);

            request.onerror = () => {
                console.error('IndexedDB error:', request.error);
                reject(request.error);
            };

            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Store for continuous recordings
                if (!db.objectStoreNames.contains('recordings')) {
                    const recordingStore = db.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true });
                    recordingStore.createIndex('cameraId', 'cameraId', { unique: false });
                    recordingStore.createIndex('timestamp', 'timestamp', { unique: false });
                }
                const recordings = event.target.transaction.objectStore('recordings');
                if (!recordings.indexNames.contains('cameraTime')) {
                    // Old recordings are 2-second files; the new ones are pieces of one
                    // file. They do not mix. It is only a cache: start empty.
                    recordings.clear();
                    recordings.createIndex('cameraTime', ['cameraId', 'timestamp'], { unique: false });
                }

                // Store for tagged clips
                if (!db.objectStoreNames.contains('clips')) {
                    const clipStore = db.createObjectStore('clips', { keyPath: 'id' });
                    clipStore.createIndex('cameraId', 'cameraId', { unique: false });
                    clipStore.createIndex('timestamp', 'timestamp', { unique: false });
                }

                // Thumbnails of tags and full videos (too big for localStorage)
                if (!db.objectStoreNames.contains('thumbnails')) {
                    db.createObjectStore('thumbnails', { keyPath: 'key' });
                }

                // Folders the user picked (they cannot go into localStorage)
                if (!db.objectStoreNames.contains('handles')) {
                    db.createObjectStore('handles', { keyPath: 'key' });
                }

                // Voice overlays of the Studio: { id, clipId, time, duration, freeze, blob }
                if (!db.objectStoreNames.contains('voices')) {
                    db.createObjectStore('voices', { keyPath: 'id' }).createIndex('clipId', 'clipId', { unique: false });
                }

                // Pictures for dragging through a video (ScrubFrames): { clipId, time, blob }
                if (!db.objectStoreNames.contains('frames')) {
                    db.createObjectStore('frames', { keyPath: ['clipId', 'time'] });
                }

            };
        });
    }

    /**
     * Wrap a single IDBRequest in a Promise.
     */
    _req(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Store a recording frame or piece. `extra`: more fields of the record.
     */
    async storeRecordingChunk(cameraId, data, timestamp, type = 'blob', extra = {}) {
        if (!this.db) {
            console.error('Database not initialized');
            return;
        }

        const store = this.db.transaction(['recordings'], 'readwrite').objectStore('recordings');
        return this._req(store.add({ ...extra, cameraId, data, timestamp, type }));
    }

    /**
     * Store MJPEG frames [{ data, timestamp }] together in one record:
     * one write for many frames. They are read as single frames again.
     */
    async storeRecordingFrames(cameraId, frames) {
        const store = this.db.transaction(['recordings'], 'readwrite').objectStore('recordings');
        return this._req(store.add({ cameraId, frames, timestamp: frames[0].timestamp, end: frames[frames.length - 1].timestamp, type: 'mjpeg-frames' }));
    }

    /** The chunks in a stored record: each of its frames, or the record itself. */
    static chunksOf(record) {
        if (!record.frames) return [record];
        return record.frames.map(frame => ({ ...frame, cameraId: record.cameraId, type: 'mjpeg-frame' }));
    }

    /**
     * Recording chunks of a camera from `startTime` to `endTime` (ms), oldest first.
     * `limit`: at most this many.
     */
    async getRecordingChunks(cameraId, startTime, endTime, limit = undefined) {
        if (!this.db) {
            console.error('Database not initialized');
            return [];
        }
        if (!(startTime <= endTime)) return [];
        const index = this.db.transaction(['recordings'], 'readonly').objectStore('recordings').index('cameraTime');
        const range = IDBKeyRange.bound([cameraId, startTime], [cameraId, endTime]);
        // Frames stored together: the first ones may be in a record that began earlier
        const earlier = IDBKeyRange.bound([cameraId], [cameraId, startTime], false, true);
        try {
            const [cursor, records] = await Promise.all([this._req(index.openCursor(earlier, 'prev')), this._req(index.getAll(range, limit))]);
            const before = cursor && cursor.value.frames ? [cursor.value] : [];
            return [...before, ...records].flatMap(CacheManager.chunksOf)
                .filter(chunk => chunk.timestamp >= startTime && chunk.timestamp <= endTime)
                .slice(0, limit);
        } catch (error) {
            console.error('Error getting chunks:', error);
            throw error;
        }
    }

    /**
     * The newest chunk at or before `time` that playback can start with
     * (a piece with a key frame, or any MJPEG frame). Not older than `oldest`.
     * Null if there is none.
     */
    async getRecordingStart(cameraId, time, oldest = 0) {
        if (!this.db || !(oldest <= time)) return null;
        const index = this.db.transaction(['recordings'], 'readonly').objectStore('recordings').index('cameraTime');
        const request = index.openCursor(IDBKeyRange.bound([cameraId, 0], [cameraId, time]), 'prev');
        return new Promise((resolve, reject) => {
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) {
                    resolve(null);
                } else if (cursor.value.frames) {
                    const found = cursor.value.end >= oldest
                        ? CacheManager.chunksOf(cursor.value).findLast(chunk => chunk.timestamp <= time && chunk.timestamp >= oldest)
                        : null;
                    resolve(found || null);
                } else if (cursor.value.timestamp < oldest) {
                    resolve(null);
                } else if (cursor.value.key === false) {
                    cursor.continue();
                } else {
                    resolve(cursor.value);
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    /** Thumbnails of one list ("sportsDashcam_tags"), as a Map: item id -> data URL. */
    async getThumbnails(list) {
        const store = this.db.transaction(['thumbnails'], 'readonly').objectStore('thumbnails');
        const range = IDBKeyRange.bound(`${list}:`, `${list}:\uffff`);
        const records = await this._req(store.getAll(range));
        return new Map(records.map(r => [r.key.slice(list.length + 1), r.data]));
    }

    putThumbnail(list, id, data) {
        const store = this.db.transaction(['thumbnails'], 'readwrite').objectStore('thumbnails');
        return this._req(store.put({ key: `${list}:${id}`, data }));
    }

    deleteThumbnail(list, id) {
        const store = this.db.transaction(['thumbnails'], 'readwrite').objectStore('thumbnails');
        return this._req(store.delete(`${list}:${id}`));
    }

    /** A stored folder handle, or null. */
    async getHandle(key) {
        const record = await this._req(this.db.transaction(['handles'], 'readonly').objectStore('handles').get(key));
        return record ? record.handle : null;
    }

    putHandle(key, handle) {
        return this._req(this.db.transaction(['handles'], 'readwrite').objectStore('handles').put({ key, handle }));
    }

    deleteHandle(key) {
        return this._req(this.db.transaction(['handles'], 'readwrite').objectStore('handles').delete(key));
    }

    /**
     * Store a tagged clip
     */
    async storeClip(clipId, cameraId, data, metadata) {
        if (!this.db) return Promise.reject(new Error('Database not initialized'));

        await this._putSafely({ id: clipId, cameraId, data, metadata, timestamp: Date.now() });
    }

    /**
     * Store a clip record and wait until it is on disk. Chrome reports a
     * write as done before that, unless asked for "strict". A tablet that
     * kills the page right after could lose the video, but keep its list entry.
     */
    _putSafely(record) {
        const transaction = this.db.transaction(['clips'], 'readwrite', { durability: 'strict' });
        transaction.objectStore('clips').put(record);
        return new Promise((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error || new Error('Storing the video was aborted'));
        });
    }

    /** Is the clip stored? */
    async hasClip(clipId) {
        if (!this.db) return false;
        return (await this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').count(clipId))) > 0;
    }

    /**
     * Ask the browser to keep our data when space gets low. Without this,
     * it may delete it. True: the data is kept.
     */
    async persist() {
        if (!navigator.storage || !navigator.storage.persist) return false;
        if (await navigator.storage.persisted()) return true;
        return navigator.storage.persist();
    }

    /**
     * Get a clip by ID. Returns null if not found or DB not ready.
     */
    async getClip(clipId) {
        if (!this.db) { console.error('Database not initialized'); return null; }
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').get(clipId));
    }

    /**
     * Delete the recording pieces of a camera from `from` up to `upTo` (ms).
     * Called when a recording is saved: its pieces are not needed any more.
     */
    async deleteRecordings(cameraId, upTo, from = 0) {
        if (from > upTo) return;
        await this._deleteRecordings('cameraTime', IDBKeyRange.bound([cameraId, from], [cameraId, upTo]), upTo);
    }

    /** Delete the recording pieces of all cameras older than `time` (ms). */
    async deleteRecordingsBefore(time) {
        return this._deleteRecordings('timestamp', IDBKeyRange.upperBound(time, true), time - 1);
    }

    /** Frames stored together stay if some of them are newer than `upTo`. */
    async _deleteRecordings(indexName, range, upTo) {
        if (!this.db) return;
        const index = this.db.transaction(['recordings'], 'readwrite').objectStore('recordings').index(indexName);
        const request = index.openCursor(range);
        return new Promise((resolve, reject) => {
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return resolve();
                if (!cursor.value.frames || cursor.value.end <= upTo) cursor.delete();
                cursor.continue();
            };
            request.onerror = () => reject(request.error);
        });
    }

    /** All stored clips (videos of tags and full videos). */
    async getAllClips() {
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').getAll());
    }

    /** Keys of all stored clips (without reading video blobs). */
    async getAllClipKeys() {
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').getAllKeys());
    }

    /** Store a whole clip record (used when opening a project). */
    /**
     * A clip to play. An MP4 without an index (made before there was one)
     * gets it here, only in memory: then it loads much quicker. It is not
     * saved so: writing a whole video makes all reads of the storage wait.
     * `onProgress(share)`: how far the index is (0 to 1).
     */
    async getPlayableClip(clipId, onProgress) {
        const clip = await this.getClip(clipId);
        clip && (clip.data = await CacheManager.indexed(clip.data, onProgress));
        return clip;
    }

    /** The video with the index, or as it is (already there, not an MP4, broken). */
    static async indexed(blob, onProgress) {
        if (!(blob instanceof Blob) || !blob.type.includes('mp4') || await Mp4Frag.hasIndex(blob).catch(() => true)) return blob;
        return Mp4Frag.join([blob], blob.type, onProgress).catch(() => blob); // not a fragmented MP4
    }

    async putClip(record) {
        await this._putSafely(record);
    }

    async clearClips() {
        await this._req(this.db.transaction(['clips'], 'readwrite').objectStore('clips').clear());
        await this._req(this.db.transaction(['voices'], 'readwrite').objectStore('voices').clear()); // they belong to the clips
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').clear());
    }

    /** All of a video's pictures for dragging (ScrubFrames). */
    static framesOf(clipId) {
        return IDBKeyRange.bound([clipId, -Infinity], [clipId, Infinity]);
    }

    async getFrames(clipId) {
        if (!this.db) return [];
        return this._req(this.db.transaction(['frames'], 'readonly').objectStore('frames').getAll(CacheManager.framesOf(clipId)));
    }

    /** Store pictures [{ time, blob }] of a video, in one write. */
    async putFrames(clipId, frames) {
        const tx = this.db.transaction(['frames'], 'readwrite');
        const store = tx.objectStore('frames');
        frames.forEach(({ time, blob }) => store.put({ clipId, time, blob }));
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    }

    async clearThumbnails() {
        await this._req(this.db.transaction(['thumbnails'], 'readwrite').objectStore('thumbnails').clear());
    }

    /** Bytes of a stored value: its blobs, buffers and texts. */
    static sizeOf(value) {
        if (!value) return 0;
        if (value instanceof Blob) return value.size;
        if (value instanceof ArrayBuffer) return value.byteLength;
        if (ArrayBuffer.isView(value)) return value.byteLength;
        if (typeof value === 'string') return value.length * 2;
        if (Array.isArray(value)) return value.reduce((sum, v) => sum + CacheManager.sizeOf(v), 0);
        if (typeof value === 'object') return Object.values(value).reduce((sum, v) => sum + CacheManager.sizeOf(v), 0);
        return 8;
    }

    /** How much each store holds: { recordings, clips, thumbnails } with { count, bytes }. */
    async storageStats() {
        const stats = {};
        for (const name of ['recordings', 'clips', 'thumbnails']) {
            stats[name] = await new Promise((resolve, reject) => {
                const result = { count: 0, bytes: 0 };
                const request = this.db.transaction([name], 'readonly').objectStore(name).openCursor();
                request.onsuccess = () => {
                    const cursor = request.result;
                    if (!cursor) return resolve(result);
                    result.count++;
                    result.bytes += CacheManager.sizeOf(cursor.value);
                    cursor.continue();
                };
                request.onerror = () => reject(request.error);
            });
        }
        return stats;
    }

    async clearRecordings() {
        await this._req(this.db.transaction(['recordings'], 'readwrite').objectStore('recordings').clear());
    }

    /**
     * Delete a clip. Throws if DB not ready.
     */
    async deleteClip(clipId) {
        if (!this.db) throw new Error('Database not initialized');
        await this._req(this.db.transaction(['clips'], 'readwrite').objectStore('clips').delete(clipId));
        Analysis.remove(clipId); // its Studio events go with it
        await this.deleteVoices(clipId); // and its voice overlays
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').delete(CacheManager.framesOf(clipId))); // and its pictures
    }

    /** The voice overlays of a video, by time. */
    async getVoices(clipId) {
        if (!this.db) return [];
        const voices = await this._req(this.db.transaction(['voices'], 'readonly').objectStore('voices').index('clipId').getAll(clipId));
        return voices.sort((a, b) => a.time - b.time);
    }

    async getAllVoices() {
        return this._req(this.db.transaction(['voices'], 'readonly').objectStore('voices').getAll());
    }

    async putVoice(voice) {
        await this._req(this.db.transaction(['voices'], 'readwrite').objectStore('voices').put(voice));
    }

    async deleteVoice(id) {
        await this._req(this.db.transaction(['voices'], 'readwrite').objectStore('voices').delete(id));
    }

    async deleteVoices(clipId) {
        if (!this.db) return;
        const store = this.db.transaction(['voices'], 'readwrite').objectStore('voices');
        const keys = await this._req(store.index('clipId').getAllKeys(clipId));
        await Promise.all(keys.map(key => this._req(store.delete(key))));
    }
}
