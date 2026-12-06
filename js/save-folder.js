/**
 * SaveFolder - saves full videos as files into a folder the user picks.
 * Other apps can open them there.
 *
 * Uses the File System Access API (Chrome and Edge on computers). The
 * folder is kept in IndexedDB. After a reload the browser asks again for
 * access: that needs a click, so it is asked when recording starts.
 */
class SaveFolder {
    static KEY = 'saveFolder';

    constructor(cacheManager) {
        this.cache = cacheManager;
        this.handle = null;
    }

    /** Can this browser write into a folder? */
    static get supported() {
        return typeof window.showDirectoryPicker === 'function';
    }

    /** Load the folder chosen before. */
    async load() {
        if (SaveFolder.supported) this.handle = await this.cache.getHandle(SaveFolder.KEY);
    }

    get name() {
        return this.handle ? this.handle.name : null;
    }

    /** Let the user pick the folder. Throws AbortError when they cancel. */
    async choose() {
        const handle = await window.showDirectoryPicker({ id: 'sportsDashcam', mode: 'readwrite' });
        await this.cache.putHandle(SaveFolder.KEY, handle);
        this.handle = handle;
        return handle;
    }

    async forget() {
        this.handle = null;
        await this.cache.deleteHandle(SaveFolder.KEY);
    }

    /**
     * May we write? `ask`: ask the user if needed. Asking only works
     * right after a click.
     */
    async allowed(ask = false) {
        if (!this.handle) return false;
        const options = { mode: 'readwrite' };
        if ((await this.handle.queryPermission(options)) === 'granted') return true;
        return ask && (await this.handle.requestPermission(options)) === 'granted';
    }

    /** Write `blob` as file `name`. False: no folder or no access. */
    async save(name, blob) {
        if (!(await this.allowed())) {
            if (this.handle) console.warn('No access to the save folder. Start a recording to allow it.');
            return false;
        }
        const file = await this.handle.getFileHandle(name, { create: true });
        const writable = await file.createWritable();
        await blob.stream().pipeTo(writable); // closes the file
        return true;
    }
}
