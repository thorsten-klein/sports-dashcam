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
 * DemoCamera - a test picture: a clock that counts up in milliseconds, and a
 * small futsal game. The players look like people, so the player detection of
 * the Studio finds them. No camera needed.
 *
 * Places are in pixels of the picture; `y` is where the feet or the ball touch the floor.
 */
class DemoCamera {
    static URL = 'demo:clock';
    static WIDTH = 1280;
    static HEIGHT = 720;
    static FPS = 60;
    static PLAYERS = 10; // two teams of 5: a goalkeeper and 4 others
    static TOP = 110; // px: the clock is in this part
    static FAR = 322; // y of the line at the back
    static NEAR = 676; // y of the line in front
    static GOAL = { x: 128, top: 405, bottom: 478 }; // the mouth of the left goal; the right one is its mirror
    static CELL = { size: 200, body: 168, columns: 12 }; // one pose in demo-players.webp
    // The poses of a team, by number: 24 of a run, 8 of a kick, 1 standing; the goalkeeper's 12 open the arms
    static POSES = { run: 24, kick: 24, stand: 32, keeper: 36, team: 48 };
    static PLACES = [[0.26, 0.22], [0.26, 0.8], [0.46, 0.35], [0.44, 0.68]]; // of the 4 others: part of the length and of the depth

    constructor() {
        const canvas = document.createElement('canvas');
        canvas.width = DemoCamera.WIDTH;
        canvas.height = DemoCamera.HEIGHT;
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.started = performance.now();
        this.last = this.started;
        this.players = Array.from({ length: DemoCamera.PLAYERS }, (_, i) => DemoCamera.newPlayer(i % 2, Math.floor(i / 2)));
        this.kickOff();
        DemoCamera.loadPictures().then(pictures => { this.pictures = pictures; }).catch(() => {}); // without them: only the clock
        this.draw();
        // In step with the screen, so the game runs smoothly. That stops when the
        // tab is hidden: then the timer draws.
        this.timer = setInterval(() => { if (document.hidden || performance.now() - this.last > 60) this.draw(); }, 1000 / 30);
        this.nextFrame();
        this.stream = canvas.captureStream(DemoCamera.FPS);
    }

    /** One picture per frame of the screen, but no more than FPS (some screens show 120). */
    nextFrame() {
        this.frame = requestAnimationFrame(() => {
            if (performance.now() - this.last > 1000 / DemoCamera.FPS - 4) this.draw();
            this.nextFrame();
        });
    }

    /** The hall and the players. Loaded once, for all demo cameras. */
    static loadPictures() {
        const load = async (name) => {
            // no-cache: ask if there is a newer picture. An old one does not fit the poses.
            const response = await fetch(`assets/art/${name}.webp`, { cache: 'no-cache' });
            if (!response.ok) throw new Error(`No picture: ${name}`);
            return createImageBitmap(await response.blob());
        };
        DemoCamera.pictures ??= Promise.all([load('demo-court'), load('demo-players')]).then(([court, players]) => ({ court, players }));
        DemoCamera.pictures.catch(() => { DemoCamera.pictures = null; }); // the next camera tries again
        return DemoCamera.pictures;
    }

    /** Team 0 plays to the right, team 1 to the left. Number 0 is the goalkeeper. */
    static newPlayer(team, number) {
        const player = { team, number, vx: 0, vy: 0, steps: Math.random(), left: team === 1, turns: 0, stands: true, kicks: 0, reach: 0 };
        return Object.assign(player, DemoCamera.home(player, 0, 0));
    }

    /** Where a player stands when the ball is in the middle. The places move with the ball. */
    static home({ team, number }, moveX, moveY) {
        if (number === 0) return { x: team ? DemoCamera.WIDTH - 175 : 175, y: 445 + moveY * 0.15 };
        const [along, deep] = DemoCamera.PLACES[number - 1];
        const x = along * DemoCamera.WIDTH;
        return {
            x: (team ? DemoCamera.WIDTH - x : x) + moveX * 0.55,
            y: DemoCamera.FAR + deep * (DemoCamera.NEAR - DemoCamera.FAR) + moveY * 0.3,
        };
    }

    /** The side line on the left at this height. The court is wider in front. */
    static leftLine(y) {
        return Math.max(0, 252 - (y - DemoCamera.FAR) * 1.09);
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

        this.moveBall(dt);
        this.movePlayers(dt);
        if (this.pictures) this.drawGame();
        else {
            ctx.fillStyle = '#b9814a';
            ctx.fillRect(0, 0, DemoCamera.WIDTH, DemoCamera.HEIGHT);
        }

        // The clock
        ctx.font = 'bold 72px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(8, 16, 30, 0.72)';
        ctx.fillRect(DemoCamera.WIDTH / 2 - 260, 10, 520, DemoCamera.TOP - 20);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(DemoCamera.clock(now - this.started), DemoCamera.WIDTH / 2, DemoCamera.TOP / 2);
    }

    /** The ball in the middle, for any team. */
    kickOff() {
        const side = Math.random() < 0.5 ? -1 : 1;
        this.ball = { x: DemoCamera.WIDTH / 2, y: 440, vx: side * 60, vy: 20, turn: 0, rest: 0, wait: 0 };
    }

    moveBall(dt) {
        const { ball } = this;
        ball.wait = Math.max(0, ball.wait - dt); // just kicked: nobody else kicks it at once
        if (ball.rest > 0) { // it lies in the goal
            ball.rest -= dt;
            if (ball.rest <= 0) this.kickOff();
            return;
        }
        const slower = Math.max(0, 1 - 0.55 * dt);
        ball.vx *= slower;
        ball.vy *= slower;
        ball.x += ball.vx * dt;
        ball.y += ball.vy * dt;
        ball.turn += (ball.vx * dt) / 11;
        if (this.isGoal()) {
            ball.rest = 1.6;
            return;
        }
        const { FAR, NEAR, WIDTH } = DemoCamera;
        if (ball.y < FAR + 8 || ball.y > NEAR - 6) {
            ball.vy = -ball.vy;
            ball.y = Math.max(FAR + 8, Math.min(NEAR - 6, ball.y));
        }
        const left = DemoCamera.leftLine(ball.y) + 14;
        if (ball.x < left || ball.x > WIDTH - left) {
            ball.vx = -ball.vx;
            ball.x = Math.max(left, Math.min(WIDTH - left, ball.x));
        }
    }

    isGoal() {
        const { x, y } = this.ball;
        const { GOAL, WIDTH } = DemoCamera;
        return y > GOAL.top && y < GOAL.bottom && (x < GOAL.x || x > WIDTH - GOAL.x);
    }

    movePlayers(dt) {
        const { ball } = this;
        const far = p => Math.hypot(p.x - ball.x, p.y - ball.y);
        // The nearest player runs to the ball. Who runs already keeps on running, if about as near.
        const near = p => far(p) - (p.runs ? 40 : 0);
        const first = [0, 1].map(team => this.players.filter(p => p.team === team && p.number).sort((a, b) => near(a) - near(b))[0]);
        for (const p of this.players) {
            const runs = p === first[p.team] && !ball.rest;
            p.runs = runs;
            const to = runs ? ball : DemoCamera.home(p, ball.x - DemoCamera.WIDTH / 2, ball.y - 440);
            const way = Math.hypot(to.x - p.x, to.y - p.y);
            const speed = way < 14 ? 0 : Math.min(runs ? 230 : 150, way * 2);
            const soft = Math.min(1, dt * 5); // players do not turn at once
            p.vx += ((way ? (to.x - p.x) / way : 0) * speed - p.vx) * soft;
            p.vy += ((way ? (to.y - p.y) / way : 0) * speed * 0.7 - p.vy) * soft;
            p.y = Math.max(DemoCamera.FAR + 12, Math.min(DemoCamera.NEAR, p.y + p.vy * dt));
            const left = DemoCamera.leftLine(p.y) + 20;
            p.x = Math.max(left, Math.min(DemoCamera.WIDTH - left, p.x + p.vx * dt));
            this.moveBody(p, far(p), dt);
            if (!ball.rest && !ball.wait && far(p) < (p.number ? 30 : 42)) this.kick(p);
        }
    }

    /** Steps, turns and arms. All change softly, never at once. */
    moveBody(p, far, dt) {
        // Two steps are about 1.4 times as long as the player is high
        p.steps = (p.steps + (Math.hypot(p.vx, p.vy) * dt) / (1.4 * DemoCamera.size(p.y))) % 1;
        p.kicks = Math.max(0, p.kicks - dt / 0.35);
        // Looks where it runs; who stands or keeps the goal looks at the ball
        const look = p.number && Math.abs(p.vx) > 25 ? p.vx : this.ball.x - p.x;
        p.turns = look < 0 === p.left ? 0 : p.turns + dt;
        if (p.turns > 0.15) p.left = !p.left; // only when it lasts, so nobody flickers
        const speed = Math.hypot(p.vx, p.vy);
        p.stands = speed < (p.stands ? 35 : 15);
        const reach = Math.max(0, Math.min(1, (300 - far) / 190)); // the goalkeeper's arms: open when the ball is near
        p.reach += (reach - p.reach) * Math.min(1, dt * 8);
    }

    /** A shot when the goal is near, else a pass to the front. */
    kick(player) {
        const { ball } = this;
        const side = player.team ? -1 : 1;
        const goal = { x: player.team ? 90 : DemoCamera.WIDTH - 90, y: 440 + (Math.random() - 0.5) * 110 };
        const friends = this.players.filter(p => p.team === player.team && p.number && p !== player);
        const friend = friends[Math.floor(Math.random() * friends.length)];
        const shot = player.number && Math.abs(goal.x - ball.x) < 480;
        const to = shot ? goal : { x: friend.x + side * 70, y: friend.y };
        const way = Math.hypot(to.x - ball.x, to.y - ball.y) || 1;
        const speed = shot ? 620 : Math.min(520, 220 + way * 0.6);
        ball.vx = ((to.x - ball.x) / way) * speed;
        ball.vy = ((to.y - ball.y) / way) * speed;
        ball.wait = 0.35;
        player.kicks = 1;
    }

    /** The hall, then the players and the ball: who is in front is drawn last. */
    drawGame() {
        const { ctx, ball } = this;
        ctx.drawImage(this.pictures.court, 0, 0, DemoCamera.WIDTH, DemoCamera.HEIGHT);
        for (const thing of [...this.players, ball].sort((a, b) => a.y - b.y)) {
            if (thing === ball) this.drawBall();
            else this.drawPlayer(thing);
        }
    }

    /** How high a player at this place is, in pixels. At the back they are smaller. */
    static size(y) {
        return 92 + (88 * (y - DemoCamera.FAR)) / (DemoCamera.NEAR - DemoCamera.FAR);
    }

    /** The number of the pose in the picture. */
    pose(p) {
        const { POSES } = DemoCamera;
        const team = p.team * POSES.team;
        if (!p.number) return team + POSES.keeper + Math.round(p.reach * 11);
        // A kick starts with the foot near the ball: pose 2 of 8
        if (p.kicks > 0) return team + POSES.kick + 2 + Math.min(5, Math.floor((1 - p.kicks) * 6));
        if (p.stands) return team + POSES.stand;
        return team + Math.floor(p.steps * POSES.run) % POSES.run;
    }

    drawPlayer(p) {
        const { ctx } = this;
        const { size, body, columns } = DemoCamera.CELL;
        const scale = DemoCamera.size(p.y) / body;
        const pose = this.pose(p);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.fillStyle = 'rgba(40, 20, 5, 0.28)'; // shadow
        ctx.beginPath();
        ctx.ellipse(0, 0, 46 * scale, 9 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.scale(p.left ? -scale : scale, scale);
        ctx.drawImage(this.pictures.players, (pose % columns) * size, Math.floor(pose / columns) * size, size, size, -size / 2, 8 - size, size, size);
        ctx.restore();
    }

    drawBall() {
        const { ctx } = this;
        const { x, y, turn } = this.ball;
        const size = DemoCamera.size(y) / 17;
        const oval = (color, ...shape) => {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.ellipse(...shape, 0, 0, Math.PI * 2);
            ctx.fill();
        };
        ctx.save();
        ctx.translate(x, y - size);
        oval('rgba(40, 20, 5, 0.3)', 0, size, size, size * 0.35); // shadow
        oval('#2b2b2b', 0, 0, size + 1, size + 1);
        oval('#fafafa', 0, 0, size, size);
        ctx.rotate(turn);
        oval('#1b2733', 0, 0, size * 0.34, size * 0.34);
        for (let n = 0; n < 5; n++) {
            const angle = (n * Math.PI * 2) / 5;
            oval('#1b2733', Math.cos(angle) * size * 0.78, Math.sin(angle) * size * 0.78, size * 0.17, size * 0.17);
        }
        ctx.restore();
    }

    stop() {
        clearInterval(this.timer);
        cancelAnimationFrame(this.frame);
        this.stream.getTracks().forEach(track => track.stop());
    }
}
