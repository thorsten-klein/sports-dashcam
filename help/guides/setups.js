const { setup1, setup2 } = require('../pictures');

/** The last step of a setup: the phone becomes a camera in the app. */
async function addPhone(g) {
    await g.step({ en: 'In the app: click {button} and scan the code with the phone.', de: 'In der App: Klicke auf {button} und scanne den Code mit dem Handy.' }, '#addFirstCamera', { act: null, link: 'phone-camera' });
}

module.exports = [
    {
        id: 'which-setup',
        question: { en: 'Which devices do I need at the field?', de: 'Welche Geräte brauche ich am Spielfeld?' },
        answer: {
            en: 'A tablet or PC records. A phone is the camera. Both must be in the same Wi-Fi, and this Wi-Fi needs internet. There are two common setups.',
            de: 'Ein Tablet oder PC nimmt auf. Ein Handy ist die Kamera. Beide müssen im selben WLAN sein, und dieses WLAN braucht Internet. Es gibt zwei übliche Aufbauten.',
        },
        tip: {
            en: 'The app needs the internet only to connect. The video goes straight through your Wi-Fi and costs almost no mobile data.',
            de: 'Die App braucht das Internet nur zum Verbinden. Das Video geht direkt durch dein WLAN und kostet kaum mobile Daten.',
        },
        more: ['setup-hotspot', 'setup-router', 'phone-camera'],
        async run(g) {
            await g.picture({
                en: 'Setup 1, with 2 devices: the tablet has a SIM card and makes a hotspot. The phone joins it.',
                de: 'Aufbau 1, mit 2 Geräten: Das Tablet hat eine SIM-Karte und macht einen Hotspot. Das Handy verbindet sich damit.',
            }, () => setup1(g.lang), { link: 'setup-hotspot' });
            await g.picture({
                en: 'Setup 2, with 3 devices: a router makes the Wi-Fi. A second phone with its hotspot can be the router.',
                de: 'Aufbau 2, mit 3 Geräten: Ein Router macht das WLAN. Auch ein zweites Handy mit Hotspot kann der Router sein.',
            }, () => setup2(g.lang), { link: 'setup-router' });
        },
    },
    {
        id: 'setup-hotspot',
        question: { en: 'Setup 1: How do I use a tablet with SIM card and a phone camera?', de: 'Aufbau 1: Wie nutze ich ein Tablet mit SIM-Karte und eine Handy-Kamera?' },
        answer: {
            en: 'With 2 devices. The tablet shares its mobile data as a hotspot, and the phone joins it. This only works when the tablet or PC has a SIM card (a mobile modem).',
            de: 'Mit 2 Geräten. Das Tablet teilt seine mobilen Daten als Hotspot, und das Handy verbindet sich damit. Das geht nur, wenn das Tablet oder der PC eine SIM-Karte hat (ein Mobilfunk-Modem).',
        },
        tip: { en: 'No SIM card in the tablet? Then take setup 2.', de: 'Keine SIM-Karte im Tablet? Dann nimm Aufbau 2.' },
        more: ['setup-router', 'phone-camera', 'which-setup'],
        async run(g) {
            await g.picture({ en: 'The tablet or PC needs a SIM card with mobile data.', de: 'Das Tablet oder der PC braucht eine SIM-Karte mit mobilen Daten.' },
                n => setup1(g.lang, ['tablet', 'mobile'], n));
            await g.picture({
                en: 'On the tablet: turn on the mobile hotspot. You find it in the system settings, e.g. under "Network" or "Connections".',
                de: 'Auf dem Tablet: Schalte den mobilen Hotspot ein. Du findest ihn in den Systemeinstellungen, z. B. unter „Netzwerk“ oder „Verbindungen“.',
            }, n => setup1(g.lang, ['hotspot'], n));
            await g.picture({ en: 'On the phone: join the Wi-Fi of the tablet, like any other Wi-Fi.', de: 'Auf dem Handy: Verbinde dich mit dem WLAN des Tablets, wie mit jedem anderen WLAN.' },
                n => setup1(g.lang, ['camera', 'wifi'], n));
            await g.picture({ en: 'Now the video goes over the Wi-Fi straight to the tablet.', de: 'Jetzt geht das Video über das WLAN direkt zum Tablet.' },
                n => setup1(g.lang, ['video'], n));
            await addPhone(g);
        },
    },
    {
        id: 'setup-router',
        question: { en: 'Setup 2: How do I connect a tablet, a phone camera and a router?', de: 'Aufbau 2: Wie verbinde ich Tablet, Handy-Kamera und Router?' },
        answer: {
            en: 'With 3 devices. The router makes the Wi-Fi. The tablet or PC and the phone join it. The router can also be a second phone: turn on its hotspot.',
            de: 'Mit 3 Geräten. Der Router macht das WLAN. Das Tablet oder der PC und das Handy verbinden sich damit. Der Router kann auch ein zweites Handy sein: Schalte seinen Hotspot ein.',
        },
        tip: {
            en: 'The router needs internet: e.g. the Wi-Fi at the club, or the mobile data of the second phone.',
            de: 'Der Router braucht Internet: z. B. das WLAN am Verein, oder die mobilen Daten des zweiten Handys.',
        },
        more: ['setup-hotspot', 'phone-camera', 'which-setup'],
        async run(g) {
            await g.picture({
                en: 'Turn on the router. Or take a second phone and turn on its mobile hotspot.',
                de: 'Schalte den Router ein. Oder nimm ein zweites Handy und schalte seinen mobilen Hotspot ein.',
            }, n => setup2(g.lang, ['router', 'net'], n));
            await g.picture({ en: 'Join this Wi-Fi with the tablet or PC.', de: 'Verbinde das Tablet oder den PC mit diesem WLAN.' },
                n => setup2(g.lang, ['tablet', 'wifiTablet'], n));
            await g.picture({ en: 'Join the same Wi-Fi with the phone that films.', de: 'Verbinde das Handy, das filmt, mit demselben WLAN.' },
                n => setup2(g.lang, ['camera', 'wifiCamera'], n));
            await g.picture({ en: 'Now the video goes through the Wi-Fi to the tablet.', de: 'Jetzt geht das Video durch das WLAN zum Tablet.' },
                n => setup2(g.lang, ['video'], n));
            await addPhone(g);
        },
    },
];
