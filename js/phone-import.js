/**
 * PhoneImport - "Import ..." → "Recordings from Phone Camera": the copies kept on
 * the connected phones (PhoneStore, "Keep a copy on this phone"). Pick one
 * to download it over Wi-Fi; it then is a full video here.
 */
class PhoneImport {
    constructor(app) {
        this.app = app;
        this.dialog = document.getElementById('phoneImportDialog');
        this.list = document.getElementById('phoneImportList');
        this.select = document.getElementById('phoneImportCamera');
        this.select.addEventListener('change', () => this.showVideos());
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

    open() {
        this.dialog.classList.add('active');
        const cameras = this.phones().map(({ camera }) => camera);
        const pick = Utils.fillPick(this.select, cameras); // the one of the last time
        document.getElementById('phoneImportPick').classList.toggle('hidden', !pick);
        if (pick) return this.showVideos();
        this.message('No phone camera is connected. Connect it first, then try again.');
        return null;
    }

    /** The copies on the phone in the dropdown. */
    async showVideos() {
        const id = this.select.value;
        const phone = this.phones().find(({ camera }) => camera.id === id);
        if (!phone) {
            this.message('This phone camera is not connected any more.');
            return;
        }
        const { camera, receiver } = phone;
        this.message('Asking the phone ...');
        let rows;
        try {
            rows = (await receiver.phoneVideos()).map(video => this.row(camera, receiver, video));
            if (!rows.length) rows = [this.note(`${camera.name}: no copies. Turn on "Keep a copy on this phone" in the phone's settings.`)];
        } catch (error) {
            rows = [this.note(`${camera.name}: ${error.message}`)];
        }
        if (this.select.value === id) this.list.replaceChildren(...rows); // else another one was picked meanwhile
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
