/**
 * AnalysisExport - make a file from the scenes that match the filter.
 *
 * Modes:
 *   'fast':     one video. The scenes are cut without encoding again and
 *               joined: WebM and fragmented MP4 (our own recordings).
 *               Other videos are recorded instead (like 'recorded').
 *   'recorded': one video. Each scene is played and recorded in real time
 *               (takes as long as all scenes), then joined. Works for all videos.
 *   'zip':      a ZIP with one file per scene. Cut without encoding where
 *               possible. MJPEG: a folder of pictures per scene.
 *
 * `ranges`: [{ from, to, scenes }] in seconds (Analysis.ranges).
 * Returns { blob, extension }, or null if cancelled.
 */
const AnalysisExport = {
    MJPEG_FPS_MAX: 30,

    async run(clip, ranges, mode, { onProgress = () => {}, cancelled = () => false } = {}) {
        if (ranges.length === 0) throw new Error('No scene matches the filter');
        const isMjpeg = Array.isArray(clip.data);
        const type = isMjpeg ? '' : String(clip.data.type || '');

        if (mode === 'zip') return this.zip(clip, ranges, isMjpeg, type, onProgress, cancelled);

        if (mode === 'fast' && !isMjpeg) {
            const joined = await this.fastJoin(clip.data, type, ranges, onProgress, cancelled);
            if (joined !== undefined) return joined; // undefined: this video cannot be cut
        }
        return this.recordAll(clip, ranges, isMjpeg, onProgress, cancelled);
    },

    /** Cut and join. undefined if this video cannot be cut this way. */
    async fastJoin(blob, type, ranges, onProgress, cancelled) {
        let cutter = null;
        let joiner = null;
        if (type.includes('webm')) {
            cutter = (from, to) => WebmJoin.cut(blob, from, to);
            joiner = (parts) => WebmJoin.join(parts, blob.type);
        } else {
            try {
                await Mp4Frag.cut(blob, ranges[0].from, ranges[0].to);
                cutter = (from, to) => Mp4Frag.cut(blob, from, to);
                joiner = (parts) => Mp4Frag.join(parts, blob.type);
            } catch (error) {
                return undefined; // normal MP4: no join, record instead
            }
        }
        const parts = [];
        for (let i = 0; i < ranges.length; i++) {
            if (cancelled()) return null;
            parts.push((await cutter(ranges[i].from, ranges[i].to)).blob);
            onProgress((i + 1) / (ranges.length + 1));
        }
        const out = await joiner(parts);
        onProgress(1);
        return { blob: out, extension: ProjectFile.extension(blob.type) };
    },

    /** Record each scene in real time, then join them into one WebM. */
    async recordAll(clip, ranges, isMjpeg, onProgress, cancelled) {
        const total = ranges.reduce((sum, r) => sum + (r.to - r.from), 0);
        let done = 0;
        const parts = [];
        for (const range of ranges) {
            if (cancelled()) return null;
            const length = range.to - range.from;
            const progress = (part) => onProgress(Math.min(1, (done + part * length) / total));
            const result = isMjpeg
                ? await this.recordFrames(clip, range.from, range.to, progress, cancelled)
                : await SceneRecorder.record(clip.data, range.from, range.to, progress);
            if (!result) return null;
            parts.push(result.blob);
            done += length;
        }
        if (cancelled()) return null;
        const type = parts[0].type || 'video/webm';
        const blob = parts.length === 1 ? parts[0] : await WebmJoin.join(parts, type);
        return { blob, extension: 'webm' };
    },

    /** A ZIP with one file (or picture folder) per scene. */
    async zip(clip, ranges, isMjpeg, type, onProgress, cancelled) {
        const files = [];
        for (let i = 0; i < ranges.length; i++) {
            if (cancelled()) return null;
            const range = ranges[i];
            const name = this.sceneName(range, i);
            if (isMjpeg) {
                const { frames } = this.frameRange(clip, range.from, range.to);
                frames.forEach((frame, n) => files.push({
                    name: `${name}/${String(n + 1).padStart(5, '0')}.${ProjectFile.extension(frame.type)}`,
                    blob: frame
                }));
            } else {
                const cut = await this.cutOne(clip.data, type, range.from, range.to, (part) => {
                    onProgress((i + part) / ranges.length);
                });
                if (!cut) return null;
                files.push({ name: `${name}.${ProjectFile.extension(cut.blob.type)}`, blob: cut.blob });
            }
            onProgress((i + 1) / ranges.length);
        }
        if (cancelled()) return null;
        return { blob: await Zip.create(files), extension: 'zip' };
    },

    /** One scene from a video blob: cut if possible, else recorded. */
    async cutOne(blob, type, from, to, onProgress) {
        if (type.includes('webm')) return WebmJoin.cut(blob, from, to);
        try {
            return await Mp4Frag.cut(blob, from, to);
        } catch (error) {
            // Not fragmented
        }
        try {
            return await Mp4Cut.cut(blob, from, to);
        } catch (error) {
            return SceneRecorder.record(blob, from, to, onProgress);
        }
    },

    /** "01-0m12s-Goal-Team A" */
    sceneName(range, index) {
        const m = Math.floor(range.from / 60);
        const s = Math.floor(range.from % 60);
        const what = [...new Set(range.scenes.map(scene => [scene.type.name, scene.team?.name].filter(Boolean).join(' ')))].join('+');
        const safe = what.replace(/[^\w +-]+/g, '').trim().slice(0, 60);
        return `${String(index + 1).padStart(2, '0')}-${m}m${String(s).padStart(2, '0')}s${safe ? `-${safe}` : ''}`;
    },

    /** The MJPEG frames of a time range, and their rate. */
    frameRange(clip, from, to) {
        const fps = clip.data.length / clip.metadata.duration;
        const first = Math.max(0, Math.floor(from * fps));
        const last = Math.min(clip.data.length, Math.ceil(to * fps));
        return { frames: clip.data.slice(first, last), fps };
    },

    /** MJPEG: draw the frames of a range on a canvas and record it (real time). */
    async recordFrames(clip, from, to, onProgress, cancelled) {
        const { frames, fps } = this.frameRange(clip, from, to);
        if (frames.length === 0) return { blob: new Blob([], { type: 'video/webm' }) };
        const first = await createImageBitmap(frames[0]);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(first.width / 2) * 2;
        canvas.height = Math.round(first.height / 2) * 2;
        first.close();
        const ctx = canvas.getContext('2d');
        const stream = canvas.captureStream(Math.min(this.MJPEG_FPS_MAX, Math.ceil(fps)));
        const mimeType = ['video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
        const recorder = new MediaRecorder(stream, { mimeType });
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        recorder.start(1000);
        const started = performance.now();
        for (let i = 0; i < frames.length; i++) {
            if (cancelled()) break;
            const bitmap = await createImageBitmap(frames[i]);
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            onProgress((i + 1) / frames.length);
            const wait = started + ((i + 1) / fps) * 1000 - performance.now();
            if (wait > 0) await new Promise(r => setTimeout(r, wait));
        }
        await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
        stream.getTracks().forEach(track => track.stop());
        if (cancelled()) return null;
        const recorded = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
        const blob = await WebmJoin.join([recorded], recorded.type).catch(() => recorded);
        return { blob };
    }
};
