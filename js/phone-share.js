/**
 * One phone camera for more than one tablet.
 *
 * The first tablet is linked as ever: the phone scanned its QR code. For one
 * more, it goes the other way: the phone shows a code ("Use on additional device"), the
 * tablet scans it in Add Camera. The code is a link with "?phone=<id>.<code>":
 * the id of the phone, and a code for this one time.
 *
 * The tablet tells the phone where it listens: { type: 'join', code, target, name }
 * → { type: 'joined', streaming } or { type: 'refused' }. Then the phone calls it
 * there, like the first tablet. The rest is the same (PhoneReceiver).
 */

/** Sends the stream of the first sender to one more tablet. The camera belongs to the first one. */
class PhoneExtraSender extends PhoneSender {
    constructor(targetId, first, onStatus) {
        super(targetId, { onStatus });
        this.settings = { ...first.settings };
        this.store = first.store;
    }

    /** Send what the first one sends. `turnedOnly`: the same camera, so the call goes on. */
    follow({ camera, stream, turned, store }, turnedOnly) {
        const running = Boolean(this.stream);
        Object.assign(this, { camera, stream, turned, store });
        if (!running) this.start();
        else if (turnedOnly) this.replaceVideo();
        else this._callLater(0);
    }

    _stopTracks() {} // not our camera

    _openPeer() {
        if (this.stream) super._openPeer(); // else stopped while PeerJS loaded
    }

    /** Only the first tablet sets size and turn. This one turns the picture itself. */
    _onControl(message) {
        if (message?.type === 'settings') this.setCodec(message.codec || 'auto');
        else if (message?.type === 'restart') this._restart();
        else super._onControl(message);
    }
}

/** The dialog "Use on additional device" on the phone, and the senders to them. */
class PhoneShare {
    static KEY = 'sportsDashcam_phoneShare'; // { id, first, tablets: [{ target, name }] }
    static JOIN_MS = 10000; // no answer of the phone for this long: an error
    static TARGET = /^sdc-[0-9a-f]{16}$/;

    /** What a scanned text says: { id, code }, or null if it is no phone code. */
    static parse(text) {
        let value = null;
        try {
            value = new URL(text).searchParams.get('phone');
        } catch (error) {
            // Not a link at all
        }
        const match = /^(sdc-[0-9a-f]{16})\.([0-9a-f]{16})$/.exec(value || '');
        return match && { id: match[1], code: match[2] };
    }

    /** The tablet: ask the phone to call `target`. Resolves with { streaming }; an Error tells why not. */
    static async join({ id, code }, target, name) {
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            throw new Error('Could not load PeerJS. Check the internet connection.');
        }
        const peer = new window.Peer(); // only for this question
        let timer;
        try {
            return await new Promise((resolve, reject) => {
                const notFound = () => reject(new Error('The phone was not found. Is its code still open?'));
                timer = setTimeout(notFound, PhoneShare.JOIN_MS);
                peer.on('error', notFound);
                peer.on('open', () => {
                    const conn = peer.connect(id, { reliable: true });
                    conn.on('open', () => conn.send({ type: 'join', code, target, name }));
                    conn.on('data', (answer) => {
                        if (answer?.type === 'joined') resolve({ streaming: Boolean(answer.streaming) });
                        else reject(new Error('This code was used already. Scan the new one on the phone.'));
                    });
                });
            });
        } finally {
            clearTimeout(timer);
            peer.destroy();
        }
    }

    constructor(first) {
        this.first = first;
        this.tablets = new Map(); // target -> { name, sender, status }
        this.peer = null; // listens while the dialog is open
        this.code = '';
        const $ = id => document.getElementById(id);
        this.dialog = $('phoneShareDialog');
        this.qr = $('phoneShareQr');
        this.status = $('phoneShareStatus');
        this.list = $('phoneShareList');
        const saved = this.load();
        this.id = saved.id;
        saved.tablets.forEach(({ target, name }) => this.add(target, name));
        $('phoneShareId').textContent = this.id;
        $('phoneShareBtn').addEventListener('click', () => this.open());
        ['phoneShareClose', 'phoneShareDone'].forEach(id => $(id).addEventListener('click', () => this.close()));
        this.qr.addEventListener('click', () => PhoneCamera.bigQr(this.qr));
        first.onStream = (turnedOnly) => this.tablets.forEach(({ sender }) => sender.follow(first, turnedOnly));
        first.onLocal = (message) => this.tablets.forEach(({ sender: { control } }) => {
            if (control && control.open) control.send(message);
        });
    }

    /** The id stays. The tablets only as long as the first tablet is the same: not in the next game with others. */
    load() {
        let saved = null;
        try {
            saved = JSON.parse(localStorage.getItem(PhoneShare.KEY));
        } catch (error) {
            // Broken: a new start
        }
        return {
            id: saved?.id || PhoneCamera.newPeerId(),
            tablets: saved?.first === this.first.targetId ? saved.tablets : []
        };
    }

    save() {
        const tablets = [...this.tablets].map(([target, { name }]) => ({ target, name }));
        localStorage.setItem(PhoneShare.KEY, JSON.stringify({ id: this.id, first: this.first.targetId, tablets }));
    }

    /** Show the code, and listen for the tablet that scans it. */
    async open() {
        this.dialog.classList.add('active');
        this.status.textContent = 'Connecting to handshake server...';
        this.render();
        this.newCode();
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this.status.textContent = 'Could not load PeerJS. Check the internet connection.';
            return;
        }
        this.listen();
    }

    close() {
        this.dialog.classList.remove('active');
        PhoneCamera.bigQr(null);
        this.code = '';
        clearTimeout(this.timer);
        const peer = this.peer;
        this.peer = null; // first, so its events are ignored
        if (peer) peer.destroy();
    }

    listen() {
        if (!this.code || this.peer) return; // closed meanwhile, or opened twice
        const peer = new window.Peer(this.id);
        this.peer = peer;
        peer.on('open', () => { this.status.textContent = 'Ready: scan the code with the other tablet.'; });
        peer.on('connection', (conn) => conn.on('data', (message) => this.answer(conn, message)));
        peer.on('disconnected', () => { if (peer === this.peer) peer.reconnect(); });
        peer.on('error', (error) => {
            console.warn('PhoneShare error:', error.type, error);
            if (peer !== this.peer) return;
            // E.g. closed and opened again: the id is still taken for a moment
            this.status.textContent = 'Connecting to handshake server...';
            this.peer = null;
            peer.destroy();
            this.timer = setTimeout(() => this.listen(), PhoneCamera.RETRY_MS);
        });
    }

    /** A new code for the next tablet. */
    async newCode() {
        const code = PhoneCamera.newPeerId().slice(4);
        this.code = code;
        this.qr.textContent = '';
        const link = `${location.origin}${location.pathname}?phone=${this.id}.${code}`;
        const svg = await PhoneCamera.qrSvg(link).catch(() => null);
        if (this.code !== code) return;
        if (svg) this.qr.innerHTML = svg;
        else this.qr.textContent = 'Could not make the QR code.';
    }

    /** A tablet scanned the code. */
    answer(conn, message) {
        const { type, code, target } = message || {};
        if (type !== 'join' || !this.code || code !== this.code || !PhoneShare.TARGET.test(target)) {
            conn.send({ type: 'refused' });
            return;
        }
        const name = PhoneRemote.cleanName(message.name) || 'Tablet';
        PhoneCamera.bigQr(null);
        this.newCode(); // each code only once
        conn.send({ type: 'joined', streaming: Boolean(this.first.stream) });
        this.status.textContent = `${name} is linked.`;
        if (target !== this.first.targetId && !this.tablets.has(target)) this.add(target, name);
        this.save();
        this.render();
    }

    add(target, name) {
        const tablet = { name, status: '' };
        tablet.sender = new PhoneExtraSender(target, this.first, (text) => {
            tablet.status = text;
            this.render();
        });
        this.tablets.set(target, tablet);
        if (this.first.stream) tablet.sender.follow(this.first, false);
    }

    remove(target) {
        const { sender } = this.tablets.get(target);
        this.tablets.delete(target);
        sender.stop();
        this.save();
        this.render();
    }

    /** Stop was tapped: no camera any more. Start sends to all tablets again. */
    stop() {
        this.tablets.forEach(tablet => {
            tablet.sender.stop();
            tablet.status = '';
        });
        this.render();
    }

    render() {
        this.list.replaceChildren(...[...this.tablets].map(([target, { name, status }]) => {
            const row = document.createElement('div');
            row.className = 'remote-row phone-share-tablet';
            row.innerHTML = '<span class="material-icons">tablet</span><div><strong data-no-i18n></strong><small></small></div>'
                + '<button type="button" class="icon-button" title="Stop sending to this tablet"><span class="material-icons">delete</span></button>';
            row.querySelector('strong').textContent = name;
            row.querySelector('small').textContent = status || 'Tap Start to send.';
            row.querySelector('button').addEventListener('click', () => this.remove(target));
            return row;
        }));
    }
}
