/**
 * PlayerFinder - the math of the player detection: which parts of the
 * picture to look at, and which boxes to keep.
 *
 * The model sees a small picture. Players far away would be too small.
 * So it looks at parts of the picture, and at the whole one.
 *
 * Parts are in pixels. Boxes are from 0 to 1 of the picture:
 * { x, y, w, h, score, name, color }.
 *
 * This file also runs in a worker (js/player-worker.js): no DOM here.
 */
const PlayerFinder = {
    OVERLAP: 0.2, // of a part: so a player on the edge is whole in the next one
    EDGE: 3, // px: a box this close to the edge of its part may be cut off

    /** 3 × 2 parts and the whole picture. */
    grid(width, height) {
        const [nx, ny] = width >= height ? [3, 2] : [2, 3];
        const w = width / (nx - (nx - 1) * this.OVERLAP);
        const h = height / (ny - (ny - 1) * this.OVERLAP);
        const step = 1 - this.OVERLAP;
        const parts = [];
        for (let i = 0; i < nx; i++) {
            for (let k = 0; k < ny; k++) parts.push({ x: i * w * step, y: k * h * step, w, h });
        }
        parts.push({ x: 0, y: 0, w: width, h: height });
        return parts;
    },

    /** Parts around some players: { x, y } their feet and `h` their height, all 0 to 1. */
    around(places, width, height) {
        const parts = [];
        for (const place of places) {
            const size = place.h * height;
            const x = place.x * width;
            const y = place.y * height - size / 2;
            const room = size * 1.5;
            const inside = parts.some(p => x - room >= p.x && x + room <= p.x + p.w && y - room >= p.y && y + room <= p.y + p.h);
            if (inside) continue;
            const side = Math.max(200, size * 6);
            const w = Math.min(width, side);
            const h = Math.min(height, side);
            parts.push({
                x: Math.max(0, Math.min(width - w, x - w / 2)),
                y: Math.max(0, Math.min(height - h, y - h / 2)),
                w,
                h
            });
        }
        return parts;
    },

    /** Is this box (px) cut off by the edge of its part? The edge of the picture does not count. */
    isCut(box, part, width, height) {
        const e = this.EDGE;
        return (part.x > e && box.x - part.x < e)
            || (part.y > e && box.y - part.y < e)
            || (part.x + part.w < width - e && part.x + part.w - box.x - box.w < e)
            || (part.y + part.h < height - e && part.y + part.h - box.y - box.h < e);
    },

    /** Parts overlap, so a player can be found twice. Keep the best box of each. */
    merge(boxes) {
        const kept = [];
        for (const box of [...boxes].sort((a, b) => b.score - a.score)) {
            const twice = kept.some(other => {
                if (other.name !== box.name) return false;
                const w = Math.min(box.x + box.w, other.x + other.w) - Math.max(box.x, other.x);
                const h = Math.min(box.y + box.h, other.y + other.h) - Math.max(box.y, other.y);
                if (w <= 0 || h <= 0) return false;
                const both = w * h;
                const a = box.w * box.h;
                const b = other.w * other.h;
                return both / (a + b - both) > 0.5 || both / Math.min(a, b) > 0.85;
            });
            if (!twice) kept.push(box);
        }
        return kept;
    },

    /** Where a player stands: the middle of the bottom of the box. */
    feet(box) {
        return [box.x + box.w / 2, box.y + box.h];
    }
};

/**
 * PlayerTracker - follows some players from picture to picture.
 *
 * Each picture: where should they be now? The box that fits best (place,
 * size, shirt color) is the player. A player that is hidden for a moment
 * is looked for a bit further away each time.
 *
 * tracks: for each point a list of [seconds, x, y], or null: it does not move.
 */
class PlayerTracker {
    /** `points`: [x, y] of the feet, or null. `aspect`: picture width / height. */
    constructor(points, aspect) {
        this.aspect = aspect;
        this.players = points.map(point => point && { point, speed: [0, 0], time: 0, h: null, color: null, track: [[0, ...point]] });
    }

    get tracks() {
        return this.players.map(p => p && p.track);
    }

    /** Distance of two points in picture heights. */
    distance([ax, ay], [bx, by]) {
        return Math.hypot((ax - bx) * this.aspect, ay - by);
    }

    /** Where this player should be at `time`. */
    expected(player, time) {
        const t = Math.min(0.6, time - player.time); // hidden for long: they may have stopped
        return player.point.map((v, i) => v + player.speed[i] * t);
    }

    /** Where to look at `time`: { x, y, h } of the players seen so far. */
    places(time) {
        return this.players.filter(p => p && p.h).map(p => {
            const [x, y] = this.expected(p, time);
            return { x, y, h: p.h };
        });
    }

    /** How badly this box fits (0: perfect), or null: it cannot be this player. */
    cost(player, box, time) {
        const distance = this.distance(this.expected(player, time), PlayerFinder.feet(box));
        // First picture: the player stands at the point
        if (!player.h) return distance <= box.h * 0.6 ? distance / box.h : null;
        const size = Math.abs(Math.log(box.h / player.h));
        const reach = player.h * Math.min(2.5, 0.5 + 3 * (time - player.time));
        if (distance > reach || size > 0.7) return null;
        const color = Math.hypot(...box.color.map((c, i) => c - player.color[i])) / 255;
        return distance / player.h + size + color * 1.5;
    }

    /** The boxes of the picture at `time`. The best fits go first; a box is only one player. */
    step(time, boxes) {
        const fits = [];
        for (const player of this.players) {
            if (!player) continue;
            for (const box of boxes) {
                const cost = this.cost(player, box, time);
                if (cost !== null) fits.push({ player, box, cost });
            }
        }
        fits.sort((a, b) => a.cost - b.cost);
        const used = new Set();
        for (const { player, box } of fits) {
            if (used.has(player) || used.has(box)) continue;
            used.add(player).add(box);
            this.found(player, box, time);
        }
    }

    found(player, box, time) {
        const feet = PlayerFinder.feet(box);
        const mix = (a, b) => a + (b - a) * 0.5;
        if (time > player.time) {
            player.speed = player.speed.map((v, i) => mix(v, (feet[i] - player.point[i]) / (time - player.time)));
            player.track.push([time, ...feet].map(v => Math.round(v * 10000) / 10000));
            player.point = feet;
            player.time = time;
        }
        player.h = player.h ? mix(player.h, box.h) : box.h;
        player.color = player.color ? player.color.map((c, i) => mix(c, box.color[i])) : box.color;
    }

    /** The place on a track at `time`: between the two nearest entries. */
    static at(track, time) {
        const next = track.findIndex(([t]) => t >= time);
        if (next === 0) return track[0].slice(1);
        if (next < 0) return track[track.length - 1].slice(1);
        const [t0, x0, y0] = track[next - 1];
        const [t1, x1, y1] = track[next];
        const part = (time - t0) / (t1 - t0);
        return [x0 + (x1 - x0) * part, y0 + (y1 - y0) * part];
    }
}
