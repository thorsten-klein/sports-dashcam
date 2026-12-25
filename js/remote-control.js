/**
 * RemoteControlSettings - Settings → Remote control: the gamepads and the
 * phone remotes. Each has a name (shown on its scenes, and as a filter in the
 * scene list) and scenes all recording cameras or one camera.
 * A phone is added with "Add phone remote": a dialog shows the QR code.
 */
class RemoteControlSettings {
    constructor(app) {
        this.app = app;
        this.dialog = document.getElementById('addRemoteDialog');
        document.getElementById('addPhoneRemoteBtn').addEventListener('click', () => this.openAdd());
        document.getElementById('closeAddRemote').addEventListener('click', () => this.closeAdd());
        document.getElementById('doneAddRemote').addEventListener('click', () => this.closeAdd());
    }

    /** The tab was opened: listen for phones (the known ones come back), show the lists. */
    open() {
        this.app.remoteHub.start();
        this.render();
    }

    /** "Add phone remote": the code to scan, in a dialog over the settings. */
    openAdd() {
        const hub = this.app.remoteHub;
        hub.start();
        const link = PhoneRemote.url(hub.baseId);
        const linkEl = document.getElementById('remoteLink');
        linkEl.href = link;
        linkEl.textContent = link;
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        const hint = document.getElementById('remoteHint');
        hint.textContent = local ? 'This page runs on localhost. A phone cannot open it. Use the network address of this device instead.' : '';
        hint.classList.toggle('hidden', !local);
        this.app.cameraController.renderQr(document.getElementById('remoteQr'), link);
        document.getElementById('remoteStatus').textContent = hub.status;
        this.dialog.classList.add('active');
    }

    /** A phone connected: the dialog has done its job. */
    connected(name) {
        if (!this.dialog.classList.contains('active')) return;
        this.closeAdd();
        this.app.showToast(`${name} is connected`);
    }

    closeAdd() {
        this.dialog.classList.remove('active');
    }

    /** The lists (only while the dialog shows them; keeps what is typed). */
    render() {
        document.getElementById('remoteStatus').textContent = this.app.remoteHub.status;
        const pads = document.getElementById('gamepadList');
        const typed = this.read(true);
        // The buttons pressed last stay on the screen
        const pressed = {};
        pads.querySelectorAll('.remote-row').forEach(row => { pressed[row.dataset.pad] = row.querySelector('.remote-pressed').textContent; });

        pads.innerHTML = '';
        const gamepads = this.app.gamepads.pads();
        document.getElementById('gamepadEmpty').classList.toggle('hidden', gamepads.length > 0);
        for (const pad of gamepads) {
            const config = { ...this.app.gamepads.config(pad.index), ...typed.gamepads[pad.index] };
            const row = this.row({ pad: pad.index }, pad.id, 'sports_esports', config, 'Connected');
            row.querySelector('.remote-pressed').textContent = pressed[pad.index] || '';
            pads.appendChild(row);
        }

        const phones = document.getElementById('phoneRemoteList');
        phones.innerHTML = '';
        const remotes = this.app.settings.remotes || {};
        document.getElementById('phoneRemoteEmpty').classList.toggle('hidden', Object.keys(remotes).length > 0);
        for (const key of Object.keys(remotes)) {
            const config = { ...this.app.remoteHub.config(key), ...typed.remotes[key] };
            const connected = this.app.remoteHub.connections.has(key);
            const state = (connected ? 'Connected' : 'Not connected') + (config.disabled ? ' · Disabled' : '');
            const row = this.row({ phone: key }, key, 'smartphone', config, state);
            row.classList.toggle('remote-disabled', config.disabled);
            const toggle = document.createElement('button');
            toggle.className = 'btn btn-secondary btn-small remote-disable';
            toggle.type = 'button';
            toggle.textContent = config.disabled ? 'Enable' : 'Disable';
            toggle.addEventListener('click', () => {
                this.app.remoteHub.setDisabled(key, !config.disabled);
                this.render();
            });
            row.querySelector('.remote-title').appendChild(toggle);
            row.appendChild(this.letterChips(key, config.tags));
            const forget = document.createElement('button');
            forget.className = 'btn btn-secondary btn-small remote-forget';
            forget.type = 'button';
            forget.textContent = 'Remove';
            forget.addEventListener('click', () => {
                this.app.remoteHub.forget(key);
                this.render();
            });
            row.querySelector('.remote-title').appendChild(forget);
            phones.appendChild(row);
        }
    }

    /** The scene buttons a phone shows: a chip per letter switched on; a tap takes it off the phone or puts it back. */
    letterChips(key, chosen) {
        const color = (label) => ({ label, color: SportsDashcamApp.SCENE_COLORS[label] });
        const group = document.createElement('div');
        group.className = 'form-group remote-letters';
        group.innerHTML = '<label>Scene buttons on the phone</label><div class="remote-chips"></div>';
        PhoneRemote.chips(group.querySelector('.remote-chips'), this.app.settings.enabledTags.map(color), chosen,
            (on) => this.app.remoteHub.setScenes(key, on));
        return group;
    }

    /** One device: what it is, its state, its name and its camera. */
    row(data, model, icon, { name, cameraId }, state) {
        const cameras = this.app.cameraManager.getAllCameras();
        const row = document.createElement('div');
        row.className = 'remote-row';
        Object.assign(row.dataset, data);
        row.innerHTML = `
            <div class="remote-title">
                <span class="material-icons">${icon}</span>
                <span class="remote-model" title="${Utils.escapeHtml(model)}">${Utils.escapeHtml(model)}</span>
                <span class="remote-state">${state}</span>
                <span class="remote-pressed"></span>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Name (shown on its scenes)</label>
                    <input type="text" class="remote-name" maxlength="40">
                </div>
                <div class="form-group">
                    <label>Scenes</label>
                    <select class="remote-camera">
                        <option value="">All recording cameras</option>
                        ${cameras.map(c => `<option value="${Utils.escapeHtml(c.id)}">${Utils.escapeHtml(c.name)}</option>`).join('')}
                    </select>
                </div>
            </div>`;
        const nameInput = row.querySelector('.remote-name');
        const cameraSelect = row.querySelector('.remote-camera');
        nameInput.value = name;
        // A removed camera: all recording cameras again
        cameraSelect.value = cameras.some(c => c.id === cameraId) ? cameraId : '';
        // What was shown: a change by the user is kept when the list is shown again
        nameInput.dataset.shown = nameInput.value;
        cameraSelect.dataset.shown = cameraSelect.value;
        return row;
    }

    /**
     * What the rows say now: { gamepads, remotes }, each by pad number or
     * phone key. `edited`: only what the user changed (a name from the
     * phone is shown then, unless the user is typing one).
     */
    read(edited = false) {
        const out = { gamepads: {}, remotes: {} };
        document.querySelectorAll('.remote-row').forEach(row => {
            const name = row.querySelector('.remote-name');
            const camera = row.querySelector('.remote-camera');
            const config = {};
            if (!edited || name.value !== name.dataset.shown) config.name = PhoneRemote.cleanName(name.value);
            if (!edited || camera.value !== camera.dataset.shown) config.cameraId = camera.value || null;
            if (row.dataset.pad !== undefined) out.gamepads[row.dataset.pad] = config;
            else out.remotes[row.dataset.phone] = config;
        });
        return out;
    }

    /** Save: keep the rows; a phone renamed here gets its new name. */
    save() {
        const { gamepads, remotes } = this.read();
        const settings = this.app.settings;
        settings.gamepads = { ...(settings.gamepads || {}), ...gamepads };
        const before = settings.remotes || {};
        const after = { ...before };
        for (const [key, config] of Object.entries(remotes)) {
            // An empty name keeps the old one
            after[key] = { ...before[key], ...config, name: config.name || this.app.remoteHub.config(key).name };
            if (before[key] && after[key].name !== before[key].name) this.app.remoteHub.rename(key, after[key].name);
        }
        settings.remotes = after;
        this.app.remoteHub.sendScenes();
    }
}
