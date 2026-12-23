/**
 * CameraWatch - looks after the cameras, every 10 s.
 *
 * - Connection lost: connect again, until it works. (Phones do this
 *   themselves: see PhoneSender and PhoneReceiver.)
 * - No video for about a minute while recording: end the recording and save
 *   it. It starts again when the camera is back.
 */
class CameraWatch {
    static EVERY_MS = 10000;
    static PROBE_MS = 5000;        // wait this long for an answer of the camera
    static SILENT_MS = 20000;      // no new video for this long: something is wrong
    static LOST_CHECKS = 6;        // wrong this many times in a row: end the recording
    static RESUME_MS = 30 * 60000; // back after a longer time: do not record again

    constructor(app) {
        this.app = app;
        this.lost = new Map();      // cameras without a connection: id -> checks in a row with a new picture
        this.silent = new Map();    // cameraId -> checks in a row without video
        this.pictures = new Map();  // cameraId -> what it showed at the last check
        this.endedAt = new Map();   // cameraId -> when its recording was ended here
        this.timer = setInterval(() => this.check(), CameraWatch.EVERY_MS);
    }

    async check() {
        if (this.checking) return;
        this.checking = true;
        try {
            this.endLostRecordings();
            await Promise.all(this.app.cameraManager.getAllCameras().map(camera => this.checkCamera(camera)));
        } catch (error) {
            console.error('Could not check the cameras:', error);
        } finally {
            this.checking = false;
        }
    }

    /** Connect a camera again if it worked before and is gone now. */
    async checkCamera(camera) {
        const { id } = camera;
        const cameras = this.app.cameraController;
        if (cameras.isPhoneCamera(camera) || !cameras.worked.has(id) || this.app.cameraConnections.get(id) === false) return;
        if (!this.isGone(camera)) {
            if (!this.lost.has(id)) return;
            // Twice: a last frame can still come after the connection broke
            const good = this.lost.get(id) + 1;
            this.lost.set(id, good);
            if (good >= 2 || cameras.isLocalCamera(camera)) this.back(camera);
            return;
        }
        if (cameras.isLocalCamera(camera)) {
            this.markLost(camera);
            await cameras.initializeLocalCamera(camera);
            return;
        }
        if (!(await CameraWatch.answers(camera.url))) {
            this.markLost(camera);
            return;
        }
        const media = document.getElementById(`video-${id}`);
        if (media.tagName === 'IMG') {
            // Only the picture: a running recording goes on
            const url = new URL(camera.url);
            url.searchParams.set('_t', Date.now());
            media.src = url.toString();
        } else {
            this.lost.delete(id);
            cameras.reloadVideoStream(id);
        }
    }

    /** No picture any more? */
    isGone(camera) {
        const { id } = camera;
        if (this.app.cameraController.isLocalCamera(camera)) {
            const source = this.app.cameraController.localSources.get(id);
            return !source || source.stream.getVideoTracks().every(track => track.readyState === 'ended');
        }
        const media = document.getElementById(`video-${id}`);
        if (this.app.cameraErrors.get(id)) return true;
        // A file that ends is no lost camera; a paused video does not move
        if (media.tagName === 'VIDEO' && (Number.isFinite(media.duration) || (media.paused && !media.ended))) return false;
        const last = this.pictures.get(id);
        const now = media.tagName === 'VIDEO' ? media.currentTime : CameraWatch.picture(media);
        this.pictures.set(id, now);
        return now === '' || (now !== null && now === last);
    }

    /** What an MJPEG camera shows now, as a small text. Empty: nothing. Null: not allowed to read it. */
    static picture(img) {
        if (!img.naturalWidth) return '';
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 36;
        try {
            canvas.getContext('2d').drawImage(img, 0, 0, 64, 36);
            return canvas.toDataURL();
        } catch (error) {
            return null;
        }
    }

    /** Does something answer at this address? */
    static async answers(url) {
        const request = new AbortController();
        const timer = setTimeout(() => request.abort(), CameraWatch.PROBE_MS);
        try {
            await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: request.signal });
            return true;
        } catch (error) {
            return false;
        } finally {
            clearTimeout(timer);
            request.abort(); // a live stream never ends
        }
    }

    markLost(camera) {
        if (!this.lost.has(camera.id)) console.warn(`Camera "${camera.name}": connection lost. Trying again every 10 s.`);
        this.lost.set(camera.id, 0);
        this.app.cameraReady.set(camera.id, false);
        document.getElementById(`stream-status-${camera.id}`).textContent = 'Connection lost. Trying again...';
        this.app.updateSceneButtonVisibility();
    }

    back(camera) {
        this.lost.delete(camera.id);
        console.warn(`Camera "${camera.name}": connected again`);
        this.app.cameraErrors.set(camera.id, false);
        this.app.cameraReady.set(camera.id, true);
        const mjpeg = this.app.videoRecorders.get(camera.id)?.isMjpeg;
        const state = this.app.recordingStartTimes.has(camera.id) ? 'Recording' : 'Connected';
        document.getElementById(`stream-status-${camera.id}`).textContent = mjpeg ? `${state} (MJPEG)` : state;
        this.app.updateSceneButtonVisibility();
        this.app.cameraController.onCameraReady(camera.id);
    }

    /**
     * End recordings that get no video any more. Checks are counted, not
     * time: after the tablet slept, the camera first gets time to come back.
     */
    endLostRecordings() {
        for (const [id, start] of [...this.app.recordingStartTimes]) {
            const recorder = this.app.videoRecorders.get(id);
            const camera = this.app.cameraManager.getCamera(id);
            if (!recorder || !camera) continue;
            const last = Math.max(start, recorder.lastDataAt || 0);
            const fine = this.app.cameraReady.get(id) === true && Date.now() - last < CameraWatch.SILENT_MS;
            const count = fine ? 0 : (this.silent.get(id) || 0) + 1;
            this.silent.set(id, count);
            if (count < CameraWatch.LOST_CHECKS) continue;
            this.silent.delete(id);
            console.warn(`Camera "${camera.name}": no video for a minute. The recording was ended and is saved.`);
            this.app.showToast(`${camera.name}: no video. The recording is saved.`, 6000);
            this.app.recordingController.toggleRecording(id, { lost: true });
            this.app.cameraController.recordAfterReload.add(id);
            this.endedAt.set(id, Date.now());
        }
    }

    /** The camera is back: record again? Not if it was away for long. */
    mayResume(cameraId) {
        const ended = this.endedAt.get(cameraId);
        this.endedAt.delete(cameraId);
        return !ended || Date.now() - ended < CameraWatch.RESUME_MS;
    }
}
