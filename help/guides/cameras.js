const sample = require('../sample');

module.exports = [
    {
        id: 'add-camera',
        question: { en: 'How can I add a new camera?', de: 'Wie kann ich eine neue Kamera hinzufügen?' },
        answer: { en: 'You can add as many cameras as you like. This example uses a camera of your computer or tablet.', de: 'Du kannst so viele Kameras hinzufügen, wie du willst. Dieses Beispiel nimmt eine Kamera deines Computers oder Tablets.' },
        more: ['phone-camera', 'ip-camera', 'camera-settings'],
        async run(g) {
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#camerasTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#addFirstCamera');
            await g.step({
                en: 'Pick the kind of camera. {#sourcePhoneBtn}: a phone. {#sourceUrlBtn}: an IP camera. {#sourceDeviceBtn}: a camera of this device. {#sourceDemoBtn}: a test picture.',
                de: 'Wähle die Art der Kamera. {#sourcePhoneBtn}: ein Handy. {#sourceUrlBtn}: eine IP-Kamera. {#sourceDeviceBtn}: eine Kamera dieses Geräts. {#sourceDemoBtn}: ein Testbild.',
            }, '#addCameraDialog .source-toggle', { act: () => g.page.click('#sourceDeviceBtn') });
            await g.step({ en: 'Give the camera a name.', de: 'Gib der Kamera einen Namen.' }, '#cameraName', { act: el => el.fill(g.lang === 'de' ? 'Tribüne' : 'Main stand') });
            await g.step({ en: 'Click {button}. The browser may ask if it can use the camera. Allow it.', de: 'Klicke auf {button}. Der Browser fragt vielleicht, ob er die Kamera nutzen darf. Erlaube es.' }, '#confirmAddCamera');
            await g.page.locator('#startRecordingBtn:not([disabled])').waitFor();
            await g.step({ en: 'Done. One more camera? Click {button}.', de: 'Fertig. Noch eine Kamera? Klicke auf {button}.' }, '#addCameraCard', { act: null });
        },
    },
    {
        id: 'phone-camera',
        question: { en: 'How can I connect my phone as a camera?', de: 'Wie kann ich mein Handy als Kamera verbinden?' },
        answer: { en: 'Scan a QR code with the phone. You need no app on the phone. Both devices must be in the same Wi-Fi.', de: 'Scanne einen QR-Code mit dem Handy. Du brauchst keine App auf dem Handy. Beide Geräte müssen im selben WLAN sein.' },
        tip: { en: 'Keep the phone plugged in, and the page open. A long game needs much battery.', de: 'Lass das Handy am Ladekabel und die Seite offen. Ein langes Spiel braucht viel Akku.' },
        more: ['which-setup', 'record-game', 'live-view', 'many-tablets', 'camera-settings'],
        async run(g) {
            const name = g.lang === 'de' ? 'Tribüne' : 'Main stand';
            await g.step({ en: 'On your computer or tablet: open {button}.', de: 'Auf deinem Computer oder Tablet: Öffne {button}.' }, '#camerasTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#addFirstCamera');
            await g.page.locator('#phoneQr svg').waitFor();
            await g.step({ en: '{button} is already picked.', de: '{button} ist schon gewählt.' }, '#sourcePhoneBtn', { act: null });
            await g.step({ en: 'Give the camera a name.', de: 'Gib der Kamera einen Namen.' }, '#cameraName', { act: el => el.fill(name) });
            await g.step({ en: 'Scan this code with the camera of your phone. Open the link.', de: 'Scanne diesen Code mit der Kamera deines Handys. Öffne den Link.' }, '#phoneQr', { act: null });
            await g.openPhone();
            // The phone films the demo game, not the test picture of the browser
            await g.page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => new DemoCamera().stream; });
            await g.step({ en: 'On the phone: tap {button}. Allow the camera and the microphone.', de: 'Auf dem Handy: Tippe auf {button}. Erlaube Kamera und Mikrofon.' }, '#phoneSenderStart');
            await g.page.locator('#phoneSenderStop').waitFor();
            await g.page.waitForFunction(() => window.__calls?.length);
            await g.page.evaluate(() => window.__calls.at(-1).emit('iceStateChanged', 'connected'));
            await g.step({ en: 'The phone shows what it films. Put it on a tripod, on its side. The whole field should be in the picture.', de: 'Das Handy zeigt, was es filmt. Stelle es quer auf ein Stativ. Das ganze Spielfeld sollte im Bild sein.' }, '#phoneSenderPreview', { act: null });
            // The computer again: the dialog as it was, now with the picture
            await g.openApp();
            await g.page.click('#addFirstCamera');
            await g.page.fill('#cameraName', name);
            await sample.phoneCalls(g);
            await g.step({ en: 'On your computer or tablet: the picture of the phone shows.', de: 'Auf deinem Computer oder Tablet: Du siehst das Bild des Handys.' }, '#phonePreview', { act: null });
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#confirmAddCamera');
            await g.page.locator('#startRecordingBtn:not([disabled])').waitFor();
            await g.page.waitForTimeout(1000);
            await g.step({ en: 'Done. The phone is ready to record.', de: 'Fertig. Das Handy ist bereit für die Aufnahme.' }, '.camera-card[id^="camera-"]', { act: null, link: 'record-game' });
        },
    },
    {
        id: 'many-tablets',
        question: { en: 'Can several tablets use the same phone camera?', de: 'Können mehrere Tablets dieselbe Handy-Kamera nutzen?' },
        answer: { en: 'Yes. Link the first tablet as usual. For each other tablet, the phone shows a QR code.', de: 'Ja. Verbinde das erste Tablet wie immer. Für jedes weitere Tablet zeigt das Handy einen QR-Code.' },
        tip: { en: 'Each tablet costs the phone more battery and Wi-Fi. The first tablet sets the size of the picture.', de: 'Jedes Tablet kostet das Handy mehr Akku und WLAN. Das erste Tablet bestimmt die Größe des Bildes.' },
        more: ['phone-camera'],
        async run(g) {
            await g.openPhone();
            await g.step({ en: 'On the phone: tap {button}.', de: 'Auf dem Handy: Tippe auf {button}.' }, '#phoneShareBtn');
            await g.page.locator('#phoneShareQr svg').waitFor();
            await g.step({ en: 'The phone shows its code. Keep it open.', de: 'Das Handy zeigt seinen Code. Lass ihn offen.' }, '#phoneShareQr', { act: null });
            await g.openApp();
            await g.step({ en: 'On the other tablet: click {button}.', de: 'Auf dem anderen Tablet: Klicke auf {button}.' }, '#addFirstCamera');
            await g.step({ en: 'Click {button}. Hold the tablet in front of the code.', de: 'Klicke auf {button}. Halte das Tablet vor den Code.' }, '#scanPhoneCamera', { act: null });
            await g.step({ en: 'The picture of the phone shows? Click {button}.', de: 'Du siehst das Bild des Handys? Klicke auf {button}.' }, '#confirmAddCamera', { act: null });
        },
    },
    {
        id: 'ip-camera',
        question: { en: 'How can I connect an IP camera?', de: 'Wie kann ich eine IP-Kamera verbinden?' },
        answer: { en: 'You need the address (URL) of its video stream. Look in the manual of the camera.', de: 'Du brauchst die Adresse (URL) des Videostreams. Schau in die Anleitung der Kamera.' },
        more: ['add-camera'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#addFirstCamera');
            await g.step({ en: 'Pick {button}.', de: 'Wähle {button}.' }, '#sourceUrlBtn');
            await g.step({ en: 'Type the address of the stream.', de: 'Gib die Adresse des Streams ein.' }, '#cameraUrl', { act: el => el.fill('http://192.168.1.100:8080/video') });
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#confirmAddCamera', { act: null });
        },
    },
    {
        id: 'camera-settings',
        question: { en: 'How can I rename or rotate a camera?', de: 'Wie kann ich eine Kamera umbenennen oder drehen?' },
        answer: { en: 'Each camera has its own settings.', de: 'Jede Kamera hat ihre eigenen Einstellungen.' },
        more: ['add-camera'],
        async run(g) {
            await sample.camera(g);
            await g.step({ en: 'Click the gear of the camera.', de: 'Klicke auf das Zahnrad der Kamera.' }, '.camera-card[id^="camera-"] button:has(.material-icons:text-is("settings"))');
            await g.step({ en: 'Type a new name.', de: 'Gib einen neuen Namen ein.' }, '#editCameraName', { act: null });
            await g.step({ en: 'Turn a picture that is on its side, or mirror it.', de: 'Drehe ein Bild, das auf der Seite liegt, oder spiegle es.' }, '.rotation-controls:has(#rotateLeft)', { act: null });
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#saveCameraSettings');
        },
    },
];
