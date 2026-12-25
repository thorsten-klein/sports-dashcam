/**
 * CameraController - Manages camera lifecycle, rendering, and settings
 */
class CameraController {
    constructor(app) {
        this.app = app;
        this.currentCameraId = null;
        this.addSource = 'url'; // 'url', 'phone', 'device' or 'demo'
        this.localSources = new Map(); // cameraId -> DeviceCamera or DemoCamera
        this.pendingPeerId = null;
        this.pendingReceiver = null; // listens while the Add Camera dialog is open
        this.pendingStream = null;
        this.handover = new Map(); // peerId -> { receiver, stream } from the dialog to the new card
        this.phoneReceivers = new Map(); // cameraId -> PhoneReceiver
        this.worked = new Set(); // cameraIds that had a picture on this page
        this.recordAfterReload = new Set(); // cameraIds that start recording when ready again
    }

    isPhoneCamera(camera) {
        return camera.type === 'phone';
    }

    /** A camera of this device, or the demo camera: its stream is made here. */
    isLocalCamera(camera) {
        return camera.type === 'device' || camera.type === 'demo';
    }

    openCameraSettingsDialog(cameraId) {
        this.currentCameraId = cameraId;
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!camera) return;

        // Populate fields with current camera data
        document.getElementById('editCameraName').value = camera.name;
        document.getElementById('editCameraUrl').value = camera.url;
        // Phone, device and demo cameras: the fixed link or source in full, as text that wraps
        const phone = this.isPhoneCamera(camera);
        const fixed = phone || this.isLocalCamera(camera);
        document.getElementById('editCameraUrlLabel').textContent = phone ? 'Phone link' : fixed ? 'Source' : 'Stream URL';
        document.getElementById('editCameraUrl').classList.toggle('hidden', fixed);
        document.getElementById('editCameraUrlHint').classList.toggle('hidden', fixed);
        const link = document.getElementById('editCameraLink');
        link.textContent = fixed ? camera.url : '';
        link.classList.toggle('hidden', !fixed);
        document.getElementById('editCameraQr').classList.toggle('hidden', !phone);
        // Phone cameras: the size the phone sends
        document.getElementById('editCameraResolutionGroup').classList.toggle('hidden', !this.isPhoneCamera(camera));
        document.getElementById('editCameraResolution').value = String(camera.resolution || PhoneSender.DEFAULT_SETTINGS.height);
        document.getElementById('editCameraFrameRate').value = String(camera.frameRate || PhoneSender.DEFAULT_SETTINGS.frameRate);
        this.showPhoneOptions(camera.capabilities);
        document.getElementById('editCameraCodec').value = camera.codec || 'auto';
        // MJPEG cameras record JPEG frames: no codec to pick
        document.getElementById('editCameraCodecGroup').classList.toggle('hidden', Boolean(this.app.videoRecorders.get(cameraId)?.isMjpeg));
        // The field is saved with Save, like the other settings
        this.pendingField = camera.field || null;
        document.getElementById('cameraFieldSummary').textContent = EditorFieldDialog.describe(this.pendingField);

        // Update rotation display
        const rotation = camera.rotation || 0;
        document.getElementById('currentRotation').textContent = `Current rotation: ${rotation}°`;

        // Update mirror button state
        this.updateMirrorButtonState();

        this.app.cameraSettingsDialog.classList.add('active');
        this.startSettingsPreview();
        clearInterval(this.phoneSendsTimer);
        if (this.isPhoneCamera(camera)) {
            this.showPhoneSends(cameraId);
            this.phoneSendsTimer = setInterval(() => this.showPhoneSends(cameraId), 1000);
        }
        this.showCodecChecks(cameraId);
    }

    /** Camera Settings: how it records, and what the browser can do. */
    async showCodecChecks(cameraId) {
        const el = document.getElementById('cameraCodecChecks');
        el.textContent = '';
        const recorder = this.app.videoRecorders.get(cameraId);
        if (!recorder || recorder.isMjpeg) return;
        const label = await recorder.codecLabel();
        const lines = await recorder.codecChecks();
        if (this.currentCameraId === cameraId) el.textContent = [`Recording: ${label}`, ...lines].join('\n');
    }

    /**
     * Camera Settings: what the phone really sends, from the WebRTC numbers,
     * e.g. "Phone sends: 1280×720 · 30 fps · H.264 · turned 90° by the phone".
     */
    async showPhoneSends(cameraId) {
        const el = document.getElementById('cameraPhoneSends');
        const receiver = this.phoneReceivers.get(cameraId);
        const pc = receiver && receiver.call && receiver.call.peerConnection;
        if (!pc) {
            el.textContent = 'Phone sends: not connected';
            return;
        }
        const stats = await pc.getStats();
        let video = null;
        stats.forEach(report => { if (report.type === 'inbound-rtp' && report.kind === 'video') video = report; });
        const codec = video && stats.get(video.codecId);
        const turned = receiver.turned || PhoneCamera.NO_TURN;
        const parts = [
            video && video.frameWidth ? `${video.frameWidth}×${video.frameHeight}` : '',
            video && video.framesPerSecond ? `${Math.round(video.framesPerSecond)} fps` : '',
            codec ? VideoRecorder.codecName(codec.mimeType) : '',
            turned.rotation || turned.mirrored ? `turned ${turned.rotation}°${turned.mirrored ? ', mirrored' : ''} by the phone` : 'not turned by the phone'
        ];
        if (this.currentCameraId === cameraId) el.textContent = `Phone sends: ${parts.filter(Boolean).join(' · ')}`;
    }

    /** Place the field on the live picture of the camera in Camera Settings. */
    async placeCameraField() {
        const cameraId = this.currentCameraId;
        const camera = this.app.cameraManager.getCamera(cameraId);
        const calibration = await this.app.editorUI.fieldDialog.edit({
            calibration: this.pendingField,
            draw: (canvas) => this.drawCameraPicture(cameraId, canvas, 1280),
            live: true,
            title: `Field: ${camera.name}`
        });
        if (calibration === undefined || this.currentCameraId !== cameraId) return;
        this.pendingField = calibration;
        document.getElementById('cameraFieldSummary').textContent = EditorFieldDialog.describe(calibration);
    }

    /** The phone told what its camera can do: keep it, and update an open Camera Settings. */
    setPhoneCapabilities(cameraId, capabilities) {
        this.app.cameraManager.updateCamera(cameraId, { capabilities });
        if (this.currentCameraId === cameraId) this.showPhoneOptions(capabilities);
    }

    /**
     * Offer only the sizes and frame rates the phone's camera can do.
     * Not known: all. A choice it cannot do moves to the best it can.
     */
    showPhoneOptions(capabilities) {
        const limit = (id, max) => {
            const select = document.getElementById(id);
            const options = [...select.options];
            options.forEach((option, i) => {
                // The smallest stays, so there is always a choice
                const off = Boolean(max) && Number(option.value) > max && i > 0;
                option.hidden = off;
                option.disabled = off;
            });
            if (select.selectedOptions[0]?.disabled) {
                select.value = options.filter(o => !o.disabled).pop().value;
            }
        };
        limit('editCameraResolution', capabilities?.height);
        limit('editCameraFrameRate', capabilities?.frameRate);
    }

    closeCameraSettingsDialog() {
        this.app.cameraSettingsDialog.classList.remove('active');
        clearInterval(this.phoneSendsTimer);
        this.currentCameraId = null;
        cancelAnimationFrame(this.previewFrame);
        this.previewFrame = null;
    }

    /**
     * Small live preview in Camera Settings, with rotation and mirror.
     * Copies the card's picture to a canvas, so it opens no second
     * connection to the camera. Many MJPEG cameras allow only one.
     */
    startSettingsPreview() {
        const canvas = document.getElementById('cameraSettingsPreview');
        const empty = document.getElementById('cameraSettingsPreviewEmpty');
        const MAX_SIZE = 480;

        const draw = () => {
            const live = this.drawCameraPicture(this.currentCameraId, canvas, MAX_SIZE);
            canvas.classList.toggle('hidden', !live);
            empty.classList.toggle('hidden', live);
            this.previewFrame = requestAnimationFrame(draw);
        };
        cancelAnimationFrame(this.previewFrame);
        draw();
    }

    /**
     * Draw the camera's picture into `canvas`, turned and mirrored like the
     * recording, at most `maxSize` px. false if there is no picture yet.
     */
    drawCameraPicture(cameraId, canvas, maxSize) {
        const source = document.getElementById(`video-${cameraId}`);
        const width = source.videoWidth || source.naturalWidth || 0;
        const height = source.videoHeight || source.naturalHeight || 0;
        if (!(width > 0 && height > 0)) return false;
        const scale = Math.min(1, maxSize / Math.max(width, height));
        const w = Math.round(width * scale);
        const h = Math.round(height * scale);
        const { rotation, mirrored } = this.localTurn(cameraId);
        const turned = rotation === 90 || rotation === 270;
        const cw = turned ? h : w;
        const ch = turned ? w : h;
        const ctx = canvas.getContext('2d');
        if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
        } else {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, cw, ch);
        }
        ctx.translate(cw / 2, ch / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        if (mirrored) ctx.scale(-1, 1);
        ctx.drawImage(source, -w / 2, -h / 2, w, h);
        return true;
    }

    saveCameraSettings() {
        if (!this.currentCameraId) return;

        const camera = this.app.cameraManager.getCamera(this.currentCameraId);
        if (!camera) return;

        const newName = document.getElementById('editCameraName').value.trim();
        // Phone, device and demo cameras have a fixed source. Only the name can change.
        const fixed = this.isPhoneCamera(camera) || this.isLocalCamera(camera);
        const newUrl = fixed
            ? camera.url
            : document.getElementById('editCameraUrl').value.trim();

        if (!newName || !newUrl) {
            return;
        }

        if (!fixed && !this.isValidUrl(newUrl)) {
            return;
        }

        const oldUrl = camera.url;
        const id = this.currentCameraId;

        // The codec: used from the next recording on. A video is one codec only.
        const codec = document.getElementById('editCameraCodec').value;
        const codecChanged = codec !== (camera.codec || 'auto');
        const recorder = this.app.videoRecorders.get(id);
        if (recorder) recorder.codec = codec;

        // Phone cameras: tell the phone the new size (and codec) at once
        if (this.isPhoneCamera(camera)) {
            const video = {
                resolution: Number(document.getElementById('editCameraResolution').value),
                frameRate: Number(document.getElementById('editCameraFrameRate').value),
                codec
            };
            const defaults = PhoneSender.DEFAULT_SETTINGS;
            const changed = codecChanged || video.resolution !== (camera.resolution || defaults.height)
                || video.frameRate !== (camera.frameRate || defaults.frameRate);
            // Recording: end it with the old size, and record again with the new one
            const restart = changed && this.app.videoRecorders.get(this.currentCameraId)?.isRecording;
            if (restart) this.app.recordingController.toggleRecording(this.currentCameraId);
            this.app.cameraManager.updateCamera(this.currentCameraId, video);
            const receiver = this.phoneReceivers.get(this.currentCameraId);
            if (receiver) receiver.setVideo(this.phoneVideo(this.app.cameraManager.getCamera(this.currentCameraId)));
            if (restart) this.recordWhenResized(this.currentCameraId);
        } else {
            this.app.cameraManager.updateCamera(id, { codec });
            // Recording: save the video, and record on in the new codec
            if (codecChanged && recorder && recorder.isRecording) {
                this.app.recordingController.toggleRecording(id); // stop and save
                this.app.recordingController.toggleRecording(id); // start again
            }
        }

        // Update camera in manager
        this.app.cameraManager.updateCamera(this.currentCameraId, {
            name: newName,
            url: newUrl,
            field: this.pendingField
        });

        // Update camera card display
        this.updateCameraCard(this.currentCameraId);

        // If URL changed, reload the video stream
        if (oldUrl !== newUrl) {
            this.reloadVideoStream(this.currentCameraId);
        }

        this.closeCameraSettingsDialog();
    }

    updateCameraCard(cameraId) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!camera) return;

        const card = document.getElementById(`camera-${cameraId}`);
        if (!card) return;

        // Update name and URL display
        const nameElement = card.querySelector('.camera-info h3');
        const urlElement = card.querySelector('.camera-url');

        if (nameElement) {
            nameElement.textContent = camera.name;
        }

        if (urlElement) {
            urlElement.textContent = camera.url;
            urlElement.title = camera.url;
        }
    }

    /** What a phone shall send: size, frame rate and turn. */
    phoneVideo(camera) {
        return {
            height: camera.resolution, frameRate: camera.frameRate,
            rotation: camera.rotation || 0, mirrored: Boolean(camera.mirrored), codec: camera.codec || 'auto'
        };
    }

    /** A phone camera turns its own picture: tell it the new turn. */
    sendPhoneTurn(cameraId) {
        const receiver = this.phoneReceivers.get(cameraId);
        if (receiver) receiver.setVideo(this.phoneVideo(this.app.cameraManager.getCamera(cameraId)));
    }

    /**
     * The turn this PC still has to do: the camera's turn (`rotation`, or
     * its own), less what the phone does already.
     */
    localTurn(cameraId, rotation) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        const want = { rotation: rotation ?? (camera.rotation || 0), mirrored: Boolean(camera.mirrored) };
        const receiver = this.phoneReceivers.get(cameraId);
        return receiver && receiver.turned ? PhoneCamera.restTurn(want, receiver.turned) : want;
    }

    /**
     * Settings changed on the phone: keep them as the camera's settings.
     * Not sent back (the phone has them). Recording with a new size or
     * codec: save the video and record again, like a change here.
     */
    onPhoneSettings(cameraId, { height, frameRate, rotation = 0, mirrored = false, codec = 'auto' }) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        const recorder = this.app.videoRecorders.get(cameraId);
        const changed = height !== camera.resolution || frameRate !== camera.frameRate || codec !== (camera.codec || 'auto');
        const restart = changed && recorder && recorder.isRecording;
        if (restart) this.app.recordingController.toggleRecording(cameraId);
        const updated = this.app.cameraManager.updateCamera(cameraId, { resolution: height, frameRate, rotation, mirrored, codec });
        if (recorder) recorder.codec = codec;
        const receiver = this.phoneReceivers.get(cameraId);
        if (receiver) receiver.video = this.phoneVideo(updated);
        this.applyRotation(cameraId, rotation);
        if (restart) this.recordWhenResized(cameraId);
        // Camera Settings open: show the new values
        if (this.currentCameraId === cameraId) this.openCameraSettingsDialog(cameraId);
    }

    /**
     * The phone turns its picture in another way now. Show and record the
     * rest. Recording: the picture changed, so save the video and record again.
     */
    onPhoneTurned(cameraId, turned, before) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        const changed = Boolean(before) && (before.rotation !== turned.rotation || before.mirrored !== turned.mirrored);
        const restart = changed && this.app.videoRecorders.get(cameraId)?.isRecording;
        if (restart) this.app.recordingController.toggleRecording(cameraId);
        this.applyRotation(cameraId, camera.rotation || 0);
        if (restart) this.recordWhenResized(cameraId);
    }

    rotateCamera(degrees) {
        if (!this.currentCameraId) return;

        const camera = this.app.cameraManager.getCamera(this.currentCameraId);
        if (!camera) return;

        // Calculate new rotation (0, 90, 180, 270)
        const currentRotation = camera.rotation || 0;
        let newRotation = (currentRotation + degrees) % 360;
        if (newRotation < 0) newRotation += 360;

        // Update camera rotation
        this.app.cameraManager.updateCamera(this.currentCameraId, { rotation: newRotation });

        // Apply rotation to video element; a phone turns its picture itself
        this.applyRotation(this.currentCameraId, newRotation);
        this.sendPhoneTurn(this.currentCameraId);

        // Update display
        document.getElementById('currentRotation').textContent = `Current rotation: ${newRotation}°`;
    }

    applyRotation(cameraId, wanted) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        const videoElement = document.getElementById(`video-${cameraId}`);
        const videoContainer = document.querySelector(`#camera-${cameraId} .camera-video-container`);

        if (videoElement && camera) {
            // A phone may turn its picture itself: here only the rest
            const { rotation, mirrored } = this.localTurn(cameraId, wanted);
            const scaleX = mirrored ? -1 : 1;
            const turned = rotation === 90 || rotation === 270;

            if (turned) {
                // Use the real video size. A phone often sends portrait video.
                // Until the size is known, assume 16:9.
                const width = videoElement.videoWidth || videoElement.naturalWidth || 16;
                const height = videoElement.videoHeight || videoElement.naturalHeight || 9;
                const aspect = height / width; // width / height of the turned picture

                // Before turning, the element needs the swapped size of the box.
                // After turning by 90°, it fills the box exactly.
                Object.assign(videoElement.style, {
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    width: `${100 / aspect}%`,
                    height: `${aspect * 100}%`
                });
                videoElement.style.transform = `translate(-50%, -50%) rotate(${rotation}deg) scaleX(${scaleX})`;
                if (videoContainer) videoContainer.style.aspectRatio = `${aspect}`;
                videoElement.classList.add('turned');
            } else {
                Object.assign(videoElement.style, { position: '', top: '', left: '', width: '100%', height: '100%' });
                // Not turned: no transform at all. Then the browser can give the
                // video straight to the screen; a transform makes it draw each frame
                // again (slow on tablets in fullscreen).
                videoElement.style.transform = rotation || mirrored ? `rotate(${rotation}deg) scaleX(${scaleX})` : '';
                if (videoContainer) videoContainer.style.aspectRatio = '16 / 9';
                videoElement.classList.remove('turned');
            }

            // Update recorder with rotation settings
            const recorder = this.app.videoRecorders.get(cameraId);
            if (recorder) {
                recorder.updateRotation(rotation, mirrored);
                recorder.clock = Boolean(camera.clock);
            }
        }
    }

    toggleCameraMirror() {
        if (!this.currentCameraId) return;

        const camera = this.app.cameraManager.getCamera(this.currentCameraId);
        if (!camera) return;

        // Toggle mirrored state
        const newMirrored = !(camera.mirrored || false);

        // Update camera mirrored property
        this.app.cameraManager.updateCamera(this.currentCameraId, { mirrored: newMirrored });

        // Apply transform to video element; a phone turns its picture itself
        this.applyRotation(this.currentCameraId, camera.rotation || 0);
        this.sendPhoneTurn(this.currentCameraId);

        // Update button state
        this.updateMirrorButtonState();
    }

    updateMirrorButtonState() {
        if (!this.currentCameraId) return;

        const camera = this.app.cameraManager.getCamera(this.currentCameraId);
        if (!camera) return;

        const mirrorButton = document.getElementById('mirrorButton');
        if (mirrorButton) {
            const mirrored = camera.mirrored || false;
            if (mirrored) {
                mirrorButton.classList.add('btn-primary');
                mirrorButton.classList.remove('btn-secondary');
            } else {
                mirrorButton.classList.add('btn-secondary');
                mirrorButton.classList.remove('btn-primary');
            }
        }
    }

    /** Name for a new phone: "Cam1", "Cam2", ... the first one not taken. */
    defaultPhoneName() {
        const names = new Set(this.app.cameraManager.getAllCameras().map(c => c.name));
        let n = 1;
        while (names.has(`Cam${n}`)) n++;
        return `Cam${n}`;
    }

    /** Switch the Add Camera dialog between "Phone", "Stream URL", "Device" and "Demo". */
    setAddSource(source) {
        const isPhone = source === 'phone';
        // Already listening for a phone: keep the QR code and any preview.
        if (isPhone && this.pendingReceiver) return;
        this.addSource = source;
        const parts = { url: 'Url', phone: 'Phone', device: 'Device', demo: 'Demo' };
        for (const [name, part] of Object.entries(parts)) {
            document.getElementById(`source${part}Btn`).classList.toggle('active', name === source);
            document.getElementById(`${name}SourceGroup`).classList.toggle('hidden', name !== source);
        }
        this.stopPendingPhone();

        // A name we suggested goes with its source
        const input = this.app.cameraNameInput;
        if ([this.defaultPhoneName(), 'Demo'].includes(input.value)) input.value = '';
        if (source === 'url') return;
        if (!input.value.trim()) input.value = source === 'demo' ? 'Demo' : this.defaultPhoneName();
        if (source === 'device') {
            this.showDevices();
            return;
        }
        if (source === 'demo') return;

        this.pendingPeerId = PhoneCamera.newPeerId();
        const link = PhoneCamera.senderUrl(this.pendingPeerId);
        const linkEl = document.getElementById('phoneLink');
        linkEl.href = link;
        linkEl.textContent = link;

        const hint = PhoneCamera.senderUrlHint();
        const hintEl = document.getElementById('phoneHint');
        hintEl.textContent = hint;
        hintEl.classList.toggle('hidden', !hint);

        const qr = document.getElementById('phoneQr');
        qr.textContent = ''; // white until the code with the offer is ready (no short, plain code first)
        qr.onclick = () => PhoneCamera.bigQr(qr); // as big as the screen
        const scanRow = document.getElementById('phoneScanRow');
        scanRow.classList.add('hidden');
        scanRow.querySelector('button').onclick = () => this.scanPhoneCode(receiver);

        // Listen already now, so the dialog can show a live preview.
        this.setPhoneStatus('');
        const receiver = new PhoneReceiver(this.pendingPeerId, {
            onOfflineCode: (code) => {
                // The QR code also holds the offer for pairing without internet
                const full = PhoneCamera.offlineUrl(link, code);
                linkEl.href = full;
                scanRow.classList.toggle('hidden', !code);
                this.renderQr(qr, code ? full : link); // no offer (failed or used): the link alone
            },
            onStream: (stream) => {
                this.pendingStream = stream;
                this.showPhonePreview(stream);
                // A new try after a failed one: keep the error until it works
                if (receiver.networkError) this.setPhoneStatus(PhoneCamera.NETWORK_ERROR);
            },
            onEnd: () => {
                this.pendingStream = null;
                this.showPhonePreview(null);
                this.setPhoneStatus('Phone disconnected. Waiting...');
            },
            onStatus: (text) => {
                if (!this.pendingStream || receiver.networkError) this.setPhoneStatus(text);
            }
        });
        receiver.setBuffer(this.app.settings.liveBufferMs);
        this.pendingReceiver = receiver;
        receiver.start();
        if (!receiver.offerPending) this.renderQr(qr, link); // no offer is coming
    }

    /** Stop the dialog's receiver, e.g. when the dialog closes without adding. */
    stopPendingPhone() {
        if (this.pendingReceiver) this.pendingReceiver.stop();
        this.pendingReceiver = null;
        this.pendingStream = null;
        this.showPhonePreview(null);
    }

    /** Show the live preview instead of the QR code, or the QR code again. */
    showPhonePreview(stream) {
        const preview = document.getElementById('phonePreview');
        preview.srcObject = stream;
        preview.classList.toggle('hidden', !stream);
        document.getElementById('phoneQr').classList.toggle('hidden', Boolean(stream));
        if (stream) PhoneCamera.bigQr(null); // connected: the big code goes away
        document.getElementById('phoneLink').classList.toggle('hidden', Boolean(stream));
        if (stream) this.setPhoneStatus('Phone connected. Click "Add Camera" to keep it.');
    }

    setPhoneStatus(text) {
        document.getElementById('phoneStatus').textContent = text;
    }

    /**
     * Camera Settings → QR button: the phone camera's code, as big as the
     * screen. With the offer for pairing without internet while it waits.
     */
    async showBigPhoneQr() {
        const camera = this.app.cameraManager.getCamera(this.currentCameraId);
        const code = this.phoneReceivers.get(camera.id)?.offlineCode || '';
        const qr = document.createElement('div');
        await this.renderQr(qr, PhoneCamera.offlineUrl(camera.url, code));
        PhoneCamera.bigQr(qr);
    }

    async renderQr(container, link) {
        container.textContent = 'Loading QR code...';
        try {
            container.innerHTML = await PhoneCamera.qrSvg(link);
        } catch (error) {
            container.textContent = 'Could not load the QR code. Open the link below on your phone.';
        }
    }

    /** "Device": list the cameras of this device. Without their names: a button to allow access. */
    async showDevices() {
        const select = document.getElementById('deviceSelect');
        const allow = document.getElementById('deviceAllowBtn');
        const status = document.getElementById('deviceStatus');
        let devices = [];
        try {
            devices = await DeviceCamera.list();
        } catch (error) {
            console.warn('Could not list the cameras:', error);
        }
        if (this.addSource !== 'device') return;
        // Before access was allowed, browsers hide the names (and often the ids)
        const named = devices.filter(d => d.named);
        select.innerHTML = '';
        for (const { deviceId, label } of [...named, { deviceId: '', label: 'Let the browser ask' }]) {
            const option = document.createElement('option');
            option.value = deviceId;
            option.textContent = label;
            select.appendChild(option);
        }
        allow.classList.toggle('hidden', named.length === devices.length);
        status.textContent = devices.length ? '' : 'No camera found on this device.';
    }

    /** "Show camera names": ask for access once, then list them again. */
    async allowDevices() {
        try {
            await DeviceCamera.allow();
        } catch (error) {
            document.getElementById('deviceStatus').textContent = `Camera access was not allowed (${error.name}).`;
            return;
        }
        await this.showDevices();
    }

    addCamera() {
        if (this.addSource === 'phone') {
            this.addPhoneCamera();
            return;
        }
        if (this.addSource === 'device' || this.addSource === 'demo') {
            this.addLocalCamera();
            return;
        }

        const name = this.app.cameraNameInput.value.trim();
        const url = this.app.cameraUrlInput.value.trim();

        if (!name || !url) {
            return;
        }

        if (!this.isValidUrl(url)) {
            return;
        }

        const camera = this.app.cameraManager.addCamera(name, url);
        this.renderCamera(camera);
        this.updateEmptyState();
        this.app.updateSceneButtonVisibility();
        this.app.closeAddCameraDialog();
    }

    addPhoneCamera() {
        const name = this.app.cameraNameInput.value.trim() || this.defaultPhoneName();
        const peerId = this.pendingPeerId;
        const url = PhoneCamera.senderUrl(peerId);
        const camera = this.app.cameraManager.addCamera(name, url, { type: 'phone', peerId });
        // Give the running connection to the new card. No new handshake needed.
        this.handover.set(peerId, { receiver: this.pendingReceiver, stream: this.pendingStream });
        this.pendingReceiver = null;
        this.pendingStream = null;
        this.renderCamera(camera);
        this.updateEmptyState();
        this.app.updateSceneButtonVisibility();
        this.app.closeAddCameraDialog();
    }

    /** Add the camera of this device picked in the dialog, or the demo camera. */
    addLocalCamera() {
        const demo = this.addSource === 'demo';
        const name = this.app.cameraNameInput.value.trim() || (demo ? 'Demo' : this.defaultPhoneName());
        let camera;
        if (demo) {
            camera = this.app.cameraManager.addCamera(name, DemoCamera.URL, { type: 'demo' });
        } else {
            const select = document.getElementById('deviceSelect');
            const deviceId = select.value || null;
            const label = deviceId ? select.selectedOptions[0].textContent : 'picked by the browser';
            camera = this.app.cameraManager.addCamera(name, `device: ${label}`, { type: 'device', deviceId });
        }
        this.renderCamera(camera);
        this.updateEmptyState();
        this.app.updateSceneButtonVisibility();
        this.app.closeAddCameraDialog();
    }

    /** Start the stream of a device or demo camera and show it like a phone's. */
    async initializeLocalCamera(camera) {
        this.stopLocalCamera(camera.id);
        const status = document.getElementById(`stream-status-${camera.id}`);
        const overlay = document.getElementById(`overlay-${camera.id}`);
        status.textContent = 'Connecting...';
        let source;
        try {
            source = camera.type === 'demo' ? new DemoCamera() : await DeviceCamera.open(camera.deviceId);
        } catch (error) {
            console.warn('Could not open the camera:', error);
            this.app.cameraErrors.set(camera.id, true);
            status.textContent = 'Camera not available';
            overlay.classList.remove('hidden');
            overlay.innerHTML = `<div class="phone-waiting">Camera not available: ${Utils.escapeHtml(error.message || error.name)}</div>`;
            return;
        }
        // Removed or disconnected while the browser asked
        if (!this.app.cameraManager.getCamera(camera.id) || this.app.cameraConnections.get(camera.id) === false) {
            source.stop();
            return;
        }
        this.localSources.set(camera.id, source);
        // The browser picked the camera: use the same one next time
        if (camera.type === 'device' && !camera.deviceId && source.deviceId) {
            this.app.cameraManager.updateCamera(camera.id, { deviceId: source.deviceId });
        }
        this.attachPhoneStream(camera.id, source.stream);
    }

    stopLocalCamera(cameraId) {
        const source = this.localSources.get(cameraId);
        if (source) source.stop();
        this.localSources.delete(cameraId);
    }

    isValidUrl(url) {
        try {
            const parsed = new URL(url);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
            return false;
        }
    }

    async removeCamera(cameraId) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!camera) return;

        if (await Modal.confirm(`Remove camera "${camera.name}"?`, { ok: 'Remove', danger: true })) {
            // Recording: stop it and save the full video
            if (this.app.recordingStartTimes.has(cameraId)) this.app.recordingController.toggleRecording(cameraId);

            // Stop and cleanup recorder
            const recorder = this.app.videoRecorders.get(cameraId);
            if (recorder) {
                recorder.stop();
                this.app.videoRecorders.delete(cameraId);
            }

            this.stopPhoneReceiver(cameraId);
            this.stopLocalCamera(cameraId);
            // Removed before the card took over the dialog's connection
            const handover = this.handover.get(camera.peerId);
            if (handover) handover.receiver.stop();
            this.handover.delete(camera.peerId);

            // Cleanup state
            this.app.recordingStartTimes.delete(cameraId);
            this.app.cameraConnections.delete(cameraId);
            this.app.cameraErrors.delete(cameraId);
            this.app.cameraReady.delete(cameraId);
            this.worked.delete(cameraId);
            this.recordAfterReload.delete(cameraId);
            this.app.cameraWatch.lost.delete(cameraId);
            this.app.cameraWatch.silent.delete(cameraId);
            this.app.cameraWatch.pictures.delete(cameraId);
            this.app.cameraWatch.endedAt.delete(cameraId);

            this.app.cameraManager.removeCamera(cameraId);
            document.getElementById(`camera-${cameraId}`)?.remove();
            this.updateEmptyState();
            this.app.updateSceneButtonVisibility();
        }
    }

    loadCameras() {
        const cameras = this.app.cameraManager.getAllCameras();
        cameras.forEach(camera => this.renderCamera(camera));
        this.updateEmptyState();
        this.app.updateSceneButtonVisibility();
    }

    renderCamera(camera) {
        try {
            const card = this.createCameraCard(camera);

            // Ensure both cameraGrid and addCameraCard exist before inserting
            if (!this.app.cameraGrid || !this.app.addCameraCard) {
                console.error(`Cannot render camera ${camera.id}: cameraGrid or addCameraCard not found`);
                return;
            }

            // Insert before add-camera-card to ensure it's always last
            this.app.cameraGrid.insertBefore(card, this.app.addCameraCard);

            // Force a reflow to ensure the card and all its children are fully in the DOM
            // This is critical for Firefox/WebKit with parallel workers
            void card.offsetHeight;

        // Initialize error state (default to no error)
        this.app.cameraErrors.set(camera.id, false);

        // Initialize ready state (default to not ready - will be set to true when stream loads)
        this.app.cameraReady.set(camera.id, false);

        // Restore connection status from saved data (default to connected if not set)
        const isConnected = camera.isConnected !== undefined ? camera.isConnected : true;
        this.app.cameraConnections.set(camera.id, isConnected);

        // Clear recording status (recordings should not resume after page refresh)
        if (camera.isRecording) {
            this.app.cameraManager.updateCamera(camera.id, { isRecording: false });
        }

        // Only initialize video player if camera is connected
        if (isConnected) {
            // Initialize video player and recorder after a brief delay
            // This ensures DOM is fully settled, especially important for Firefox/WebKit with parallel workers
            setTimeout(() => {
                this.initializeVideoPlayer(camera);
            }, 10);
        } else {
            // If camera should be disconnected, disconnect it immediately
            setTimeout(() => {
                this.disconnectCamera(camera.id);
            }, 10);
        }
        } catch (error) {
            console.error(`Error rendering camera ${camera.id}:`, error);
            // Try to clean up if card was partially created
            const partialCard = document.getElementById(`camera-${camera.id}`);
            if (partialCard) {
                partialCard.remove();
            }
        }
    }

    createCameraCard(camera) {
        try {
            const card = document.createElement('div');
            card.className = 'camera-card';
            card.id = `camera-${camera.id}`;

            card.innerHTML = `
            <div class="camera-header">
                <div class="camera-info">
                    <h3>
                        <span class="connection-status-dot" id="status-dot-${camera.id}"></span>
                        ${Utils.escapeHtml(camera.name)}
                    </h3>
                    <div class="camera-url" title="${Utils.escapeHtml(camera.url)}"${/^https?:/i.test(camera.url) ? '' : ' hidden'}>${Utils.escapeHtml(camera.url)}</div>
                    <div class="camera-stream-line">
                        <span class="camera-stream-status" id="stream-status-${camera.id}">Connecting...</span>
                        <span class="camera-codec" id="codec-${camera.id}" title="How the recording is encoded. (GPU): the browser says the GPU does it."></span>
                    </div>
                </div>
                <div class="camera-actions">
                    ${this.isPhoneCamera(camera) ? `
                    <button class="icon-button" data-action="mute" id="mute-btn-${camera.id}" title="Unmute">
                        <span class="material-icons">volume_off</span>
                    </button>` : ''}
                    <button class="icon-button" data-action="disconnect" data-camera-id="${camera.id}" id="disconnect-btn-${camera.id}" title="Disconnect Camera">
                        <span class="material-icons">power_settings_new</span>
                    </button>
                    <button class="icon-button" data-action="settings" data-camera-id="${camera.id}" title="Camera Settings">
                        <span class="material-icons">settings</span>
                    </button>
                    <button class="icon-button" data-action="remove" data-camera-id="${camera.id}" title="Remove Camera">
                        <span class="material-icons">delete</span>
                    </button>
                </div>
            </div>
            <div class="camera-video-container" id="video-container-${camera.id}">
                <video class="camera-video" id="video-${camera.id}" muted autoplay playsinline></video>
                <div class="video-overlay" id="overlay-${camera.id}">
                    <div class="spinner"></div>
                </div>
                <div class="video-recording-indicator hidden" id="recording-indicator-${camera.id}">
                    <div class="recording-dot-large"></div>
                </div>
                <button class="video-reload-btn" id="reload-${camera.id}" title="Reload stream">
                    <span class="material-icons">sync</span>
                </button>
                <button class="video-fullscreen-btn" id="fullscreen-${camera.id}" title="Fullscreen">
                    <span class="material-icons">fullscreen</span>
                </button>
            </div>
        `;

        // Attach event listeners
        card.querySelector('[data-action="disconnect"]').addEventListener('click', () => {
            this.toggleCameraConnection(camera.id);
        });

        card.querySelector('[data-action="mute"]')?.addEventListener('click', () => {
            this.toggleMute(camera.id);
        });

        card.querySelector('[data-action="settings"]').addEventListener('click', () => {
            this.openCameraSettingsDialog(camera.id);
        });

        card.querySelector('[data-action="remove"]').addEventListener('click', () => {
            this.removeCamera(camera.id);
        });

            card.querySelector(`#reload-${camera.id}`).addEventListener('click', () => {
                this.reloadVideoStream(camera.id);
            });

            card.querySelector(`#fullscreen-${camera.id}`).addEventListener('click', (e) => {
                e.stopPropagation(); // the video box shows error details on click
                this.toggleVideoFullscreen(camera.id);
            });

            // A double tap on the preview opens the fullscreen too. Not in the
            // fullscreen (there it jumps 5 s), not on the buttons.
            card.querySelector(`#video-container-${camera.id}`).addEventListener('dblclick', (e) => {
                if (this.videoFullscreenId || e.target.closest('button')) return;
                this.toggleVideoFullscreen(camera.id);
            });

            return card;
        } catch (error) {
            console.error(`Error creating camera card for ${camera.id}:`, error);
            throw error;
        }
    }

    initializeVideoPlayer(camera, retryCount = 0) {
        const video = document.getElementById(`video-${camera.id}`);
        const overlay = document.getElementById(`overlay-${camera.id}`);
        const streamStatus = document.getElementById(`stream-status-${camera.id}`);
        const recordingIndicator = document.getElementById(`recording-indicator-${camera.id}`);

        // Ensure all required DOM elements exist before proceeding
        // If they don't exist, this is likely a timing issue, so we'll retry with exponential backoff
        if (!video || !overlay || !streamStatus || !recordingIndicator) {
            if (retryCount < 10) {
                const delay = Math.min(10 * Math.pow(2, retryCount), 500); // Max 500ms
                console.warn(`DOM elements not ready for camera ${camera.id}, retry ${retryCount + 1} in ${delay}ms`);
                setTimeout(() => this.initializeVideoPlayer(camera, retryCount + 1), delay);
                return;
            } else {
                console.error(`Failed to initialize video player for camera ${camera.id} after ${retryCount} retries`);
                return;
            }
        }

        if (this.isPhoneCamera(camera)) {
            this.initializePhoneCamera(camera);
            return;
        }
        if (this.isLocalCamera(camera)) {
            this.initializeLocalCamera(camera);
            return;
        }

        let errorDetails = null;
        let mjpegAttempted = false;

        // Detect stream format by checking Content-Type header.
        // Also tracks whether the server confirmed it is alive (200 OK received) so
        // tryMjpeg() can mark the camera ready immediately without waiting for img
        // rendering internals (which headless WebKit never exposes for MJPEG).
        let serverConfirmed = false;

        const detectStreamFormat = async () => {
            try {

                // Fetch with a timeout - we only need headers
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 2000);

                try {
                    const response = await fetch(camera.url, {
                        method: 'GET',
                        cache: 'no-cache',
                        signal: controller.signal
                    });

                    clearTimeout(timeoutId);

                    // 200 OK = server is alive and streaming.
                    if (response.ok) serverConfirmed = true;

                    // Get Content-Type from headers
                    const contentType = response.headers.get('Content-Type');

                    // Immediately cancel the body — we only needed the headers.
                    // Leaving the body open keeps a persistent MJPEG connection alive
                    // in the background; under high test parallelism this saturates the
                    // server and causes sporadic detection timeouts.
                    if (response.body) {
                        response.body.cancel().catch(() => {});
                    }

                    // MJPEG streams use multipart/x-mixed-replace
                    if (contentType && contentType.includes('multipart/x-mixed-replace')) {
                        return 'mjpeg';
                    }

                    // Check for video formats
                    if (contentType && (contentType.includes('video/') || contentType.includes('application/vnd.apple.mpegurl'))) {
                        return 'video';
                    }

                    // If we can't determine from headers, return null and we'll try both
                    return null;
                } finally {
                    clearTimeout(timeoutId);
                }
            } catch (error) {
                // Ignore AbortError (expected on timeout)
                if (error.name !== 'AbortError') {
                    console.warn(`Failed to detect format for camera ${camera.id}:`, error);
                }
                // On error, return null and try both methods
                return null;
            }
        };

        // Try MJPEG
        const tryMjpeg = () => {
            mjpegAttempted = true;

            // Replace video element with img for MJPEG
            const currentElement = document.getElementById(`video-${camera.id}`);
            const img = document.createElement('img');
            img.className = 'camera-video';
            img.id = `video-${camera.id}`;
            img.style.width = '100%';
            img.style.height = '100%';
            img.style.objectFit = 'contain';
            img.crossOrigin = 'anonymous'; // Required for canvas recording

            currentElement.parentNode.replaceChild(img, currentElement);

            const onMjpegReady = () => {
                // Guard: may be called from multiple paths (onload, naturalWidth poll,
                // serverConfirmed fast-path, or probe below).
                if (this.app.cameraReady.get(camera.id)) return;
                // Connection lost: Firefox also says "loaded" when the stream
                // breaks. CameraWatch waits for a new picture.
                if (this.app.cameraWatch.lost.has(camera.id)) return;

                this.app.cameraErrors.set(camera.id, false);
                this.app.cameraReady.set(camera.id, true);

                overlay.classList.add('hidden');
                streamStatus.textContent = 'Connected (MJPEG)';
                errorDetails = null;

                // Initialize recorder for MJPEG
                const recorder = new MjpegRecorder(img, camera.id, this.app.settings, this.app.cacheManager);
                this.app.videoRecorders.set(camera.id, recorder);

                // Apply rotation and mirroring (must be after recorder is created)
                this.applyRotation(camera.id, camera.rotation || 0);

                this.app.updateSceneButtonVisibility();
                this.onCameraReady(camera.id);
            };

            img.onload = onMjpegReady;

            // naturalWidth polling: fires on browsers that update it for MJPEG (e.g. Chromium).
            const pollInterval = setInterval(() => {
                if (this.app.cameraConnections.get(camera.id) === false || !this.app.cameraManager.getCamera(camera.id)) {
                    clearInterval(pollInterval);
                    return;
                }
                if (this.app.cameraReady.get(camera.id)) {
                    clearInterval(pollInterval);
                    return;
                }
                if (img.naturalWidth > 0) {
                    clearInterval(pollInterval);
                    onMjpegReady();
                }
            }, 100);

            img.src = camera.url;

            if (serverConfirmed) {
                // Fast-path for headless browsers (e.g. WebKit) that never expose MJPEG frame
                // state via img.onload or naturalWidth.  Format detection already issued a GET
                // to the stream URL and received a 200 OK with a multipart Content-Type, which
                // proves the server is alive and data is flowing.  We can therefore declare the
                // camera ready immediately without waiting for img rendering internals.
                img.onerror = () => {
                    clearInterval(pollInterval);
                    // Already confirmed live — WebKit fires onerror for MJPEG as a rendering
                    // limitation, not a real failure.  Ignore if already ready.
                    if (this.app.cameraConnections.get(camera.id) === false) return;
                    if (this.app.cameraReady.get(camera.id)) return;
                    // Shouldn't reach here normally, but guard anyway.
                    tryVideo();
                };
                onMjpegReady();
            } else {
                // Format detection timed out or returned null before reaching tryMjpeg.
                // Probe in parallel with img loading.  The probe drives the outcome:
                //   - probe ok + multipart  → onMjpegReady()
                //   - probe ok + other type → tryVideo()
                //   - probe fails/timeout   → tryVideo()
                // img.onerror is suppressed while the probe is pending so that
                // WebKit's spurious onerror for live MJPEG streams doesn't race
                // ahead and replace the img element before the probe resolves.
                let probeSettled = false;
                let videoFallbackCalled = false;

                const fallbackToVideo = () => {
                    if (videoFallbackCalled) return;
                    videoFallbackCalled = true;
                    tryVideo();
                };

                img.onerror = () => {
                    clearInterval(pollInterval);
                    if (this.app.cameraConnections.get(camera.id) === false) return;
                    if (this.app.cameraReady.get(camera.id)) return;
                    // Suppress the fallback until the probe has settled — WebKit fires
                    // onerror quickly for MJPEG, but the probe may still confirm liveness.
                    if (!probeSettled) return;
                    fallbackToVideo();
                };

                // Probe with retries: transient server load can cause a single probe
                // to time out even on localhost.  Retry up to MAX_PROBE_ATTEMPTS times
                // with a short per-attempt timeout so we recover quickly.
                const MAX_PROBE_ATTEMPTS = 4;
                const PROBE_ATTEMPT_TIMEOUT = 1500; // ms per attempt
                let probeAttempts = 0;

                const runProbe = () => {
                    probeAttempts++;
                    const probeCtrl = new AbortController();
                    const probeTimeout = setTimeout(() => probeCtrl.abort(), PROBE_ATTEMPT_TIMEOUT);
                    fetch(camera.url, { cache: 'no-cache', signal: probeCtrl.signal })
                        .then(resp => {
                            clearTimeout(probeTimeout);
                            probeSettled = true;
                            const ct = resp.headers.get('Content-Type') || '';
                            if (resp.body) resp.body.cancel().catch(() => {});
                            if (resp.ok && ct.includes('multipart/x-mixed-replace')) {
                                onMjpegReady();
                            } else {
                                fallbackToVideo();
                            }
                        })
                        .catch(() => {
                            clearTimeout(probeTimeout);
                            if (probeAttempts < MAX_PROBE_ATTEMPTS &&
                                    !this.app.cameraReady.get(camera.id) &&
                                    this.app.cameraConnections.get(camera.id) !== false) {
                                console.warn(`MJPEG probe attempt ${probeAttempts} failed for camera ${camera.id}, retrying…`);
                                setTimeout(runProbe, 100);
                            } else {
                                probeSettled = true;
                                fallbackToVideo();
                            }
                        });
                };

                runProbe();
            }
        };

        // Try regular video
        const tryVideo = () => {

            // Replace img element with video (if we came from MJPEG attempt)
            const currentElement = document.getElementById(`video-${camera.id}`);
            const videoElement = document.createElement('video');
            videoElement.className = 'camera-video';
            videoElement.id = `video-${camera.id}`;
            videoElement.muted = true;
            videoElement.autoplay = true;
            videoElement.setAttribute('playsinline', '');

            currentElement.parentNode.replaceChild(videoElement, currentElement);
            videoElement.src = camera.url;

            // Initialize video recorder
            const recorder = new VideoRecorder(videoElement, camera.id, this.app.settings, this.app.cacheManager);
            recorder.codec = camera.codec || 'auto';
            this.app.videoRecorders.set(camera.id, recorder);

            // Video event handlers
            videoElement.addEventListener('loadedmetadata', () => {
                // Video worked! Clear error state and mark as ready
                this.app.cameraErrors.set(camera.id, false);
                this.app.cameraReady.set(camera.id, true);

                overlay.classList.add('hidden');
                streamStatus.textContent = 'Connected';
                errorDetails = null;

                // Apply rotation and mirroring
                this.applyRotation(camera.id, camera.rotation || 0);

                this.app.updateSceneButtonVisibility();
                this.onCameraReady(camera.id);
            });

            videoElement.addEventListener('error', (e) => {
                if (this.app.cameraConnections.get(camera.id) === false) {
                    return;
                }

                // If we haven't tried MJPEG yet, try it as fallback
                if (!mjpegAttempted) {
                    tryMjpeg();
                    return;
                }

                // Both MJPEG and video failed, show error
                this.app.cameraErrors.set(camera.id, true);
                this.app.cameraReady.set(camera.id, false);

                overlay.classList.remove('hidden');
                overlay.innerHTML = '<span class="material-icons" style="font-size: 48px; cursor: pointer;" title="Click for error details">error</span>';
                streamStatus.textContent = 'Error loading stream';
                recordingIndicator.classList.add('hidden');

                const mediaError = videoElement.error;
                let errorMessage = 'Unknown error';
                if (mediaError) {
                    switch(mediaError.code) {
                        case mediaError.MEDIA_ERR_ABORTED:
                            errorMessage = 'Media loading aborted';
                            break;
                        case mediaError.MEDIA_ERR_NETWORK:
                            errorMessage = 'Network error while loading media';
                            break;
                        case mediaError.MEDIA_ERR_DECODE:
                            errorMessage = 'Media decoding error';
                            break;
                        case mediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
                            errorMessage = 'Media format not supported';
                            break;
                    }
                    if (mediaError.message) {
                        errorMessage += ': ' + mediaError.message;
                    }
                }

                errorDetails = `Error loading stream from ${camera.url}\n\nError: ${errorMessage}\nError code: ${mediaError ? mediaError.code : 'N/A'}\n\nTried: ${mjpegAttempted ? 'MJPEG and Video' : 'Video only'}\n\nPossible causes:\n- Camera is offline or unreachable\n- Unsupported video format\n- CORS policy blocking the request\n- Network connectivity issues`;
                console.error(`Stream error for camera ${camera.id}:`, errorDetails, e);

                        this.app.updateSceneButtonVisibility();
            });

            videoElement.addEventListener('play', () => {
                overlay.classList.add('hidden');
            });

        };

        // Click handler for showing error details
        const videoContainer = document.querySelector(`#camera-${camera.id} .camera-video-container`);
        if (videoContainer) {
            videoContainer.addEventListener('click', () => {
                if (errorDetails) {
                    Modal.alert(errorDetails, { title: `Camera "${camera.name}"` });
                }
            });
        }

        // Detect format and start with appropriate player
        (async () => {
            const detectedFormat = await detectStreamFormat();

            if (detectedFormat === 'mjpeg') {
                tryMjpeg();
            } else if (detectedFormat === 'video') {
                tryVideo();
            } else {
                // Could not detect format, try video first (most common), fallback to MJPEG if it fails
                tryVideo();
            }
        })();
    }

    /**
     * Show the camera's video over the whole window. Again (or Escape): back.
     * The browser's fullscreen does not change: only the top bar button does that.
     */
    toggleVideoFullscreen(cameraId) {
        if (this.videoFullscreenId === cameraId) {
            this.leaveVideoFullscreen();
            return;
        }
        this.enterVideoFullscreen(cameraId);
    }

    /** Video box over the whole page, with the player controls (pause, rewind, live). */
    enterVideoFullscreen(cameraId) {
        const container = document.getElementById(`video-container-${cameraId}`);
        this.videoFullscreenId = cameraId;
        container.classList.add('camera-fullscreen');
        document.body.classList.add('camera-fullscreen-open');
        this.setFullscreenButton(cameraId, true);
        this.timeshift = new TimeshiftPlayer(this.app, cameraId, container);
        this.timeshift.open();
        // Measure mode (Settings → Debug, or "?debug=1"): why the live picture stalls
        if (this.app.settings.debug || LiveStats.enabled()) {
            const video = document.getElementById(`video-${cameraId}`);
            this.liveStats = new LiveStats(video, () => this.phoneReceivers.get(cameraId)?.call?.peerConnection || null, container,
                { hidden: this.app.settings.debugHiddenEvents });
            this.liveStats.start();
        }
        // Settings → Developer: keep the screen at 60 Hz (a tiny moving dot)
        if (this.app.settings.keepScreenFast) {
            this.screenKeeper = document.createElement('div');
            this.screenKeeper.className = 'screen-keeper';
            container.appendChild(this.screenKeeper);
        }
        this.lockOrientation(cameraId);
    }

    leaveVideoFullscreen() {
        const cameraId = this.videoFullscreenId;
        this.videoFullscreenId = null;
        this.timeshift.close();
        this.timeshift = null;
        if (this.liveStats) this.liveStats.stop();
        this.liveStats = null;
        if (this.screenKeeper) this.screenKeeper.remove();
        this.screenKeeper = null;
        document.getElementById(`video-container-${cameraId}`).classList.remove('camera-fullscreen');
        document.body.classList.remove('camera-fullscreen-open');
        this.setFullscreenButton(cameraId, false);
        if (this.orientationLocked) {
            this.orientationLocked = false;
            Utils.unlockOrientation();
        }
    }

    setFullscreenButton(cameraId, on) {
        const button = document.getElementById(`fullscreen-${cameraId}`);
        button.querySelector('.material-icons').textContent = on ? 'fullscreen_exit' : 'fullscreen';
        button.title = on ? 'Exit fullscreen' : 'Fullscreen';
    }

    /** Turn the screen like the picture (also when the camera is turned). */
    lockOrientation(cameraId) {
        const media = document.getElementById(`video-${cameraId}`);
        const width = media.videoWidth || media.naturalWidth;
        const height = media.videoHeight || media.naturalHeight;
        const { rotation } = this.localTurn(cameraId);
        const turned = rotation === 90 || rotation === 270;
        this.orientationLocked = true;
        if (turned) Utils.lockOrientation(height, width);
        else Utils.lockOrientation(width, height);
    }

    /**
     * Start recording again once the phone sends the new size. A new frame
     * rate alone changes no size: then start after 2 s at the latest.
     */
    recordWhenResized(cameraId) {
        this.recordAfterReload.add(cameraId);
        const start = () => this.onCameraReady(cameraId);
        document.getElementById(`video-${cameraId}`).addEventListener('resize', start, { once: true });
        setTimeout(start, 2000);
    }

    /** The camera is ready (again): start the recording a reload stopped. */
    onCameraReady(cameraId) {
        this.showCodec(cameraId);
        this.worked.add(cameraId);
        if (this.recordAfterReload.delete(cameraId) && this.app.cameraWatch.mayResume(cameraId)) this.app.recordingController.toggleRecording(cameraId);
    }

    /** Show how the camera is (or will be) recorded, e.g. "H.264 (GPU)". */
    async showCodec(cameraId) {
        const recorder = this.app.videoRecorders.get(cameraId);
        if (!recorder) return;
        const label = await recorder.codecLabel();
        const el = document.getElementById(`codec-${cameraId}`);
        // Still the same recorder (a reload makes a new one)
        if (el && this.app.videoRecorders.get(cameraId) === recorder) el.textContent = label;
    }

    /**
     * Connect an MJPEG camera with a fresh <img>, so its load event comes for sure.
     * Ready on load, on a picture size, or when the stream answers.
     */
    connectMjpeg(camera, videoElement, overlay, streamStatus) {
        const cameraId = camera.id;
        const url = new URL(camera.url);
        url.searchParams.set('_t', Date.now());

        const img = document.createElement('img');
        img.className = 'camera-video';
        img.id = `video-${camera.id}`;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.crossOrigin = 'anonymous';

        // The old picture stops: its stream closes (Firefox has only 6 per server)
        videoElement.onload = videoElement.onerror = null;
        videoElement.removeAttribute('src');
        videoElement.parentNode.replaceChild(img, videoElement);
        const recorder = this.app.videoRecorders.get(cameraId);
        if (recorder) recorder.videoElement = img;

        const onMjpegReady = () => {
            if (this.app.cameraReady.get(cameraId)) return;
            this.app.cameraErrors.set(cameraId, false);
            this.app.cameraReady.set(cameraId, true);
            if (overlay) overlay.classList.add('hidden');
            if (streamStatus) streamStatus.textContent = 'Connected (MJPEG)';
            this.app.updateSceneButtonVisibility();
            this.onCameraReady(cameraId);
        };

        img.onload = onMjpegReady;

        // Polling fallback: Chromium doesn't fire img.onload for MJPEG streams
        const pollInterval = setInterval(() => {
            if (this.app.cameraConnections.get(cameraId) === false || !this.app.cameraManager.getCamera(cameraId)) {
                clearInterval(pollInterval);
                return;
            }
            if (this.app.cameraReady.get(cameraId)) {
                clearInterval(pollInterval);
                return;
            }
            if (img.naturalWidth > 0) {
                clearInterval(pollInterval);
                onMjpegReady();
            }
        }, 100);

        // Streaming probe to confirm the reconnected stream is live.
        // On Chromium, reader.read() returns bytes immediately.
        // On WebKit, multipart body streaming throws "Load failed", but resp.ok
        // (200 OK with multipart Content-Type) is itself confirmation the server
        // is alive, so we fire onMjpegReady in that case too.
        const probeController = new AbortController();
        (async () => {
            try {
                const resp = await fetch(url.toString(), {
                    cache: 'no-cache',
                    signal: probeController.signal
                });
                if (!resp.ok) return;
                let dataConfirmed = false;
                if (resp.body) {
                    try {
                        const reader = resp.body.getReader();
                        const { done, value } = await reader.read();
                        reader.cancel().catch(() => {});
                        dataConfirmed = !done && value && value.length > 0;
                    } catch (_) {
                        // WebKit cannot stream multipart — resp.ok is confirmation.
                        dataConfirmed = true;
                    }
                } else {
                    dataConfirmed = true;
                }
                if (dataConfirmed) {
                    clearInterval(pollInterval);
                    onMjpegReady();
                }
            } catch (e) {
                // AbortError on disconnect; other errors ignored.
            }
        })();

        img.onerror = () => {
            clearInterval(pollInterval);
            probeController.abort();
        };

        img.src = url.toString();

        // Re-apply rotation/mirroring to the new element
        this.applyRotation(cameraId, camera.rotation || 0);
    }

    reloadVideoStream(cameraId) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!camera) return;

        // Recording: stop it and save the full video. Record again once the camera is back.
        if (this.app.videoRecorders.get(cameraId)?.isRecording) {
            this.app.recordingController.toggleRecording(cameraId);
            this.recordAfterReload.add(cameraId);
        }

        const videoElement = document.getElementById(`video-${camera.id}`);
        const streamStatus = document.getElementById(`stream-status-${camera.id}`);
        const overlay = document.getElementById(`overlay-${camera.id}`);

        if (this.isPhoneCamera(camera)) {
            // The phone opens its camera again and calls again, as a reload of
            // its page would: a picture that stayed bad after weak Wi-Fi gets good again
            if (this.phoneReceivers.get(cameraId)?.restartPhone()) {
                streamStatus.textContent = 'Starting the phone camera again...';
                return;
            }
            this.initializePhoneCamera(camera);
            return;
        }
        if (this.isLocalCamera(camera)) {
            this.initializeLocalCamera(camera);
            return;
        }

        streamStatus.textContent = 'Reloading...';
        overlay.classList.remove('hidden');
        overlay.innerHTML = '<div class="spinner"></div>';

        // Clear error state and mark as not ready on reload attempt
        this.app.cameraErrors.set(cameraId, false);
        this.app.cameraReady.set(cameraId, false);

        // Stop current recorder
        const recorder = this.app.videoRecorders.get(cameraId);
        if (recorder) {
            recorder.stop();
        }

        // Reload the stream
        if (videoElement.tagName === 'IMG') {
            this.connectMjpeg(camera, videoElement, overlay, streamStatus);
        } else {
            // Regular video - reload
            videoElement.load();
        }

        // Update button visibility
        this.app.updateSceneButtonVisibility();
    }

    toggleCameraConnection(cameraId) {
        const isConnected = this.app.cameraConnections.get(cameraId) !== false; // default to connected

        if (isConnected) {
            this.disconnectCamera(cameraId);
        } else {
            this.reconnectCamera(cameraId);
        }
    }

    disconnectCamera(cameraId) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!camera) return;

        const videoElement = document.getElementById(`video-${camera.id}`);
        const disconnectBtn = document.getElementById(`disconnect-btn-${camera.id}`);
        const statusDot = document.getElementById(`status-dot-${camera.id}`);
        const videoContainer = document.getElementById(`video-container-${camera.id}`);
        const controlsContainer = document.getElementById(`controls-${camera.id}`);
        const streamStatus = document.getElementById(`stream-status-${camera.id}`);

        // Recording: stop it and save the full video
        if (this.app.recordingStartTimes.has(cameraId)) this.app.recordingController.toggleRecording(cameraId);

        // Mark as disconnected first (important for error handlers)
        this.app.cameraConnections.set(cameraId, false);

        // Clear error state and ready state when disconnecting
        this.app.cameraErrors.set(cameraId, false);
        this.app.cameraReady.set(cameraId, false);

        // Save disconnected status
        this.app.cameraManager.updateCamera(cameraId, { isConnected: false, isRecording: false });

        // Stop current recorder
        const recorder = this.app.videoRecorders.get(cameraId);
        if (recorder) {
            recorder.stop();
        }

        this.stopPhoneReceiver(cameraId);
        this.stopLocalCamera(cameraId);

        // Clear video source
        if (videoElement) {
            if (this.isPhoneCamera(camera) || this.isLocalCamera(camera)) {
                videoElement.srcObject = null;
            } else if (videoElement.tagName === 'IMG') {
                // MJPEG - clear src
                videoElement.src = '';
            } else {
                // Regular video - clear src and stop
                videoElement.src = '';
                videoElement.load();
            }
        }

        // Update button
        if (disconnectBtn) disconnectBtn.title = 'Reconnect Camera';

        // Update status dot to red
        if (statusDot) statusDot.classList.add('disconnected');

        // Hide video container, stream status, and controls
        if (streamStatus) streamStatus.style.display = 'none';
        if (videoContainer) videoContainer.style.display = 'none';
        if (controlsContainer) controlsContainer.style.display = 'none';

        this.app.updateSceneButtonVisibility();
    }

    reconnectCamera(cameraId) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!camera) return;

        const videoElement = document.getElementById(`video-${camera.id}`);
        const overlay = document.getElementById(`overlay-${camera.id}`);
        const disconnectBtn = document.getElementById(`disconnect-btn-${camera.id}`);
        const statusDot = document.getElementById(`status-dot-${camera.id}`);
        const videoContainer = document.getElementById(`video-container-${camera.id}`);
        const controlsContainer = document.getElementById(`controls-${camera.id}`);
        const streamStatus = document.getElementById(`stream-status-${camera.id}`);

        // Show video container, stream status, and controls
        if (streamStatus) {
            streamStatus.style.display = 'block';
            streamStatus.textContent = 'Connecting...';
        }
        if (videoContainer) videoContainer.style.display = 'block';
        if (controlsContainer) controlsContainer.style.display = 'block';

        // Update UI to show connecting
        if (overlay) {
            overlay.classList.remove('hidden');
            overlay.innerHTML = '<div class="spinner"></div>';
        }

        // Update button
        if (disconnectBtn) disconnectBtn.title = 'Disconnect Camera';

        // Update status dot to green
        if (statusDot) statusDot.classList.remove('disconnected');

        // Mark as connected
        this.app.cameraConnections.set(cameraId, true);

        // Save connected status
        this.app.cameraManager.updateCamera(cameraId, { isConnected: true });

        if (this.isPhoneCamera(camera)) {
            this.initializePhoneCamera(camera);
            this.app.updateSceneButtonVisibility();
            return;
        }
        if (this.isLocalCamera(camera)) {
            this.initializeLocalCamera(camera);
            this.app.updateSceneButtonVisibility();
            return;
        }

        // Check if the camera was never initialized (e.g., page loaded with camera disconnected)
        // If no recorder exists, we need to initialize the video player from scratch
        const recorder = this.app.videoRecorders.get(cameraId);
        if (!recorder) {
            // Camera was never initialized - run full initialization
            this.initializeVideoPlayer(camera);
            return;
        }

        // Reconnect the stream
        if (videoElement) {
            if (videoElement.tagName === 'IMG') {
                this.connectMjpeg(camera, videoElement, overlay, streamStatus);
            } else {
                // Regular video - reload
                videoElement.src = camera.url;
                videoElement.load();
            }
        }

        this.app.updateSceneButtonVisibility();
    }

    /** Start waiting for the phone. Shows a QR code until it connects. */
    initializePhoneCamera(camera) {
        this.stopPhoneReceiver(camera.id);

        const recorder = this.app.videoRecorders.get(camera.id);
        if (recorder) recorder.stop();
        this.app.videoRecorders.delete(camera.id);
        this.app.cameraReady.set(camera.id, false);
        this.app.cameraErrors.set(camera.id, false);

        // Fresh <video> element. The camera card may hold an <img> from before.
        const current = document.getElementById(`video-${camera.id}`);
        const video = document.createElement('video');
        video.className = 'camera-video';
        video.id = `video-${camera.id}`;
        video.muted = true;
        video.autoplay = true;
        video.setAttribute('playsinline', '');
        current.parentNode.replaceChild(video, current);
        this.updateMuteButton(camera.id);

        this.showPhoneWaiting(camera, 'Waiting for phone...');

        const callbacks = {
            onStream: (stream) => this.attachPhoneStream(camera.id, stream),
            onEnd: () => this.onPhoneStreamEnd(camera.id),
            onStatus: (text) => {
                if (this.app.cameraReady.get(camera.id)) return;
                const status = document.getElementById(`stream-status-${camera.id}`);
                if (text === PhoneCamera.NETWORK_ERROR) {
                    // Too long for the status line: show it big on the picture
                    if (status) status.textContent = 'Not in local network';
                    const waiting = document.querySelector(`#overlay-${camera.id} .phone-waiting`);
                    if (waiting) waiting.textContent = text;
                    return;
                }
                if (status) status.textContent = text;
            },
            onCapabilities: (caps) => this.setPhoneCapabilities(camera.id, caps),
            onTurned: (turned, before) => this.onPhoneTurned(camera.id, turned, before),
            onPhoneSettings: (values) => this.onPhoneSettings(camera.id, values),
            onStopped: () => this.onPhoneStopped(camera.id),
            onOfflineCode: () => { if (!this.app.cameraReady.get(camera.id)) this.showPhoneCode(camera); }
        };

        const handover = this.handover.get(camera.peerId);
        this.handover.delete(camera.peerId);
        if (handover) {
            // Camera was just added from the dialog: keep its connection.
            const receiver = Object.assign(handover.receiver, callbacks);
            receiver.setVideo(this.phoneVideo(camera));
            this.phoneReceivers.set(camera.id, receiver);
            this.showPhoneCode(camera);
            if (receiver.lastStatus) callbacks.onStatus(receiver.lastStatus);
            if (receiver.capabilities) callbacks.onCapabilities(receiver.capabilities);
            if (handover.stream) this.attachPhoneStream(camera.id, handover.stream);
        } else {
            const receiver = new PhoneReceiver(camera.peerId, callbacks);
            receiver.setVideo(this.phoneVideo(camera));
            receiver.setBuffer(this.app.settings.liveBufferMs);
            this.phoneReceivers.set(camera.id, receiver);
            receiver.start();
        }
        this.app.updateSceneButtonVisibility();
    }

    /** Settings → Developer → Live video buffer: for all phone cameras, at once. */
    setLiveBuffer(ms) {
        this.phoneReceivers.forEach(receiver => receiver.setBuffer(ms));
        if (this.pendingReceiver) this.pendingReceiver.setBuffer(ms);
    }

    stopPhoneReceiver(cameraId) {
        const receiver = this.phoneReceivers.get(cameraId);
        if (receiver) receiver.stop();
        this.phoneReceivers.delete(cameraId);
    }

    showPhoneWaiting(camera, text) {
        const overlay = document.getElementById(`overlay-${camera.id}`);
        const status = document.getElementById(`stream-status-${camera.id}`);
        status.textContent = text;
        overlay.classList.remove('hidden');
        overlay.innerHTML = `
            <div>
                <div class="phone-qr phone-qr-small"></div>
                <div class="phone-waiting">Scan with your phone</div>
            </div>`;
        this.showPhoneCode(camera);
    }

    /**
     * The QR code of a waiting phone camera: with the offer for pairing
     * without internet, once there is one. (Scan is in Add Camera only.)
     */
    showPhoneCode(camera) {
        const overlay = document.getElementById(`overlay-${camera.id}`);
        const qr = overlay && overlay.querySelector('.phone-qr');
        if (!qr) return; // not waiting (connected)
        const receiver = this.phoneReceivers.get(camera.id);
        // Its offer is still being made: white, not a short, plain code first
        if (!receiver || receiver.offerPending) {
            qr.textContent = '';
            return;
        }
        this.renderQr(qr, PhoneCamera.offlineUrl(camera.url, receiver.offlineCode));
    }

    /** "Scan": read the phone's QR code with the camera of this device; that links them without internet. */
    async scanPhoneCode(receiver) {
        const text = await this.app.qrScanner.scan();
        if (!text || !receiver) return;
        try {
            await receiver.acceptOffline(text);
            this.app.showToast('Linked to the phone without internet');
        } catch (error) {
            this.app.showToast(error.message);
        }
    }

    /** Add Camera → "Scan phone": the code of a phone that films for another tablet already (PhoneShare). */
    async scanPhoneCamera() {
        const text = await this.app.qrScanner.scan({ facingMode: 'environment' });
        if (!text) return;
        const target = PhoneShare.parse(text);
        if (target) await this.joinPhone(target);
        else this.app.showToast('This is not the code of a phone camera.');
    }

    /** This tablet's camera app scanned the code: the page opened with it. */
    async openPhoneCode(link) {
        history.replaceState(null, '', location.pathname);
        const target = PhoneShare.parse(link);
        if (!target) return;
        this.app.openAddCameraDialog();
        this.setAddSource('phone');
        await this.joinPhone(target);
    }

    /** Ask that phone to call the open Add Camera dialog. Then all is like after a scan by the phone. */
    async joinPhone(target) {
        const receiver = this.pendingReceiver;
        this.setPhoneStatus('Asking the phone...');
        let text;
        try {
            const { streaming } = await PhoneShare.join(target, this.pendingPeerId, this.app.deviceSync.links.state.name);
            text = streaming ? 'The phone is calling...' : 'Linked. Tap Start on the phone.';
        } catch (error) {
            text = error.message;
        }
        // Closed, or the picture is there already
        if (this.pendingReceiver === receiver && !this.pendingStream) this.setPhoneStatus(text);
    }

    /** The phone is connected (or a device or demo camera started). Show its stream and record from it. */
    attachPhoneStream(cameraId, stream) {
        const camera = this.app.cameraManager.getCamera(cameraId);
        const video = document.getElementById(`video-${cameraId}`);

        // A new stream after a reconnect needs a new recorder.
        // Keep recording if it was on.
        const oldRecorder = this.app.videoRecorders.get(cameraId);
        if (oldRecorder) oldRecorder.stop();

        // Record the phone's own frames (no second encoding), if this browser can tap the call
        const tap = this.phoneReceivers.get(cameraId)?.call?.tap || null;
        if (oldRecorder && oldRecorder.tap && oldRecorder.tap !== tap) oldRecorder.tap.close();
        const recorder = new TapRecorder(video, cameraId, this.app.settings, this.app.cacheManager, stream, tap);
        recorder.codec = camera.codec || 'auto';
        this.app.videoRecorders.set(cameraId, recorder);

        video.onloadedmetadata = async () => {
            this.app.cameraErrors.set(cameraId, false);
            this.app.cameraReady.set(cameraId, true);
            document.getElementById(`overlay-${cameraId}`).classList.add('hidden');
            const status = document.getElementById(`stream-status-${cameraId}`);
            status.textContent = 'Connected';
            this.applyRotation(cameraId, camera.rotation || 0);
            // Also when the link broke again before this recorder could start
            if (this.app.recordingStartTimes.has(cameraId)) {
                await recorder.start();
                status.textContent = 'Recording';
            }
            this.app.updateSceneButtonVisibility();
            this.onCameraReady(cameraId);
        };
        // The phone was turned: the video size changed. Fit the box again.
        video.onresize = () => {
            this.applyRotation(cameraId, this.app.cameraManager.getCamera(cameraId).rotation || 0);
        };
        video.srcObject = stream;
    }

    /** The phone went away. Wait for it to come back. */
    /**
     * Stop was tapped on the phone. If it is the only camera recording,
     * stop the recording (the full video is saved). Other cameras recording:
     * they go on, and so does this one's recording when the phone comes back.
     */
    onPhoneStopped(cameraId) {
        const recording = [...this.app.videoRecorders.entries()].filter(([, r]) => r.isRecording).map(([id]) => id);
        if (recording.length === 1 && recording[0] === cameraId) {
            this.app.recordingController.toggleRecording(cameraId);
            this.app.showToast('Phone stopped: recording stopped');
        }
    }

    onPhoneStreamEnd(cameraId) {
        if (this.app.cameraConnections.get(cameraId) === false) return;
        const camera = this.app.cameraManager.getCamera(cameraId);
        // The old video may still load: that must not show "Connected" again
        document.getElementById(`video-${cameraId}`).onloadedmetadata = null;
        this.app.cameraReady.set(cameraId, false);
        console.warn(`Camera "${camera.name}": phone disconnected${this.app.recordingStartTimes.has(cameraId) ? ' while recording' : ''}`);
        this.showPhoneWaiting(camera, 'Phone disconnected. Waiting...');
        this.app.updateSceneButtonVisibility();
    }

    toggleMute(cameraId) {
        const video = document.getElementById(`video-${cameraId}`);
        video.muted = !video.muted;
        this.updateMuteButton(cameraId);
    }

    updateMuteButton(cameraId) {
        const video = document.getElementById(`video-${cameraId}`);
        const button = document.getElementById(`mute-btn-${cameraId}`);
        button.querySelector('.material-icons').textContent = video.muted ? 'volume_off' : 'volume_up';
        button.title = video.muted ? 'Unmute' : 'Mute';
    }

    updateEmptyState() {
        const hasCameras = this.app.cameraManager.getAllCameras().length > 0;

        if (hasCameras) {
            this.app.emptyState.classList.add('hidden');
            this.app.cameraGrid.classList.remove('hidden');
            this.app.addCameraCard.classList.remove('hidden');
        } else {
            this.app.emptyState.classList.remove('hidden');
            this.app.cameraGrid.classList.add('hidden');
            this.app.addCameraCard.classList.add('hidden');
        }
        this.matchAddCardSize();
    }

    /**
     * The Add Camera box is as big as a camera card. Cards are as tall as
     * their picture, so measure the first one, and again when it changes.
     */
    matchAddCardSize() {
        const card = this.app.cameraGrid.querySelector('.camera-card');
        if (!this.cardObserver) {
            this.cardObserver = new ResizeObserver(() => this.matchAddCardSize());
        }
        // Observe a card only once: each new start reports its size again, so
        // doing it in the callback went on forever (an error in each frame)
        if (card !== this.observedCard) {
            this.cardObserver.disconnect();
            if (card) this.cardObserver.observe(card, { box: 'border-box' }); // the full size, with padding
            this.observedCard = card;
        }
        if (!card) return;
        this.app.addCameraCard.style.height = `${card.offsetHeight}px`;
        this.app.addCameraCard.style.width = `${card.offsetWidth}px`;
    }
}
