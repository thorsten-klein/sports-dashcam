/**
 * FullscreenControls - the controls of the player for scenes and full videos,
 * the same for videos and MJPEG. The buttons are like in QuickDraw:
 *
 *   [progress, with marks for the scenes of a full video]
 *   [pin] [time]   −5s −1s ◀| ▶ |▶ +1s +5s   [speed] [repeat] [leave]
 *
 * The bar is over the video. Pinned: it stays. Else it hides after a while;
 * a tap shows it again.
 * Repeat: at the end the video plays again from the start. Else it closes
 * (`stayAtEnd`: it stays open there, e.g. from the Studio).
 * Both are kept for the next time.
 *
 * On the picture: tap: play / pause. With the bar hidden, a tap only shows it. More taps in the left or right quarter
 * jump back or forward: double 1 s, triple 5 s, four 15 s. Swipe: move through
 * the video (the width of the screen is the whole video).
 */
class FullscreenControls {
    static PIN_KEY = 'sportsDashcam_playerPinned';
    static REPEAT_KEY = 'sportsDashcam_playerRepeat';
    static HIDE_AFTER = 3000;
    // The numbers of the taps (VideoGestures reads them here; tests change them)
    static TAP_WINDOW = VideoGestures.TAP_WINDOW;
    static TAP_SIDE = VideoGestures.TAP_SIDE;
    static TAP_JUMPS = VideoGestures.TAP_JUMPS;
    static SWIPE = VideoGestures.SWIPE;
    static SPEEDS = [0.1, 0.25, 0.5, 1, 1.5, 2];

    /** `createPlayer(onUpdate)` gives a player of the Editor (video or MJPEG). */
    constructor(wrapper, createPlayer, onLeave, { stayAtEnd = false } = {}) {
        this.wrapper = wrapper;
        this.onLeave = onLeave;
        this.stayAtEnd = stayAtEnd;
        this.bar = document.createElement('div');
        this.bar.className = 'fsc-bar';
        this.bar.innerHTML = `
            <div class="fsc-track">
                <div class="fsc-scene-moment hidden"><span class="fsc-scene-moment-label"></span></div>
                <div class="player-scene-markers hidden" id="playerSceneMarkers"></div>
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
        this.markers = $('.player-scene-markers');
        this.sceneMomentEl = $('.fsc-scene-moment');
        this.sceneMoment = null;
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

        this.end = new AbortController(); // ends the listeners on the wrapper
        this.gestures = new VideoGestures(wrapper, {
            rules: FullscreenControls,
            player: () => this.player,
            skip: (e) => this.notGesture(e),
            show: () => this.show(),
            hidden: () => this.wrapper.classList.contains('fsc-hidden'),
            flash: (text) => this.flash(text),
            changed: () => this.update()
        }, this.end.signal);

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
        const off = this.stayAtEnd ? 'Repeat is on: tap to stop at the end' : 'Repeat is on: tap to close at the end';
        this.repeatBtn.title = on ? off : 'Repeat: play again at the end';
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
        this.renderSceneMoment();
        if (playing === this.wasPlaying) return;

        // Played or paused: show the bar for a while
        this.wasPlaying = playing;
        Utils.setText(this.playBtn.querySelector('.material-icons'), playing ? 'pause' : 'play_arrow');
        this.playBtn.title = playing ? 'Pause' : 'Play';
        this.show();
        if (playing || !player.atEnd) return;
        // It stopped at the end
        if (this.repeat) {
            player.seek(0);
            player.play();
        } else if (!this.stayAtEnd) {
            this.onLeave();
        }
    }

    /**
     * After a jump to a scene: its moment below the progress bar, and how far
     * the video is from it, so one sees if it is before or after the event.
     * `moment`: { label, time } (s in the video), or null: none.
     */
    showSceneMoment(moment) {
        this.sceneMoment = moment;
        if (moment) SportsDashcamApp.paintScene(this.sceneMomentEl, moment.label);
        this.renderSceneMoment();
    }

    renderSceneMoment() {
        const moment = this.sceneMoment;
        const { duration } = this.player;
        this.sceneMomentEl.classList.toggle('hidden', !moment || !duration);
        if (!moment || !duration) return;
        const label = this.sceneMomentEl.firstElementChild;
        label.textContent = `Scene ${moment.label}: ${FullscreenControls.format(moment.time)}`;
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
        return Boolean(e.target.closest('.fsc-bar, button, .context-menu, .dialog-overlay, .toast, .player-event-sheet'));
    }

    /** A press that is no tap or swipe on the picture. */
    notGesture(e) {
        if (this.onControl(e)) {
            this.show(); // in use: do not hide now
            return true;
        }
        if (e === ContextMenu.closedBy) return true; // it only closed the menu
        return this.wrapper.classList.contains('opening'); // the second click of a double click
    }

    get scrub() {
        return this.gestures.scrub;
    }

    moveTo(time) {
        this.gestures.moveTo(time);
    }

    endTaps() {
        this.gestures.endTaps();
    }

    endScrub() {
        this.gestures.endScrub();
    }

    jump(seconds, from) {
        this.gestures.jump(seconds, from);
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
        this.gestures.stop();
        clearTimeout(this.flashTimer);
        this.flashEl.remove();
        this.bar.remove();
        this.wrapper.classList.remove('fsc-hidden');
    }
}
