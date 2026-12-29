const sample = require('../sample');

module.exports = [
    {
        id: 'record-game',
        question: { en: 'How can I record a game?', de: 'Wie kann ich ein Spiel aufnehmen?' },
        answer: { en: 'One button starts and stops all cameras.', de: 'Ein Knopf startet und stoppt alle Kameras.' },
        tip: { en: 'A long game is saved in parts. No frame is lost between them.', de: 'Ein langes Spiel wird in Teilen gespeichert. Dazwischen geht kein Bild verloren.' },
        more: ['live-view', 'save-scene', 'watch-video', 'mark-events'],
        async run(g) {
            await sample.camera(g);
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#startRecordingBtn');
            await g.page.waitForTimeout(2500);
            await g.step({ en: 'The camera shows that it records.', de: 'Die Kamera zeigt, dass sie aufnimmt.' }, '.camera-card[id^="camera-"] .camera-header', { act: null });
            await g.step({ en: 'Is the game over? Click {button}.', de: 'Ist das Spiel vorbei? Klicke auf {button}.' }, '#startRecordingBtn');
            await g.page.waitForTimeout(1500);
            await g.step({ en: 'Your game is in {button}.', de: 'Dein Spiel ist unter {button}.' }, '#fullVideosTab');
        },
    },
    {
        id: 'save-scene',
        question: { en: 'How can I save a scene, e.g. a goal?', de: 'Wie kann ich eine Szene speichern, z. B. ein Tor?' },
        answer: { en: 'Press a scene button just after the moment. The app also saves the seconds before it. So you are never too late.', de: 'Drücke einen Szenen-Knopf kurz nach dem Moment. Die App speichert auch die Sekunden davor. So bist du nie zu spät.' },
        tip: { en: 'Hold the button to add details: the event, the team and the players.', de: 'Halte den Knopf gedrückt, um Details anzugeben: Ereignis, Team und Spieler.' },
        more: ['live-scenes', 'scene-settings', 'phone-remote', 'watch-video'],
        async run(g) {
            await sample.camera(g);
            await g.page.click('#startRecordingBtn');
            await g.page.waitForTimeout(3000);
            await g.step({ en: 'The buttons show while you record.', de: 'Die Knöpfe erscheinen, während du aufnimmst.' }, '#sceneButtonsContainer', { act: null });
            await g.step({ en: 'Something happened? Press e.g. {button}.', de: 'Ist etwas passiert? Drücke z. B. {button}.' }, '#sceneButtonA');
            await g.page.waitForTimeout(3500);
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#scenesTab');
            await g.step({ en: 'Here is your clip. Click it to watch it.', de: 'Hier ist dein Clip. Klicke darauf, um ihn anzusehen.' }, '.scene-item', { act: null });
        },
    },
    {
        id: 'scene-settings',
        question: { en: 'How can I change the length and the names of scenes?', de: 'Wie kann ich die Länge und die Namen der Szenen ändern?' },
        answer: { en: 'You set how many seconds a scene has before and after the moment. Each letter can have a name, e.g. "Goal" for A.', de: 'Du stellst ein, wie viele Sekunden eine Szene vor und nach dem Moment hat. Jeder Buchstabe kann einen Namen haben, z. B. "Tor" für A.' },
        more: ['save-scene'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#generalSettingsTab');
            await g.step({ en: 'Pick the scene buttons you need.', de: 'Wähle die Szenen-Knöpfe, die du brauchst.' }, '#sceneToggles', { act: null });
            await g.step({ en: 'Give them names.', de: 'Gib ihnen Namen.' }, '#sceneNames', { act: () => g.page.locator('#sceneNames input').first().fill(g.lang === 'de' ? 'Tor' : 'Goal') });
            await g.step({ en: 'Set the seconds before the moment ...', de: 'Stelle die Sekunden vor dem Moment ein ...' }, '.number-input-controls:has(#preTagDuration)', { act: null });
            await g.step({ en: '... and the seconds after it. All is saved at once.', de: '... und die Sekunden danach. Alles wird sofort gespeichert.' }, '.number-input-controls:has(#postTagDuration)', { act: null });
        },
    },
    {
        id: 'phone-remote',
        question: { en: 'How can I use my phone as a remote control?', de: 'Wie kann ich mein Handy als Fernbedienung nutzen?' },
        answer: { en: 'The phone shows big scene buttons. So a helper can save scenes from the bench.', de: 'Das Handy zeigt große Szenen-Knöpfe. So kann ein Helfer von der Bank aus Szenen speichern.' },
        more: ['save-scene', 'hotkeys'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#remoteSettingsTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#addPhoneRemoteBtn');
            await g.page.locator('#remoteQr svg').waitFor();
            await g.step({ en: 'Scan the code with the phone and open the link.', de: 'Scanne den Code mit dem Handy und öffne den Link.' }, '#remoteQr', { act: null });
        },
    },
    {
        id: 'hotkeys',
        question: { en: 'Can I save scenes with the keyboard?', de: 'Kann ich Szenen mit der Tastatur speichern?' },
        answer: { en: 'Yes. Each scene button can have its own key.', de: 'Ja. Jeder Szenen-Knopf kann eine eigene Taste haben.' },
        more: ['save-scene', 'phone-remote'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#hotkeySettingsTab');
            await g.step({ en: 'Pick the scene.', de: 'Wähle die Szene.' }, '#sceneSelector', { act: null });
            await g.step({ en: 'Click {button}. Then press the key you want.', de: 'Klicke auf {button}. Drücke dann die Taste, die du willst.' }, '#detectHotkey', { act: null });
        },
    },
];
