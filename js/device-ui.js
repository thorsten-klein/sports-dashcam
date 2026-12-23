/**
 * DeviceUI - all the user sees of linked devices:
 * - Settings → Linked devices: the name of this device, link one (show the
 *   code or scan it), the list
 * - Full Videos → Import ... → From linked device
 * - Video Settings → Sync with, and the state in the list of videos
 * - the conflicts: what to keep
 */
class DeviceUI {
    static FIELDS = {
        filename: 'Name', notes: 'Notes', name: 'Name', color: 'Color', key: 'Key', time: 'Time', typeId: 'Event', teamId: 'Team',
        players: 'Players', note: 'Note', pre: 'Seconds before', post: 'Seconds after', duration: 'Duration', freeze: 'Freeze', off: 'Switched off',
        points: 'Position', text: 'Text', width: 'Line width', calibration: 'Field', label: 'Category', number: 'Number', library: 'Team of the settings',
        details: 'Event', kind: 'Kind', groupId: 'Bar', rule: 'Rule', freezeId: 'Drawing'
    };

    static KINDS = {
        events: 'Event', lineups: 'Players on the court', types: 'Event type', groups: 'Bar', teams: 'Team', players: 'Player', collections: 'Collection',
        freezes: 'Drawing', shapes: 'Shape', voices: 'Voice overlay', field: 'Field', video: 'Video', tags: 'Live scene', imported: 'Live scene'
    };

    constructor(app, sync) {
        this.app = app;
        this.sync = sync;
        this.links = sync.links;
        const by = (id) => document.getElementById(id);
        const click = (id, run) => by(id).addEventListener('click', run);
        this.list = by('deviceList');
        this.nameInput = by('deviceName');
        this.linkDialog = by('linkDeviceDialog');
        this.importDialog = by('deviceImportDialog');
        this.importList = by('deviceImportList');
        this.importDevice = by('deviceImportDevice');
        this.importDevice.addEventListener('change', () => this.showVideos());
        this.syncDialog = by('syncDialog');
        this.syncList = by('syncList');
        this.syncDevices = by('itemSyncDevices');

        this.nameInput.addEventListener('change', () => {
            this.links.rename(this.nameInput.value);
            this.nameInput.value = this.links.state.name;
        });
        click('showLinkCode', () => this.showCode());
        click('scanLinkCode', () => this.scan());
        ['closeLinkDevice', 'doneLinkDevice'].forEach(id => click(id, () => this.closeCode()));
        ['closeDeviceImport', 'cancelDeviceImport'].forEach(id => click(id, () => this.importDialog.classList.remove('active')));
        ['closeSyncDialog', 'doneSyncDialog'].forEach(id => click(id, () => this.syncDialog.classList.remove('active')));
        click('syncAllMine', () => this.keepAll(true));
        click('syncAllOther', () => this.keepAll(false));
        click('itemSyncBack', () => this.goBack());

        this.links.onChange = () => this.render();
        this.links.onPaired = (id) => {
            this.closeCode();
            this.app.showToast(`Linked with "${this.links.name(id)}"`);
        };
        this.links.onRemoved = (name) => Modal.alert(`"${name}" removed the link with this device. No data is lost. But from now on, changes are not synced between the two devices any more.`, { title: 'Device unlinked' });
        this.sync.onChange = () => this.renderStates();
    }

    // ── Settings → Linked devices ──────────────────────────────────────────

    open() {
        this.nameInput.value = this.links.state.name;
        this.links.start();
        this.render();
    }

    render() {
        const devices = this.links.list();
        document.getElementById('deviceEmpty').classList.toggle('hidden', devices.length > 0);
        document.getElementById('linkDeviceStatus').textContent = this.links.status || '';
        this.list.replaceChildren(...devices.map(({ id, name, connected }) => {
            const row = document.createElement('div');
            row.className = 'remote-row device-row';
            row.dataset.device = id;
            row.innerHTML = `
                <div class="remote-title">
                    <span class="material-icons">devices</span>
                    <span class="remote-model" data-no-i18n></span>
                    <span class="remote-state">${connected ? 'Connected' : 'Not connected'}</span>
                    <button type="button" class="btn btn-secondary btn-small">Remove</button>
                </div>`;
            row.classList.toggle('connected', connected);
            row.querySelector('.remote-model').textContent = name;
            row.querySelector('button').addEventListener('click', () => this.remove(id, name));
            return row;
        }));
        this.renderStates();
    }

    async remove(id, name) {
        if (!(await Modal.confirm(`Remove "${name}"? Videos are not synced with it any more. They stay on both devices.`, { title: 'Linked devices', ok: 'Remove', danger: true }))) return;
        this.links.unlink(id);
    }

    /** This device shows the code, the other one scans it. */
    showCode() {
        this.links.start();
        const link = this.links.newLink();
        const text = document.getElementById('deviceLink');
        text.href = link;
        text.textContent = link;
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        document.getElementById('deviceLinkHint').classList.toggle('hidden', !local);
        this.app.cameraController.renderQr(document.getElementById('deviceQr'), link);
        this.linkDialog.classList.add('active');
    }

    closeCode() {
        this.links.endLink();
        this.linkDialog.classList.remove('active');
    }

    /** The other device shows the code, this one scans it. */
    async scan() {
        const text = await this.app.qrScanner.scan({ facingMode: 'environment' });
        if (text === null) return;
        const target = DeviceLinks.parse(text);
        if (!target) {
            await Modal.alert('This is not the code of a device. Open Settings → Linked devices → Show QR code on the other device.', { title: 'Link device' });
            return;
        }
        await this.askName(target);
    }

    /** Before the link: the name of this device. The other one shows it when it asks its user. */
    async askName(target) {
        const name = await Modal.prompt('Link this device with the one that shows the code? Then they can share videos. The name of this device, shown on the other one:',
            { title: 'Link device', value: this.links.state.name, ok: 'Link', maxLength: 40, check: () => '' }); // no empty name
        if (name === null) return;
        this.links.rename(name);
        this.nameInput.value = this.links.state.name;
        await this.link(target);
    }

    /** Link with the device that shows the code (scanned here, or opened as a link "?link="). */
    async link(target) {
        this.app.showToast('Now confirm on the other device', 60000);
        try {
            const id = await this.links.link(target);
            this.app.showToast(`Linked with "${this.links.name(id)}"`);
        } catch (error) {
            this.app.toastController.hide();
            await Modal.alert(error.message, { title: 'Link device' });
        }
    }

    /** The page was opened with the link of a QR code. */
    async openLink(target) {
        history.replaceState(null, '', location.pathname);
        if (target) await this.askName(target);
    }

    // ── Import ... → From linked device ────────────────────────────────────

    openImport() {
        this.importDialog.classList.add('active');
        const devices = this.links.list();
        // The one of the last time, else one that is connected
        const pick = Utils.fillPick(this.importDevice, devices, devices.find(d => d.connected) || devices[0]);
        document.getElementById('deviceImportPick').classList.toggle('hidden', !pick);
        if (!pick) {
            this.importList.replaceChildren(this.importNote('No device is linked. Link one in Settings → Linked devices.'));
            return null;
        }
        return this.showVideos();
    }

    importNote(text) {
        const p = document.createElement('p');
        p.className = 'phone-import-note';
        p.textContent = text;
        return p;
    }

    /** The full videos of the device in the dropdown. */
    async showVideos() {
        const id = this.importDevice.value;
        const { name, connected } = this.links.list().find(d => d.id === id);
        if (!connected) {
            this.importList.replaceChildren(this.importNote(`${name} is not connected. Open the app there.`));
            return;
        }
        this.importList.replaceChildren(this.importNote('Asking the device ...'));
        let rows;
        try {
            rows = (await this.links.ask(id, 'videos')).map(video => this.importRow(id, name, video));
            if (!rows.length) rows = [this.importNote(`${name} has no full videos.`)];
        } catch (error) {
            rows = [this.importNote(`${name}: ${error.message}`)];
        }
        if (this.importDevice.value !== id) return; // another one was picked meanwhile
        this.importList.replaceChildren(...rows);
        await this.loadThumbnails(id, rows.filter(row => row.dataset.clip));
    }

    importRow(device, deviceName, video) {
        const { clipId } = video;
        const row = document.createElement('div');
        row.className = 'phone-import-row device-import-row';
        row.dataset.clip = clipId;
        row.innerHTML = `
            <img class="device-import-thumbnail" alt="">
            <div class="phone-import-info"><strong data-no-i18n></strong><small></small></div>
            <div class="device-import-buttons">
                <button type="button" class="btn btn-primary btn-small" data-import><span class="material-icons">download</span><span>Import</span></button>
                <button type="button" class="btn btn-secondary btn-small hidden" data-abort><span class="material-icons">close</span><span>Abort</span></button>
            </div>`;
        const date = new Date(video.timestamp);
        const seconds = Math.round(video.duration || 0);
        row.querySelector('strong').textContent = video.name;
        row.querySelector('small').textContent = `${deviceName} · ${Utils.formatDate(date)} ${Utils.formatTime(date)} · ${Math.floor(seconds / 60)} min ${seconds % 60} s · ${Utils.formatBytes(video.size || 0)}`;
        const button = row.querySelector('[data-import]');
        const abort = row.querySelector('[data-abort]');
        const label = button.lastElementChild;
        // A copy goes on when the dialog is closed: opened again, the new row shows it
        const show = () => {
            const copy = this.sync.copies.get(clipId);
            const here = Boolean(this.sync.video(clipId));
            button.disabled = Boolean(copy) || here;
            abort.classList.toggle('hidden', !copy || (copy.total > 0 && copy.done === copy.total)); // all is here: too late
            abort.disabled = Boolean(copy?.stop);
            if (copy) label.textContent = copy.total ? `${Math.floor(copy.done / copy.total * 100)} %` : '0 %';
            else label.textContent = here ? 'Here already' : 'Import';
        };
        show();
        if (this.sync.copies.has(clipId)) this.sync.copies.get(clipId).shows.add(show);
        abort.addEventListener('click', () => {
            this.sync.abortImport(clipId);
            show();
        });
        button.addEventListener('click', async () => {
            try {
                const copied = this.sync.importVideo(device, clipId);
                this.sync.copies.get(clipId).shows.add(show);
                show();
                await copied;
                label.textContent = 'Done';
                this.app.showToast(`"${video.name}" is copied`);
            } catch (error) {
                if (error.name !== 'AbortError') label.textContent = 'Go on'; // what is here already stays
                this.app.showToast(DeviceSync.failText(error), 6000);
            }
        });
        return row;
    }

    /** The pictures come after the list, one by one. Without one (e.g. an older app there) the row stays as it is. */
    async loadThumbnails(device, rows) {
        for (const row of rows) {
            if (!row.isConnected) return; // another device was picked
            const picture = await this.links.ask(device, 'thumbnail', { clipId: row.dataset.clip }).catch(() => null);
            if (String(picture).startsWith('data:image/')) row.querySelector('img').src = picture;
        }
    }

    // ── Video Settings → Sync with ─────────────────────────────────────────

    /** The dialog opened (again) for this video. */
    async showSettings(clipId, isFullVideo) {
        document.getElementById('itemSync').classList.toggle('hidden', !isFullVideo);
        if (!isFullVideo) return;
        const devices = this.links.list();
        this.syncDevices.replaceChildren(...devices.map(({ id, name }) => {
            const row = document.createElement('div');
            row.className = 'sync-device-row';
            row.dataset.device = id;
            row.innerHTML = `
                <button type="button" class="sync-device">
                    <span class="material-icons"></span>
                    <span class="sync-device-text"><strong data-no-i18n></strong><small class="sync-settings-state"></small></span>
                </button>
                <button type="button" class="btn btn-primary btn-small hidden" data-conflicts>Solve conflicts</button>`;
            row.querySelector('strong').textContent = name;
            row.querySelector('.sync-device').addEventListener('click', () => this.toggleDevice(row, id));
            row.querySelector('[data-conflicts]').addEventListener('click', () => this.openConflicts(clipId, id));
            return row;
        }));
        document.getElementById('itemSyncNone').classList.toggle('hidden', devices.length > 0);
        await this.renderSettingsState(clipId);
    }

    /** Each linked device: a button, grey when this video is not synced with it. */
    async renderSettingsState(clipId) {
        for (const row of this.syncDevices.children) {
            const status = await this.sync.status(clipId, row.dataset.device);
            const button = row.firstElementChild;
            button.setAttribute('aria-pressed', String(Boolean(status)));
            button.querySelector('.material-icons').textContent = status ? 'sync' : 'sync_disabled';
            const text = button.querySelector('small');
            text.textContent = status?.text || 'Off';
            text.dataset.state = status?.kind || '';
            row.lastElementChild.classList.toggle('hidden', status?.kind !== 'conflict');
        }
        document.getElementById('itemSyncBack').classList.toggle('hidden', !this.sync.lastMerge(clipId));
    }

    /** Sync on or off with one device. The others stay as they are. */
    async toggleDevice(row, device) {
        const { clipId } = this.app.itemSettings;
        const button = row.firstElementChild;
        button.disabled = true;
        try {
            if (this.sync.pair(clipId, device)?.on) await this.sync.disable(clipId, device);
            else await this.sync.enable(clipId, device);
        } catch (error) {
            await this.sync.disable(clipId, device);
            await Modal.alert(error.message, { title: 'Sync' });
        }
        button.disabled = false;
        await this.renderSettingsState(clipId);
    }

    async goBack() {
        const settings = this.app.itemSettings;
        const { clipId } = settings;
        const { at } = this.sync.lastMerge(clipId).before;
        const ok = await Modal.confirm('Go back to how this video was here before the last merge? The devices it is synced with then get this state too.', { title: 'Sync', ok: 'Go back', danger: true });
        if (!ok) return;
        settings.close();
        await this.sync.goBack(clipId);
        this.app.showToast(`The state before the merge of ${Utils.formatTime(new Date(at))} is back`);
    }

    // ── The list of videos ─────────────────────────────────────────────────

    /** The state of each synced video in its row; a conflict: a button. */
    async renderStates() {
        for (const clipId of new Set([...this.sync.syncs.values()].map(s => s.clipId))) {
            const video = this.sync.video(clipId);
            const row = video && document.getElementById(`fullvideo-${video.id}`);
            if (row) await this.showState(row, clipId);
        }
        const settings = this.app.itemSettings;
        if (settings.record && settings.isFullVideo) await this.renderSettingsState(settings.clipId);
        if (this.syncDialog.classList.contains('active')) await this.renderConflicts();
    }

    /** The row of a video: one line for each device it is synced with. */
    async showState(row, clipId) {
        for (const { device } of this.sync.pairs(clipId)) this.renderState(row, clipId, device, await this.sync.status(clipId, device));
    }

    renderState(row, clipId, device, status) {
        const old = row.querySelector(`.sync-state[data-device="${device}"]`);
        if (!status) {
            old?.remove();
            return;
        }
        if (old?.dataset.state === status.kind && old.dataset.text === status.text) return;
        const conflict = status.kind === 'conflict';
        const el = document.createElement(conflict ? 'button' : 'div');
        el.className = `scene-info-row sync-state${conflict ? ' btn btn-small' : ''}`;
        el.dataset.device = device;
        el.dataset.state = status.kind;
        el.dataset.text = status.text;
        const icon = { conflict: 'sync_problem', away: 'cloud_off', error: 'sync_problem', ok: 'sync', busy: 'schedule' }[status.kind];
        el.innerHTML = `<span class="material-icons">${icon}</span><span></span>`;
        el.lastChild.textContent = status.text;
        if (conflict) {
            el.type = 'button';
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                this.openConflicts(clipId, device);
            });
        }
        if (old) old.replaceWith(el);
        else row.querySelector('.scene-info').append(el);
    }

    // ── Conflicts ──────────────────────────────────────────────────────────

    async openConflicts(clipId, device) {
        Object.assign(this, { clipId, device });
        // Its settings would keep the video from syncing
        if (this.app.itemSettings.clipId === clipId) this.app.itemSettings.close();
        await this.renderConflicts();
        this.app.toastController.hide(); // it would cover the choices
        this.syncDialog.classList.add('active');
    }

    async renderConflicts() {
        const { clipId, device } = this;
        const { conflicts } = this.sync.pair(clipId, device);
        const name = this.links.name(device);
        const connected = this.links.connections.has(device);
        const records = this.sync.video(clipId) ? await this.sync.records(clipId) : {};
        const mine = this.sync.side(device);
        const theirs = mine === 'a' ? 'b' : 'a';
        document.getElementById('syncTitle').textContent = this.sync.video(clipId)?.filename || '';
        document.getElementById('syncAway').classList.toggle('hidden', connected || !conflicts.length);
        document.getElementById('syncEmpty').classList.toggle('hidden', conflicts.length > 0);
        document.getElementById('syncAll').classList.toggle('hidden', conflicts.length < 2);
        const other = document.getElementById('syncAllOther');
        other.lastElementChild.textContent = `All from ${name}`;
        ['syncAllMine', 'syncAllOther'].forEach(id => { document.getElementById(id).disabled = !connected; });
        this.syncList.replaceChildren(...conflicts.map(conflict => {
            const about = this.describe(conflict, records);
            const box = document.createElement('div');
            box.className = 'sync-conflict';
            box.innerHTML = `
                <div class="sync-conflict-title"><strong data-no-i18n></strong><button type="button" class="btn btn-secondary btn-small sync-show">Show</button></div>
                <small class="sync-before"></small>
                <div class="sync-choice">
                    <button type="button" class="sync-pick" data-side="mine"><small>This device</small><span data-no-i18n></span></button>
                    <button type="button" class="sync-pick" data-side="other"><small data-no-i18n></small><span data-no-i18n></span></button>
                </div>
                <small class="sync-held"></small>`;
            box.querySelector('strong').textContent = about.title;
            box.querySelector('.sync-before').textContent = about.before === null ? '' : `Before: ${about.before}`;
            const [first, second] = box.querySelectorAll('.sync-pick');
            // A color: also shown, its number says little
            [first, second].forEach((button, i) => button.lastChild.style.setProperty('--swatch', conflict[i ? theirs : mine]));
            box.classList.toggle('is-color', conflict.field === 'color');
            first.lastChild.textContent = about[mine];
            second.firstChild.textContent = name;
            second.lastChild.textContent = about[theirs];
            box.querySelector('.sync-held').textContent = conflict.held.length ? `${conflict.held.length} more change${conflict.held.length === 1 ? ' depends' : 's depend'} on this` : '';
            [first, second].forEach((button, i) => {
                button.disabled = !connected;
                button.addEventListener('click', () => this.keep([conflict], i === 0));
            });
            const show = box.querySelector('.sync-show');
            show.classList.toggle('hidden', about.time === null);
            show.addEventListener('click', () => this.showMoment(clipId, about.time));
            return box;
        }));
    }

    async keep(conflicts, mine) {
        this.syncList.querySelectorAll('.sync-pick').forEach(b => { b.disabled = true; });
        try {
            await this.sync.resolve(this.clipId, this.device, conflicts, mine);
        } catch (error) {
            this.app.showToast(error.message, 6000);
        }
        // Conflicts with another device: they are next
        const open = [this.sync.pair(this.clipId, this.device), ...this.sync.active(this.clipId)].find(s => s.conflicts.length);
        if (open) this.device = open.device;
        await this.renderConflicts();
        if (open) return;
        this.syncDialog.classList.remove('active');
        this.app.showToast('All conflicts are solved');
    }

    async keepAll(mine) {
        const { conflicts } = this.sync.pair(this.clipId, this.device);
        const from = mine ? 'this device' : `"${this.links.name(this.device)}"`;
        if (await Modal.confirm(`Keep all ${conflicts.length} changes of ${from}? Those of the other device are lost.`, { title: 'Conflicts', ok: 'Keep all' })) await this.keep(conflicts, mine);
    }

    /** Jump to the moment of a conflict in the Studio. */
    async showMoment(clipId, time) {
        this.syncDialog.classList.remove('active');
        const { app } = this;
        if (app.editorUI.item?.clipId !== clipId) await app.editorUI.open(app.fullVideoUI.playerItem(this.sync.video(clipId)), { tab: 'studio' });
        else app.switchTab('studio');
        app.editorUI.seek(time);
    }

    /** A conflict in words (translated): { title, before, a, b, time }. */
    describe({ key, other, field, base, a, b }, records) {
        const t = (text) => I18n.t(text);
        const [, scope = '', kind] = key.match(/^(.*\|)?([^/|]+)\//);
        const find = (what, id) => records[`${scope}${what}/${id}`];
        const record = field === null ? (a || b) : (records[key] || {});
        const at = record.time ?? find('freezes', record.freezeId)?.time ?? null;
        const typeName = (id) => t(id === Analysis.END ? 'End of the phase' : find('types', id)?.name || 'Event');
        const teamName = (id) => find('teams', id)?.name || '';
        const player = (team, number) => `#${number} ${find('players', `${team}:${number}`)?.name || ''}`.trim();
        const what = (r) => {
            if (kind === 'events') return r.name || typeName(r.typeId);
            if (kind === 'lineups') return `${teamName(r.teamId)}: ${r.players.map(n => player(r.teamId, n)).join(', ') || t('nobody')}`;
            return r.name || r.filename || (r.number ? `#${r.number}` : '');
        };
        const value = (v) => {
            if (field === 'time') return EditorUI.clock(v);
            if (v === undefined || v === null || v === '' || v.length === 0) return t('none');
            if (field === 'typeId') return typeName(v);
            if (field === 'teamId') return teamName(v);
            // In an event "team:number", in a lineup only the number
            if (field === 'players') return v.map(p => player(...(p.includes(':') ? p.split(':') : [record.teamId, p]))).join(', ');
            if (typeof v === 'boolean') return t(v ? 'on' : 'off');
            return typeof v === 'object' ? t('changed') : String(v);
        };
        const time = at === null ? '' : EditorUI.clock(at);
        if (other) return { title: `${t('Two at the same moment')} · ${time}`, before: null, a: what(a), b: what(b), time: at };
        const [kindName, name] = [t(DeviceUI.KINDS[kind]), what(record)];
        // Not "Team Team A"
        const title = [name.startsWith(kindName) ? name : `${kindName} ${name}`.trim(), time, field && t(DeviceUI.FIELDS[field] || 'Other')].filter(Boolean).join(' · ');
        if (field !== null) return { title, before: value(base), a: value(a), b: value(b), time: at };
        const choice = (r) => t(r ? 'Keep it' : 'Delete it');
        return { title, before: null, a: choice(a), b: choice(b), time: at };
    }
}
