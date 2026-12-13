/**
 * EditorExport - record the Editor video with its freeze moments and
 * drawings into a new WebM file.
 *
 * Plays a hidden copy of the video in real time. Each frame is drawn on a
 * canvas with the drawings of that moment. At a freeze moment the picture
 * stands still for the freeze time. A canvas recorder makes the file.
 * So the export takes as long as the video plus all freeze times.
 */
class EditorExport {
    static MAX_WIDTH = 1920;

    constructor(editor, onProgress) {
        this.editor = editor;
        this.onProgress = onProgress;
        this.cancelled = false;
        this.finish = null;
    }

    cancel() {
        this.cancelled = true;
        if (this.finish) this.finish();
    }

    /** Returns the new video as a Blob, or null if cancelled. */
    async run() {
        const clip = await this.editor.app.cacheManager.getClip(this.editor.item.clipId);
        const video = document.createElement('video');
        const image = new Image();
        video.muted = false;
        const player = EditorUI.createPlayer(clip, video, image, () => {});
        const media = player instanceof MjpegEditorPlayer ? image : video;
        await this.ready(media);

        // Size: the real picture size, at most 1920 wide
        const naturalWidth = media.videoWidth || media.naturalWidth;
        const naturalHeight = media.videoHeight || media.naturalHeight;
        const scale = Math.min(1, EditorExport.MAX_WIDTH / naturalWidth);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(naturalWidth * scale / 2) * 2; // encoders like even sizes
        canvas.height = Math.round(naturalHeight * scale / 2) * 2;
        const ctx = canvas.getContext('2d');
        const rect = { x: 0, y: 0, w: canvas.width, h: canvas.height };

        const stream = canvas.captureStream(30);
        let audio = null;
        if (media === video) {
            // Sound of the video. During a freeze moment it is silent.
            audio = new AudioContext();
            const destination = audio.createMediaStreamDestination();
            audio.createMediaElementSource(video).connect(destination);
            destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
        }

        const recorder = new MediaRecorder(stream, { mimeType: EditorExport.mimeType(stream) });
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

        const freezes = this.editor.drawing.effectiveFreezes();
        const total = player.duration + freezes.reduce((sum, f) => sum + f.duration, 0);
        const runner = new FreezeRunner(player, () => freezes);
        const startedAt = performance.now();

        // Draw every frame until the end (or cancel)
        await new Promise(resolve => {
            this.finish = resolve;
            const draw = () => {
                if (this.cancelled) return resolve();
                ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
                // The drawings of a freeze moment that is off would only flash
                if (!this.editor.drawing.freezeAt(player.time)?.off) this.editor.drawing.drawAll(ctx, rect, player.time);
                this.onProgress(Math.min(1, (performance.now() - startedAt) / 1000 / total));
                if (!runner.active && player.atEnd) return resolve();
                requestAnimationFrame(draw);
            };
            recorder.start(1000);
            runner.play({ holdHere: true });
            requestAnimationFrame(draw);
        });

        runner.stop();
        await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
        stream.getTracks().forEach(track => track.stop());
        if (audio) audio.close();
        player.destroy();
        if (this.cancelled) return null;

        const blob = new Blob(chunks, { type: recorder.mimeType });
        // Add the length to the file, so players can show it and seek
        try {
            return await WebmJoin.join([blob], blob.type);
        } catch (error) {
            return blob;
        }
    }

    /** Wait until the picture size is known. */
    ready(media) {
        if (media.videoWidth || media.naturalWidth) return Promise.resolve();
        return new Promise((resolve, reject) => {
            media.addEventListener(media instanceof HTMLVideoElement ? 'loadeddata' : 'load', () => resolve(), { once: true });
            media.addEventListener('error', () => reject(new Error('Could not load the video')), { once: true });
        });
    }

    static mimeType(stream) {
        const types = stream.getAudioTracks().length
            ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
            : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
        return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
    }
}
