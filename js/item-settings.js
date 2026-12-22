/**
 * ItemSettingsDialog - settings of one tag or full video:
 * its name, teams, category (tags), field and notes. Also its download.
 *
 * The field is the same as in the Editor: set here, the Editor has it.
 */
class ItemSettingsDialog {
    constructor(app) {
        this.app = app;
        this.record = null; // the tag or full video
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
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.close(); });
    }

    /** Open for a tag, or a full video (`isFullVideo`). */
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
        this.dialog.classList.add('active');
    }

    close() {
        this.dialog.classList.remove('active');
        this.record = null;
    }

    /** The real format: MP4 (H.264, most tablets) or WebM. MJPEG is made into WebM, or kept. */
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
        Object.entries(SportsDashcamApp.TAG_COLORS).forEach(([label, color]) => {
            // Letters switched off only if this tag uses one
            if (!this.app.isTagEnabled(label) && label !== this.record.label) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'player-tag-btn' + (label === this.label ? ' current' : '');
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
        const rows = this.teamRows.map((row, index) => {
            const line = document.createElement('div');
            line.className = 'item-settings-team';
            // Its own color for this video (e.g. two groups of one team in training): one of 20
            const color = document.createElement('button');
            color.type = 'button';
            color.className = 'item-settings-team-color';
            color.title = 'The color of this team in this video';
            color.style.background = row.color;
            color.setAttribute('aria-haspopup', 'menu');
            color.addEventListener('click', () => {
                const grid = document.createElement('div');
                grid.className = 'editor-colors team-colors';
                grid.append(...TeamLibrary.COLORS.map(value => {
                    const swatch = document.createElement('button');
                    swatch.type = 'button';
                    swatch.className = 'editor-color' + (value === row.color ? ' active' : '');
                    swatch.style.backgroundColor = value;
                    swatch.dataset.color = value;
                    swatch.title = 'Color';
                    swatch.addEventListener('click', () => {
                        ContextMenu.close();
                        row.color = value;
                        color.style.background = value;
                    });
                    return swatch;
                }));
                const { left, bottom } = color.getBoundingClientRect();
                ContextMenu.open([grid], left, bottom + 4, color);
            });
            const select = document.createElement('select');
            select.setAttribute('aria-label', `Team ${index + 1}`);
            if (!row.library) select.add(new Option(`Own team: ${row.name}`, ''));
            select.append(...library.map(t => new Option(t.name || 'Team', t.id)));
            if (row.library && !library.some(t => t.id === row.library)) select.add(new Option('(deleted in the settings)', row.library));
            select.value = row.library;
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
            hint.textContent = 'No teams yet. First add a team in Settings → Teams.';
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
        const edit = (setup) => {
            const names = new Set();
            setup.teams = this.teamRows.map(row => {
                const old = setup.teams.find(t => t.id === row.id);
                const team = old || { id: Analysis.newId('team'), name: row.name, color: row.color, players: [] };
                if (!old || row.library !== (old.library || '')) {
                    Analysis.takeTeam(team, TeamLibrary.team(row.library));
                    // The same team again: "Eagles 2", so the Studio tells them apart
                    for (let n = 2; names.has(team.name); n++) team.name = `${TeamLibrary.team(row.library)?.name || team.name} ${n}`;
                }
                team.color = row.color;
                names.add(team.name);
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

    async save() {
        const record = this.record;
        if (!record) return;
        if (!(await this.saveTeams())) return;
        const app = this.app;
        const filename = this.nameInput.value.trim() || record.filename;
        const notes = this.notesInput.value.trim();
        const changes = { filename, notes };
        if (!this.isFullVideo) changes.label = this.label;

        if (this.isFullVideo) {
            Object.assign(record, changes);
            app.fullVideoManager.saveToStorage();
            const el = document.getElementById(`fullvideo-${record.id}`);
            if (el) el.replaceWith(app.fullVideoUI.createFullVideoItem(record));
        } else {
            app.tagManager.updateTag(record.id, changes);
            const el = document.getElementById(`tag-${record.id}`);
            if (el) el.replaceWith(app.tagUI.createTagItem(app.tagManager.getTag(record.id)));
            app.tagUI.applyTagFilters();
        }
        app.editorUI.renamed(this.clipId, filename);
        app.setClipField(this.clipId, this.field);
        this.close();
        app.showToast('Settings saved');
    }
}
