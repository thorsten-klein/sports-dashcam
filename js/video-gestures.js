/**
 * VideoGestures - taps and swipes on a video, the same in the player and the Studio.
 *
 * Tap: play / pause. More taps in the left or right quarter jump back or
 * forward: double 1 s, triple 5 s, four 15 s. Swipe: move through the video
 * (the width of the area is the whole video).
 *
 * `host` gives the player and what to do around it:
 *   player()   the player (play, pause, seek, preview, time, duration, playing)
 *   skip(e)    true: this press is not a gesture (a button, a menu, ...)
 *   show()     the controls are in use
 *   hidden()   true: the controls are hidden; a tap only shows them
 *   flash(t)   show a short text, like "+5 s"
 *   changed()  the shown time changed
 *   rules      where TAP_WINDOW and the other numbers are read (tests change them)
 */
class VideoGestures {
    static TAP_WINDOW = 300; // ms: the next tap this soon belongs to the last one
    static TAP_SIDE = 0.25;  // the part of the width at each side where more taps jump
    static TAP_JUMPS = { 2: 1, 3: 5, 4: 15 }; // taps: seconds
    static SWIPE = 15;       // px: a move this far is a swipe, not a tap

    constructor(area, host, signal) {
        this.area = area;
        this.host = host;
        this.rules = host.rules || VideoGestures;
        this.taps = 0;
        this.start = null;
        this.scrub = null;
        area.addEventListener('pointerdown', (e) => this.down(e), { signal });
        area.addEventListener('pointermove', (e) => this.move(e), { signal });
        area.addEventListener('pointerup', (e) => this.up(e), { signal });
        // The page scrolled instead (a phone): no tap
        area.addEventListener('pointercancel', () => {
            if (this.start?.swiping) this.endScrub();
            this.start = null;
        }, { signal });
    }

    get player() {
        return this.host.player();
    }

    down(e) {
        if (this.host.skip?.(e)) return;
        this.start = { x: e.clientX, y: e.clientY, time: this.player.time, swiping: false };
    }

    /** Swipe: move through the video, the width is all of it. */
    move(e) {
        const start = this.start;
        if (!start) return;
        const dx = e.clientX - start.x;
        if (!start.swiping && Math.abs(dx) < this.rules.SWIPE) return;
        start.swiping = true;
        const delta = (dx / this.area.clientWidth) * this.player.duration;
        this.moveTo(start.time + delta);
        this.host.flash(`${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)} s`);
        this.host.show?.();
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
        // Controls hidden: the first tap only shows them
        if (this.taps === 0 && this.host.hidden?.()) {
            this.host.show?.();
            return;
        }
        const box = this.area.getBoundingClientRect();
        const x = (e.clientX - box.left) / box.width;
        const side = x < this.rules.TAP_SIDE ? -1 : Number(x > 1 - this.rules.TAP_SIDE);
        if (side !== this.tapSide) this.endTaps(); // a tap somewhere else is a new one
        this.tapSide = side;
        const { player } = this;
        if (side === 0) {
            if (player.playing) player.pause();
            else player.play();
            this.host.show?.();
            return;
        }
        clearTimeout(this.tapTimer);
        this.tapTimer = setTimeout(() => this.endTaps(), this.rules.TAP_WINDOW);
        this.taps = Math.min(this.taps + 1, 4);
        if (this.taps === 1) {
            this.before = { time: start.time, playing: player.playing };
            if (this.before.playing) player.pause();
            this.host.show?.();
            return;
        }
        if (this.before.playing && !player.playing) player.play();
        this.jump(side * this.rules.TAP_JUMPS[this.taps], this.before.time);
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
        const { player } = this;
        const t = Math.min(player.duration, Math.max(0, time));
        if (!this.scrub) {
            this.scrub = { playing: player.playing };
            if (this.scrub.playing) player.pause();
        }
        this.scrub.time = t;
        this.host.show?.(); // keep the controls while dragging
        if (player.preview) player.preview(t);
        else player.seek(t);
        this.host.changed?.();
    }

    /** The finger is up: the exact place, and it plays again if it played. */
    endScrub() {
        const scrub = this.scrub;
        this.scrub = null;
        if (!scrub) return;
        this.player.seek(scrub.time);
        if (scrub.playing) this.player.play();
        this.host.show?.();
    }

    jump(seconds, from = this.player.time) {
        this.player.seek(Math.min(this.player.duration, Math.max(0, from + seconds)));
        this.host.flash(`${seconds > 0 ? '+' : '−'}${Math.abs(seconds)} s`);
        this.host.show?.();
    }

    /** Stop the waiting for more taps. */
    stop() {
        clearTimeout(this.tapTimer);
    }
}
