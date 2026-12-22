/**
 * Phone remotes: a phone shows big tag buttons and tags on the base (this
 * page on the PC or tablet). The phone opens "?remote=<base id>" by
 * scanning the QR code in Settings → Remote control.
 *
 * Each phone has its own key (kept on the phone) and a name the user
 * picks. The name is the same on both sides: a change on the phone goes to
 * the base, a change in the base's settings goes to the phone. Each tag
 * says which phone made it.
 *
 * Messages (PeerJS data connection, phone → base):
 *   { type: 'hello', phone, name }  on connect
 *   { type: 'name', phone, name }   renamed on the phone
 *   { type: 'tag', label }
 *   { type: 'letters', tags }       the tag buttons chosen on the phone (null: all)
 * base → phone:
 *   { type: 'tags', tags, all }     its tag buttons, and all letters switched on: [{ label, color }]
 *   { type: 'name', name }                      renamed in the base's settings
 *   { type: 'tagged', label, count }            count: cameras tagged (0: none recording)
 *   { type: 'disabled', disabled }              switched off (or on again) in the base's settings
 */
const PhoneRemote = {
    /** Link for a phone remote of this base. */
    url(baseId) {
        return `${location.origin}${location.pathname}?remote=${encodeURIComponent(baseId)}`;
    },

    /**
     * Chips to choose tag buttons: one per letter in `all` ([{ label, color }]),
     * on when in `chosen` (null: all). A tap calls `changed` with the letters
     * on, or null when all are on.
     */
    chips(container, all, chosen, changed) {
        container.innerHTML = '';
        for (const { label, color } of all) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'remote-chip';
            chip.dataset.label = label;
            chip.textContent = label;
            if (color) chip.style.setProperty('--chip-color', color);
            chip.classList.toggle('on', !chosen || chosen.includes(label));
            chip.addEventListener('click', () => {
                chip.classList.toggle('on');
                const on = [...container.querySelectorAll('.remote-chip.on')].map(c => c.dataset.label);
                changed(on.length === all.length ? null : on);
            });
            container.appendChild(chip);
        }
    },

    /** A name the user can read: at most 40 characters, no spaces around. */
    cleanName(name) {
        return String(name || '').trim().slice(0, 40);
    }
};

/**
 * RemoteHub - the base side. One fixed PeerJS id (kept in the settings), so
 * a phone that scanned the code once comes back after a reload.
 * Remotes in the settings: `remotes` = { [phone key]: { name, cameraId } }.
 */
class RemoteHub {
    constructor(app) {
        this.app = app;
        this.peer = null;
        this.connections = new Map(); // phone key -> data connection
        this.started = false;
        this.status = '';
        this.retryTimer = null;
    }

    /** The base's PeerJS id: made once, then kept. */
    get baseId() {
        if (!this.app.settings.remotePeerId) {
            this.app.settings.remotePeerId = PhoneCamera.newPeerId();
            this.app.settingsController.saveToStorage();
        }
        return this.app.settings.remotePeerId;
    }

    /**
     * Settings of a phone remote: its name, camera (null: all recording
     * cameras), switched off, and its tag letters (null: all switched on).
     */
    config(key) {
        const saved = (this.app.settings.remotes || {})[key] || {};
        return {
            name: saved.name || 'Phone',
            cameraId: saved.cameraId || null,
            disabled: Boolean(saved.disabled),
            tags: Array.isArray(saved.tags) ? saved.tags : null
        };
    }

    /** The letters a phone shows: switched on here, and chosen for it. */
    letters(key) {
        const only = this.config(key).tags;
        return this.app.settings.enabledTags.filter(label => !only || only.includes(label));
    }

    /** Listen for phones (once). */
    async start() {
        if (this.started) return;
        this.started = true;
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this.started = false;
            this._status('Could not load PeerJS. Check the internet connection.');
            return;
        }
        this._open();
    }

    _open() {
        const peer = new window.Peer(this.baseId);
        this.peer = peer;
        this._status('Connecting to handshake server...');
        peer.on('open', () => this._status('Ready: scan the code with a phone.'));
        peer.on('connection', (conn) => this._connect(conn));
        peer.on('disconnected', () => { if (peer === this.peer) peer.reconnect(); });
        peer.on('error', (error) => {
            console.warn('Remote control error:', error.type, error);
            if (peer !== this.peer) return;
            // E.g. "unavailable-id" right after a reload: try again soon
            this.peer = null;
            peer.destroy();
            this._status('Connecting to handshake server...');
            this.retryTimer = setTimeout(() => this._open(), PhoneCamera.RETRY_MS);
        });
    }

    _connect(conn) {
        let key = null;
        conn.on('data', (message) => {
            if (!message || typeof message !== 'object') return;
            if (message.type === 'hello' || message.type === 'name') {
                key = String(message.phone || '').slice(0, 64);
                if (!key) return;
                const old = this.connections.get(key);
                if (old && old !== conn) old.close();
                this.connections.set(key, conn);
                // The phone's name wins: it was set there last
                this._save(key, { name: PhoneRemote.cleanName(message.name) || this.config(key).name });
                if (message.type === 'hello') {
                    this._sendTags(conn, key);
                    if (this.config(key).disabled) conn.send({ type: 'disabled', disabled: true });
                    this.status = `${this.config(key).name} is connected.`;
                    this.app.remoteControl.connected(this.config(key).name);
                }
                this.app.remoteControl.render();
            } else if (message.type === 'letters' && key) {
                // Only letters switched on here; all of them: null
                const enabled = this.app.settings.enabledTags;
                const on = Array.isArray(message.tags) ? enabled.filter(label => message.tags.includes(label)) : enabled;
                this.setTags(key, on.length === enabled.length ? null : on);
                this.app.remoteControl.render();
            } else if (message.type === 'tag' && key) {
                this._tag(key, message.label, conn);
            }
        });
        conn.on('close', () => {
            if (!key || this.connections.get(key) !== conn) return;
            this.connections.delete(key);
            this.app.remoteControl.render();
        });
    }

    async _tag(key, label, conn) {
        let count = 0;
        const { name, cameraId, disabled } = this.config(key);
        if (!disabled && this.letters(key).includes(label)) {
            count = await this.app.recordingController.tagAllRecordingCameras(label, Date.now(), { by: name, cameraId });
        }
        if (conn.open) conn.send({ type: 'tagged', label, count });
    }

    _save(key, changes) {
        const remotes = { ...(this.app.settings.remotes || {}) };
        remotes[key] = { ...this.config(key), ...remotes[key], ...changes };
        this.app.settings.remotes = remotes;
        this.app.settingsController.saveToStorage();
    }

    _sendTags(conn, key) {
        const color = (label) => ({ label, color: SportsDashcamApp.TAG_COLORS[label], name: this.app.tagName(label) });
        const tags = this.letters(key).map(color);
        if (conn.open) conn.send({ type: 'tags', tags, all: this.app.settings.enabledTags.map(color) });
    }

    /** The tag letters changed in the settings: tell all phones. */
    sendTags() {
        this.connections.forEach((conn, key) => this._sendTags(conn, key));
    }

    /** The letters chosen for one phone (null: all); it gets its new buttons. */
    setTags(key, tags) {
        this._save(key, { tags });
        const conn = this.connections.get(key);
        if (conn) this._sendTags(conn, key);
    }

    /** Renamed in the base's settings: tell the phone. */
    rename(key, name) {
        const conn = this.connections.get(key);
        if (conn && conn.open) conn.send({ type: 'name', name });
    }

    /** Switch a phone off (its taps do not tag) or on again; it hears it. */
    setDisabled(key, disabled) {
        this._save(key, { disabled });
        const conn = this.connections.get(key);
        if (conn && conn.open) conn.send({ type: 'disabled', disabled });
    }

    /** Forget a phone: it can come back by scanning the code again. */
    forget(key) {
        const conn = this.connections.get(key);
        if (conn) conn.close();
        this.connections.delete(key);
        const remotes = { ...(this.app.settings.remotes || {}) };
        delete remotes[key];
        this.app.settings.remotes = remotes;
        this.app.settingsController.saveToStorage();
    }

    _status(text) {
        this.status = text;
        this.app.remoteControl.render();
    }
}

/**
 * PhoneRemotePage - the phone side: a name field, a status line and one big
 * button per tag letter. Connects again by itself when the link drops.
 */
class PhoneRemotePage {
    static KEY = 'sportsDashcam_remote'; // { phone, name } on this phone
    static RETRY_MS = 3000;

    constructor(baseId) {
        this.baseId = baseId;
        this.peer = null;
        this.conn = null;
        this.stopped = false;
        const saved = this.load();
        this.phone = saved.phone || PhoneCamera.newPeerId().replace('sdc-', 'phone-');
        this.name = saved.name || 'Phone';
        this.store();
        if (!saved.name) this.nameFromDevice();

        document.body.classList.add('remote-mode');
        document.getElementById('phoneRemote').classList.remove('hidden');
        this.statusEl = document.getElementById('phoneRemoteStatus');
        this.buttonsEl = document.getElementById('phoneRemoteButtons');
        this.chipsEl = document.getElementById('phoneRemoteChips');
        this.nameInput = document.getElementById('phoneRemoteName');
        this.nameInput.value = this.name;
        this.nameInput.addEventListener('change', () => this.setName(this.nameInput.value, true));
        window.addEventListener('resize', () => this.layout()); // the phone turned
        // Top bar: only fullscreen
        this.fullscreenBtn = document.getElementById('fullscreenBtn');
        this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());
        document.addEventListener('fullscreenchange', () => this.updateFullscreenButton());
        this.setStatus('Connecting...');
        this.start();
    }

    load() {
        try {
            const saved = JSON.parse(localStorage.getItem(PhoneRemotePage.KEY) || '{}');
            return saved && typeof saved === 'object' ? saved : {};
        } catch (error) {
            return {};
        }
    }

    store() {
        localStorage.setItem(PhoneRemotePage.KEY, JSON.stringify({ phone: this.phone, name: this.name }));
    }

    async start() {
        try {
            await PhoneCamera.loadScript(PhoneCamera.PEERJS_URL, 'Peer');
        } catch (error) {
            this.setStatus('Could not load PeerJS. Check the internet connection.');
            return;
        }
        this.peer = new window.Peer();
        this.peer.on('open', () => this.connect());
        this.peer.on('disconnected', () => this.peer.reconnect());
        this.peer.on('error', (error) => {
            console.warn('Remote error:', error.type, error);
            this.setStatus(error.type === 'peer-unavailable' ? 'Waiting for the base...' : 'Connection error. Retrying...');
            this.retry();
        });
    }

    connect() {
        if (this.stopped || !this.peer) return;
        const conn = this.peer.connect(this.baseId, { reliable: true });
        this.conn = conn;
        conn.on('open', () => {
            this.setStatus('Connected');
            conn.send({ type: 'hello', phone: this.phone, name: this.name });
        });
        conn.on('data', (message) => this.onMessage(message));
        conn.on('close', () => {
            if (this.conn !== conn) return;
            this.conn = null;
            this.setStatus('Disconnected. Reconnecting...');
            this.retry();
        });
    }

    retry() {
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => this.connect(), PhoneRemotePage.RETRY_MS);
    }

    onMessage(message) {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'tags') {
            const tags = message.tags || [];
            this.renderButtons(tags);
            PhoneRemote.chips(this.chipsEl, message.all || tags, tags.map(t => t.label),
                (on) => this.conn && this.conn.open && this.conn.send({ type: 'letters', tags: on }));
        }
        else if (message.type === 'name') this.setName(message.name, false);
        else if (message.type === 'disabled') {
            this.disabled = Boolean(message.disabled);
            this.buttonsEl.classList.toggle('disabled', this.disabled);
            this.setStatus(this.disabled ? 'Disabled on the base' : 'Connected');
        } else if (message.type === 'tagged') {
            this.setStatus(this.disabled ? 'Disabled on the base' : message.count > 0
                ? `Tagged ${message.label} (${message.count} camera${message.count === 1 ? '' : 's'})`
                : `Not tagged: no camera is recording`);
        }
    }

    /**
     * The device's name, as far as the browser tells: the model on Chrome
     * for Android ("Pixel 7"), else the kind of device ("iPhone").
     * Browsers never tell the name the owner gave the phone.
     */
    static async deviceName(nav = navigator) {
        try {
            const { model } = await nav.userAgentData.getHighEntropyValues(['model']);
            if (model) return model;
        } catch (error) {
            // Not Chromium, or not allowed: look at the user agent
        }
        const ua = nav.userAgent || '';
        const android = ua.match(/Android [^;)]*; (?:[a-z]{2}[-_][a-z]{2}; )?([^;)]+?)(?: Build\/[^;)]*)?\)/i);
        if (android && android[1] !== 'K') return android[1].trim();
        const kind = ua.match(/iPhone|iPad|iPod|Android/);
        return kind ? kind[0] : 'Phone';
    }

    /** No name yet: the device's, unless the user typed one meanwhile. */
    async nameFromDevice() {
        const name = await PhoneRemotePage.deviceName();
        if (this.name === 'Phone') this.setName(name, true);
    }

    async toggleFullscreen() {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        } catch (error) {
            console.warn('Fullscreen failed:', error);
        }
    }

    updateFullscreenButton() {
        const on = Boolean(document.fullscreenElement);
        this.fullscreenBtn.querySelector('.material-icons').textContent = on ? 'fullscreen_exit' : 'fullscreen';
        this.fullscreenBtn.title = on ? 'Exit Fullscreen' : 'Toggle Fullscreen';
    }

    /** A new name: kept here; from the user also sent to the base. */
    setName(name, send) {
        const clean = PhoneRemote.cleanName(name);
        if (!clean) {
            this.nameInput.value = this.name;
            return;
        }
        this.name = clean;
        this.nameInput.value = clean;
        this.store();
        if (send && this.conn && this.conn.open) this.conn.send({ type: 'name', phone: this.phone, name: clean });
    }

    /**
     * Columns for `count` buttons: 1 → 1, 2 → 2, 3-4 → 2 × 2, 5-6 → 2 × 3;
     * more: 3 wide. Turned sideways: 2 rows (10 → 5 × 2).
     */
    static columns(count, landscape) {
        if (count <= 2) return Math.max(1, count);
        if (landscape) return count <= 4 ? 2 : Math.ceil(count / 2);
        return count <= 6 ? 2 : 3;
    }

    layout() {
        const landscape = window.innerWidth > window.innerHeight;
        this.buttonsEl.style.setProperty('--columns', PhoneRemotePage.columns(this.buttonsEl.children.length, landscape));
    }

    renderButtons(tags) {
        this.buttonsEl.innerHTML = '';
        for (const { label, color, name } of tags) {
            const button = document.createElement('button');
            button.className = 'phone-remote-tag';
            button.dataset.label = label;
            button.textContent = name ? `${label} · ${name}` : `Tag ${label}`;
            button.toggleAttribute('data-no-i18n', Boolean(name));
            if (color) button.style.background = color;
            button.addEventListener('click', () => this.tag(label));
            this.buttonsEl.appendChild(button);
        }
        this.layout();
    }

    tag(label) {
        if (!this.conn || !this.conn.open) {
            this.setStatus('Not connected');
            return;
        }
        this.conn.send({ type: 'tag', label });
        if (navigator.vibrate) navigator.vibrate(40);
    }

    setStatus(text) {
        this.statusEl.textContent = text;
    }
}
