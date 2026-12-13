/**
 * Cameras without a network: a camera of this device, and a demo camera.
 * Each gives a MediaStream. The camera card shows and records it like a
 * phone's stream.
 *
 * A source has `stream` and `stop()`.
 */

/** A camera of this device (webcam, the tablet's own camera). */
class DeviceCamera {
    /**
     * The video cameras of this device: [{ deviceId, label, named }].
     * Browsers give the names only after the user allowed a camera once
     * (named: false; then the id may be empty too).
     */
    static async list() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices
            .filter(d => d.kind === 'videoinput')
            .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}`, named: Boolean(d.label) }));
    }

    /** Ask for camera access once, so list() has the names. */
    static async allow() {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach(track => track.stop());
    }

    /** Open a camera. Without `deviceId` the browser asks which one. */
    static async open(deviceId) {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: deviceId ? { deviceId: { exact: deviceId } } : true
        });
        return new DeviceCamera(stream);
    }

    constructor(stream) {
        this.stream = stream;
    }

    /** The camera really used (also when the browser picked it). */
    get deviceId() {
        const track = this.stream.getVideoTracks()[0];
        return (track && track.getSettings().deviceId) || null;
    }

    stop() {
        this.stream.getTracks().forEach(track => track.stop());
    }
}

/**
 * DemoCamera - a test picture: a clock that counts up in milliseconds, and
 * players that run over a field. They look like people, so the player
 * detection of the Studio finds them. No camera needed.
 */
class DemoCamera {
    static URL = 'demo:clock';
    static WIDTH = 1280;
    static HEIGHT = 720;
    static FPS = 30;
    static PLAYERS = 10;
    static TOP = 110; // px: the clock is above the field

    constructor() {
        const canvas = document.createElement('canvas');
        canvas.width = DemoCamera.WIDTH;
        canvas.height = DemoCamera.HEIGHT;
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.started = performance.now();
        this.last = this.started;
        // Two teams of 5: position and speed (pixels per second)
        this.players = Array.from({ length: DemoCamera.PLAYERS }, (_, i) => ({
            x: 100 + Math.random() * (DemoCamera.WIDTH - 200),
            y: 210 + Math.random() * (DemoCamera.HEIGHT - 270), // the feet
            vx: (Math.random() - 0.5) * 300,
            vy: (Math.random() - 0.5) * 300,
            steps: Math.random() * 6, // where the legs are
            team: i % 2
        }));
        this.draw();
        // A timer, not requestAnimationFrame: that stops when the tab is hidden
        this.timer = setInterval(() => this.draw(), 1000 / DemoCamera.FPS);
        this.stream = canvas.captureStream(DemoCamera.FPS);
    }

    /** "MM:SS.mmm" since the start; hours in front after one hour. */
    static clock(ms) {
        const pad = (n, size = 2) => String(Math.floor(n)).padStart(size, '0');
        const hours = Math.floor(ms / 3600000);
        const text = `${pad((ms / 60000) % 60)}:${pad((ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
        return hours > 0 ? `${hours}:${text}` : text;
    }

    draw() {
        const now = performance.now();
        const dt = Math.min(0.2, (now - this.last) / 1000);
        this.last = now;
        const { ctx } = this;
        const w = DemoCamera.WIDTH;
        const h = DemoCamera.HEIGHT;
        const { TOP } = DemoCamera;

        // The field
        ctx.fillStyle = '#2e7d32';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.lineWidth = 4;
        ctx.strokeRect(40, TOP, w - 80, h - TOP - 40);
        ctx.beginPath();
        ctx.moveTo(w / 2, TOP);
        ctx.lineTo(w / 2, h - 40);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(w / 2, (TOP + h - 40) / 2, 90, 0, Math.PI * 2);
        ctx.stroke();

        // The players: they turn at the lines. The ones in front are drawn last.
        this.players.sort((a, b) => a.y - b.y);
        for (const p of this.players) {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (p.x < 80 || p.x > w - 80) { p.vx = -p.vx; p.x = Math.max(80, Math.min(w - 80, p.x)); }
            if (p.y < TOP + 90 || p.y > h - 50) { p.vy = -p.vy; p.y = Math.max(TOP + 90, Math.min(h - 50, p.y)); }
            p.steps += (Math.hypot(p.vx, p.vy) * dt) / 14;
            DemoCamera.drawPlayer(ctx, p);
        }

        // The clock
        const text = DemoCamera.clock(now - this.started);
        ctx.font = 'bold 72px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fillRect(w / 2 - 260, 10, 520, TOP - 20);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, w / 2, TOP / 2);
    }

    /** A running player. `x`, `y`: the feet. Players further away (higher up) are smaller. */
    static drawPlayer(ctx, { x, y, vx, steps, team }) {
        const u = (60 + 60 * (y / DemoCamera.HEIGHT)) / 8; // an eighth of the body
        const swing = Math.sin(steps) * u * 1.1;
        const skin = '#d9a07a';
        const shirt = team ? '#e53935' : '#1e88e5';
        const line = (color, width, ...points) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = width * u;
            ctx.beginPath();
            points.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
            ctx.stroke();
        };
        const oval = (color, ...shape) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.ellipse(...shape);
            ctx.fill();
        };
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(vx < 0 ? -1 : 1, 1); // looks where it runs
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        oval('rgba(0, 0, 0, 0.25)', 0, 0, u * 1.6, u * 0.4, 0, 0, Math.PI * 2); // shadow
        for (const side of [-1, 1]) {
            const hip = side * u * 0.3;
            const foot = side * swing;
            line(skin, 0.75, [hip, -u * 3.6], [hip + foot * 0.6 + u * 0.15, -u * 2], [foot, -u * 0.5]);
            line('#f5f5f5', 0.7, [hip + foot * 0.45, -u * 1.3], [foot, -u * 0.45]); // sock
            line('#111111', 0.6, [foot - u * 0.1, -u * 0.25], [foot + u * 0.5, -u * 0.25]); // shoe
            line('#15202b', 1.05, [hip, -u * 4], [hip + foot * 0.35, -u * 2.9]); // shorts
        }
        line(skin, 0.5, [-u * 0.8, -u * 6.1], [-u * 1.1 - swing * 0.5, -u * 5], [-u * 0.8 - swing, -u * 4.1]); // arm behind
        ctx.fillStyle = shirt;
        ctx.beginPath();
        ctx.roundRect(-u, -u * 6.6, u * 2, u * 2.9, u * 0.5);
        ctx.fill();
        line(shirt, 0.75, [u * 0.8, -u * 6.1], [u * 1.05 + swing * 0.3, -u * 5.4]); // sleeve
        line(skin, 0.5, [u * 1.1 + swing * 0.4, -u * 5.2], [u + swing, -u * 4.1]); // arm in front
        ctx.fillStyle = skin;
        ctx.fillRect(-u * 0.25, -u * 7, u * 0.5, u * 0.6); // neck
        oval(skin, 0, -u * 7.35, u * 0.55, u * 0.68, 0, 0, Math.PI * 2); // head
        oval('#3b2417', -u * 0.08, -u * 7.6, u * 0.6, u * 0.5, 0, Math.PI * 0.95, Math.PI * 2.02); // hair
        ctx.restore();
    }

    stop() {
        clearInterval(this.timer);
        this.stream.getTracks().forEach(track => track.stop());
    }
}
