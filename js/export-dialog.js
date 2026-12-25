/**
 * ExportDialog - "Export video ..." of QuickDraw and the Studio: download the video
 * with its drawings, or share it with another app (Web Share).
 *
 * With drawings the video must be recorded first. That takes as long as the
 * video. Without drawings it is the stored file, at once.
 */
class ExportDialog {
    static NAMES = { webm: 'WebM', mp4: 'MP4' };

    constructor(editor) {
        this.editor = editor;
        this.app = editor.app;
        this.files = {}; // format -> File that is ready
        const $ = (id) => document.getElementById(id);
        this.dialog = $('exportDialog');
        this.hint = $('exportHint');
        this.downloads = $('exportDownloads');
        this.shareBtn = $('exportShare');
        this.shareBtn.addEventListener('click', () => this.share());
        $('closeExportDialog').addEventListener('click', () => this.close());
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.close(); });
    }

    async open() {
        this.editor.pause();
        const { item, board } = this.editor;
        this.item = item;
        this.files = {};
        this.formats = EditorExport.formats();
        const plain = board.shapes.length === 0 && board.effectiveFreezes().length === 0 && this.editor.voices.items.every(v => v.off);
        const clip = plain ? await this.app.cacheManager.getClip(item.clipId) : null;
        if (clip && clip.data instanceof Blob) {
            const format = SportsDashcamApp.videoExtension(clip.data);
            this.formats = [format];
            this.files[format] = ExportDialog.file(clip.data, item.filename, format);
        }
        this.show();
    }

    close() {
        this.dialog.classList.remove('active');
        this.files = {}; // free the memory
    }

    /** MP4 if there is one: more apps can play it. */
    get shareFormat() {
        return this.formats.includes('mp4') ? 'mp4' : this.formats[0];
    }

    show() {
        this.downloads.replaceChildren(...this.formats.map(format => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'btn btn-secondary';
            button.dataset.format = format;
            button.innerHTML = `<span class="material-icons">download</span> Download ${ExportDialog.NAMES[format]}`;
            button.addEventListener('click', () => this.download(format));
            return button;
        }));
        const sample = ExportDialog.file(new Blob(['x']), 'video', this.shareFormat);
        const canShare = Boolean(navigator.canShare && navigator.canShare({ files: [sample] }));
        this.shareBtn.disabled = !canShare;
        const hints = [this.files[this.shareFormat]
            ? 'The video is ready.'
            : 'The video is recorded with its drawings first. This takes as long as the video.'];
        if (!canShare) hints.push('This browser cannot share videos.');
        // Each one in its own element: so each one is translated
        this.hint.replaceChildren(...hints.flatMap(text => {
            const hint = document.createElement('span');
            hint.textContent = text;
            return [hint, ' '];
        }));
        this.dialog.classList.add('active');
    }

    async download(format) {
        const file = this.files[format] || await this.record(format);
        if (!file) return;
        this.close();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        this.app.showToast(`Exported ${a.download}`);
    }

    /**
     * Browsers share only right after a tap. The recording takes longer:
     * then the dialog comes back, and Share there sends the ready video.
     */
    async share() {
        const format = this.shareFormat;
        const file = this.files[format];
        if (!file) {
            const recorded = await this.record(format);
            if (!recorded) return;
            this.files[format] = recorded;
            this.show();
            this.hint.textContent = 'The video is ready. Tap Share again.';
            return;
        }
        try {
            await navigator.share({ files: [file], title: this.item.filename });
            this.close();
        } catch (error) {
            if (error.name === 'AbortError') return; // closed without sharing
            console.error('Share failed:', error);
            this.app.showToast(`Share failed: ${error.message}`);
        }
    }

    /** The video with its drawings as a file. Null: cancelled or failed. The editor shows the progress. */
    async record(format) {
        this.dialog.classList.remove('active');
        const blob = await this.editor.exportVideo(format);
        return blob && ExportDialog.file(blob, `${this.item.filename}-analysis`, format);
    }

    static file(blob, name, format) {
        return new File([blob], `${name}.${format}`, { type: `video/${format}` });
    }
}
