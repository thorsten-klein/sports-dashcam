/**
 * Phone remotes: a phone shows big scene buttons and scenes on the base (this
 * page on the PC or tablet). The phone opens "?remote=<base id>" by
 * scanning the QR code in Settings → Remote control.
 *
 * Each phone has its own key (kept on the phone) and a name the user
 * picks. The name is the same on both sides: a change on the phone goes to
 * the base, a change in the base's settings goes to the phone. Each scene
 * says which phone made it.
 *
 * Messages (PeerJS data connection, phone → base):
 *   { type: 'hello', phone, name }  on connect
 *   { type: 'name', phone, name }   renamed on the phone
 *   { type: 'tag', label }
 *   { type: 'event', typeId, teamId, players, ago }  a phase or event, `ago` ms before now; or { endGroup }: end the phase of a bar,
 *                                               or { teamId, out, into, ago }: a substitution
 *   { type: 'letters', tags }       the scene buttons chosen on the phone (null: all)
 * base → phone:
 *   { type: 'tags', tags, all, events }         its scene buttons, all letters switched on: [{ label, color }],
 *                                               and the bars, types, teams and who is on the court (LiveEvents.remoteSetup)
 *   { type: 'event', result, name, team }       the answer to an event (LiveEvents.addRemote)
 *   { type: 'recording', on }                   its camera (or any) records, or not
 *   { type: 'name', name }                      renamed in the base's settings
 *   { type: 'saved', label, count }            count: cameras saved (0: none recording)
 *   { type: 'disabled', disabled }              switched off (or on again) in the base's settings
 */
const PhoneRemote = {
    /** Link for a phone remote of this base. */
    url(baseId) {
        return `${location.origin}${location.pathname}?remote=${encodeURIComponent(baseId)}`;
    },

    /**
     * Chips to choose scene buttons: one per letter in `all` ([{ label, color }]),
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
    static CHECK_MS = 2000; // how often to look for other event types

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
     * cameras), switched off, and its scene letters (null: all switched on).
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
        clearInterval(this.checkTimer);
        this.checkTimer = setInterval(() => this.checkEvents(), RemoteHub.CHECK_MS);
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
                    this._sendScenes(conn, key);
                    this.sendRecording();
                    if (this.config(key).disabled) conn.send({ type: 'disabled', disabled: true });
                    this.status = `${this.config(key).name} is connected.`;
                    this.app.remoteControl.connected(this.config(key).name);
                }
                this.app.remoteControl.render();
            } else if (message.type === 'letters' && key) {
                // Only letters switched on here; all of them: null
                const enabled = this.app.settings.enabledTags;
                const on = Array.isArray(message.tags) ? enabled.filter(label => message.tags.includes(label)) : enabled;
                this.setScenes(key, on.length === enabled.length ? null : on);
                this.app.remoteControl.render();
            } else if (message.type === 'tag' && key) {
                this._addScene(key, message.label, conn);
            } else if (message.type === 'event' && key) {
                this._event(key, message, conn);
            }
        });
        conn.on('close', () => {
            if (!key || this.connections.get(key) !== conn) return;
            this.connections.delete(key);
            this.app.remoteControl.render();
        });
    }

    async _addScene(key, label, conn) {
        let count = 0;
        const { name, cameraId, disabled } = this.config(key);
        if (!disabled && this.letters(key).includes(label)) {
            count = await this.app.recordingController.addSceneToAllCameras(label, Date.now(), { by: name, cameraId });
        }
        if (conn.open) conn.send({ type: 'withScenes', label, count });
    }

    /** A phase or event from a phone, for the videos being recorded. */
    _event(key, message, conn) {
        const { name, cameraId, disabled } = this.config(key);
        const answer = disabled ? { result: 'none' } : this.app.remoteEvents.addRemote(message, cameraId, name);
        if (conn.open) conn.send({ type: 'event', ...answer });
        if (answer.result === 'unknown') this._sendScenes(conn, key); // it has old buttons
    }

    /**
     * Other event types, teams, preset or players on the court, or another recording: the phones
     * that show something else now get their new buttons.
     */
    checkEvents() {
        const state = JSON.stringify([Analysis.nextSetup(), [...this.app.recordingStartTimes]]) + localStorage.getItem(Analysis.STORAGE_KEY);
        if (state === this.eventsState) return;
        this.eventsState = state;
        this.connections.forEach((conn, key) => {
            if (JSON.stringify(this.app.remoteEvents.remoteSetup(this.config(key).cameraId)) !== conn.eventsSent) this._sendScenes(conn, key);
        });
    }

    _save(key, changes) {
        const remotes = { ...(this.app.settings.remotes || {}) };
        remotes[key] = { ...this.config(key), ...remotes[key], ...changes };
        this.app.settings.remotes = remotes;
        this.app.settingsController.saveToStorage();
    }

    _sendScenes(conn, key) {
        const color = (label) => ({ label, color: SportsDashcamApp.SCENE_COLORS[label], name: this.app.sceneName(label) });
        const scenes = this.letters(key).map(color);
        const events = this.app.remoteEvents.remoteSetup(this.config(key).cameraId);
        conn.eventsSent = JSON.stringify(events);
        if (conn.open) conn.send({ type: 'tags', tags: scenes, all: this.app.settings.enabledTags.map(color), events });
    }

    /** The scene letters changed in the settings: tell all phones. */
    sendScenes() {
        this.connections.forEach((conn, key) => this._sendScenes(conn, key));
        this.sendRecording(); // it can have another camera now
    }

    /** Tell each phone if its camera (or any) records, when that is new for it. */
    sendRecording() {
        this.connections.forEach((conn, key) => {
            const { cameraId } = this.config(key);
            const on = [...this.app.videoRecorders].some(([id, recorder]) => recorder.isRecording && (!cameraId || id === cameraId));
            if (!conn.open || conn.recordingSent === on) return;
            conn.recordingSent = on;
            conn.send({ type: 'recording', on });
        });
    }

    /** The letters chosen for one phone (null: all); it gets its new buttons. */
    setScenes(key, scenes) {
        this._save(key, { tags: scenes });
        const conn = this.connections.get(key);
        if (conn) this._sendScenes(conn, key);
    }

    /** Renamed in the base's settings: tell the phone. */
    rename(key, name) {
        const conn = this.connections.get(key);
        if (conn && conn.open) conn.send({ type: 'name', name });
    }

    /** Switch a phone off (its taps do not save scenes) or on again; it hears it. */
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
 * PhoneRemotePage - the phone side: a status line, the team and two tabs
 * of big buttons. Scenes: one per scene letter. Scenes: the phases and events.
 * The layout of each tab can be edited (RemoteLayout). Connects again by itself when the link drops.
 */
class PhoneRemotePage {
    static KEY = 'sportsDashcam_remote'; // { phone, name, tab, team, grouped, askPlayers, layouts } on this phone
    static RETRY_MS = 3000;
    static BRIEF_MS = 4000; // an answer shows this long, then the state again

    constructor(baseId) {
        this.baseId = baseId;
        this.peer = null;
        this.conn = null;
        this.stopped = false;
        const saved = this.load();
        this.phone = saved.phone || PhoneCamera.newPeerId().replace('sdc-', 'phone-');
        this.name = saved.name || 'Phone';
        this.tab = saved.tab === 'tags' ? 'tags' : 'scenes';
        this.team = saved.team || null; // picked above the tabs; null: "None"
        this.grouped = Boolean(saved.grouped); // Events tab: a box for each bar
        this.askPlayers = saved.askPlayers !== false; // after a tap on an event
        this.layouts = saved.layouts || {};
        this.boxes = new Map(); // key: RemoteLayout
        this.editing = false;
        this.scenes = [];
        this.events = new Analysis({ groups: [], types: [], teams: [] }); // the setup of the base
        this.picker = new AnalysisPicker();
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
        window.addEventListener('resize', () => this.shown.forEach(box => box.arrange())); // the phone turned
        [['phoneRemoteGrouped', 'grouped'], ['phoneRemoteAskPlayers', 'askPlayers']].forEach(([id, field]) => {
            const box = document.getElementById(id);
            box.checked = this[field];
            box.addEventListener('change', () => {
                this[field] = box.checked;
                this.store();
                this.render();
            });
        });
        document.querySelectorAll('.phone-remote-tab').forEach(button => button.addEventListener('click', () => this.showTab(button.dataset.tab)));
        this.editBtn = document.getElementById('phoneRemoteEdit');
        const click = (id, run) => document.getElementById(id).addEventListener('click', run);
        click('phoneRemoteEdit', () => this.edit(true));
        click('phoneRemoteDone', () => this.edit(false));
        click('phoneRemoteReset', () => this.shown.forEach(box => box.reset()));
        this.render();
        // Top bar: fullscreen, and the settings (the name)
        const settings = document.getElementById('phoneRemoteSettings');
        const showSettings = (on) => settings.classList.toggle('active', on);
        document.getElementById('settingsBtn').addEventListener('click', () => showSettings(true));
        document.getElementById('phoneRemoteSettingsDone').addEventListener('click', () => showSettings(false));
        settings.addEventListener('click', (e) => { if (e.target === settings) showSettings(false); });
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
        localStorage.setItem(PhoneRemotePage.KEY, JSON.stringify({ phone: this.phone, name: this.name, tab: this.tab, team: this.team, grouped: this.grouped, askPlayers: this.askPlayers, layouts: this.layouts }));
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
            this.recording = undefined; // the base tells it
            this.showState();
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
            const scenes = message.tags || [];
            this.scenes = scenes;
            if (message.events) this.events = new Analysis(message.events); // an old base sends none
            this.render();
            PhoneRemote.chips(this.chipsEl, message.all || scenes, scenes.map(t => t.label),
                (on) => this.conn && this.conn.open && this.conn.send({ type: 'letters', tags: on }));
        }
        else if (message.type === 'name') this.setName(message.name, false);
        else if (message.type === 'disabled') {
            this.disabled = Boolean(message.disabled);
            this.buttonsEl.classList.toggle('disabled', this.disabled);
            this.showState();
        } else if (message.type === 'recording') {
            this.recording = Boolean(message.on);
            this.showState();
        } else if (message.type === 'event') {
            this.showAnswer(PhoneRemotePage.eventText(message));
        } else if (message.type === 'withScenes') {
            this.showAnswer(message.count > 0
                ? `Scene saved: ${message.label} (${message.count} camera${message.count === 1 ? '' : 's'})`
                : `No scene saved: no camera is recording`);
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

    /** The Scenes tab (scene buttons) or the Events tab (phases and events). */
    showTab(tab) {
        this.tab = tab;
        this.store();
        this.render();
    }

    edit(on) {
        this.editBtn.classList.toggle('hidden', on);
        document.getElementById('phoneRemoteEditBar').classList.toggle('hidden', !on);
        this.editing = on;
        this.render();
    }

    render() {
        const scenes = this.tab === 'scenes';
        document.querySelectorAll('.phone-remote-tab').forEach(button => button.classList.toggle('active', button.dataset.tab === this.tab));
        this.chipsEl.classList.toggle('hidden', !scenes);
        this.renderTeams();
        this.renderBoxes(scenes ? [{ key: 'scenes', tiles: this.sceneTiles() }] : this.eventBoxes());
    }

    /** `boxes`: [{ key, title, tiles }]. */
    renderBoxes(boxes) {
        const all = boxes.flatMap(box => box.tiles);
        this.shown = boxes.map(({ key, title, tiles }) => {
            if (!this.boxes.has(key)) {
                this.boxes.set(key, new RemoteLayout(key, this.layouts, () => {
                    this.store();
                    this.render();
                }));
            }
            const box = this.boxes.get(key);
            box.show({ title, tiles, all, editing: this.editing });
            return box;
        });
        this.buttonsEl.replaceChildren(...this.shown.map(({ box }) => box));
    }

    /** The team of the next phases and events: "None" (an event asks for it) or one of the teams. */
    renderTeams() {
        const { teams } = this.events;
        const el = document.getElementById('phoneRemoteTeams');
        el.classList.toggle('hidden', teams.length === 0);
        const note = document.getElementById('phoneRemoteTeamNote');
        note.classList.toggle('hidden', teams.length === 0);
        if (teams.length) note.lastElementChild.textContent = `None: each event asks for its team. Phases are for ${teams[0].name}.`;
        const current = this.events.team(this.team)?.id || null; // it can be gone
        el.replaceChildren(...[{ id: null, name: 'None', color: '#64748b' }, ...teams].map(({ id, name, color }) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'phone-remote-team';
            button.textContent = name;
            TimeshiftPlayer.paintEvent(button, color);
            button.classList.toggle('active', id === current);
            button.setAttribute('aria-pressed', id === current);
            button.addEventListener('click', () => {
                this.team = id;
                this.store();
                this.renderTeams();
            });
            return button;
        }));
    }

    sceneTiles() {
        return this.scenes.map(({ label, color, name }) => ({
            id: label,
            text: name ? `${label} · ${name}` : `Scene ${label}`,
            own: name,
            color,
            press: (button) => button.addEventListener('click', () => this.scene(label))
        }));
    }

    /** The Events tab: one box, or (grouped) one for each bar. */
    eventBoxes() {
        const { groups, teams } = this.events;
        const boxes = groups.map(g => ({ key: `scenes:${g.id}`, title: g.name, tiles: this.eventTiles(g) }));
        // The substitution: with the last bar, the events
        if (teams.length) {
            boxes.at(-1)?.tiles.push({
                id: 'substitution', text: 'Substitution', color: '#0f766e', press: (button) => button.addEventListener('click', () => this.substitute())
            });
        }
        return this.grouped ? boxes : [{ key: 'tags', tiles: boxes.flatMap(box => box.tiles) }];
    }

    /** A button for each phase or event of a bar, and one to end its phase. */
    eventTiles(group) {
        const phaseBars = this.events.groups.filter(g => g.kind === 'phase').length;
        const tap = (run) => (button) => button.addEventListener('click', run);
        const phase = group.kind === 'phase';
        const tiles = this.events.typesOf(group.id).map(type => ({
            id: type.id, text: type.name, color: type.color, press: tap(() => (phase ? this.addPhase(type) : this.addEvent(type)))
        }));
        if (phase) {
            tiles.push({
                id: `end:${group.id}`,
                text: phaseBars > 1 ? `End: ${group.name}` : 'End phase',
                color: '#475569',
                press: tap(() => this.send({ type: 'event', endGroup: group.id }))
            });
        }
        return tiles;
    }

    /** A phase starts at once, for the team above the tabs. None: the own (first) team, like a tap on the base. */
    addPhase(type) {
        const team = this.events.team(this.team) || this.events.teams[0];
        this.send({ type: 'event', typeId: type.id, teamId: team?.id });
    }

    /** Is there something to save scenes? If not, it says why. */
    mayAsk() {
        if (this.disabled) return false;
        if (!this.conn?.open) this.setStatus('Not connected');
        else if (this.recording === false) this.showAnswer(PhoneRemotePage.eventText({ result: 'none' }));
        else return true;
        return false;
    }

    /** Who goes out and who comes in: asks like the base. */
    async substitute() {
        if (!this.mayAsk()) return;
        const start = Date.now();
        const team = this.events.team(this.team);
        // Now: after all changes so far
        const picked = await this.picker.open({
            mode: 'sub', title: 'Substitution', analysis: this.events, time: Infinity, teamId: (team || this.events.teams[0]).id, onlyTeam: Boolean(team)
        });
        if (picked && picked.out.length + picked.into.length) this.send({ type: 'event', ...picked, ago: Date.now() - start });
    }

    /**
     * An event: asks for the team (not if one is picked above the tabs) and the
     * players (not if that is off in the settings). Its time is the time of the
     * tap. Cancel: no event.
     */
    async addEvent(type) {
        if (!this.mayAsk()) return;
        const start = Date.now();
        const { teams } = this.events;
        const team = this.events.team(this.team);
        let picked = {};
        if (teams.length && this.askPlayers) {
            picked = await this.picker.open({ mode: 'involved', title: `Who? ${type.name}`, analysis: this.events, teamId: (team || teams[0]).id, onlyTeam: Boolean(team) });
        } else if (team) {
            picked = { teamId: team.id };
        } else if (teams.length) {
            picked = await this.picker.open({ mode: 'team', title: `Which team? ${type.name}`, analysis: this.events });
        }
        if (picked) this.send({ type: 'event', typeId: type.id, ...picked, ago: Date.now() - start });
    }

    /** The base's answer to a phase or event. */
    static eventText({ result, name, team }) {
        if (result === 'none') return 'No scene saved: no camera is recording';
        if (result === 'unknown') return 'Not added: this button is gone on the base';
        if (result === 'idle') return 'No phase to end';
        if (result === 'already') return `Already ${name}`;
        return team ? `Added: ${name} · ${team}` : `Added: ${name}`;
    }

    scene(label) {
        this.send({ type: 'tag', label });
    }

    /** To the base, with a short buzz. */
    send(message) {
        if (!this.conn || !this.conn.open) {
            this.setStatus('Not connected');
            return;
        }
        this.conn.send(message);
        if (navigator.vibrate) navigator.vibrate(40);
    }

    /** Connected: is it ready to save scenes? */
    showState() {
        if (this.disabled) this.setStatus('Disabled on the base');
        else if (this.recording) this.setStatus('Connected and Recording. Ready for scenes.', 'ready');
        else this.setStatus('Connected. Not recording.'); // also until the base tells it
    }

    /** An answer of the base: for some seconds, then the state again. */
    showAnswer(text) {
        if (this.disabled) return;
        this.setStatus(text, this.recording ? 'ready' : 'waiting');
        this.stateTimer = setTimeout(() => this.showState(), PhoneRemotePage.BRIEF_MS);
    }

    /** `state`: 'ready' (green), 'waiting' (yellow) or 'off' (red). Without a connection it is always red. */
    setStatus(text, state = 'waiting') {
        clearTimeout(this.stateTimer);
        this.statusEl.dataset.state = this.conn?.open ? state : 'off';
        this.statusEl.textContent = text;
    }
}
