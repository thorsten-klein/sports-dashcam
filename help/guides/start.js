const sample = require('../sample');

module.exports = [
    {
        id: 'what-is',
        question: { en: 'What can I do with SportsCam?', de: 'Was kann ich mit SportsCam machen?' },
        answer: {
            en: 'Record your games, save the best scenes, draw on the video and analyze the game. All in the browser, with no account. Here is a short tour of the app.',
            de: 'Nimm deine Spiele auf, speichere die besten Szenen, zeichne auf das Video und analysiere das Spiel. Alles im Browser, ohne Konto. Hier ist ein kurzer Rundgang.',
        },
        more: ['try-demo', 'add-camera', 'where-videos'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: '{button}: connect one or more cameras. Your phone can be a camera too.', de: '{button}: Verbinde eine oder mehrere Kameras. Auch dein Handy kann eine Kamera sein.' }, '#camerasTab', { link: 'add-camera' });
            await g.step({ en: '{button}: one button records all cameras.', de: '{button}: Ein Knopf nimmt alle Kameras auf.' }, '#startRecordingBtn', { act: null, link: 'record-game' });
            await g.page.click('#scenesTab');
            await g.step({ en: '{button}: the short clips of your best moments.', de: '{button}: die kurzen Clips deiner besten Momente.' }, '#scenesTab', { act: null, link: 'save-scene' });
            await g.page.click('#fullVideosTab');
            await g.step({ en: '{button}: the whole games.', de: '{button}: die ganzen Spiele.' }, '#fullVideosTab', { act: null, link: 'watch-video' });
            await g.page.click('#editorTab');
            await g.step({ en: '{button}: draw arrows, circles and text on a video.', de: '{button}: Zeichne Pfeile, Kreise und Text auf ein Video.' }, '#editorTab', { act: null, link: 'draw' });
            await g.page.click('#studioTab');
            await g.step({ en: '{button}: mark phases and events, e.g. goals and fouls. Then find them again with one click.', de: '{button}: Markiere Phasen und Ereignisse, z. B. Tore und Fouls. Finde sie dann mit einem Klick wieder.' }, '#studioTab', { act: null, link: 'mark-events' });
        },
    },
    {
        id: 'try-demo',
        question: { en: 'How can I try the app without a camera?', de: 'Wie kann ich die App ohne Kamera testen?' },
        answer: { en: 'Use the demo camera. It shows a small game with moving players.', de: 'Nimm die Demo-Kamera. Sie zeigt ein kleines Spiel mit Spielern, die sich bewegen.' },
        more: ['record-game', 'add-camera'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#addFirstCamera');
            await g.step({ en: 'Pick {button}.', de: 'Wähle {button}.' }, '#sourceDemoBtn');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#confirmAddCamera');
            await g.page.locator('#startRecordingBtn:not([disabled])').waitFor();
            await g.step({ en: 'The camera is ready. You can record now.', de: 'Die Kamera ist bereit. Du kannst jetzt aufnehmen.' }, '.camera-card[id^="camera-"]', { act: null });
        },
    },
    {
        id: 'where-videos',
        question: { en: 'Where are my videos stored?', de: 'Wo werden meine Videos gespeichert?' },
        answer: {
            en: 'On your device, in this browser. There is no server and no account. If you clear the data of the browser, the videos are gone too. So export important games.',
            de: 'Auf deinem Gerät, in diesem Browser. Es gibt keinen Server und kein Konto. Löschst du die Daten des Browsers, sind auch die Videos weg. Exportiere also wichtige Spiele.',
        },
        more: ['backup', 'free-space'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#projectSettingsTab');
            await g.step({ en: 'Here you see how much space the app uses.', de: 'Hier siehst du, wie viel Platz die App braucht.' }, '#storageTable', { act: null });
        },
    },
];
