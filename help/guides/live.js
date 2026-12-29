const sample = require('../sample');

module.exports = [
    {
        id: 'live-view',
        question: { en: 'Can I watch live and rewind while it records?', de: 'Kann ich live zusehen und zurückspulen, während aufgenommen wird?' },
        answer: { en: 'Yes. Open the camera in fullscreen. You can pause and go back at any time. The recording always goes on.', de: 'Ja. Öffne die Kamera im Vollbild. Du kannst jederzeit pausieren und zurückgehen. Die Aufnahme läuft immer weiter.' },
        tip: {
            en: 'You can go back 15 minutes. You need more? Open {#settingsBtn}, then {#generalSettingsTab}, and change {#timeshiftMinutes}.',
            de: 'Du kannst 15 Minuten zurückgehen. Du brauchst mehr? Öffne {#settingsBtn}, dann {#generalSettingsTab}, und ändere {#timeshiftMinutes}.',
        },
        more: ['live-gestures', 'live-scenes', 'phone-camera'],
        async run(g) {
            await sample.camera(g);
            await g.step({ en: 'Click {button}. You can only go back while it records.', de: 'Klicke auf {button}. Zurückgehen geht nur, während aufgenommen wird.' }, '#startRecordingBtn');
            await g.page.waitForTimeout(1000);
            await g.step({ en: 'Click {button} on the picture. Or double tap the picture.', de: 'Klicke auf dem Bild auf {button}. Oder tippe doppelt auf das Bild.' }, '.video-fullscreen-btn');
            await g.page.waitForTimeout(8000); // something to go back to
            await g.step({ en: 'The dot at {button} is red: you see the camera live.', de: 'Der Punkt bei {button} ist rot: Du siehst die Kamera live.' }, '.timeshift-live', { act: null });
            await g.step({ en: 'You missed something? Click {button} to go back. The other buttons jump less or more.', de: 'Du hast etwas verpasst? Klicke auf {button}, um zurückzugehen. Die anderen Knöpfe springen weniger oder mehr.' }, '.timeshift-bar [data-jump="-5"]');
            await sample.rewound(g);
            await g.step({ en: 'Click {button} to stop the picture. The buttons beside it go one frame back or forward.', de: 'Klicke auf {button}, um das Bild anzuhalten. Die Knöpfe daneben gehen ein Bild zurück oder vor.' }, '.timeshift-play');
            await g.step({ en: 'Or drag the bar to any moment.', de: 'Oder ziehe die Leiste zu einem beliebigen Moment.' }, '.timeshift-progress', { act: null });
            await g.step({ en: 'Here you see your place in the recording. Below it: how far you are behind live.', de: 'Hier siehst du deine Stelle in der Aufnahme. Darunter: wie weit du hinter live bist.' }, '.timeshift-time', { act: null });
            await g.step({ en: 'Click {button} to go back to the live picture.', de: 'Klicke auf {button}, um zum Live-Bild zurückzukehren.' }, '.timeshift-live');
            await g.step({ en: 'Click {button} to leave. The recording still goes on.', de: 'Klicke auf {button}, um zurück zur App zu kommen. Die Aufnahme läuft trotzdem weiter.' }, '.video-fullscreen-btn');
        },
    },
    {
        id: 'live-gestures',
        question: { en: 'Which touch gestures are there in the live picture?', de: 'Welche Touch-Gesten gibt es im Live-Bild?' },
        answer: { en: 'Tap to pause. Double tap to jump. They work in the fullscreen of a camera, while it records. A mouse click works like a tap.', de: 'Tippe, um zu pausieren. Tippe doppelt, um zu springen. Das geht im Vollbild einer Kamera, während sie aufnimmt. Ein Mausklick geht wie ein Tipp.' },
        tip: {
            en: 'A saved video is a bit different. There you tap near its left or right edge: two taps jump 1 s, three taps 5 s, four taps 15 s. You can also swipe to move through the video.',
            de: 'Bei einem gespeicherten Video ist es etwas anders. Dort tippst du nahe am linken oder rechten Rand: zweimal springt 1 s, dreimal 5 s, viermal 15 s. Du kannst auch wischen, um dich durch das Video zu bewegen.',
        },
        more: ['live-view', 'live-scenes', 'watch-video'],
        async run(g) {
            await sample.live(g);
            await g.page.waitForTimeout(8000); // something to go back to
            await g.step({ en: 'Tap the picture: it stops. Tap again: it plays on. Are the buttons hidden? Then the first tap only shows them.', de: 'Tippe auf das Bild: Es hält an. Tippe noch einmal: Es läuft weiter. Sind die Knöpfe ausgeblendet? Dann zeigt der erste Tipp sie nur an.' }, await sample.zone(g, 0, 1), { act: () => sample.tap(g, 0.5, 1) });
            await sample.rewound(g);
            await g.step({ en: 'Double tap the left half: 5 s back. Three taps: 15 s back.', de: 'Tippe doppelt auf die linke Hälfte: 5 s zurück. Dreimal tippen: 15 s zurück.' }, await sample.zone(g, 0, 0.5), { act: () => sample.tap(g, 0.25, 2) });
            await g.page.waitForTimeout(1500); // the jump, and its text goes
            await g.step({ en: 'Double tap the right half: 5 s forward. Three taps: 15 s forward.', de: 'Tippe doppelt auf die rechte Hälfte: 5 s vor. Dreimal tippen: 15 s vor.' }, await sample.zone(g, 0.5, 1), { act: () => sample.removeZone(g) });
            await g.step({ en: 'Drag the bar to go to any moment.', de: 'Ziehe die Leiste, um zu einem beliebigen Moment zu gehen.' }, '.timeshift-progress', { act: null });
            await g.step({ en: 'Tap {button} to go back to the live picture.', de: 'Tippe auf {button}, um zum Live-Bild zurückzukehren.' }, '.timeshift-live');
            await g.step({ en: 'The buttons hide after 3 seconds. Tap {button} and they stay.', de: 'Die Knöpfe verschwinden nach 3 Sekunden. Tippe auf {button}, dann bleiben sie.' }, '.timeshift-pin', { act: null });
        },
    },
    {
        id: 'live-scenes',
        question: { en: 'How can I mark scenes and events in the live picture?', de: 'Wie kann ich Szenen und Ereignisse im Live-Bild markieren?' },
        answer: {
            en: 'Use the buttons in the fullscreen of a camera, while it records. A scene is a short clip in {#scenesTab}. An event, e.g. a foul, is a mark in the game. You find it later in the {#studioTab}.',
            de: 'Nutze die Knöpfe im Vollbild einer Kamera, während sie aufnimmt. Eine Szene ist ein kurzer Clip unter {#scenesTab}. Ein Ereignis, z. B. ein Foul, ist eine Marke im Spiel. Du findest es später im {#studioTab}.',
        },
        tip: { en: 'Did you go back first? Then the mark goes to the moment you see, not to the live moment.', de: 'Bist du vorher zurückgegangen? Dann kommt die Marke an den Moment, den du siehst, nicht an den Live-Moment.' },
        more: ['live-view', 'live-gestures', 'save-scene', 'mark-events'],
        async run(g) {
            await sample.live(g);
            await g.page.waitForTimeout(3000);
            await g.step({ en: 'Something happened? Tap a letter, e.g. {button}. The app saves the scene.', de: 'Ist etwas passiert? Tippe auf einen Buchstaben, z. B. {button}. Die App speichert die Szene.' }, '.timeshift-scene');
            await sample.noToast(g);
            await g.step({ en: 'Hold a letter, e.g. {button}, to add details.', de: 'Halte einen Buchstaben gedrückt, z. B. {button}, um Details anzugeben.' }, '.timeshift-scene:nth-child(2)', { act: el => el.click({ button: 'right' }) });
            await g.page.click('#sceneDetailsBody [data-type="highlight"]');
            await g.step({ en: 'Pick the event, the team and the players. All is optional. Click {button}.', de: 'Wähle Ereignis, Team und Spieler. Alles ist freiwillig. Klicke auf {button}.' }, '#sceneDetailsOk');
            await sample.noToast(g);
            await g.step({ en: 'You want to mark an event? Tap the red button {button}.', de: 'Du willst ein Ereignis markieren? Tippe auf den roten Knopf {button}.' }, '.timeshift-event');
            await g.step({ en: 'Tap what happened, e.g. {button}.', de: 'Tippe an, was passiert ist, z. B. {button}.' }, '.timeshift .player-event-sheet [data-type="goal"]');
            await g.step({ en: 'Pick who was involved, if you like. Click {button}.', de: 'Wähle, wer beteiligt war, wenn du willst. Klicke auf {button}.' }, '#analysisPickerOk');
            await sample.noToast(g);
            await g.step({ en: 'Each scene and event is a mark on the bar. Tap it: the video goes there. Hold it: you can change it.', de: 'Jede Szene und jedes Ereignis ist eine Marke auf der Leiste. Tippe darauf: Das Video springt dorthin. Halte sie gedrückt: Du kannst sie ändern.' }, '.timeshift-event-marker', { act: null });
            await g.step({ en: 'Tap {button} to see all of them in a list.', de: 'Tippe auf {button}, um alle in einer Liste zu sehen.' }, '.timeshift-jump');
            await g.step({ en: 'Tap a line. The video goes there.', de: 'Tippe auf eine Zeile. Das Video springt dorthin.' }, '#analysisJump .analysis-jump-list > .analysis-result', { act: null });
        },
    },
];
