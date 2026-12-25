/**
 * CacheManager - Handles IndexedDB storage for video recordings
 */
class CacheManager {
    constructor() {
        this.dbName = 'SportsDashcamDB';
        // 2: thumbnails; 3: cameraTime; 4: handles; 5: voices; 6: frames; 7: indices.
        // Better do not raise it: the update waits for all old tabs, and older app
        // files cannot open it any more. New data: an own database, like the sync.
        this.version = 7;
        this.db = null;
        this.syncDb = null; // videos synced with other devices (DeviceSync)
        this.step = ''; // what it does right now
        this.onBlocked = null; // see DatabaseNotice: another tab still has the old version open
        this.onNewer = null; // another tab wants to update it
        this.onDelete = null; // for DeviceSync: a clip and its data are about to be deleted
        this.voiceChanges = 0; // for DeviceSync: a voice was saved or deleted
    }

    /**
     * Initialize the database
     */
    async init() {
        const upgrade = (event) => this.upgrade(event);
        try {
            this.db = await this.open(this.dbName, this.version, upgrade);
        } catch (error) {
            if (error.name !== 'VersionError') throw error;
            // A newer app version was here. It only adds stores: take it as it is.
            this.db = await this.open(this.dbName, undefined, upgrade);
        }
        return this.db;
    }

    /** The own database of the sync. Without it (e.g. no space left) the rest of the app works. */
    async openSync() {
        this.syncDb = await this.open(`${this.dbName}Sync`, 1, (event) => {
            const db = event.target.result;
            db.createObjectStore('sync', { keyPath: 'clipId' });
            // The pieces of a download that still runs
            db.createObjectStore('syncPieces', { keyPath: ['clipId', 'offset'] });
        });
    }

    open(name, version, upgrade) {
        return new Promise((resolve, reject) => {
            this.step = `open ${name}`; // shown when it does not go on
            const request = indexedDB.open(name, version);
            request.onerror = () => {
                console.error('IndexedDB error:', request.error);
                reject(request.error);
            };
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = (event) => { if (event.newVersion) this.onNewer?.(); }; // null: it is deleted
                resolve(db);
            };
            request.onblocked = () => this.onBlocked?.();
            request.onupgradeneeded = (event) => {
                this.step = `update ${name} from ${event.oldVersion}`;
                upgrade(event);
            };
        });
    }

    /** Create what is missing, or update an old database. */
    upgrade(event) {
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

        // Store for clips of scenes
        if (!db.objectStoreNames.contains('clips')) {
            const clipStore = db.createObjectStore('clips', { keyPath: 'id' });
            clipStore.createIndex('cameraId', 'cameraId', { unique: false });
            clipStore.createIndex('timestamp', 'timestamp', { unique: false });
        }

        // Thumbnails of scenes and full videos (too big for localStorage)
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

        // Sidecar fragment indices (sidx) for old MP4s: { clipId, header, sidx, moofStart }
        if (!db.objectStoreNames.contains('indices')) {
            db.createObjectStore('indices', { keyPath: 'clipId' });
        }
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

    /** The key of the file that Ctrl+S writes for a video. */
    static analysisFileKey(clipId) {
        return `analysisFile:${clipId}`;
    }

    /** A stored folder or file handle, or null. */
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
     * Store a clip of a scene
     */
    async storeClip(clipId, cameraId, data, metadata) {
        if (!this.db) return Promise.reject(new Error('Database not initialized'));

        await this._putSafely({ id: clipId, cameraId, data, metadata, timestamp: Date.now() });
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').delete(CacheManager.framesOf(clipId)));
        await this.deleteIndex(clipId);
    }

    /**
     * Store a clip record and wait until it is on disk. Chrome reports a
     * write as done before that, unless asked for "strict". A tablet that
     * kills the page right after could lose the video, but keep its list entry.
     */
    _putSafely(record) {
        // A linked video: only the link is stored, never the file itself
        if (record.handle) record = { ...record, data: null };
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
        const clip = await this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').get(clipId));
        if (clip?.handle) clip.data = await CacheManager.linkedFile(clip.handle);
        return clip;
    }

    /** Can videos be linked (kept where they are) instead of copied? Chrome and Edge on a computer. */
    static get canLink() {
        return typeof window.showOpenFilePicker === 'function';
    }

    /**
     * The file of a linked video. It throws a LinkedVideoError with a clear
     * text if it is not there (deleted, moved, its drive not connected) or
     * may not be read.
     */
    static async linkedFile(handle) {
        let allowed = await CacheManager.permission(handle);
        // Asking needs a click: opening a video is one
        if (allowed === 'prompt') allowed = await handle.requestPermission({ mode: 'read' }).catch(() => 'prompt');
        if (allowed !== 'granted') {
            throw new LinkedVideoError(`The app may not read "${handle.name}" yet. Open the video again and allow it.`, 'permission', handle.name);
        }
        try {
            return await handle.getFile();
        } catch (error) {
            throw new LinkedVideoError(`The video file "${handle.name}" was not found. Is its drive connected? Was it moved or deleted? Choose it again in the Video Settings.`, 'missing', handle.name);
        }
    }

    /** May the app read the linked file: 'granted', 'prompt' or 'denied'. Browsers without asking: granted. */
    static async permission(handle) {
        if (typeof handle.queryPermission !== 'function') return 'granted';
        return handle.queryPermission({ mode: 'read' }).catch(() => 'denied');
    }

    /** Link the clip `clipId` to another file (a FileSystemFileHandle). Its old index goes. */
    async relinkClip(clipId, handle) {
        const clip = await this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').get(clipId));
        if (!clip) throw new Error('The video was not found');
        const file = await CacheManager.linkedFile(handle);
        clip.handle = handle;
        clip.metadata = { ...clip.metadata, mimeType: file.type, originalName: file.name, linked: true };
        await this._putSafely(clip);
        await this.deleteIndex(clipId);
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').delete(CacheManager.framesOf(clipId)));
        return file;
    }

    /** The link of a clip (null: stored in the app), without reading the file. */
    async linkOf(clipId) {
        const clip = await this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').get(clipId));
        return clip?.handle || null;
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

    /** All stored clips (videos of scenes and full videos). */
    async getAllClips() {
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').getAll());
    }

    /** Keys of all stored clips (without reading video blobs). */
    async getAllClipKeys() {
        return this._req(this.db.transaction(['clips'], 'readonly').objectStore('clips').getAllKeys());
    }

    /**
     * A clip to play. An MP4 without an index (made before there was one)
     * gets a small sidecar index (~12 KB) stored once in "indices" and wrapped
     * around the existing blob without rewriting the video.
     * `onProgress(share)`: how far the index is (0 to 1).
     */
    async getPlayableClip(clipId, onProgress) {
        const clip = await this.getClip(clipId);
        if (!clip) return clip;
        const blob = clip.data;
        if (!(blob instanceof Blob) || !blob.type.includes('mp4') || await Mp4Frag.hasIndex(blob).catch(() => true)) return clip;
        const cached = await this.getIndex(clipId);
        if (cached) {
            clip.data = Mp4Frag.applyIndex(blob, cached);
            return clip;
        }
        const built = await Mp4Frag.buildIndex(blob, onProgress).catch(() => null);
        if (built) {
            await this.putIndex(clipId, built);
            clip.data = Mp4Frag.applyIndex(blob, built);
        }
        return clip;
    }

    getIndex(clipId) {
        return this._req(this.db.transaction(['indices'], 'readonly').objectStore('indices').get(clipId));
    }

    putIndex(clipId, index) {
        return this._req(this.db.transaction(['indices'], 'readwrite').objectStore('indices').put({ clipId, ...index }));
    }

    deleteIndex(clipId) {
        return this._req(this.db.transaction(['indices'], 'readwrite').objectStore('indices').delete(clipId));
    }

    async putClip(record) {
        await this._putSafely(record);
    }

    async clearClips() {
        await this._req(this.db.transaction(['clips'], 'readwrite').objectStore('clips').clear());
        for (const store of this.syncDb ? ['sync', 'syncPieces'] : []) await this._req(this.syncDb.transaction([store], 'readwrite').objectStore(store).clear());
        await this._req(this.db.transaction(['voices'], 'readwrite').objectStore('voices').clear()); // they belong to the clips
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').clear());
        await this._req(this.db.transaction(['indices'], 'readwrite').objectStore('indices').clear());
    }

    /** Clear all regenerable caches (recording buffer, scrub previews, MP4 indices). Saved videos stay. */
    async clearCache() {
        await this.clearRecordings();
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').clear());
        await this._req(this.db.transaction(['indices'], 'readwrite').objectStore('indices').clear());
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
        const store = this.db.transaction(['frames'], 'readwrite').objectStore('frames');
        await Promise.all(frames.map(({ time, blob }) => this._req(store.put({ clipId, time, blob }))));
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

    /** How much each store holds: { recordings, clips, thumbnails, frames, indices } with { count, bytes }. */
    async storageStats() {
        const stats = {};
        for (const name of ['recordings', 'clips', 'thumbnails', 'frames', 'indices']) {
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
        this.onDelete?.(clipId); // first of all: no sync may see it half deleted
        await this._req(this.db.transaction(['clips'], 'readwrite').objectStore('clips').delete(clipId));
        Analysis.remove(clipId); // its Studio events go with it
        await this.deleteVoices(clipId); // and its voice overlays
        await this._req(this.db.transaction(['frames'], 'readwrite').objectStore('frames').delete(CacheManager.framesOf(clipId))); // and its pictures
        await this.deleteIndex(clipId); // and its sidecar index
        await this.deleteSync(clipId); // it is not synced any more
        await this.deleteSync(`import:${clipId}`); // see MetadataImport
        await this.deletePieces(clipId);
        await this.deleteHandle(CacheManager.analysisFileKey(clipId)); // the file on the disk stays
    }

    // ── Sync with other devices ────────────────────────────────────────────

    /** All synced videos (see DeviceSync). */
    getSyncs() {
        return this._req(this.syncDb.transaction(['sync'], 'readonly').objectStore('sync').getAll());
    }

    putSync(record) {
        return this._req(this.syncDb.transaction(['sync'], 'readwrite').objectStore('sync').put(record));
    }

    async deleteSync(clipId) {
        if (!this.syncDb) return;
        await this._req(this.syncDb.transaction(['sync'], 'readwrite').objectStore('sync').delete(clipId));
    }

    static piecesOf(clipId) {
        return IDBKeyRange.bound([clipId, 0], [clipId, Infinity]);
    }

    /** The pieces of a video that are here already, in order: [{ offset, blob }]. */
    getPieces(clipId) {
        return this._req(this.syncDb.transaction(['syncPieces'], 'readonly').objectStore('syncPieces').getAll(CacheManager.piecesOf(clipId)));
    }

    putPiece(clipId, offset, total, blob) {
        return this._req(this.syncDb.transaction(['syncPieces'], 'readwrite').objectStore('syncPieces').put({ clipId, offset, total, blob }));
    }

    async deletePieces(clipId) {
        if (!this.syncDb) return;
        await this._req(this.syncDb.transaction(['syncPieces'], 'readwrite').objectStore('syncPieces').delete(CacheManager.piecesOf(clipId)));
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

    /**
     * Save a voice, with a fresh copy of its sound. Safari deletes the old file of
     * the sound when a voice is saved again: a blob read before is then empty.
     */
    async putVoice(voice) {
        this.voiceChanges++;
        voice.blob = new Blob([await voice.blob.arrayBuffer()], { type: voice.blob.type });
        await this._req(this.db.transaction(['voices'], 'readwrite').objectStore('voices').put(voice));
    }

    async deleteVoice(id) {
        this.voiceChanges++;
        await this._req(this.db.transaction(['voices'], 'readwrite').objectStore('voices').delete(id));
    }

    async deleteVoices(clipId) {
        if (!this.db) return;
        const store = this.db.transaction(['voices'], 'readwrite').objectStore('voices');
        const keys = await this._req(store.index('clipId').getAllKeys(clipId));
        await Promise.all(keys.map(key => this._req(store.delete(key))));
    }
}

/** A linked video file that cannot be read. `reason`: 'missing' or 'permission'. */
class LinkedVideoError extends Error {
    constructor(message, reason, name) {
        super(message);
        this.name = 'LinkedVideoError';
        this.reason = reason;
        this.fileName = name;
    }
}
