/**
 * CacheManager - Handles IndexedDB storage for video recordings
 */
class CacheManager {
    constructor() {
        this.dbName = 'SportsDashcamDB';
        this.version = 3; // 2: store "thumbnails"; 3: recordings by camera and time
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
        try {
            return await this._req(index.getAll(range, limit));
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
        const request = index.openCursor(IDBKeyRange.bound([cameraId, oldest], [cameraId, time]), 'prev');
        return new Promise((resolve, reject) => {
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) {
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

    /**
     * Store a tagged clip
     */
    async storeClip(clipId, cameraId, data, metadata) {
        if (!this.db) return Promise.reject(new Error('Database not initialized'));

        const store = this.db.transaction(['clips'], 'readwrite').objectStore('clips');
        await this._req(store.put({ id: clipId, cameraId, data, metadata, timestamp: Date.now() }));
    }

    /**
     * Get a clip by ID. Returns null if not found or DB not ready.
     */
    async getClip(clipId) {
        if (!this.db) { console.error('Database not initialized'); return null; }
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').get(clipId));
    }

    /**
     * Delete old recording chunks (keep only recent data)
     */
    async cleanOldRecordings(maxAge = 3600000) {
        if (!this.db) return;
        const cutoffTime = Date.now() - maxAge;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['recordings'], 'readwrite');
            const store = transaction.objectStore('recordings');
            const index = store.index('timestamp');

            const range = IDBKeyRange.upperBound(cutoffTime);
            const request = index.openCursor(range);

            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    cursor.delete();
                    cursor.continue();
                } else {
                    resolve();
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    /** All stored clips (videos of tags and full videos). */
    async getAllClips() {
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').getAll());
    }

    /** Store a whole clip record (used when opening a project). */
    async putClip(record) {
        await this._req(this.db.transaction(['clips'], 'readwrite').objectStore('clips').put(record));
    }

    async clearClips() {
        await this._req(this.db.transaction(['clips'], 'readwrite').objectStore('clips').clear());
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
    }
}
