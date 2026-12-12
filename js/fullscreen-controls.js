/**
 * FullscreenControls - our own control bar for a video in fullscreen
 * (the browser's own bar cannot get more buttons, nor stay):
 *
 *   [pin] [play] [time] [progress] [repeat] [leave]
 *
 * Pin: the bar stays. Else it hides after a while; a tap shows it again.
 * Repeat: at the end the video plays again from the start.
 * Both are kept for the next time. ✕ top right: close the player.
 * Top left: open the video in the Editor (`onEditor(full)`, full: in fullscreen).
 *
 * On the picture, like on YouTube: tap: play / pause. Double tap left /
 * right: back / forward 5 s, triple tap: 15 s. Swipe: move through the
 * video (the width of the screen is the whole video).
 */
class FullscreenControls {
    static PIN_KEY = 'sportsDashcam_playerPinned';
    static REPEAT_KEY = 'sportsDashcam_playerRepeat';
    static HIDE_AFTER = 3000;
    static TAP_WINDOW = 300; // ms to wait for one more tap
    static SWIPE = 15;       // px: a move this far is a swipe, not a tap

    constructor(wrapper, video, onLeave, onEditor) {
        this.wrapper = wrapper;
        this.video = video;
        this.bar = document.createElement('div');
        this.bar.className = 'fsc-bar';
        this.bar.innerHTML = `
            <button class="fsc-pin" title="Pin: the controls stay"><span class="material-icons">push_pin</span></button>
            <button class="fsc-play" title="Play"><span class="material-icons">play_arrow</span></button>
            <span class="fsc-time">0:00 / 0:00</span>
            <input class="fsc-progress" type="range" min="0" max="1" step="0.01" value="0" aria-label="Position">
            <button class="fsc-repeat" title="Repeat: play again at the end"><span class="material-icons">repeat</span></button>
            <button class="fsc-leave" title="Leave fullscreen"><span class="material-icons">fullscreen_exit</span></button>`;
        this.closeBtn = document.createElement('button');
        this.closeBtn.className = 'fsc-close';
        this.closeBtn.title = 'Close';
        this.closeBtn.innerHTML = '<span class="material-icons">close</span>';
        this.closeBtn.addEventListener('click', onLeave);
        this.editorBtns = document.createElement('div');
        this.editorBtns.className = 'fsc-editors';
        this.editorBtns.innerHTML = `
            <button class="fsc-editor" title="Open in the Editor"><span class="material-icons">video_settings</span><span>Open in Editor</span></button>
            <button class="fsc-editor-full" title="Open in the Editor, in fullscreen"><span class="material-icons">open_in_full</span><span>Fullscreen Editor</span></button>`;
        this.editorBtns.querySelector('.fsc-editor').addEventListener('click', () => onEditor(false));
        this.editorBtns.querySelector('.fsc-editor-full').addEventListener('click', () => onEditor(true));
        this.flashEl = document.createElement('div');
        this.flashEl.className = 'fsc-flash hidden';
        wrapper.append(this.bar, this.closeBtn, this.editorBtns, this.flashEl);
        const $ = (cls) => this.bar.querySelector(cls);
        this.pinBtn = $('.fsc-pin');
        this.playBtn = $('.fsc-play');
        this.timeEl = $('.fsc-time');
        this.progress = $('.fsc-progress');
        this.repeatBtn = $('.fsc-repeat');

        this.pinBtn.addEventListener('click', () => this.setPinned(!this.pinned));
        this.repeatBtn.addEventListener('click', () => this.setRepeat(!this.repeat));
        this.playBtn.addEventListener('click', () => (video.paused ? video.play().catch(() => {}) : video.pause()));
        this.progress.addEventListener('input', () => { video.currentTime = Number(this.progress.value); });
        $('.fsc-leave').addEventListener('click', onLeave);
        this.taps = 0;
        this.onDown = (e) => this.down(e);
        this.onMove = (e) => this.move(e);
        this.onUp = (e) => this.up(e);
        wrapper.addEventListener('pointerdown', this.onDown);
        wrapper.addEventListener('pointermove', this.onMove);
        wrapper.addEventListener('pointerup', this.onUp);
        this.onUpdate = () => this.render();
        for (const event of ['timeupdate', 'play', 'pause', 'durationchange', 'loadedmetadata']) video.addEventListener(event, this.onUpdate);
        // Played or paused: show the bar for a while
        this.onPlay = () => this.show();
        video.addEventListener('pause', this.onPlay);
        video.addEventListener('play', this.onPlay);

        this.setPinned(FullscreenControls.stored(FullscreenControls.PIN_KEY));
        this.setRepeat(FullscreenControls.stored(FullscreenControls.REPEAT_KEY));
        this.render();
    }

    static stored(key) {
        try {
            return localStorage.getItem(key) === '1';
        } catch (error) {
            return false;
        }
    }

    static store(key, on) {
        try {
            localStorage.setItem(key, on ? '1' : '');
        } catch (error) {
            // Only a convenience
        }
    }

    setPinned(on) {
        this.pinned = on;
        this.pinBtn.classList.toggle('active', on);
        this.pinBtn.title = on ? 'Pinned: tap to let the controls hide again' : 'Pin: the controls stay';
        FullscreenControls.store(FullscreenControls.PIN_KEY, on);
        this.show();
    }

    /** Repeat: the video plays again from the start (the browser's loop). */
    setRepeat(on) {
        this.repeat = on;
        this.video.loop = on;
        this.repeatBtn.classList.toggle('active', on);
        this.repeatBtn.title = on ? 'Repeat is on: tap to close at the end' : 'Repeat: play again at the end';
        FullscreenControls.store(FullscreenControls.REPEAT_KEY, on);
    }

    /** Show the bar; it hides again after a while, unless pinned (also while paused). */
    show() {
        this.wrapper.classList.remove('fsc-hidden');
        clearTimeout(this.hideTimer);
        if (!this.pinned) {
            this.hideTimer = setTimeout(() => this.wrapper.classList.add('fsc-hidden'), FullscreenControls.HIDE_AFTER);
        }
    }

    render() {
        const { video } = this;
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const format = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
        this.timeEl.textContent = `${format(video.currentTime)} / ${format(duration)}`;
        this.progress.max = duration || 1;
        this.progress.value = video.currentTime;
        const playing = !video.paused;
        this.playBtn.querySelector('.material-icons').textContent = playing ? 'pause' : 'play_arrow';
        this.playBtn.title = playing ? 'Pause' : 'Play';
    }

    // ── Gestures on the picture ─────────────────────────────────────────────

    /** On a button: not a gesture. */
    onControl(e) {
        return this.bar.contains(e.target) || this.closeBtn.contains(e.target) || this.editorBtns.contains(e.target);
    }

    down(e) {
        if (this.onControl(e)) {
            this.show(); // in use: do not hide now
            return;
        }
        this.start = { x: e.clientX, y: e.clientY, time: this.video.currentTime, swiping: false };
    }

    /** Swipe: move through the video, the screen width is all of it. */
    move(e) {
        const start = this.start;
        if (!start) return;
        const dx = e.clientX - start.x;
        if (!start.swiping && Math.abs(dx) < FullscreenControls.SWIPE) return;
        start.swiping = true;
        const duration = Number.isFinite(this.video.duration) ? this.video.duration : 0;
        const delta = (dx / this.wrapper.clientWidth) * duration;
        this.video.currentTime = Math.min(duration, Math.max(0, start.time + delta));
        this.flash(`${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)} s`);
        this.show();
    }

    /** Taps: count them; act when no more comes. */
    up(e) {
        const start = this.start;
        this.start = null;
        if (!start || start.swiping) return;
        this.taps++;
        const box = this.wrapper.getBoundingClientRect();
        const direction = e.clientX < box.left + box.width / 2 ? -1 : 1;
        clearTimeout(this.tapTimer);
        this.tapTimer = setTimeout(() => {
            const taps = this.taps;
            this.taps = 0;
            if (taps === 1) {
                this.playBtn.click();
                this.show();
            } else {
                this.seekBy(direction * (taps === 2 ? 5 : 15));
            }
        }, FullscreenControls.TAP_WINDOW);
    }

    seekBy(seconds) {
        const duration = Number.isFinite(this.video.duration) ? this.video.duration : 0;
        this.video.currentTime = Math.min(duration, Math.max(0, this.video.currentTime + seconds));
        this.flash(`${seconds > 0 ? '+' : '−'}${Math.abs(seconds)} s`);
        this.show();
    }

    flash(text) {
        this.flashEl.textContent = text;
        this.flashEl.classList.remove('hidden');
        clearTimeout(this.flashTimer);
        this.flashTimer = setTimeout(() => this.flashEl.classList.add('hidden'), 800);
    }

    destroy() {
        clearTimeout(this.hideTimer);
        clearTimeout(this.tapTimer);
        clearTimeout(this.flashTimer);
        this.wrapper.removeEventListener('pointerdown', this.onDown);
        this.wrapper.removeEventListener('pointermove', this.onMove);
        this.wrapper.removeEventListener('pointerup', this.onUp);
        this.closeBtn.remove();
        this.editorBtns.remove();
        this.video.loop = false;
        this.flashEl.remove();
        for (const event of ['timeupdate', 'play', 'pause', 'durationchange', 'loadedmetadata']) this.video.removeEventListener(event, this.onUpdate);
        this.video.removeEventListener('play', this.onPlay);
        this.video.removeEventListener('pause', this.onPlay);
        this.bar.remove();
        this.wrapper.classList.remove('fsc-hidden');
    }
}
