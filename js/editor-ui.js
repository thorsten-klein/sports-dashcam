/**
 * EditorUI - the Editor tab. Look at a video closely: play, pause,
 * step frame by frame, change the speed, jump on the timeline.
 * Set freeze moments, draw on them, and export the result.
 *
 * Works for normal videos (WebM, MP4: <video>) and MJPEG frame
 * sequences (<img>). Both use the same small player interface:
 * play(), pause(), seek(t), step(dir), setSpeed(s), time, duration, playing.
 */
class EditorUI {
    static ITEM_KEY = 'sportsDashcam_editorItem';

    constructor(app) {
        this.app = app;
        this.player = null;
        this.runner = null;
        this.item = null;
        this.exporter = null;
    }

    init() {
        this.empty = document.getElementById('editorEmpty');
        this.emptyText = document.getElementById('editorEmptyText');
        this.main = document.getElementById('editorMain');
        this.title = document.getElementById('editorTitle');
        this.video = document.getElementById('editorVideo');
        this.image = document.getElementById('editorImage');
        this.seekBar = document.getElementById('editorSeek');
        this.markers = document.getElementById('editorMarkers');
        this.stageMarkers = document.getElementById('editorStageMarkers'); // the same, in the video fullscreen
        this.freezeList = document.getElementById('editorFreezeList');
        this.freezeBadge = document.getElementById('editorFreezeBadge');
        this.timeLabel = document.getElementById('editorTime');
        this.playBtn = document.getElementById('editorPlay');
        this.speed = document.getElementById('editorSpeed');
        this.drawing = new EditorDrawing(this);
        this.drawing.init();
        this.drawing.onChange = () => this.renderFreezes();
        this.fieldDialog = new EditorFieldDialog(this.app);
        this.fieldDialog.init();
        document.getElementById('editorSettingsBtn').addEventListener('click', () => this.openField());
        // MJPEG: the picture size is known once the frame image has loaded
        this.image.addEventListener('load', () => this.drawing.render());

        this.playBtn.addEventListener('click', () => this.togglePlay());
        document.getElementById('editorBack').addEventListener('click', () => this.step(-1));
        document.getElementById('editorForward').addEventListener('click', () => this.step(1));
        document.getElementById('editorExport').addEventListener('click', () => this.exportVideo());
        document.getElementById('editorExportFrame').addEventListener('click', () => this.exportFrame());
        document.getElementById('editorExportCancel').addEventListener('click', () => this.exporter.cancel());
        this.speed.addEventListener('change', () => this.player.setSpeed(Number(this.speed.value)));
        this.seekBar.addEventListener('input', () => this.seek(Number(this.seekBar.value), true));
        this.fullscreenBtn = document.getElementById('editorFullscreen');
        this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
        this.stage = document.getElementById('editorStage');
        this.stageFullscreenBtn = document.getElementById('editorStageFullscreen');
        this.stageFullscreenBtn.addEventListener('click', () => this.toggleFullscreen(this.stage));
        // Player controls of the video fullscreen
        this.stageBar = {
            play: document.getElementById('editorStagePlay'),
            time: document.getElementById('editorStageTime'),
            seek: document.getElementById('editorStageSeek')
        };
        this.stageBar.play.addEventListener('click', () => this.togglePlay());
        this.stageBar.seek.addEventListener('input', () => this.seek(Number(this.stageBar.seek.value), true));
        document.getElementById('editorStageExit').addEventListener('click', () => document.exitFullscreen().catch(() => {}));
        // Moving or tapping shows the controls; while playing they hide after a while
        ['pointermove', 'pointerdown'].forEach(name => this.stage.addEventListener(name, () => this.wakeStageBar()));
        document.addEventListener('fullscreenchange', () => this.updateFullscreenButton());
        // The size is known only now: shape the stage, turn the screen like the video
        const loaded = () => {
            this.fitStage();
            if (this.orientationLocked) this.lockScreen();
        };
        this.video.addEventListener('loadedmetadata', loaded);
        this.image.addEventListener('load', loaded);

        // Ctrl+Z / Ctrl+Y (also Cmd on Mac, and Ctrl+Shift+Z) while the Editor is open
        document.addEventListener('keydown', (e) => this.onKey(e));

        // Reopen the video that was open before the reload
        const saved = this.loadItem();
        if (saved) this.open(saved, { show: false });
    }

    loadItem() {
        try {
            return JSON.parse(localStorage.getItem(EditorUI.ITEM_KEY));
        } catch (error) {
            return null;
        }
    }

    saveItem(item) {
        try {
            if (item) localStorage.setItem(EditorUI.ITEM_KEY, JSON.stringify(item));
            else localStorage.removeItem(EditorUI.ITEM_KEY);
        } catch (error) {
            // Only a convenience
        }
    }

    /** Open a tag or full video (the same object the video player gets). */
    async open(item, { show = true } = {}) {
        this.close();
        const clip = await this.app.cacheManager.getClip(item.clipId);
        if (show) this.app.switchTab('editor');
        if (!clip) {
            this.saveItem(null);
            this.showEmpty('The video was not found. It may have been deleted.');
            return;
        }

        this.item = {
            clipId: item.clipId,
            filename: item.filename,
            cameraName: item.cameraName,
            timestamp: item.timestamp
        };
        this.saveItem(this.item);
        this.title.textContent = item.filename;
        this.empty.classList.add('hidden');
        this.main.classList.remove('hidden');
        this.speed.value = '1';

        this.player = EditorUI.createPlayer(clip, this.video, this.image, () => this.updateControls());
        this.runner = new FreezeRunner(this.player, () => this.drawing.effectiveFreezes(), (freeze, holding) => {
            this.freezeBadge.classList.toggle('hidden', !holding);
            this.updateControls();
        });
        this.video.classList.toggle('hidden', this.player instanceof MjpegEditorPlayer);
        this.image.classList.toggle('hidden', !(this.player instanceof MjpegEditorPlayer));
        this.drawing.load(item.clipId);
        this.updateControls();
    }

    /** A player for this clip: MJPEG frames or a normal video. */
    static createPlayer(clip, video, image, onUpdate) {
        return Array.isArray(clip.data)
            ? new MjpegEditorPlayer(image, clip.data, clip.metadata.duration, onUpdate)
            : new VideoEditorPlayer(video, clip.data, onUpdate);
    }

    close() {
        if (this.runner) this.runner.stop();
        if (this.player) this.player.destroy();
        this.player = null;
        this.runner = null;
        this.item = null;
        this.freezeBadge.classList.add('hidden');
    }

    /** Place the field of the open video on its still. */
    async openField() {
        const media = this.media();
        if (!media) return;
        this.pause();
        const calibration = await this.fieldDialog.edit({
            calibration: this.drawing.calibration,
            draw: (canvas) => EditorFieldDialog.drawStill(media, canvas),
            title: `Field: ${this.item.filename}`
        });
        if (calibration === undefined) return;
        this.drawing.setCalibration(calibration);
        this.app.showToast(calibration ? 'Field saved' : 'No field');
    }

    /** The element that shows the picture, or null. */
    media() {
        if (!this.player) return null;
        return this.player instanceof MjpegEditorPlayer ? this.image : this.video;
    }

    showEmpty(text) {
        this.drawing.load(null);
        this.emptyText.textContent = text;
        this.empty.classList.remove('hidden');
        this.main.classList.add('hidden');
    }

    /**
     * Keys while the Editor is open (not while typing in a field):
     * Ctrl+Z undo, Ctrl+Y / Ctrl+Shift+Z redo, tool keys (see EditorDrawing),
     * F: freeze here.
     */
    onKey(e) {
        if (!this.player || document.getElementById('editorTabContent').classList.contains('hidden')) return;
        if (document.querySelector('.dialog-overlay.active')) return;
        // Typing in a field: the keys belong to the field (not for sliders like the timeline)
        const typing = 'textarea, select, input:not([type="range"]):not([type="checkbox"]):not([type="button"])';
        if (e.target.matches && e.target.matches(typing)) return;
        const key = e.key.toLowerCase();

        if (e.ctrlKey || e.metaKey) {
            if (key === 'z' && !e.shiftKey) {
                e.preventDefault();
                this.drawing.undo();
            } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
                e.preventDefault();
                this.drawing.redo();
            }
            return;
        }
        if (e.altKey) return;
        // Only the video in fullscreen: Space plays or pauses, other keys do nothing
        if (this.drawing.viewOnly) {
            if (key === ' ') {
                e.preventDefault();
                this.togglePlay();
            }
            return;
        }
        if (key === 'f') {
            e.preventDefault();
            this.drawing.addFreeze(this.player.time);
            return;
        }
        if (this.drawing.handleKey(e)) {
            e.preventDefault();
            // Space must not also "click" the button that has the focus
            if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
        }
    }

    /**
     * Open a video in the Editor, in fullscreen, from a list (`tab`, e.g.
     * 'tags'). When the Editor's fullscreen ends, the app goes back there.
     */
    async openFrom(item, tab) {
        await this.open(item);
        this.returnTab = tab;
        await this.toggleFullscreen();
        // No fullscreen (not allowed): nothing to go back from
        if (document.fullscreenElement !== this.main) this.returnTab = null;
    }

    /**
     * Fullscreen (it does not start playing). Again (or Escape): back.
     * `element`: the Editor (tools, picture, controls; the default) or only the
     * picture with the drawings (this.stage): then a tap plays or pauses.
     */
    async toggleFullscreen(element = this.main) {
        if (document.fullscreenElement === element) {
            await document.exitFullscreen().catch(() => {});
            return;
        }
        try {
            await element.requestFullscreen({ navigationUI: 'hide' });
        } catch (error) {
            console.warn('Fullscreen failed:', error);
        }
    }

    /** Show the controls of the video fullscreen; while playing, hide them after 2.5 s. */
    wakeStageBar() {
        this.stage.classList.remove('idle');
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => {
            if (this.drawing.viewOnly && this.runner && this.runner.active) this.stage.classList.add('idle');
        }, 2500);
    }

    updateFullscreenButton() {
        const on = document.fullscreenElement === this.main;
        // Opened from a list (openFrom) and the Editor's fullscreen ended: back to the list
        if (this.returnTab && !this.main.contains(document.fullscreenElement)) {
            const tab = this.returnTab;
            this.returnTab = null;
            this.app.switchTab(tab);
        }
        // In fullscreen: an X closes it
        this.fullscreenBtn.querySelector('.material-icons').textContent = on ? 'close' : 'open_in_full';
        this.fullscreenBtn.title = on ? 'Close fullscreen' : 'Play in fullscreen';
        // Only the video: watching, no drawing
        const video = document.fullscreenElement === this.stage;
        this.drawing.viewOnly = video;
        if (video) this.wakeStageBar();
        this.stageFullscreenBtn.querySelector('.material-icons').textContent = video ? 'fullscreen_exit' : 'fullscreen';
        this.stageFullscreenBtn.title = video ? 'Exit fullscreen' : 'Play only the video in fullscreen';
        this.turnScreen(on || video);
        this.drawing.render(); // new picture size
    }

    /** In fullscreen the screen turns like the video, so it is shown as big as it can be. */
    turnScreen(full) {
        if (full === Boolean(this.orientationLocked)) return;
        this.orientationLocked = full;
        if (!full) {
            Utils.unlockOrientation();
            return;
        }
        this.lockScreen();
    }

    /** The stage gets the shape of the video: no black bars around it. */
    fitStage() {
        const media = this.media();
        const width = media && (media.videoWidth || media.naturalWidth);
        const height = media && (media.videoHeight || media.naturalHeight);
        if (width && height) this.stage.style.setProperty('--ratio', `${width} / ${height}`);
    }

    /** Lock to the video's shape. Not loaded yet: landscape, and again once its size is known. */
    lockScreen() {
        const media = this.media();
        if (!media) {
            Utils.lockOrientation(0, 0);
            return;
        }
        Utils.lockOrientation(media.videoWidth || media.naturalWidth, media.videoHeight || media.naturalHeight);
    }

    /** A video was renamed: show the new name if it is the open one. */
    renamed(clipId, filename) {
        if (!this.item || this.item.clipId !== clipId) return;
        this.item.filename = filename;
        this.title.textContent = filename;
        this.saveItem(this.item);
    }

    togglePlay() {
        if (this.runner.active) this.runner.stop();
        else this.runner.play();
    }

    /** Stop playing (e.g. when the user leaves the Editor tab or starts to draw). */
    pause() {
        if (this.runner) this.runner.stop();
    }

    step(direction) {
        this.runner.stop();
        this.player.step(direction);
    }

    /**
     * Jump to `time`. `playOn`: if it was playing, it plays on from there
     * (progress bar). `holdHere`: a freeze right there is shown first (its marker).
     */
    seek(time, playOn = false, holdHere = false) {
        const playing = this.runner.active;
        this.runner.stop();
        this.player.seek(time);
        if (playOn && playing) this.runner.play({ holdHere });
    }

    updateControls() {
        if (!this.player) return; // e.g. a late event from a closed video
        const { time, duration } = this.player;
        const active = this.runner ? this.runner.active : false;
        this.seekBar.max = duration || 0;
        this.seekBar.value = time;
        const frame = this.player.frameText ? ` · ${this.player.frameText}` : '';
        this.timeLabel.textContent = `${EditorUI.clock(time)} / ${EditorUI.clock(duration)}${frame}`;
        this.playBtn.querySelector('.material-icons').textContent = active ? 'pause' : 'play_arrow';
        this.playBtn.title = active ? 'Pause' : 'Play';
        // The same on the controls of the video fullscreen
        this.stageBar.seek.max = duration || 0;
        this.stageBar.seek.value = time;
        this.stageBar.time.textContent = `${EditorUI.clock(time)} / ${EditorUI.clock(duration)}`;
        this.stageBar.play.querySelector('.material-icons').textContent = active ? 'pause' : 'play_arrow';
        this.stageBar.play.title = active ? 'Pause' : 'Play';
        if (!active) this.stage.classList.remove('idle'); // paused: controls stay
        this.renderMarkers();
        this.drawing.render();
    }

    // ── Freeze moments ──────────────────────────────────────────────────────

    /** Marks on the timeline for each freeze moment (also on the one of the video fullscreen). */
    renderMarkers() {
        const duration = this.player ? this.player.duration : 0;
        for (const markers of [this.markers, this.stageMarkers]) {
            markers.innerHTML = '';
            if (!duration) continue;
            this.drawing.freezes.forEach(freeze => {
                const mark = document.createElement('button');
                mark.className = 'editor-marker';
                mark.style.left = `${(freeze.time / duration) * 100}%`;
                mark.title = `Freeze at ${EditorUI.clock(freeze.time)} for ${this.drawing.freezeDuration(freeze)}s`;
                mark.addEventListener('click', () => this.seek(freeze.time, true, true));
                markers.appendChild(mark);
            });
        }
    }

    /** List of freeze moments: jump there, change the time, remove. */
    renderFreezes() {
        this.freezeList.innerHTML = '';
        this.drawing.freezes.forEach(freeze => {
            const drawings = this.drawing.visible(freeze.time).length;
            const row = document.createElement('div');
            row.className = 'editor-freeze';
            row.innerHTML = `
                <button class="editor-freeze-time" title="Go to this moment">${EditorUI.clock(freeze.time)}</button>
                <span class="editor-freeze-drawings">${drawings} drawing${drawings !== 1 ? 's' : ''}</span>
                <span class="editor-freeze-duration">
                    Freeze Duration:
                    <button class="editor-freeze-step" data-step="-0.5" title="0.5 s shorter">−</button>
                    <span class="editor-freeze-value">${freeze.duration === null || freeze.duration === undefined ? 'Default' : `${freeze.duration.toFixed(1)}s`}</span>
                    <button class="editor-freeze-step" data-step="0.5" title="0.5 s longer">+</button>
                </span>
                <button class="icon-button editor-freeze-remove" title="Remove this freeze moment and its drawings">
                    <span class="material-icons">delete</span>
                </button>`;
            row.querySelector('.editor-freeze-time').addEventListener('click', () => this.seek(freeze.time));
            row.querySelectorAll('.editor-freeze-step').forEach(button => {
                button.addEventListener('click', () => {
                    // Start from the time it uses now (also "Default"), 0.5 s steps, 0.5 to 60 s
                    const value = this.drawing.freezeDuration(freeze) + Number(button.dataset.step);
                    this.drawing.setFreezeDuration(freeze, Math.min(60, Math.max(0.5, value)));
                });
            });
            row.querySelector('.editor-freeze-remove').addEventListener('click', () => this.drawing.removeFreeze(freeze));
            this.freezeList.appendChild(row);
        });
        this.renderMarkers();
    }

    // ── Export ──────────────────────────────────────────────────────────────

    /** Save the current frame with its drawings as a PNG, in full size. */
    async exportFrame() {
        this.pause();
        const media = this.media();
        const canvas = document.createElement('canvas');
        canvas.width = media.videoWidth || media.naturalWidth;
        canvas.height = media.videoHeight || media.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
        const time = this.player.time;
        this.drawing.drawAll(ctx, { x: 0, y: 0, w: canvas.width, h: canvas.height }, time);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${this.item.filename}-frame-${time.toFixed(2)}s.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        this.app.showToast(`Saved ${a.download}`);
        return a.download;
    }

    /** Record the video with freeze moments and drawings, then download it. */
    async exportVideo() {
        this.pause();
        const overlay = document.getElementById('editorExportOverlay');
        const progress = document.getElementById('editorExportProgress');
        overlay.classList.remove('hidden');
        this.exporter = new EditorExport(this, (part) => {
            progress.textContent = `${Math.round(part * 100)}%`;
        });
        try {
            const blob = await this.exporter.run();
            if (blob) {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `${this.item.filename}-analysis.webm`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 60000);
                this.app.showToast(`Exported ${a.download}`);
            }
        } catch (error) {
            console.error('Export failed:', error);
            this.app.showToast(`Export failed: ${error.message}`);
        } finally {
            overlay.classList.add('hidden');
            this.exporter = null;
        }
    }

    /** 75.5 -> "1:15.50" */
    static clock(seconds) {
        const s = Math.max(0, seconds || 0);
        const minutes = Math.floor(s / 60);
        return `${minutes}:${(s - minutes * 60).toFixed(2).padStart(5, '0')}`;
    }
}

/**
 * FreezeRunner - plays a player and stops at each freeze moment for its
 * duration, then goes on. Used by the Editor and by the export.
 */
class FreezeRunner {
    constructor(player, getFreezes, onFreeze = () => {}) {
        this.player = player;
        this.getFreezes = getFreezes;
        this.onFreeze = onFreeze;
        this.lastTime = player.time;
        this.holding = null;
        this.frame = null;
    }

    /** Playing, or standing still at a freeze moment. */
    get active() {
        return this.player.playing || this.holding !== null;
    }

    /** Play from here. `holdHere`: also stop at a freeze moment right here. */
    play({ holdHere = false } = {}) {
        this.cancelHold();
        this.lastTime = holdHere ? this.player.time - 1 : this.player.time;
        this.player.play();
        this.watch();
    }

    stop() {
        this.cancelHold();
        cancelAnimationFrame(this.frame);
        this.player.pause();
    }

    watch() {
        cancelAnimationFrame(this.frame);
        const tick = () => {
            if (!this.player.playing) return; // paused or at the end
            const time = this.player.time;
            const freeze = this.getFreezes().find(f => this.lastTime < f.time && f.time <= time + 0.001);
            this.lastTime = Math.max(this.lastTime, time);
            if (freeze) this.hold(freeze);
            else this.frame = requestAnimationFrame(tick);
        };
        this.frame = requestAnimationFrame(tick);
    }

    hold(freeze) {
        this.player.pause();
        this.player.seek(freeze.time);
        this.lastTime = freeze.time;
        this.holding = setTimeout(() => {
            this.holding = null;
            this.onFreeze(freeze, false);
            this.player.play();
            this.watch();
        }, freeze.duration * 1000);
        this.onFreeze(freeze, true);
    }

    cancelHold() {
        if (this.holding === null) return;
        clearTimeout(this.holding);
        this.holding = null;
        this.onFreeze(null, false);
    }
}

/** Player for normal videos. */
class VideoEditorPlayer {
    static FRAME = 1 / 30; // one step; the real frame rate is not known

    constructor(video, blob, onUpdate) {
        this.video = video;
        this.url = URL.createObjectURL(blob);
        this.knownDuration = 0;
        this.onUpdate = onUpdate;
        this.handlers = ['timeupdate', 'play', 'pause', 'seeked', 'loadedmetadata'].map(name => {
            const fn = () => onUpdate();
            video.addEventListener(name, fn);
            return [name, fn];
        });
        // Some WebM files report no length: find it
        video.addEventListener('loadedmetadata', this.onMeta = async () => {
            if (!Number.isFinite(video.duration)) {
                this.knownDuration = await Utils.videoDuration(blob);
                onUpdate();
            }
        });
        video.playbackRate = 1;
        video.src = this.url;
    }

    get time() { return this.video.currentTime || 0; }
    get duration() { return Number.isFinite(this.video.duration) ? this.video.duration : this.knownDuration; }
    get playing() { return !this.video.paused; }
    get atEnd() { return this.video.ended || (this.duration > 0 && this.time >= this.duration - 0.05); }

    play() { this.video.play(); }
    pause() { this.video.pause(); }
    seek(t) { this.video.currentTime = t; }
    setSpeed(speed) { this.video.playbackRate = speed; }

    step(direction) {
        this.pause();
        this.seek(Math.max(0, this.time + direction * VideoEditorPlayer.FRAME));
    }

    destroy() {
        this.pause();
        this.handlers.forEach(([name, fn]) => this.video.removeEventListener(name, fn));
        this.video.removeEventListener('loadedmetadata', this.onMeta);
        this.video.removeAttribute('src');
        this.video.load();
        URL.revokeObjectURL(this.url);
    }
}

/** Player for MJPEG videos: shows one image per frame. */
class MjpegEditorPlayer {
    constructor(image, frames, duration, onUpdate) {
        this.image = image;
        this.frames = frames;
        this.fps = frames.length / (duration || frames.length / 15);
        this.speed = 1;
        this.index = 0;
        this.timer = null;
        this.url = null;
        this.onUpdate = onUpdate;
        this.show(0);
    }

    get time() { return this.index / this.fps; }
    get duration() { return this.frames.length / this.fps; }
    get playing() { return this.timer !== null; }
    get frameText() { return `Frame ${this.index + 1}/${this.frames.length}`; }
    get atEnd() { return this.index >= this.frames.length - 1; }

    show(index) {
        this.index = Math.max(0, Math.min(index, this.frames.length - 1));
        if (this.url) URL.revokeObjectURL(this.url);
        this.url = URL.createObjectURL(this.frames[this.index]);
        this.image.src = this.url;
        this.onUpdate();
    }

    play() {
        if (this.index >= this.frames.length - 1) this.index = 0; // at the end: start again
        clearInterval(this.timer);
        this.timer = setInterval(() => {
            if (this.index >= this.frames.length - 1) {
                this.pause();
                return;
            }
            this.show(this.index + 1);
        }, 1000 / (this.fps * this.speed));
        this.onUpdate();
    }

    pause() {
        clearInterval(this.timer);
        this.timer = null;
        this.onUpdate();
    }

    seek(t) { this.show(Math.round(t * this.fps)); }

    step(direction) {
        this.pause();
        this.show(this.index + direction);
    }

    setSpeed(speed) {
        this.speed = speed;
        if (this.playing) this.play(); // new timer with the new speed
    }

    destroy() {
        clearInterval(this.timer);
        this.timer = null;
        if (this.url) URL.revokeObjectURL(this.url);
        this.image.removeAttribute('src');
    }
}
