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
 * dots that move over a field like players. No camera needed.
 */
class DemoCamera {
    static URL = 'demo:clock';
    static WIDTH = 1280;
    static HEIGHT = 720;
    static FPS = 30;
    static PLAYERS = 10;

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
            y: 100 + Math.random() * (DemoCamera.HEIGHT - 200),
            vx: (Math.random() - 0.5) * 300,
            vy: (Math.random() - 0.5) * 300,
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

        // The field
        ctx.fillStyle = '#2e7d32';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.lineWidth = 4;
        ctx.strokeRect(40, 40, w - 80, h - 80);
        ctx.beginPath();
        ctx.moveTo(w / 2, 40);
        ctx.lineTo(w / 2, h - 40);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 90, 0, Math.PI * 2);
        ctx.stroke();

        // The players: they bounce off the lines
        for (const p of this.players) {
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (p.x < 60 || p.x > w - 60) { p.vx = -p.vx; p.x = Math.max(60, Math.min(w - 60, p.x)); }
            if (p.y < 60 || p.y > h - 60) { p.vy = -p.vy; p.y = Math.max(60, Math.min(h - 60, p.y)); }
            ctx.fillStyle = p.team ? '#e53935' : '#1e88e5';
            ctx.beginPath();
            ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
            ctx.fill();
        }

        // The clock
        const text = DemoCamera.clock(now - this.started);
        ctx.font = 'bold 96px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fillRect(w / 2 - 330, h / 2 - 70, 660, 140);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, w / 2, h / 2);
    }

    stop() {
        clearInterval(this.timer);
        this.stream.getTracks().forEach(track => track.stop());
    }
}
