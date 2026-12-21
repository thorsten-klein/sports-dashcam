/**
 * VoiceOverlays - spoken comments on a video, recorded in the Studio.
 *
 * A voice overlay starts at a moment of the video. Freeze on: the video
 * stands still while it plays, like at a drawing. Freeze off: the video
 * plays on under it.
 * The sound is stored in IndexedDB (store "voices"), one record per overlay:
 * { id, clipId, time, duration, freeze, blob }. Times are in seconds.
 */
class VoiceOverlays {
    static MIN_SECONDS = 0.3; // shorter: a slip, not kept
    static TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

    constructor(editor) {
        this.editor = editor;
        this.items = [];
        this.clipId = null;
        this.recording = null;
        this.starting = false;
        this.loads = 0;
        this.playback = new VoicePlayback();
    }

    get cache() {
        return this.editor.app.cacheManager;
    }

    /** Show the voices of this video (null: no video). A recording is dropped. */
    async load(clipId) {
        const load = ++this.loads;
        if (this.recording) await this.stopRecording(false);
        this.clipId = clipId;
        this.setItems([]);
        const items = clipId ? await this.cache.getVoices(clipId) : [];
        if (load !== this.loads) return; // another video opened meanwhile
        this.setItems(items);
        this.changed();
    }

    setItems(items) {
        this.items = items.sort((a, b) => a.time - b.time);
        this.playback.setItems(this.items.filter(v => !v.off));
    }

    changed() {
        this.editor.updateControls();
    }

    /** Where the video stands still for a voice: [{ time, duration }]. */
    freezes() {
        return this.items.filter(v => !v.off && v.freeze).map(v => ({ time: v.time, duration: v.duration }));
    }

    /** Changes when the bar of the voices must be drawn again. */
    key() {
        return JSON.stringify([this.items.map(v => [v.id, v.time, v.duration, v.freeze, Boolean(v.off)]), Boolean(this.recording)]);
    }

    async setFreeze(voice, on) {
        voice.freeze = on;
        await this.cache.putVoice(voice);
        this.changed();
    }

    async setOff(voice, off) {
        if (off) voice.off = true;
        else delete voice.off;
        await this.cache.putVoice(voice);
        this.setItems(this.items);
        this.changed();
    }

    async setTime(voice, time) {
        voice.time = Math.max(0, Math.round(time * 100) / 100);
        await this.cache.putVoice(voice);
        this.setItems(this.items);
        this.changed();
    }

    async remove(voice) {
        await this.cache.deleteVoice(voice.id);
        this.setItems(this.items.filter(v => v !== voice));
        this.changed();
    }

    /**
     * Play the voices that sound at shown time `shown` (with the freezes),
     * from the right place. Called on each screen frame while playing.
     */
    sync(shown, active) {
        const editor = this.editor;
        // While recording: silent, or the microphone would take them in
        this.playback.sync(v => editor.shownStart(v), shown, active && !this.recording, editor.player?.speed || 1);
    }

    stop() {
        this.playback.pauseAll();
    }

    // ── Recording ────────────────────────────────────────────────────────────

    toggleRecording() {
        return this.recording ? this.stopRecording() : this.startRecording();
    }

    /**
     * Record from the microphone, at the current moment of the video.
     * Paused: the video stands still for it (freeze on). Playing: it plays on.
     */
    async startRecording() {
        if (!this.clipId || this.recording || this.starting) return;
        const editor = this.editor;
        const playing = Boolean(editor.runner?.active);
        const time = editor.player.time;
        this.starting = true;
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch (error) {
            editor.app.showToast(`No microphone: ${error.message}`, 4000);
            return;
        } finally {
            this.starting = false;
        }
        const mimeType = VoiceOverlays.TYPES.find(t => MediaRecorder.isTypeSupported(t));
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        const stopped = VideoRecorder.lastData(recorder); // its last data may come after 'stop' (busy Firefox)
        recorder.start();
        this.recording = { recorder, stream, chunks, stopped, time, freeze: !playing, clipId: this.clipId, startedAt: performance.now() };
        this.playback.pauseAll();
        this.changed();
    }

    /** Seconds recorded so far, or 0. */
    recorded() {
        return this.recording ? (performance.now() - this.recording.startedAt) / 1000 : 0;
    }

    /** Stop recording. `keep`: store it as a new voice (returned). */
    async stopRecording(keep = true) {
        const rec = this.recording;
        if (!rec) return null;
        const seconds = this.recorded();
        this.recording = null;
        rec.recorder.stop();
        await rec.stopped;
        rec.stream.getTracks().forEach(track => track.stop());
        if (!keep || seconds < VoiceOverlays.MIN_SECONDS || rec.clipId !== this.clipId) {
            this.changed();
            return null;
        }
        const voice = {
            id: `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            clipId: rec.clipId,
            time: rec.time,
            duration: Math.round(seconds * 100) / 100,
            freeze: rec.freeze,
            blob: await VoiceOverlays.seekable(new Blob(rec.chunks, { type: rec.recorder.mimeType || 'audio/webm' }))
        };
        await this.cache.putVoice(voice);
        this.setItems([...this.items, voice]);
        this.changed();
        return voice;
    }

    /** A recorded WebM has no length: add it, so it can start in the middle. */
    static async seekable(blob) {
        if (!blob.type.includes('webm')) return blob;
        try {
            return await WebmJoin.join([blob], blob.type);
        } catch (error) {
            return blob;
        }
    }
}

/**
 * VoicePlayback - plays voices in step with a timeline. Each voice is
 * placed by `startOf(voice)` (shown seconds) and lasts `duration`.
 * `connect(audio)`: send the sound elsewhere (e.g. into an export), not
 * to the speakers.
 */
class VoicePlayback {
    static DRIFT = 0.4; // s: further off than this, the voice jumps to its place

    constructor(connect = null) {
        this.connect = connect;
        this.items = [];
        this.audios = new Map(); // id -> { audio, url }
    }

    setItems(items) {
        const ids = new Set(items.map(v => v.id));
        for (const [id, entry] of this.audios) {
            if (!ids.has(id)) this.drop(id, entry);
        }
        this.items = items;
    }

    audioOf(voice) {
        let entry = this.audios.get(voice.id);
        if (!entry) {
            const url = URL.createObjectURL(voice.blob);
            const audio = new Audio(url);
            audio.preload = 'auto';
            if (this.connect) this.connect(audio);
            entry = { audio, url };
            this.audios.set(voice.id, entry);
        }
        return entry.audio;
    }

    sync(startOf, shown, active, speed = 1) {
        for (const voice of this.items) {
            const into = shown - startOf(voice);
            const entry = this.audios.get(voice.id);
            const length = entry && Number.isFinite(entry.audio.duration) ? Math.min(voice.duration, entry.audio.duration) : voice.duration;
            if (!active || into < 0 || into >= length - 0.05) {
                if (entry && !entry.audio.paused) entry.audio.pause();
                continue;
            }
            const audio = this.audioOf(voice);
            if (audio.playbackRate !== speed) audio.playbackRate = speed;
            if (audio.paused) {
                audio.currentTime = into;
                audio.play().catch(() => {});
            } else if (Math.abs(audio.currentTime - into) > VoicePlayback.DRIFT) {
                audio.currentTime = into;
            }
        }
    }

    pauseAll() {
        this.audios.forEach(({ audio }) => audio.pause());
    }

    drop(id, { audio, url }) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(url);
        this.audios.delete(id);
    }

    destroy() {
        this.audios.forEach((entry, id) => this.drop(id, entry));
        this.items = [];
    }
}
