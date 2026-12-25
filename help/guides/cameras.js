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
        question: { en: 'How can I use my phone as a camera?', de: 'Wie kann ich mein Handy als Kamera nutzen?' },
        answer: { en: 'Scan a QR code with the phone. You need no app on the phone.', de: 'Scanne einen QR-Code mit dem Handy. Du brauchst keine App auf dem Handy.' },
        tip: { en: 'Keep the phone plugged in, and its screen on. A long game needs much battery.', de: 'Lass das Handy am Ladekabel und den Bildschirm an. Ein langes Spiel braucht viel Akku.' },
        more: ['add-camera', 'record-game'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#addFirstCamera');
            await g.page.locator('#phoneQr svg').waitFor();
            await g.step({ en: '{button} is already picked.', de: '{button} ist schon gewählt.' }, '#sourcePhoneBtn', { act: null });
            await g.step({ en: 'Scan this code with the camera of your phone. Open the link.', de: 'Scanne diesen Code mit der Kamera deines Handys. Öffne den Link.' }, '#phoneQr', { act: null });
            await g.page.setViewportSize({ width: 390, height: 700 });
            await g.page.goto('https://thorsten-klein.github.io/sports-dashcam/?send=sdc-0123456789abcdef');
            await g.page.waitForFunction(() => window.phoneSenderPage);
            await g.step({ en: 'On the phone: tap {button}. Allow the camera and the microphone. The picture then shows on your computer.', de: 'Auf dem Handy: Tippe auf {button}. Erlaube Kamera und Mikrofon. Das Bild erscheint dann auf deinem Computer.' }, '#phoneSenderStart', { act: null });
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
