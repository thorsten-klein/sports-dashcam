/**
 * FullscreenControls - the controls of the player for tags and full videos,
 * the same for videos and MJPEG. The buttons are like in QuickEdit:
 *
 *   [progress, with marks for the tags of a full video]
 *   [pin] [time]   −5s −1s ◀| ▶ |▶ +1s +5s   [speed] [repeat] [leave]
 *
 * The bar is over the video. Pinned: it stays. Else it hides after a while;
 * a tap shows it again.
 * Repeat: at the end the video plays again from the start. Else it closes.
 * Both are kept for the next time.
 *
 * On the picture: tap: play / pause. More taps in the left or right quarter
 * jump back or forward: double 1 s, triple 5 s, four 15 s. Swipe: move through
 * the video (the width of the screen is the whole video).
 */
class FullscreenControls {
    static PIN_KEY = 'sportsDashcam_playerPinned';
    static REPEAT_KEY = 'sportsDashcam_playerRepeat';
    static HIDE_AFTER = 3000;
    static TAP_WINDOW = 300; // ms: the next tap this soon belongs to the last one
    static TAP_SIDE = 0.25;  // the part of the width at each side where more taps jump
    static TAP_JUMPS = { 2: 1, 3: 5, 4: 15 }; // taps: seconds
    static SWIPE = 15;       // px: a move this far is a swipe, not a tap
    static SPEEDS = [0.1, 0.25, 0.5, 1, 1.5, 2];

    /** `createPlayer(onUpdate)` gives a player of the Editor (video or MJPEG). */
    constructor(wrapper, createPlayer, onLeave) {
        this.wrapper = wrapper;
        this.onLeave = onLeave;
        this.bar = document.createElement('div');
        this.bar.className = 'fsc-bar';
        this.bar.innerHTML = `
            <div class="fsc-track">
                <div class="fsc-tag-moment hidden"><span class="fsc-tag-moment-label"></span></div>
                <div class="player-tag-markers hidden" id="playerTagMarkers"></div>
                <input class="fsc-progress" type="range" min="0" max="1" step="0.01" value="0" aria-label="Position">
            </div>
            <div class="fsc-left">
                <button class="fsc-pin" title="Pin: the controls stay"><span class="material-icons">push_pin</span></button>
                <span class="fsc-time"></span>
            </div>
            ${FullscreenControls.transport('fsc-play', [1, 5])}
            <div class="fsc-right">
                <select class="fsc-speed" title="Speed" aria-label="Speed">
                    ${FullscreenControls.SPEEDS.map(s => `<option value="${s}"${s === 1 ? ' selected' : ''}>${s}×</option>`).join('')}
                </select>
                <button class="fsc-repeat" title="Repeat: play again at the end"><span class="material-icons">repeat</span></button>
                <button class="fsc-leave" title="Leave fullscreen"><span class="material-icons">fullscreen_exit</span></button>
            </div>`;
        this.flashEl = document.createElement('div');
        this.flashEl.className = 'fsc-flash hidden';
        wrapper.append(this.bar, this.flashEl);
        const $ = (selector) => this.bar.querySelector(selector);
        this.markers = $('.player-tag-markers');
        this.tagMomentEl = $('.fsc-tag-moment');
        this.tagMoment = null;
        this.pinBtn = $('.fsc-pin');
        this.playBtn = $('.fsc-play');
        this.timeEl = $('.fsc-time');
        this.progress = $('.fsc-progress');
        this.repeatBtn = $('.fsc-repeat');

        this.pinBtn.addEventListener('click', () => this.setPinned(!this.pinned));
        this.repeatBtn.addEventListener('click', () => this.setRepeat(!this.repeat));
        this.playBtn.addEventListener('click', () => this.togglePlay());
        this.progress.addEventListener('input', () => this.moveTo(Number(this.progress.value)));
        this.progress.addEventListener('change', () => this.endScrub());
        this.bar.querySelectorAll('[data-jump]').forEach(button => {
            button.addEventListener('click', () => this.jump(Number(button.dataset.jump)));
        });
        this.bar.querySelectorAll('[data-frame]').forEach(button => {
            button.addEventListener('click', () => {
                this.wasPlaying = false; // near the end: it stops there, it does not close
                this.player.step(Number(button.dataset.frame));
            });
        });
        $('.fsc-speed').addEventListener('change', (e) => this.player.setSpeed(Number(e.target.value)));
        $('.fsc-leave').addEventListener('click', onLeave);

        this.taps = 0;
        this.end = new AbortController(); // ends the listeners on the wrapper
        const { signal } = this.end;
        wrapper.addEventListener('pointerdown', (e) => this.down(e), { signal });
        wrapper.addEventListener('pointermove', (e) => this.move(e), { signal });
        wrapper.addEventListener('pointerup', (e) => this.up(e), { signal });

        this.wasPlaying = false;
        this.lastDuration = 0;
        this.onDuration = null;
        this.setPinned(FullscreenControls.stored(FullscreenControls.PIN_KEY));
        this.setRepeat(FullscreenControls.stored(FullscreenControls.REPEAT_KEY));
        this.player = createPlayer(() => this.update());
        this.update();
    }

    /**
     * The buttons in the center, also for a live camera (TimeshiftPlayer).
     * `play`: class of the play button; `jumps`: seconds, the smallest first.
     */
    static transport(play, jumps) {
        const back = [...jumps].reverse().map(s => `<button data-jump="-${s}" title="${s} s back">−${s}s</button>`);
        const forward = jumps.map(s => `<button data-jump="${s}" title="${s} s forward">+${s}s</button>`);
        return `
            <div class="fsc-transport">
                ${back.join('')}
                <button data-frame="-1" title="One frame back"><span class="material-icons">skip_previous</span></button>
                <button class="${play}" title="Play"><span class="material-icons">play_arrow</span></button>
                <button data-frame="1" title="One frame forward"><span class="material-icons">skip_next</span></button>
                ${forward.join('')}
            </div>`;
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

    setRepeat(on) {
        this.repeat = on;
        this.repeatBtn.classList.toggle('active', on);
        this.repeatBtn.title = on ? 'Repeat is on: tap to close at the end' : 'Repeat: play again at the end';
        FullscreenControls.store(FullscreenControls.REPEAT_KEY, on);
    }

    /** Show the bar; it hides again after a while, unless pinned or dragging (also while paused). */
    show() {
        this.wrapper.classList.remove('fsc-hidden');
        clearTimeout(this.hideTimer);
        if (!this.pinned && !this.scrub) {
            this.hideTimer = setTimeout(() => this.wrapper.classList.add('fsc-hidden'), FullscreenControls.HIDE_AFTER);
        }
    }

    togglePlay() {
        if (this.player.playing) this.player.pause();
        else this.player.play();
    }

    /** The player moved, plays or stopped. */
    update() {
        const { player } = this;
        if (!player) return; // it is just being made
        const { time, duration, playing } = player;
        const shown = this.scrub ? this.scrub.time : time;
        this.timeEl.textContent = `${FullscreenControls.format(shown)} / ${FullscreenControls.format(duration)}`;
        this.progress.max = duration || 1;
        this.progress.value = shown;
        if (duration !== this.lastDuration) {
            this.lastDuration = duration;
            this.onDuration?.(duration);
        }
        this.renderTagMoment();
        if (playing === this.wasPlaying) return;

        // Played or paused: show the bar for a while
        this.wasPlaying = playing;
        this.playBtn.querySelector('.material-icons').textContent = playing ? 'pause' : 'play_arrow';
        this.playBtn.title = playing ? 'Pause' : 'Play';
        this.show();
        if (playing || !player.atEnd) return;
        // It stopped at the end
        if (this.repeat) {
            player.seek(0);
            player.play();
        } else {
            this.onLeave();
        }
    }

    /**
     * After a jump to a tag: its moment below the progress bar, and how far
     * the video is from it, so one sees if it is before or after the event.
     * `moment`: { label, time } (s in the video), or null: none.
     */
    showTagMoment(moment) {
        this.tagMoment = moment;
        if (moment) SportsDashcamApp.paintTag(this.tagMomentEl, moment.label);
        this.renderTagMoment();
    }

    renderTagMoment() {
        const moment = this.tagMoment;
        const { duration } = this.player;
        this.tagMomentEl.classList.toggle('hidden', !moment || !duration);
        if (!moment || !duration) return;
        const label = this.tagMomentEl.firstElementChild;
        label.textContent = `Tag ${moment.label}: ${FullscreenControls.format(moment.time)}`;
        const share = Math.min(1, Math.max(0, moment.time / duration));
        label.style.left = `${(share * 100).toFixed(3)}%`;
        label.classList.toggle('flip', share > 0.6); // else it runs off the right end
    }

    /** 75.5 → "1:15.50" */
    static format(s) {
        return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
    }

    // ── Gestures on the picture ─────────────────────────────────────────────

    /** On a button, a menu or a dialog: not a gesture. */
    onControl(e) {
        return Boolean(e.target.closest('.fsc-bar, button, .context-menu, .dialog-overlay, .toast'));
    }

    down(e) {
        if (this.onControl(e)) {
            this.show(); // in use: do not hide now
            return;
        }
        if (e === ContextMenu.closedBy) return; // it only closed the menu
        if (this.wrapper.classList.contains('opening')) return; // the second click of a double click
        this.start = { x: e.clientX, y: e.clientY, time: this.player.time, swiping: false };
    }

    /** Swipe: move through the video, the screen width is all of it. */
    move(e) {
        const start = this.start;
        if (!start) return;
        const dx = e.clientX - start.x;
        if (!start.swiping && Math.abs(dx) < FullscreenControls.SWIPE) return;
        start.swiping = true;
        const delta = (dx / this.wrapper.clientWidth) * this.player.duration;
        this.moveTo(start.time + delta);
        this.flash(`${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)} s`);
        this.show();
    }

    /**
     * In the center there are no jumps: a tap plays or pauses at once.
     * At the sides more taps can come (a jump). The first one pauses at once,
     * but it plays only when no second one came. With the second one it plays
     * (or stays paused) as before, and jumps from where the first tap was.
     */
    up(e) {
        const start = this.start;
        this.start = null;
        if (start?.swiping) this.endScrub();
        if (!start || start.swiping) return;
        const box = this.wrapper.getBoundingClientRect();
        const x = (e.clientX - box.left) / box.width;
        const side = x < FullscreenControls.TAP_SIDE ? -1 : Number(x > 1 - FullscreenControls.TAP_SIDE);
        if (side !== this.tapSide) this.endTaps(); // a tap somewhere else is a new one
        this.tapSide = side;
        if (side === 0) {
            this.togglePlay();
            this.show();
            return;
        }
        clearTimeout(this.tapTimer);
        this.tapTimer = setTimeout(() => this.endTaps(), FullscreenControls.TAP_WINDOW);
        this.taps = Math.min(this.taps + 1, 4);
        if (this.taps === 1) {
            this.before = { time: start.time, playing: this.player.playing };
            if (this.before.playing) this.player.pause();
            this.show();
            return;
        }
        if (this.before.playing && !this.player.playing) this.player.play();
        this.jump(side * FullscreenControls.TAP_JUMPS[this.taps], this.before.time);
    }

    /** No more taps came. Only one, and the video stood still: play. */
    endTaps() {
        clearTimeout(this.tapTimer);
        if (this.taps === 1 && !this.before.playing) this.player.play();
        this.taps = 0;
    }

    /**
     * Go to a time while the finger moves. A video shows pictures on the way
     * (`preview`). It pauses meanwhile: seeks while it plays are slow on a tablet.
     */
    moveTo(time) {
        const t = Math.min(this.player.duration, Math.max(0, time));
        if (!this.scrub) {
            this.scrub = { playing: this.player.playing };
            if (this.scrub.playing) this.player.pause();
        }
        this.scrub.time = t;
        this.show(); // keep the unpinned bar visible while dragging
        if (this.player.preview) this.player.preview(t);
        else this.player.seek(t);
        this.update();
    }

    /** The finger is up: the exact place, and it plays again if it played. */
    endScrub() {
        const scrub = this.scrub;
        this.scrub = null;
        if (!scrub) return;
        this.player.seek(scrub.time);
        if (scrub.playing) this.player.play();
        this.show();
    }

    jump(seconds, from = this.player.time) {
        this.player.seek(Math.min(this.player.duration, Math.max(0, from + seconds)));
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
        this.end.abort();
        const { player } = this;
        this.player = null; // its last updates do nothing
        player.destroy();
        clearTimeout(this.hideTimer);
        clearTimeout(this.tapTimer);
        clearTimeout(this.flashTimer);
        this.flashEl.remove();
        this.bar.remove();
        this.wrapper.classList.remove('fsc-hidden');
    }
}
