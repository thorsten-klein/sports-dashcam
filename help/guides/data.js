const sample = require('../sample');

module.exports = [
    {
        id: 'backup',
        question: { en: 'How can I back up my videos or move them to another device?', de: 'Wie kann ich meine Videos sichern oder auf ein anderes Gerät bringen?' },
        answer: { en: 'Export the project. You get one ZIP file with all videos, scenes and settings.', de: 'Exportiere das Projekt. Du bekommst eine ZIP-Datei mit allen Videos, Szenen und Einstellungen.' },
        tip: { en: 'Opening a project replaces all that is in the app now.', de: 'Ein geöffnetes Projekt ersetzt alles, was jetzt in der App ist.' },
        more: ['link-devices', 'where-videos'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#projectSettingsTab');
            await g.step({ en: 'Click {button}. Keep the file in a safe place.', de: 'Klicke auf {button}. Bewahre die Datei gut auf.' }, '#exportProject', { act: null });
            await g.step({ en: 'On the other device, click {button} and pick the file.', de: 'Klicke auf dem anderen Gerät auf {button} und wähle die Datei.' }, '#openProject', { act: null });
        },
    },
    {
        id: 'link-devices',
        question: { en: 'How can I edit a video on my tablet and my PC?', de: 'Wie kann ich ein Video auf dem Tablet und dem PC bearbeiten?' },
        answer: { en: 'Link both devices once. Then copy a video. Your changes show on both.', de: 'Verbinde beide Geräte einmal. Kopiere dann ein Video. Deine Änderungen erscheinen auf beiden.' },
        tip: { en: 'The app must be open on both devices.', de: 'Die App muss auf beiden Geräten offen sein.' },
        more: ['import-video', 'backup'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#devicesSettingsTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#showLinkCode');
            await g.page.locator('#deviceQr svg').waitFor();
            await g.step({ en: 'Scan the code with the other device.', de: 'Scanne den Code mit dem anderen Gerät.' }, '#deviceQr', { act: () => g.page.click('#doneLinkDevice') });
            await g.page.click('#closeSettings');
            await g.step({ en: 'To copy a video, open {button}.', de: 'Um ein Video zu kopieren, öffne {button}.' }, '#fullVideosTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#importFullVideosBtn');
            await g.step({ en: 'Pick {button}. It works when a device is linked.', de: 'Wähle {button}. Das geht, wenn ein Gerät verbunden ist.' }, sample.menuItem('devices'), { act: null });
        },
    },
    {
        id: 'free-space',
        question: { en: 'My device is full. How can I free space?', de: 'Mein Gerät ist voll. Wie schaffe ich Platz?' },
        answer: { en: 'Delete videos you do not need. You can also clear the cache. Your saved videos stay.', de: 'Lösche Videos, die du nicht brauchst. Du kannst auch den Cache leeren. Deine gespeicherten Videos bleiben.' },
        more: ['delete-video', 'where-videos'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#projectSettingsTab');
            await g.step({ en: 'Click {button}. Do not mix it up with {#clearAllData}: that one deletes your videos too.', de: 'Klicke auf {button}. Verwechsle es nicht mit {#clearAllData}: Das löscht auch deine Videos.' }, '#clearRecordingCache', { act: null });
        },
    },
    {
        id: 'background',
        question: { en: 'How can I get a plain background?', de: 'Wie bekomme ich einen schlichten Hintergrund?' },
        answer: { en: 'You can turn off the painted sports hall behind the app.', de: 'Du kannst die gemalte Sporthalle hinter der App ausschalten.' },
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#appSettingsTab');
            await g.step({ en: 'Turn on {button}. The background is plain at once.', de: 'Schalte {button} ein. Der Hintergrund ist sofort schlicht.' }, 'label[for="basicBackground"]');
        },
    },
    {
        id: 'language',
        question: { en: 'How can I change the language?', de: 'Wie kann ich die Sprache ändern?' },
        answer: { en: 'The app speaks English and German.', de: 'Die App spricht Deutsch und Englisch.' },
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'In {button}, you find the language.', de: 'Unter {button} findest du die Sprache.' }, '#appSettingsTab');
            await g.step({ en: 'Pick your language. The app loads again.', de: 'Wähle deine Sprache. Die App lädt neu.' }, '#langChoices', { act: null });
        },
    },
];
