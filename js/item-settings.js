/**
 * ItemSettingsDialog - settings of one tag or full video:
 * its name, category (tags), labels, field and notes. Also its download.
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
        this.labelBox = document.getElementById('itemSettingsLabels');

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

        // All labels in use, so they can be picked; the ones of this video are on
        this.labels = [...(record.labels || [])];
        const app = this.app;
        const items = [...app.tagManager.getAllTags(), ...app.fullVideoManager.getAllFullVideos()];
        this.knownLabels = Utils.allLabels(items, app.settings.labels);
        // Labels of other videos and project labels stay in the list
        this.kept = new Set(Utils.allLabels(items.filter(item => item !== record), app.settings.labels));
        this.renderLabels();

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

    /** Label chips: on (this video has it) or grey; then + for a new one. */
    renderLabels() {
        this.labelBox.innerHTML = '';
        this.knownLabels.forEach(label => {
            const chip = document.createElement('button');
            chip.type = 'button';
            const on = this.labels.includes(label);
            chip.className = 'label-filter' + (on ? ' active' : '');
            chip.textContent = label;
            chip.title = on ? `Take "${label}" away` : `Add "${label}"`;
            chip.addEventListener('click', () => {
                if (on) {
                    this.labels = this.labels.filter(l => l !== label);
                    // Used nowhere else: gone at once
                    if (!this.kept.has(label)) this.knownLabels = this.knownLabels.filter(l => l !== label);
                } else {
                    this.labels = [...this.labels, label];
                }
                this.renderLabels();
            });
            this.labelBox.appendChild(chip);
        });
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'label-add';
        add.id = 'itemLabelAdd';
        add.textContent = '+';
        add.title = 'New label';
        add.addEventListener('click', () => this.addLabel());
        this.labelBox.appendChild(add);
    }

    /** Ask for a new label and put it on. A known one (any case) is used as it is. */
    async addLabel() {
        const text = await Modal.prompt('', { title: 'New label', ok: 'Add' });
        const name = (text || '').trim();
        if (!name || !this.record) return;
        const label = this.knownLabels.find(l => l.toLowerCase() === name.toLowerCase()) || name;
        if (!this.knownLabels.includes(label)) this.knownLabels = [...this.knownLabels, label].sort((a, b) => a.localeCompare(b));
        if (!this.labels.includes(label)) this.labels.push(label);
        this.renderLabels();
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

    save() {
        const record = this.record;
        if (!record) return;
        const app = this.app;
        const filename = this.nameInput.value.trim() || record.filename;
        const notes = this.notesInput.value.trim();
        const changes = { filename, notes, labels: this.labels };
        if (!this.isFullVideo) changes.label = this.label;

        if (this.isFullVideo) {
            Object.assign(record, changes);
            app.fullVideoManager.saveToStorage();
            const el = document.getElementById(`fullvideo-${record.id}`);
            if (el) el.replaceWith(app.fullVideoUI.createFullVideoItem(record));
            app.fullVideoUI.refreshLabelFilters();
            app.fullVideoUI.applyLabelFilters();
        } else {
            app.tagManager.updateTag(record.id, changes);
            const el = document.getElementById(`tag-${record.id}`);
            if (el) el.replaceWith(app.tagUI.createTagItem(app.tagManager.getTag(record.id)));
            app.tagUI.refreshLabelFilters();
            app.tagUI.applyTagFilters();
        }
        app.editorUI.renamed(this.clipId, filename);
        app.setClipField(this.clipId, this.field);
        this.close();
        app.showToast('Settings saved');
    }
}
