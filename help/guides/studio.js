const sample = require('../sample');

const { menuItem } = sample;

/** Some phases and events in the open video. */
async function events(g) {
    const { page } = g;
    const types = await page.locator('#analysisButtons .analysis-type-btn:not(.analysis-end-btn)').evaluateAll(all => all.map(b => b.dataset.type));
    for (const [part, type] of [[0.1, types[0]], [0.3, 'goal'], [0.5, types[1]], [0.7, 'goal']]) {
        await sample.seek(g, part);
        await page.locator(`#analysisButtons [data-type="${type}"]`).click();
        await page.waitForTimeout(300);
        // Some events ask for the team and the players
        if (await page.locator('#analysisPickerDialog.active').count()) await page.click('#analysisPickerOk');
    }
}

module.exports = [
    {
        id: 'mark-events',
        question: { en: 'How can I analyze a game?', de: 'Wie kann ich ein Spiel analysieren?' },
        answer: { en: 'Open it in the {#studioTab}. While you watch, mark the phases and events. Later you find each one with a click.', de: 'Öffne es im {#studioTab}. Markiere beim Ansehen die Phasen und Ereignisse. Später findest du jedes mit einem Klick.' },
        tip: { en: 'Many buttons have a key. It shows on the button. Press ? in the Studio to see all keys.', de: 'Viele Knöpfe haben eine Taste. Sie steht auf dem Knopf. Drücke ? im Studio, um alle Tasten zu sehen.' },
        more: ['find-events', 'teams', 'sport'],
        async run(g) {
            await sample.game(g);
            await g.page.click('#fullVideosTab');
            await g.step({ en: 'Click {button} at the video.', de: 'Klicke beim Video auf {button}.' }, '#fullVideosList .scene-open-in');
            await g.step({ en: 'Pick {button}.', de: 'Wähle {button}.' }, menuItem('analytics'));
            await g.page.locator('#editorMain').waitFor();
            await g.page.waitForTimeout(1000);
            await sample.seek(g, 0.2);
            await g.step({ en: 'A new phase starts? Click it, e.g. {button}.', de: 'Eine neue Phase beginnt? Klicke darauf, z. B. {button}.' }, '#analysisButtons .analysis-type-btn');
            await sample.seek(g, 0.5);
            await g.step({ en: 'Something happens? Click the event, e.g. {button}.', de: 'Etwas passiert? Klicke auf das Ereignis, z. B. {button}.' }, '#analysisButtons [data-type="goal"]');
            await g.step({ en: 'Pick who was involved, if you like. Click {button}.', de: 'Wähle, wer beteiligt war, wenn du willst. Klicke auf {button}.' }, '#analysisPickerOk');
            await g.step({ en: 'The bars below the video show all you marked. Click a mark to go there.', de: 'Die Leisten unter dem Video zeigen alles, was du markiert hast. Klicke auf eine Marke, um dorthin zu springen.' }, '#analysisLanesScroll', { act: null });
        },
    },
    {
        id: 'find-events',
        question: { en: 'How can I find all goals of a game?', de: 'Wie finde ich alle Tore eines Spiels?' },
        answer: { en: 'The list shows all events in the order of time. Filters show only what you need.', de: 'Die Liste zeigt alle Ereignisse der Reihe nach. Filter zeigen nur, was du brauchst.' },
        more: ['mark-events'],
        async run(g) {
            await sample.openGame(g, 'studio');
            await events(g);
            await g.step({ en: 'Open {button} at the right.', de: 'Öffne rechts {button}.' }, '#analysisOpeners [data-panel-tab="list"]');
            await g.step({ en: 'Pick what you want to see.', de: 'Wähle, was du sehen willst.' }, '#analysisListFilters', { act: null });
            await g.step({ en: 'Click a line. The video goes there.', de: 'Klicke auf eine Zeile. Das Video springt dorthin.' }, '#analysisListRows > *', { act: null });
        },
    },
    {
        id: 'teams',
        question: { en: 'How can I add my team and its players?', de: 'Wie kann ich mein Team und seine Spieler anlegen?' },
        answer: { en: 'Save the team once. Then use it in all your videos.', de: 'Speichere das Team einmal. Nutze es dann in allen deinen Videos.' },
        more: ['mark-events'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#teamsSettingsTab');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#teamLibAdd');
            await g.step({ en: 'Type the name of the team and add its players.', de: 'Gib den Namen des Teams ein und füge die Spieler hinzu.' }, '#teamLibList > *', { act: null });
        },
    },
    {
        id: 'sport',
        question: { en: 'Can I use it for my sport?', de: 'Kann ich es für meine Sportart nutzen?' },
        answer: { en: 'Yes. A preset has the phases and events of a sport. You can change it, or make your own.', de: 'Ja. Eine Vorlage hat die Phasen und Ereignisse einer Sportart. Du kannst sie ändern oder eine eigene machen.' },
        more: ['mark-events'],
        async run(g) {
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#settingsBtn');
            await g.step({ en: 'Open {button}.', de: 'Öffne {button}.' }, '#presetsSettingsTab');
            await g.step({ en: 'Pick the preset for new recordings.', de: 'Wähle die Vorlage für neue Aufnahmen.' }, '#presetActive', { act: null });
            await g.step({ en: 'Your sport is not in the list? Click {button}.', de: 'Deine Sportart fehlt? Klicke auf {button}.' }, '#presetAdd', { act: null });
        },
    },
];
