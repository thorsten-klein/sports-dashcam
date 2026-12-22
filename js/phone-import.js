/**
 * PhoneImport - "Import ..." → "From connected camera": the copies kept on
 * the connected phones (PhoneStore, "Keep a copy on this phone"). Pick one
 * to download it over Wi-Fi; it then is a full video here.
 */
class PhoneImport {
    constructor(app) {
        this.app = app;
        this.dialog = document.getElementById('phoneImportDialog');
        this.list = document.getElementById('phoneImportList');
        document.getElementById('closePhoneImport').addEventListener('click', () => this.close());
        document.getElementById('cancelPhoneImport').addEventListener('click', () => this.close());
    }

    /** The phone cameras that are connected now: [{ camera, receiver }]. */
    phones() {
        const controller = this.app.cameraController;
        return this.app.cameraManager.getAllCameras()
            .map(camera => ({ camera, receiver: controller.phoneReceivers.get(camera.id) }))
            .filter(({ receiver }) => receiver && receiver.linked);
    }

    async open() {
        this.dialog.classList.add('active');
        const phones = this.phones();
        if (!phones.length) {
            this.message('No phone camera is connected. Connect it first, then try again.');
            return;
        }
        this.message('Asking the phones ...');
        const rows = [];
        for (const { camera, receiver } of phones) {
            try {
                const videos = await receiver.phoneVideos();
                if (!videos.length) rows.push(this.note(`${camera.name}: no copies. Turn on "Keep a copy on this phone" in the phone's settings.`));
                videos.forEach(video => rows.push(this.row(camera, receiver, video)));
            } catch (error) {
                rows.push(this.note(`${camera.name}: ${error.message}`));
            }
        }
        if (this.dialog.classList.contains('active')) this.list.replaceChildren(...rows);
    }

    close() {
        this.dialog.classList.remove('active');
    }

    message(text) {
        this.list.replaceChildren(this.note(text));
    }

    note(text) {
        const p = document.createElement('p');
        p.className = 'phone-import-note';
        p.textContent = text;
        return p;
    }

    /** One copy: camera, start, length, size and a Download button. */
    row(camera, receiver, video) {
        const line = document.createElement('div');
        line.className = 'phone-import-row';
        const seconds = Math.max(0, Math.round((video.end - video.start) / 1000));
        const info = document.createElement('div');
        info.className = 'phone-import-info';
        info.innerHTML = '<strong></strong><small></small>';
        info.firstChild.textContent = `${camera.name} · ${new Date(video.start).toLocaleString()}`;
        info.lastChild.textContent = `${Math.floor(seconds / 60)} min ${seconds % 60} s · ${Utils.formatBytes(video.size || 0)}`;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-primary btn-small';
        button.innerHTML = '<span class="material-icons">download</span>Download';
        button.addEventListener('click', () => this.download(camera, receiver, video, button));
        line.append(info, button);
        return line;
    }

    /** Download it from the phone, then import it as a full video. */
    async download(camera, receiver, video, button) {
        button.disabled = true;
        const label = (text) => { button.lastChild.textContent = text; };
        try {
            const blob = await receiver.download(video, (done, total) => label(`${Math.floor(done / total * 100)} %`));
            const extension = video.type.includes('mp4') ? 'mp4' : 'webm';
            const stamp = Utils.formatTimestamp(new Date(video.start));
            const file = new File([blob], `${camera.name}-${stamp}.${extension}`, { type: video.type, lastModified: video.end });
            await this.app.fullVideoUI.importVideos([file]);
            label('Done');
        } catch (error) {
            label('Download');
            button.disabled = false;
            this.app.showToast(`Download failed: ${error.message}`);
        }
    }
}
