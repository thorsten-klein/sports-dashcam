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
        this.teamPicks = new Set(this.analysis().teams.map(t => t.library).filter(Boolean));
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
     * The teams of the settings as chips: on = this video plays with it (in the
     * Studio). One or more. No team there yet: a hint and a button to make one first.
     */
    renderTeams() {
        const library = TeamLibrary.load();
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
            this.teamsBox.replaceChildren(hint, button);
            return;
        }
        const chips = document.createElement('div');
        chips.className = 'label-filters item-settings-team-chips';
        chips.append(...library.map(team => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'label-filter item-settings-team' + (this.teamPicks.has(team.id) ? ' active' : '');
            chip.dataset.team = team.id;
            chip.setAttribute('aria-pressed', String(this.teamPicks.has(team.id)));
            chip.innerHTML = '<span class="item-settings-team-color"></span>';
            chip.firstChild.style.background = team.color;
            chip.append(team.name || 'Team');
            chip.addEventListener('click', () => {
                if (this.teamPicks.has(team.id)) this.teamPicks.delete(team.id);
                else this.teamPicks.add(team.id);
                this.renderTeams();
            });
            return chip;
        }));
        this.teamsBox.replaceChildren(chips);
    }

    /** The teams in the settings changed (their dialog closed): show them, keep what was picked. */
    teamsChanged() {
        if (!this.dialog.classList.contains('active')) return;
        this.renderTeams();
    }

    /**
     * The picked teams: a team switched on takes the place of a team of the video
     * that is not from the settings (or is added). Switched off: it is an own
     * team again, its events stay.
     */
    async saveTeams() {
        const before = this.analysis();
        const library = new Set(TeamLibrary.load().map(t => t.id));
        const had = new Set(before.teams.map(t => t.library).filter(id => library.has(id)));
        const picks = [...this.teamPicks].filter(id => library.has(id));
        if (picks.length === had.size && picks.every(id => had.has(id))) return true;
        const edit = (setup) => {
            setup.teams.filter(t => library.has(t.library) && !this.teamPicks.has(t.library)).forEach(t => Analysis.takeTeam(t, null));
            picks.filter(id => !setup.teams.some(t => t.library === id)).forEach(id => {
                let slot = setup.teams.find(t => !t.library);
                if (!slot) {
                    slot = { id: Analysis.newId('team'), name: '', color: '#94a3b8', players: [] };
                    setup.teams.push(slot);
                }
                Analysis.takeTeam(slot, TeamLibrary.team(id));
            });
        };
        const ui = this.app.editorUI.analysis;
        // Open in the Studio: like a change there (undo, questions)
        if (before === ui.analysis) {
            await ui.editSetup(edit);
            return ui.analysis !== before; // false: not done
        }
        edit(before);
        before.save(this.clipId);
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
