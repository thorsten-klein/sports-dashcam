const sample = require('../sample');

const { menuItem } = sample;

/** Drag with the mouse over the video. Points from 0 to 1. */
async function drag({ page }, from, to) {
    const box = await page.locator('#editorStage, .editor-stage').first().boundingBox();
    const at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 8 });
    await page.mouse.up();
}

module.exports = [
    {
        id: 'draw',
        question: { en: 'How can I draw on a video?', de: 'Wie kann ich auf ein Video zeichnen?' },
        answer: { en: 'Open the video in {#editorTab}. At a drawing, the video stops for a moment and then plays on.', de: 'Öffne das Video in {#editorTab}. Bei einer Zeichnung hält das Video kurz an und spielt dann weiter.' },
        more: ['export-drawing', 'watch-video'],
        async run(g) {
            await sample.game(g);
            await g.page.click('#fullVideosTab');
            await g.step({ en: 'Click {button} at the video.', de: 'Klicke beim Video auf {button}.' }, '#fullVideosList .scene-open-in');
            await g.step({ en: 'Pick {button}.', de: 'Wähle {button}.' }, menuItem('draw'));
            await g.page.locator('#editorMain').waitFor();
            await g.page.waitForTimeout(1000);
            await g.step({ en: 'Go to the right moment in the video.', de: 'Gehe zum richtigen Moment im Video.' }, '#editorSeek', { act: () => sample.seek(g, 0.4) });
            await g.step({ en: 'Pick a tool, e.g. {button}.', de: 'Wähle ein Werkzeug, z. B. {button}.' }, '#editorTools [data-tool="arrow"]');
            await drag(g, [0.35, 0.7], [0.6, 0.4]);
            await g.step({ en: 'Drag over the video to draw.', de: 'Ziehe über das Video, um zu zeichnen.' }, '#editorStage, .editor-stage', { act: null });
            await g.step({ en: 'Click {button} to see it.', de: 'Klicke auf {button}, um es anzusehen.' }, '#editorPlay', { act: null });
        },
    },
    {
        id: 'export-drawing',
        question: { en: 'How can I share a video with my drawings?', de: 'Wie kann ich ein Video mit meinen Zeichnungen teilen?' },
        answer: { en: 'Export it. The drawings are then part of the video.', de: 'Exportiere es. Die Zeichnungen sind dann Teil des Videos.' },
        more: ['draw', 'download-video'],
        async run(g) {
            await sample.openGame(g, 'editor');
            await sample.seek(g, 0.4);
            await g.page.click('#editorTools [data-tool="circle"]');
            await drag(g, [0.5, 0.5], [0.58, 0.6]);
            await g.step({ en: 'The video with your drawings is open. Click the three dots.', de: 'Das Video mit deinen Zeichnungen ist offen. Klicke auf die drei Punkte.' }, '#analysisRateMore');
            await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, menuItem('movie'));
            await g.step({ en: 'Pick what you need.', de: 'Wähle, was du brauchst.' }, '#exportDialog .dialog-content', { act: null });
        },
    },
];
