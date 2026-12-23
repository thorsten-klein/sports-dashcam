/**
 * QrScanner - read a QR code with the camera of this device, e.g. the
 * phone's code for pairing without internet (js/phone-offline.js).
 * Uses the browser's BarcodeDetector where there is one, else jsQR.
 */
class QrScanner {
    static JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    static EVERY_MS = 200; // look for a code this often

    constructor() {
        this.dialog = document.getElementById('qrScanDialog');
        this.video = document.getElementById('qrScanVideo');
        this.status = document.getElementById('qrScanStatus');
        this.done = null; // resolves scan()
        document.getElementById('closeQrScan').addEventListener('click', () => this.finish(null));
        document.getElementById('cancelQrScan').addEventListener('click', () => this.finish(null));
    }

    /**
     * Open the camera and read a code. Its text, or null (closed).
     * facingMode: 'user' (a phone held in front of the screen) or 'environment' (a code on another screen).
     */
    scan({ facingMode = 'user' } = {}) {
        this.facingMode = facingMode;
        this.finish(null);
        const result = new Promise(resolve => { this.done = resolve; });
        this.dialog.classList.add('active');
        this.status.textContent = 'Hold the code in front of the camera.';
        this._start();
        return result;
    }

    async _start() {
        const done = this.done;
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: this.facingMode }, audio: false });
        } catch (error) {
            this.status.textContent = `No camera access: ${error.message}`;
            return;
        }
        if (this.done !== done) {
            stream.getTracks().forEach(t => t.stop());
            return;
        }
        this.stream = stream;
        this.video.srcObject = stream;
        this.video.play().catch(() => {});
        let read;
        try {
            read = await this._reader();
        } catch (error) {
            this.status.textContent = 'Could not load the QR code reader. Check the internet connection.';
            return;
        }
        const look = async () => {
            if (this.done !== done) return;
            const text = this.video.videoWidth ? await read(this.video).catch(() => null) : null;
            if (text) this.finish(text);
            else this.timer = setTimeout(look, QrScanner.EVERY_MS);
        };
        look();
    }

    /** A function: video → the text of a code in it, or null. */
    async _reader() {
        if ('BarcodeDetector' in window) {
            const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
            return async (video) => {
                const codes = await detector.detect(video);
                return codes.length ? codes[0].rawValue : null;
            };
        }
        await PhoneCamera.loadScript(QrScanner.JSQR_URL, 'jsQR');
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        return async (video) => {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            context.drawImage(video, 0, 0);
            const code = window.jsQR(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
            return code ? code.data : null;
        };
    }

    /** Close the camera and the dialog; scan() gives `text`. */
    finish(text) {
        clearTimeout(this.timer);
        if (this.stream) this.stream.getTracks().forEach(t => t.stop());
        this.stream = null;
        this.video.srcObject = null;
        this.dialog.classList.remove('active');
        const done = this.done;
        this.done = null;
        if (done) done(text);
    }
}
