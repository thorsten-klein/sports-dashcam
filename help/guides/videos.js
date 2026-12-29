const sample = require('../sample');

const { menuItem } = sample;

module.exports = [
    {
        id: 'watch-video',
        question: { en: 'How can I watch a game or a scene?', de: 'Wie kann ich ein Spiel oder eine Szene ansehen?' },
        answer: { en: 'Click its picture. The video opens in fullscreen.', de: 'Klicke auf das Bild. Das Video öffnet sich im Vollbild.' },
        tip: { en: 'The space key plays and pauses everywhere.', de: 'Die Leertaste startet und pausiert überall.' },
        more: ['live-gestures', 'download-video', 'draw', 'mark-events'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: 'Open {button} for whole games. Clips are in {#scenesTab}.', de: 'Öffne {button} für ganze Spiele. Clips sind unter {#scenesTab}.' }, '#fullVideosTab');
            await g.step({ en: 'Click the picture.', de: 'Klicke auf das Bild.' }, '#fullVideosList .scene-thumbnail');
            await g.page.locator('#videoPlayerFullscreen .fsc-play').waitFor();
            await g.step({ en: 'Click to pause or go on. The buttons beside it jump back and forward.', de: 'Klicke, um zu pausieren oder weiterzuspielen. Die Knöpfe daneben springen vor und zurück.' }, '#videoPlayerFullscreen .fsc-play');
            await g.step({ en: 'Click here to close the video.', de: 'Klicke hier, um das Video zu schließen.' }, '#closeVideoPlayer');
        },
    },
    {
        id: 'import-video',
        question: { en: 'How can I open a video from another camera?', de: 'Wie kann ich ein Video von einer anderen Kamera öffnen?' },
        answer: { en: 'Import the file. Then you can draw on it and analyze it like your own recordings.', de: 'Importiere die Datei. Dann kannst du darauf zeichnen und sie analysieren wie deine eigenen Aufnahmen.' },
        more: ['draw', 'mark-events', 'link-devices'],
        async run(g) {
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#fullVideosTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#importFullVideosBtn');
            await g.step({ en: '{button}: the app keeps its own copy. This is the safe way.', de: '{button}: Die App behält eine eigene Kopie. Das ist der sichere Weg.' }, menuItem('content_copy'), { act: null });
            await g.step({ en: '{button}: needs no extra space. But the file must stay where it is.', de: '{button}: Braucht keinen extra Platz. Aber die Datei muss bleiben, wo sie ist.' }, menuItem('link'), { act: null });
        },
    },
    {
        id: 'download-video',
        question: { en: 'How can I download a video?', de: 'Wie kann ich ein Video herunterladen?' },
        answer: { en: 'Each game and each scene can be saved as a file.', de: 'Jedes Spiel und jede Szene kann als Datei gespeichert werden.' },
        more: ['export-drawing', 'backup'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: 'Open {button}, or {#scenesTab}.', de: 'Öffne {button} oder {#scenesTab}.' }, '#fullVideosTab');
            await g.step({ en: 'Click the gear of the video.', de: 'Klicke auf das Zahnrad des Videos.' }, '#fullVideosList .scene-settings');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#downloadVideo', { act: null });
        },
    },
    {
        id: 'delete-video',
        question: { en: 'How can I delete a video?', de: 'Wie kann ich ein Video löschen?' },
        answer: { en: 'You can delete each video on its own. This cannot be undone.', de: 'Du kannst jedes Video einzeln löschen. Das kann nicht rückgängig gemacht werden.' },
        more: ['free-space'],
        async run(g) {
            await sample.game(g);
            await g.step({ en: 'Open {button}, or {#scenesTab}.', de: 'Öffne {button} oder {#scenesTab}.' }, '#fullVideosTab');
            await g.step({ en: 'Click the bin of the video.', de: 'Klicke auf den Papierkorb des Videos.' }, '#fullVideosList .scene-delete');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#modalOk', { act: null });
        },
    },
];
