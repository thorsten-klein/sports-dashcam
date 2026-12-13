/**
 * WorkerPool - runs MediaJobs in background threads.
 *
 * It uses 75% of the cores, and at least 2 cores stay free. So the page
 * and the rest of the system stay smooth. At least 1 worker.
 * Workers start only when needed.
 *
 * A job with a `key` always goes to the same worker (a recording keeps
 * its splitter there). Other jobs go to the least busy worker.
 * Without workers (not supported, or one failed) jobs run on the page.
 */
class WorkerPool {
    /** Number of workers for `cores` cores: 75%, and 2 cores stay free. */
    static size(cores = navigator.hardwareConcurrency || 4) {
        return Math.max(1, Math.min(Math.floor(cores * 0.75), cores - 2));
    }

    constructor(url, size = WorkerPool.size()) {
        this.url = url;
        this.size = size;
        this.workers = [];
        this.byKey = new Map();
        this.jobs = new Map(); // job id -> { resolve, reject, worker }
        this.lastId = 0;
        this.local = typeof Worker === 'undefined';
    }

    /** Run MediaJobs[job](args). `transfer`: objects to move, not copy. `onProgress`: gets 0 to 1. */
    run(job, args, { key, transfer = [], onProgress } = {}) {
        const worker = this.local ? null : this.pick(key);
        if (!worker) return MediaJobs[job](args, onProgress);
        return new Promise((resolve, reject) => {
            const id = ++this.lastId;
            this.jobs.set(id, { resolve, reject, worker, onProgress });
            worker.busy++;
            worker.postMessage({ id, job, args }, transfer);
        });
    }

    /** A key is done: its worker is free for others. */
    release(key) {
        this.byKey.delete(key);
    }

    pick(key) {
        if (key !== undefined && this.byKey.has(key)) return this.byKey.get(key);
        let worker;
        if (this.workers.length < this.size) {
            worker = this.start();
            if (!worker) return null;
        } else {
            worker = this.workers.reduce((a, b) => (b.busy < a.busy ? b : a));
        }
        if (key !== undefined) this.byKey.set(key, worker);
        return worker;
    }

    start() {
        let worker;
        try {
            worker = new Worker(this.url);
        } catch (error) {
            console.warn('No workers; media work runs on the page:', error);
            this.local = true;
            return null;
        }
        worker.busy = 0;
        worker.onmessage = ({ data }) => this.done(data);
        // The script did not load or crashed: go on without workers
        worker.onerror = (event) => this.fail(worker, event);
        this.workers.push(worker);
        return worker;
    }

    done({ id, result, error, name, progress }) {
        const job = this.jobs.get(id);
        if (progress !== undefined) {
            job.onProgress?.(progress);
            return;
        }
        this.jobs.delete(id);
        job.worker.busy--;
        if (error === undefined) {
            job.resolve(result);
        } else {
            const err = new Error(error);
            err.name = name;
            job.reject(err);
        }
    }

    fail(worker, event) {
        console.warn('Media worker failed; media work runs on the page:', event.message);
        this.local = true;
        for (const [id, job] of this.jobs) {
            if (job.worker !== worker) continue;
            this.jobs.delete(id);
            job.reject(new Error('Media worker failed'));
        }
        worker.terminate();
        this.workers = this.workers.filter(w => w !== worker);
        for (const [key, w] of this.byKey) if (w === worker) this.byKey.delete(key);
    }
}

const MediaWorkers = new WorkerPool('js/media-worker.js');
