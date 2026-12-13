/**
 * AnalysisExport - files from the scenes that match the filter.
 *
 * A job: { name, title, ranges } (ranges: Analysis.ranges). One job for
 * all scenes, or one per player.
 *
 * Formats:
 *   'fast':     one video per job. Cut without encoding again and joined:
 *               WebM and fragmented MP4 (our own recordings). Other videos
 *               are recorded instead (like 'recorded').
 *   'recorded': one video per job. Played and recorded in real time, with
 *               the drawings and a text box (event, team, players, note).
 *               Takes as long as the scenes. Works for every video.
 *   'package':  a ZIP: a folder per job with one clip per scene and a web
 *               page (index.html) that plays them, with the notes. For phones.
 *
 * One job and 'fast' / 'recorded': the video itself. Else a ZIP.
 * Returns { blob, extension }, or null if cancelled.
 */
const AnalysisExport = {
    MAX_WIDTH: 1920,
    FPS: 30,

    /**
     * `overlay(ctx, rect, time, range)`: draws on a recorded frame.
     * `labels(scene)`: the text of a scene, for file names and the web page.
     */
    async run(clip, jobs, format, { onProgress = () => {}, cancelled = () => false, overlay = () => {}, labels = () => ({ title: '', note: '' }) } = {}) {
        const total = jobs.reduce((sum, job) => sum + job.ranges.length, 0);
        if (total === 0) throw new Error('No scene matches the filter');
        const isMjpeg = Array.isArray(clip.data);
        const type = isMjpeg ? '' : String(clip.data.type || '');
        const files = [];
        let done = 0;
        for (const job of jobs) {
            const progress = (part) => onProgress(Math.min(1, (done + part * job.ranges.length) / total));
            let result;
            if (format === 'package') {
                result = await this.packageJob(clip, job, isMjpeg, type, progress, cancelled, labels);
            } else {
                result = (format === 'fast' && !isMjpeg) ? await this.fastJoin(clip.data, type, job.ranges, progress, cancelled) : undefined;
                if (result === undefined) result = await this.record(clip, job.ranges, progress, cancelled, overlay);
                if (result) result = [{ name: `${job.name}.${result.extension}`, blob: result.blob }];
            }
            if (!result) return null;
            files.push(...result);
            done += job.ranges.length;
        }
        if (jobs.length === 1 && format !== 'package') {
            return { blob: files[0].blob, extension: files[0].name.split('.').pop() };
        }
        return { blob: await Zip.create(files), extension: 'zip' };
    },

    /** Cut and join. undefined if this video cannot be cut this way. */
    async fastJoin(blob, type, ranges, onProgress, cancelled) {
        let cutter;
        let joiner;
        const parts = [];
        let start = 0;
        if (type.includes('webm')) {
            cutter = (from, to) => WebmJoin.cut(blob, from, to);
            joiner = (parts) => WebmJoin.join(parts, blob.type);
        } else {
            let first;
            try {
                first = await Mp4Frag.cut(blob, ranges[0].from, ranges[0].to);
            } catch (error) {
                return undefined; // normal MP4: cannot be joined, record instead
            }
            if (cancelled()) return null;
            parts.push(first.blob);
            onProgress(1 / ranges.length);
            start = 1;
            cutter = (from, to) => Mp4Frag.cut(blob, from, to);
            joiner = (parts) => Mp4Frag.join(parts, blob.type);
        }
        for (let i = start; i < ranges.length; i++) {
            if (cancelled()) return null;
            parts.push((await cutter(ranges[i].from, ranges[i].to)).blob);
            onProgress((i + 1) / ranges.length);
        }
        return { blob: await joiner(parts), extension: ProjectFile.extension(blob.type) };
    },

    /**
     * Play the ranges one after another and record them into one WebM, with
     * `overlay` drawn on each frame. Real time. MJPEG and videos alike.
     */
    async record(clip, ranges, onProgress, cancelled, overlay) {
        const video = document.createElement('video');
        const image = new Image();
        video.playsInline = true;
        const player = EditorUI.createPlayer(clip, video, image, () => {});
        const media = player instanceof MjpegEditorPlayer ? image : video;
        let audio = null;
        let stream = null;
        try {
            await EditorExport.prototype.ready(media);
            const width = media.videoWidth || media.naturalWidth;
            const height = media.videoHeight || media.naturalHeight;
            const scale = Math.min(1, this.MAX_WIDTH / width);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round((width * scale) / 2) * 2;
            canvas.height = Math.round((height * scale) / 2) * 2;
            const ctx = canvas.getContext('2d');
            const rect = { x: 0, y: 0, w: canvas.width, h: canvas.height };
            stream = canvas.captureStream(this.FPS);
            if (media === video) {
                audio = await SceneRecorder.audioContext();
                if (audio) {
                    const destination = audio.createMediaStreamDestination();
                    audio.createMediaElementSource(video).connect(destination);
                    destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
                } else {
                    video.muted = true;
                }
            }
            const recorder = new MediaRecorder(stream, { mimeType: EditorExport.mimeType(stream) });
            const chunks = [];
            recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
            const total = ranges.reduce((sum, r) => sum + r.to - r.from, 0);
            let done = 0;
            let started = false;
            for (const range of ranges) {
                if (cancelled()) break;
                player.seek(range.from);
                await this.settle(media);
                if (started) recorder.resume();
                else recorder.start(1000);
                started = true;
                player.play();
                await new Promise(resolve => {
                    const draw = () => {
                        const time = player.time;
                        ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
                        overlay(ctx, rect, time, range);
                        onProgress(Math.min(1, (done + Math.max(0, time - range.from)) / total));
                        if (cancelled() || time >= range.to || player.atEnd) return resolve();
                        requestAnimationFrame(draw);
                    };
                    requestAnimationFrame(draw);
                });
                player.pause();
                recorder.pause();
                done += range.to - range.from;
            }
            if (cancelled()) return null; // (a recorder not started yet never stops)
            await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
            const recorded = new Blob(chunks, { type: recorder.mimeType });
            const blob = await WebmJoin.join([recorded], recorded.type).catch(() => recorded);
            return { blob, extension: 'webm' };
        } finally {
            if (stream) stream.getTracks().forEach(track => track.stop());
            if (audio) audio.close();
            player.destroy();
        }
    },

    /** Wait until a seek is done (a video), or the frame is shown (MJPEG). */
    settle(media) {
        return new Promise(resolve => {
            const event = media instanceof HTMLVideoElement ? 'seeked' : 'load';
            const timer = setTimeout(resolve, 1500); // already there: no event
            media.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
        });
    },

    /** A folder with one clip per scene and a web page that plays them. */
    async packageJob(clip, job, isMjpeg, type, onProgress, cancelled, labels) {
        const files = [];
        const items = [];
        for (let i = 0; i < job.ranges.length; i++) {
            if (cancelled()) return null;
            const range = job.ranges[i];
            const text = range.scenes.map(labels);
            const base = `${String(i + 1).padStart(2, '0')}-${this.safe(text.map(t => t.title).join(' + '))}`;
            const part = (p) => onProgress((i + p) / job.ranges.length);
            const cut = isMjpeg
                ? await this.record(clip, [range], part, cancelled, () => {})
                : await this.cutOne(clip.data, type, range.from, range.to, part);
            if (!cut) return null; // cancelled while recording
            const blob = cut.blob;
            const name = `${base}.${ProjectFile.extension(blob.type)}`;
            files.push({ name: `${job.name}/${name}`, blob });
            items.push({ name, text });
            onProgress((i + 1) / job.ranges.length);
        }
        files.push({ name: `${job.name}/index.html`, blob: new Blob([this.page(job.title, items)], { type: 'text/html' }) });
        return files;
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

    /** Text for a file name: letters, numbers, spaces, + and -. */
    safe(text) {
        return text.replace(/[^\p{L}\p{N} +#-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'scene';
    },

    escape(text) {
        return String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    },

    /** The web page of a package: all clips, one after the other, with their notes. */
    page(title, items) {
        const rows = items.map((item, i) => `
<section>
  <h2>${i + 1}. ${this.escape(item.text.map(t => t.title).join(' + '))}</h2>
  ${item.text.filter(t => t.note).map(t => `<p class="note">${this.escape(t.note)}</p>`).join('')}
  <video controls playsinline preload="metadata" src="${encodeURI(item.name)}"></video>
</section>`).join('');
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${this.escape(title)}</title>
<style>
body { margin: 0 auto; max-width: 900px; padding: 12px; background: #0f172a; color: #e2e8f0; font-family: system-ui, sans-serif; }
h1 { font-size: 20px; } h2 { font-size: 16px; margin: 18px 0 6px; }
.note { margin: 4px 0 8px; padding: 8px 10px; border-left: 4px solid #facc15; background: #1e293b; }
video { width: 100%; border-radius: 8px; background: #000; }
</style>
</head>
<body>
<h1>${this.escape(title)}</h1>
<p>${items.length} scene${items.length === 1 ? '' : 's'}. Each video plays the next one when it ends.</p>
${rows}
<script>
const videos = [...document.querySelectorAll('video')];
videos.forEach((v, i) => v.addEventListener('ended', () => { const next = videos[i + 1]; if (next) { next.scrollIntoView({ behavior: 'smooth' }); next.play(); } }));
</script>
</body>
</html>
`;
    }
};
