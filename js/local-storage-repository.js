/**
 * LocalStorageRepository - Base class for localStorage-backed data managers.
 * Subclasses must implement _getItems() returning the current data array,
 * and must call loadFromStorage() in their constructor.
 */
class LocalStorageRepository {
    constructor(storageKey) {
        this.storageKey = storageKey;
    }

    loadFromStorage() {
        try {
            const data = localStorage.getItem(this.storageKey);
            return data ? JSON.parse(data) : [];
        } catch (error) {
            console.error(`Error loading ${this.storageKey} from storage:`, error);
            return [];
        }
    }

    saveToStorage() {
        const items = this._getItems();
        try {
            // With a thumbnail store, thumbnails are kept there, not here: localStorage is small
            const json = this.thumbnailStore
                ? JSON.stringify(items, (key, value) => (key === 'thumbnail' ? undefined : value))
                : JSON.stringify(items);
            localStorage.setItem(this.storageKey, json);
        } catch (error) {
            console.error(`Error saving ${this.storageKey} to storage:`, error);
        }
        this._saveThumbnails(items);
    }

    /**
     * Keep thumbnails in IndexedDB (`store`: the CacheManager). Puts the
     * saved thumbnails back into the items. Old ones from localStorage move over.
     */
    async useThumbnailStore(store) {
        const saved = await store.getThumbnails(this.storageKey);
        this.thumbnailStore = store;
        this.savedThumbnails = new Map();
        for (const item of this._getItems()) {
            if (!item.thumbnail && saved.has(item.id)) item.thumbnail = saved.get(item.id);
            if (item.thumbnail === saved.get(item.id)) this.savedThumbnails.set(item.id, item.thumbnail);
        }
        // Thumbnails of items that are gone
        for (const id of saved.keys()) {
            if (!this.savedThumbnails.has(id)) this.savedThumbnails.set(id, saved.get(id));
        }
        this.saveToStorage();
    }

    /** Write new and changed thumbnails, delete those of removed items. */
    _saveThumbnails(items) {
        const store = this.thumbnailStore;
        if (!store) return;
        const failed = (error) => console.warn('Could not save thumbnail:', error);
        const present = new Set();
        for (const item of items) {
            if (!item.thumbnail) continue;
            present.add(item.id);
            if (this.savedThumbnails.get(item.id) === item.thumbnail) continue;
            this.savedThumbnails.set(item.id, item.thumbnail);
            store.putThumbnail(this.storageKey, item.id, item.thumbnail).catch(failed);
        }
        for (const id of [...this.savedThumbnails.keys()]) {
            if (present.has(id)) continue;
            this.savedThumbnails.delete(id);
            store.deleteThumbnail(this.storageKey, id).catch(failed);
        }
    }

    generateId(prefix) {
        return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
    }
}
