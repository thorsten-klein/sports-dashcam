/**
 * ItemSettingsDialog - settings of one scene or full video:
 * its name, teams, category (scenes), field and notes. Also its download.
 *
 * The field is the same as in the Editor: set here, the Editor has it.
 */
class ItemSettingsDialog {
    constructor(app) {
        this.app = app;
        this.record = null; // the scene or full video
        this.isFullVideo = false;
    }

    init() {
        this.dialog = document.getElementById('itemSettingsDialog');
        this.nameInput = document.getElementById('itemSettingsName');
        this.notesInput = document.getElementById('itemSettingsNotes');
        this.categoryGroup = document.getElementById('itemSettingsCategoryGroup');
        this.categories = document.getElementById('itemSettingsCategories');
        this.fieldSummary = document.getElementById('itemFieldSummary');
        this.teamsBox = document.getElementById('itemSettingsTeams');

        document.getElementById('closeItemSettings').addEventListener('click', () => this.close());
        document.getElementById('cancelItemSettings').addEventListener('click', () => this.close());
        document.getElementById('saveItemSettings').addEventListener('click', () => this.save());
        document.getElementById('itemFieldBtn').addEventListener('click', () => this.placeField());
        document.getElementById('downloadVideo').addEventListener('click', () => this.app.downloadVideo(this.item));
        document.getElementById('downloadMjpeg').addEventListener('click', () => this.app.downloadMjpeg(this.item));
        document.getElementById('abortDownload').addEventListener('click', () => this.app.abortDownload());
        document.getElementById('saveMetadata').addEventListener('click', () => this.saveMetadata());
        document.getElementById('itemLinkCheck').addEventListener('click', () => this.showLink(true));
        document.getElementById('itemLinkChoose').addEventListener('click', () => this.chooseLinkedFile());
        this.offsetInput = document.getElementById('metadataOffset');
        // Typed, the wheel on it, or − and +: always in steps of 1 s
        this.offsetInput.addEventListener('input', () => this.checkOffset());
        this.offsetInput.addEventListener('change', () => this.setOffset(VideoMetadata.parseOffset(this.offsetInput.value) ?? this.offset));
        this.offsetInput.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.stepOffset(e.deltaY < 0 ? 1 : -1);
        }, { passive: false });
        document.getElementById('metadataOffsetLess').addEventListener('click', () => this.stepOffset(-1));
        document.getElementById('metadataOffsetMore').addEventListener('click', () => this.stepOffset(1));
        this.sourceDialog = document.getElementById('metadataSourceDialog');
        this.sourceList = document.getElementById('metadataSourceList');
        this.sourceSearch = document.getElementById('metadataSourceSearch');
        this.sourceSearch.addEventListener('input', () => this.renderSources());
        document.getElementById('importMetadata').addEventListener('click', () => this.importMetadata());
        ['closeMetadataSource', 'cancelMetadataSource'].forEach(id => document.getElementById(id).addEventListener('click', () => this.sourceDialog.classList.remove('active')));
        const metadataInput = document.getElementById('loadMetadataInput');
        document.getElementById('loadMetadata').addEventListener('click', () => metadataInput.click());
        metadataInput.addEventListener('change', async () => {
            const [file] = metadataInput.files;
            metadataInput.value = ''; // the same file again later
            if (file) await this.loadMetadata(file);
        });
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.close(); });
    }

    /** Open for a scene, or a full video (`isFullVideo`). */
    open(record, isFullVideo = false) {
        this.record = record;
        this.isFullVideo = isFullVideo;
        this.clipId = isFullVideo ? record.sessionId : record.clipId;
        this.nameInput.value = record.filename || record.cameraName;
        this.notesInput.value = record.notes || '';
        this.field = EditorDrawing.calibrationOf(this.clipId);
        this.fieldSummary.textContent = EditorFieldDialog.describe(this.field);

        const app = this.app;
        this.teamRows = this.analysis().teams.map(t => ({ id: t.id, library: t.library || '', name: t.name, color: t.color }));
        this.renderTeams();
        this.categoryGroup.classList.toggle('hidden', isFullVideo);
        this.label = record.label || 'A';
        if (!isFullVideo) this.renderCategories();
        this.item = isFullVideo ? app.fullVideoUI.playerItem(record) : record;
        this.showDownloads(record);
        this.showLink(false);
        this.setOffset(0); // another video of the game: set it each time
        this.app.deviceUI.showSettings(this.clipId, isFullVideo);
        this.dialog.classList.add('active');
    }

    close() {
        this.dialog.classList.remove('active');
        this.record = null;
    }

    /** The real format: MP4 (H.264, most tablets) or WebM. MJPEG is made into WebM, or kept. */
    /**
     * A linked video: its file name and if it is there. `ask`: may ask the
     * browser to read it (after a click), else only what is allowed already.
     */
    async showLink(ask) {
        const clipId = this.clipId;
        const handle = await this.app.cacheManager.linkOf(clipId).catch(() => null);
        if (clipId !== this.clipId) return;
        const box = document.getElementById('itemSettingsLink');
        box.classList.toggle('hidden', !handle);
        if (!handle) return;
        document.getElementById('itemLinkName').textContent = handle.name;
        const state = document.getElementById('itemLinkState');
        const icon = document.getElementById('itemLinkIcon');
        const allowed = await CacheManager.permission(handle);
        let text = 'Not checked yet';
        let kind = 'unknown';
        if (ask || allowed === 'granted') {
            try {
                text = `Found (${Utils.formatBytes((await CacheManager.linkedFile(handle)).size)})`;
                kind = 'ok';
            } catch (error) {
                text = error.reason === 'permission' ? 'Not allowed to read it' : 'Not found. Is its drive connected?';
                kind = 'missing';
            }
        }
        if (clipId !== this.clipId) return;
        state.textContent = text;
        state.dataset.state = kind;
        icon.textContent = kind === 'missing' ? 'link_off' : 'link';
    }

    /** Choose where the file of this linked video is now. */
    async chooseLinkedFile() {
        let handle;
        try {
            [handle] = await window.showOpenFilePicker({
                id: 'import-videos',
                types: [{ description: 'Videos', accept: { 'video/*': ['.mp4', '.webm', '.mov', '.mkv', '.m4v', '.avi'] } }]
            });
        } catch (error) {
            if (error.name !== 'AbortError') this.app.showToast(error.message);
            return;
        }
        const file = await handle.getFile();
        // Another length than before? It may be a different video.
        const duration = await Utils.videoDuration(file);
        if (this.duration && duration && Math.abs(duration - this.duration) > 1) {
            const ok = await Modal.confirm(`"${file.name}" is ${VideoMetadata.clock(duration).replace('+', '')} long, the video was ${VideoMetadata.clock(this.duration).replace('+', '')}. Is it the same video? Its Studio, drawings and scenes stay at their times.`, { title: 'Choose file', ok: 'Use it' });
            if (!ok) return;
        }
        try {
            await this.app.cacheManager.relinkClip(this.clipId, handle);
        } catch (error) {
            this.app.showToast(error.message);
            return;
        }
        this.app.showToast(`Linked to "${file.name}"`);
        this.showLink(false);
    }

    async showDownloads(record) {
        const isMjpeg = Boolean(this.item.isMjpeg);
        const type = document.getElementById('downloadVideoType');
        document.getElementById('downloadMjpeg').classList.toggle('hidden', !isMjpeg);
        type.textContent = 'webm';
        if (isMjpeg) return;
        if (record.mimeType) {
            type.textContent = SportsDashcamApp.videoExtension({ type: record.mimeType });
            return;
        }
        const clip = await this.app.cacheManager.getClip(this.clipId).catch(() => null);
        if (clip && this.record === record) type.textContent = SportsDashcamApp.videoExtension(clip.data);
    }

    renderCategories() {
        this.categories.innerHTML = '';
        Object.entries(SportsDashcamApp.SCENE_COLORS).forEach(([label, color]) => {
            // Letters switched off only if this scene uses one
            if (!this.app.isSceneEnabled(label) && label !== this.record.label) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'player-scene-btn' + (label === this.label ? ' current' : '');
            button.textContent = label;
            button.style.backgroundColor = color;
            button.title = `Category ${label}`;
            button.addEventListener('click', () => {
                this.label = label;
                this.renderCategories();
            });
            this.categories.appendChild(button);
        });
    }

    /** Place the field on a still of the video. */
    async placeField() {
        const clip = await this.app.cacheManager.getClip(this.clipId);
        if (!clip) {
            this.app.showToast('The video was not found');
            return;
        }
        const still = await ItemSettingsDialog.still(clip);
        const record = this.record;
        let calibration;
        try {
            calibration = await this.app.editorUI.fieldDialog.edit({
                calibration: this.field,
                draw: (canvas) => EditorFieldDialog.drawStill(still, canvas),
                title: `Field: ${this.nameInput.value}`
            });
        } finally {
            if (still.close) still.close();
        }
        if (calibration === undefined || this.record !== record) return;
        this.field = calibration;
        this.fieldSummary.textContent = EditorFieldDialog.describe(calibration);
    }

    /** A picture of the video: its first frame (MJPEG) or a frame near the start. */
    static async still(clip) {
        if (Array.isArray(clip.data)) return createImageBitmap(clip.data[0]);
        const video = document.createElement('video');
        video.muted = true;
        const url = URL.createObjectURL(clip.data);
        video.src = url;
        try {
            await new Promise((resolve, reject) => {
                video.onloadeddata = resolve;
                video.onerror = () => reject(new Error('Cannot play this video'));
            });
            const duration = Number.isFinite(video.duration) ? video.duration : 0;
            video.currentTime = Math.min(1, duration / 2);
            await new Promise(resolve => {
                video.onseeked = resolve;
                setTimeout(resolve, 1000);
            });
            const canvas = document.createElement('canvas');
            EditorFieldDialog.drawStill(video, canvas);
            return canvas;
        } finally {
            video.removeAttribute('src');
            video.load();
            URL.revokeObjectURL(url);
        }
    }

    /** The analysis of this video: the one open in the Studio, else the saved one (or a new one). */
    analysis() {
        const ui = this.app.editorUI.analysis;
        return ui.clipId === this.clipId && ui.analysis ? ui.analysis : Analysis.load(this.clipId);
    }

    /**
     * The teams of this video, in their order (the Studio has the same): each
     * a team of the settings (also more than once), or its own one. Each with
     * its color for this video. Up, down, remove; Add below.
     * No team in the settings yet: a hint and a button to make one first.
     */
    renderTeams() {
        const library = TeamLibrary.load();
        const nr = this.teamNumbers();
        const rows = this.teamRows.map((row, index) => {
            const line = document.createElement('div');
            line.className = 'item-settings-team';
            // Its own color for this video (e.g. two groups of one team in training)
            const color = TeamLibrary.colorButton(row.color, value => { row.color = value; }, 'The color of this team in this video');
            const select = document.createElement('select');
            select.setAttribute('aria-label', `Team ${index + 1}`);
            if (!row.library) select.add(new Option(`Own team: ${row.name}`, ''));
            select.append(...library.map(t => new Option(t.name || 'Team', t.id)));
            if (row.library && !library.some(t => t.id === row.library)) select.add(new Option('(deleted in the settings)', row.library));
            select.value = row.library;
            // The same team more than once: its number right after its name
            if (nr[index]) select.selectedOptions[0].textContent += ` (${nr[index]})`;
            select.addEventListener('change', () => {
                const team = TeamLibrary.team(select.value);
                Object.assign(row, { library: select.value, name: team.name, color: team.color });
                this.renderTeams();
            });
            const button = (icon, title, disabled, run) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'icon-button';
                b.title = title;
                b.disabled = disabled;
                b.innerHTML = `<span class="material-icons">${icon}</span>`;
                b.addEventListener('click', () => {
                    run();
                    this.renderTeams();
                });
                return b;
            };
            const move = (by) => this.teamRows.splice(index + by, 0, ...this.teamRows.splice(index, 1));
            line.append(color, select,
                button('arrow_upward', 'Move up', index === 0, () => move(-1)),
                button('arrow_downward', 'Move down', index === this.teamRows.length - 1, () => move(1)),
                button('close', 'Remove this team from the video', false, () => this.teamRows.splice(index, 1)));
            return line;
        });
        const parts = [...rows];
        if (!library.length) {
            const hint = document.createElement('p');
            hint.className = 'item-settings-no-teams';
            hint.textContent = 'No teams yet. First add a team in Settings → My Teams.';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn-secondary btn-small';
            button.id = 'itemSettingsAddTeam';
            button.innerHTML = '<span class="material-icons">groups</span>Add a team';
            button.addEventListener('click', () => {
                const settings = this.app.settingsController;
                settings.open();
                settings.switchTab('teams');
            });
            parts.push(hint, button);
        } else {
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'btn btn-secondary btn-small';
            add.id = 'itemSettingsTeamAdd';
            add.innerHTML = '<span class="material-icons">add</span>Add';
            add.title = 'Add a team of the settings';
            add.addEventListener('click', () => {
                // The first team not in the list yet (else the first one)
                const free = library.find(t => !this.teamRows.some(r => r.library === t.id)) || library[0];
                this.teamRows.push({ id: null, library: free.id, name: free.name, color: free.color });
                this.renderTeams();
            });
            parts.push(add);
        }
        this.teamsBox.replaceChildren(...parts);
    }

    /** For each line: its number among the lines of the same team of the settings (1, 2, ...), or 0 if it is there once. */
    teamNumbers() {
        const count = (id) => this.teamRows.filter(r => r.library === id).length;
        return this.teamRows.map((row, i) => row.library && count(row.library) > 1
            ? this.teamRows.slice(0, i + 1).filter(r => r.library === row.library).length
            : 0);
    }

    /** The teams in the settings changed (their dialog closed): show them, keep the list. */
    teamsChanged() {
        if (!this.dialog.classList.contains('active')) return;
        this.renderTeams();
    }

    /**
     * Save the list: the teams of the video in this order. A team that is still
     * there keeps its events; a new team of the settings gets its squad.
     * A removed team takes its events along (asked first).
     */
    async saveTeams() {
        const before = this.analysis();
        const same = this.teamRows.length === before.teams.length && this.teamRows.every((row, i) => {
            const team = before.teams[i];
            return row.id === team.id && row.library === (team.library || '') && row.color === team.color;
        });
        if (same) return true;
        const nr = this.teamNumbers();
        const edit = (setup) => {
            setup.teams = this.teamRows.map((row, i) => {
                const old = setup.teams.find(t => t.id === row.id);
                const team = old || { id: Analysis.newId('team'), name: row.name, color: row.color, players: [] };
                if (!old || row.library !== (old.library || '')) Analysis.takeTeam(team, TeamLibrary.team(row.library));
                // The same team more than once: "Eagles (1)", "Eagles (2)", so the Studio tells them apart
                const library = TeamLibrary.team(row.library);
                if (library) team.name = nr[i] ? `${library.name} (${nr[i]})` : library.name;
                team.color = row.color;
                return team;
            });
        };
        const ui = this.app.editorUI.analysis;
        // Open in the Studio: like a change there (undo, questions)
        if (before === ui.analysis) {
            await ui.editSetup(edit);
            return ui.analysis !== before; // false: not done
        }
        const setup = JSON.parse(JSON.stringify(before.setup()));
        edit(setup);
        const next = new Analysis({ ...before.toJSON(), ...setup });
        const lost = before.events.filter(e => next.event(e.id)?.teamId !== e.teamId).length + (before.lineups.length - next.lineups.length);
        if (lost > 0 && !(await Modal.confirm(`${lost} event${lost === 1 ? '' : 's'} or court change${lost === 1 ? '' : 's'} ${lost === 1 ? 'uses' : 'use'} a removed team. Remove ${lost === 1 ? 'it' : 'them'} too?`, { ok: 'Remove', danger: true }))) return false;
        next.save(this.clipId);
        return true;
    }

    /** The length of this video in seconds, if known. */
    get duration() {
        return Number(this.record.duration) || null;
    }

    /** Download all metadata of this video as one file. */
    async saveMetadata() {
        const data = await VideoMetadata.collect(this.app, { ...this.record, filename: this.nameInput.value.trim() || this.record.filename, notes: this.notesInput.value.trim() }, this.clipId, this.duration);
        const name = `${data.video.filename || 'video'}.metadata.json`;
        AnalysisUI.download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
        this.app.showToast(`Saved ${name}`);
    }

    /** The offset in seconds, shown as "+01:12.23". */
    setOffset(seconds) {
        this.offset = Math.round(seconds * 100) / 100;
        this.offsetInput.value = VideoMetadata.clock(this.offset);
        this.checkOffset();
    }

    /** 1 s more (1) or less (-1), from what is typed. */
    stepOffset(by) {
        this.setOffset((VideoMetadata.parseOffset(this.offsetInput.value) ?? this.offset) + by);
    }

    /** Red while what is typed is not a time. */
    checkOffset() {
        this.offsetInput.classList.toggle('invalid', VideoMetadata.parseOffset(this.offsetInput.value) === null);
    }

    /** Load a metadata file into this video (asked first): the Studio, drawings, voices, name and notes. */
    async loadMetadata(file) {
        const offset = VideoMetadata.parseOffset(this.offsetInput.value);
        if (offset === null) {
            await Modal.alert('The offset is not a time. Use seconds (+157, -772) or minutes:seconds (2:37, -12:52).', { title: 'Load metadata' });
            return;
        }
        let data;
        try {
            data = VideoMetadata.read(await file.text());
        } catch (error) {
            await Modal.alert(error.message, { title: 'Load metadata' });
            return;
        }
        await this.putMetadata(data, offset, { title: 'Load metadata', ok: 'Load', from: file.name });
    }

    /** The other videos with metadata, newest first: [{ record, isFullVideo, clipId }]. */
    otherVideos() {
        const { app } = this;
        const entry = (record, isFullVideo) => ({ record, isFullVideo, clipId: isFullVideo ? record.sessionId : record.clipId });
        const time = ({ record }) => new Date(record.timestamp).getTime();
        const [analyses, drawings] = [Analysis.readAll(), EditorDrawing.readStored()];
        const withScenes = ({ cameraId, timestamp, duration }) => VideoMetadata.liveScenes(app, cameraId, Number(timestamp), duration).length > 0;
        return [
            ...app.fullVideoManager.getAllFullVideos().filter(v => !v.isRecording).map(v => entry(v, true)),
            ...app.sceneManager.getAllScenes().map(t => entry(t, false))
        ].filter(({ clipId, record, isFullVideo }) => clipId && clipId !== this.clipId && (analyses[clipId] || drawings[clipId] || record.notes || (isFullVideo && withScenes(record))))
            .sort((a, b) => time(b) - time(a));
    }

    /** Pick another video of this app: its metadata comes into this one. */
    importMetadata() {
        this.sourceSearch.value = '';
        this.renderSources();
        this.sourceDialog.classList.add('active');
    }

    renderSources() {
        const find = this.sourceSearch.value.trim().toLowerCase();
        const all = this.otherVideos();
        const rows = all.filter(({ record }) => (record.filename || record.cameraName || '').toLowerCase().includes(find)).map(video => {
            const { record, isFullVideo, clipId } = video;
            const row = document.createElement('div');
            row.className = 'phone-import-row';
            row.innerHTML = `
                <div class="phone-import-info"><strong data-no-i18n></strong><small></small></div>
                <button type="button" class="btn btn-primary btn-small">Import</button>`;
            const date = new Date(record.timestamp);
            const events = Analysis.readAll()[clipId]?.events?.length || 0;
            row.querySelector('strong').textContent = record.filename || record.cameraName;
            row.querySelector('small').textContent = [isFullVideo ? 'Full video' : 'Scene', `${Utils.formatDate(date)} ${Utils.formatTime(date)}`,
                events && `${events} event${events === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
            row.querySelector('button').addEventListener('click', () => this.importFrom(video));
            return row;
        });
        if (!rows.length) {
            const note = document.createElement('p');
            note.className = 'phone-import-note';
            note.textContent = all.length ? 'No video with this name.' : 'No other video has metadata yet.';
            rows.push(note);
        }
        this.sourceSearch.classList.toggle('hidden', !all.length);
        this.sourceList.replaceChildren(...rows);
    }

    async importFrom({ record, clipId }) {
        this.sourceDialog.classList.remove('active');
        const { offset } = this; // a click left the field: always a time
        const data = await VideoMetadata.collect(this.app, record, clipId, Number(record.duration) || null);
        data.video.filename = ''; // this video keeps its own name
        await this.putMetadata(data, offset, { title: 'Import metadata', ok: 'Import', from: record.filename || record.cameraName, keepName: true });
    }

    /** Put metadata into this video (asked first). `from`: the file or the video it comes from. */
    async putMetadata(data, offset, { title, ok, from, keepName = false }) {
        const name = this.nameInput.value.trim() || this.record.filename;
        const notes = [];
        if (data.video?.filename && data.video.filename !== name) notes.push(`The file is for "${data.video.filename}".`);
        const other = Number(data.video?.duration);
        if (offset) notes.push(`All times move by ${VideoMetadata.offsetText(offset)}; what is then outside this video is left out.`);
        else if (other && this.duration && Math.abs(other - this.duration) > 1) {
            notes.push(`That video is ${EditorUI.clock(other)} long, this one ${EditorUI.clock(this.duration)}: the events may not fit.`);
        }
        notes.push(keepName ? 'It replaces the Studio, drawings, voice overlays and notes of this video.' : 'It replaces the Studio, drawings, voice overlays, name and notes of this video.');
        if (data.tags?.length) notes.push(`Its ${data.tags.length} live scene${data.tags.length === 1 ? ' is' : 's are'} cut out of this video again.`);
        const question = keepName ? `Import it from "${from}" into "${name}"?` : `Load it into "${name}"?`;
        if (!(await Modal.confirm(`${notes.join(' ')} ${question}`, { ok, title }))) return;
        const { teamsAdded } = await VideoMetadata.apply(this.app, data, this.clipId, offset, this.duration);
        // The live scenes: cut out of this video again (can take a moment)
        const scenes = data.tags?.length || 0;
        if (scenes) this.app.showToast(`Cutting ${scenes} live scene${scenes === 1 ? '' : 's'} ...`, 60000);
        const live = await VideoMetadata.restoreScenes(this.app, data, this.clipId, (i, n) => {
            this.app.showToast(`Cutting live scene ${i + 1} of ${n} ...`, 60000);
        }, offset, this.record);
        const label = !this.isFullVideo && data.video?.label ? { label: data.video.label } : {};
        this.saveRecord({ filename: data.video?.filename || name, notes: data.video?.notes || '', ...label, ...live.video });
        // Open in QuickDraw or the Studio: show it again with the new data
        const editor = this.app.editorUI;
        if (editor.item?.clipId === this.clipId) await editor.open(editor.item, { tab: editor.analysis.studio ? 'studio' : 'editor', show: false });
        this.open(this.record, this.isFullVideo); // the dialog shows what was loaded
        const more = [
            teamsAdded && `${teamsAdded} new team${teamsAdded === 1 ? '' : 's'} in the settings`,
            live.made && `${live.made} live scene${live.made === 1 ? '' : 's'}`,
            live.failed && `${live.failed} live scene${live.failed === 1 ? '' : 's'} could not be cut`,
            live.outside && `${live.outside} live scene${live.outside === 1 ? ' is' : 's are'} not in this video`
        ].filter(Boolean);
        this.app.showToast(`${keepName ? 'Imported from' : 'Loaded'} ${from}${more.length ? ` (${more.join(', ')})` : ''}`, more.length ? 6000 : undefined);
    }

    /** Save the name and notes (and the category of a scene) and show them in the list. */
    saveRecord(changes) {
        const { app, record } = this;
        if (this.isFullVideo) {
            Object.assign(record, changes);
            app.fullVideoManager.saveToStorage();
            const el = document.getElementById(`fullvideo-${record.id}`);
            if (el) el.replaceWith(app.fullVideoUI.createFullVideoItem(record));
        } else {
            app.sceneManager.updateScene(record.id, changes);
            this.record = app.sceneManager.getScene(record.id);
            const el = document.getElementById(`scene-${record.id}`);
            if (el) el.replaceWith(app.sceneUI.createSceneItem(this.record));
            app.sceneUI.applySceneFilters();
        }
        app.editorUI.renamed(this.clipId, changes.filename);
    }

    async save() {
        const record = this.record;
        if (!record) return;
        if (!(await this.saveTeams())) return;
        const app = this.app;
        const filename = this.nameInput.value.trim() || record.filename;
        const notes = this.notesInput.value.trim();
        const changes = { filename, notes };
        if (!this.isFullVideo) changes.label = this.label;

        this.saveRecord(changes);
        app.setClipField(this.clipId, this.field);
        this.close();
        app.showToast('Settings saved');
    }
}
