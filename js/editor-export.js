/**
 * EditorExport - record the Editor video with its drawings
 * into a new file (WebM, or MP4 where the browser can).
 *
 * Plays a hidden copy of the video in real time. Each frame is drawn on a
 * canvas with the shapes of that moment. At a drawing the picture
 * stands still for the freeze time. Voice overlays are mixed into the
 * sound, at their place. A canvas recorder makes the file.
 * So the export takes as long as the video plus all freeze times.
 */
class EditorExport {
    static MAX_WIDTH = 1920;

    constructor(editor, onProgress, format = 'webm') {
        this.editor = editor;
        this.onProgress = onProgress;
        this.format = format;
        this.cancelled = false;
        this.finish = null;
    }

    cancel() {
        this.cancelled = true;
        if (this.finish) this.finish();
    }

    /** Returns the new video as a Blob, or null if cancelled. */
    async run() {
        if (this.cancelled) return null; // while it waited for the players
        const clip = await this.editor.app.cacheManager.getClip(this.editor.item.clipId);
        const video = document.createElement('video');
        const image = new Image();
        video.muted = false;
        const player = EditorUI.createPlayer(clip, video, image, () => {});
        const media = player instanceof MjpegEditorPlayer ? image : video;
        let stream = null;
        let audio = null;
        let runner = null;
        let recorder = null;
        let voices = null;
        const chunks = [];
        try {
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

            stream = canvas.captureStream(30);
            const voiceItems = this.editor.voices.items.filter(v => !v.off);
            if (media === video || voiceItems.length) {
                // Sound of the video (while it stands still it is silent), and the voices
                audio = new AudioContext();
                const destination = audio.createMediaStreamDestination();
                // Silence from the start: without any sound the recorder drops most of the picture
                const silence = audio.createConstantSource();
                silence.offset.value = 0;
                silence.connect(destination);
                silence.start();
                if (media === video) audio.createMediaElementSource(video).connect(destination);
                voices = new VoicePlayback((element) => audio.createMediaElementSource(element).connect(destination));
                voices.setItems(voiceItems);
                destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
            }

            recorder = new MediaRecorder(stream, { mimeType: EditorExport.mimeType(stream, this.format) });
            recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

            const freezes = EditorUI.mergeFreezes([...this.editor.board.effectiveFreezes(), ...this.editor.voices.freezes()]);
            const startOf = (voice) => voice.time + freezes.filter(f => f.time < voice.time - 0.001).reduce((sum, f) => sum + f.duration, 0);
            const total = player.duration + freezes.reduce((sum, f) => sum + f.duration, 0);
            runner = new FreezeRunner(player, () => freezes);
            const startedAt = performance.now();

            // Draw every frame until the end (or cancel)
            await new Promise(resolve => {
                this.finish = resolve;
                const draw = () => {
                    if (this.cancelled) return resolve();
                    ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
                    this.editor.board.drawAll(ctx, rect, player.time, true);
                    if (voices) voices.sync(startOf, runner.shownTime(freezes), runner.active, 1);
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
        } finally {
            if (runner) runner.stop();
            if (voices) voices.destroy();
            if (stream) stream.getTracks().forEach(track => track.stop());
            if (audio) audio.close();
            player.destroy();
        }
        if (this.cancelled) return null;

        const blob = new Blob(chunks, { type: recorder.mimeType });
        // Add the length to the file, so players can show it and seek
        try {
            return await (this.format === 'mp4' ? Mp4Frag : WebmJoin).join([blob], blob.type);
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

    /** What this browser can record: 'mp4' (most apps can play it), 'webm'. */
    static formats() {
        const mp4 = VideoRecorder.codecs(true)[0][1].some(t => MediaRecorder.isTypeSupported(t));
        return mp4 ? ['mp4', 'webm'] : ['webm'];
    }

    static mimeType(stream, format = 'webm') {
        const hasAudio = stream.getAudioTracks().length > 0;
        const types = format === 'mp4' ? VideoRecorder.codecs(hasAudio)[0][1] : hasAudio
            ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
            : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
        return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
    }
}
