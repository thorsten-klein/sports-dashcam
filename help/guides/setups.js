const { setup1, setup1b, setup2 } = require('../pictures');

/** The last step of a setup: the phone becomes a camera in the app. */
async function addPhone(g) {
    await g.step({ en: 'In the app: click {button} and scan the code with the phone.', de: 'In der App: Klicke auf {button} und scanne den Code mit dem Handy.' }, '#addFirstCamera', { act: null, link: 'phone-camera' });
}

module.exports = [
    {
        id: 'which-setup',
        question: { en: 'Which devices do I need at the field?', de: 'Welche Geräte brauche ich am Spielfeld?' },
        answer: {
            en: 'A tablet or PC records. A phone is the camera. Both must be in the same Wi-Fi, and this Wi-Fi needs internet. There are three common setups.',
            de: 'Ein Tablet oder PC nimmt auf. Ein Handy ist die Kamera. Beide müssen im selben WLAN sein, und dieses WLAN braucht Internet. Es gibt drei übliche Aufbauten.',
        },
        tip: {
            en: 'The app needs the internet only to connect. The video goes straight through your Wi-Fi and costs almost no mobile data.',
            de: 'Die App braucht das Internet nur zum Verbinden. Das Video geht direkt durch dein WLAN und kostet kaum mobile Daten.',
        },
        more: ['setup-hotspot', 'setup-phone-hotspot', 'setup-router', 'phone-camera'],
        async run(g) {
            await g.picture({
                en: 'With 2 devices, tablet as hotspot: the tablet has a SIM card and makes a hotspot. The phone joins it.',
                de: 'Mit 2 Geräten, Tablet als Hotspot: Das Tablet hat eine SIM-Karte und macht einen Hotspot. Das Handy verbindet sich damit.',
            }, () => setup1(g.lang), { link: 'setup-hotspot' });
            await g.picture({
                en: 'With 2 devices, phone camera as hotspot: the phone that films has a SIM card and makes a hotspot. The tablet joins it.',
                de: 'Mit 2 Geräten, Handy-Kamera als Hotspot: Das Handy, das filmt, hat eine SIM-Karte und macht einen Hotspot. Das Tablet verbindet sich damit.',
            }, () => setup1b(g.lang), { link: 'setup-phone-hotspot' });
            await g.picture({
                en: 'With 3 devices, with router: a router makes the Wi-Fi. A second phone with its hotspot can be the router.',
                de: 'Mit 3 Geräten, mit Router: Ein Router macht das WLAN. Auch ein zweites Handy mit Hotspot kann der Router sein.',
            }, () => setup2(g.lang), { link: 'setup-router' });
        },
    },
    {
        id: 'setup-hotspot',
        question: { en: 'Setup with 2 devices (tablet as hotspot)', de: 'Aufbau mit 2 Geräten (Tablet als Hotspot)' },
        answer: {
            en: 'With 2 devices. The tablet shares its mobile data as a hotspot, and the phone joins it. This only works when the tablet or PC has a SIM card (a mobile modem).',
            de: 'Mit 2 Geräten. Das Tablet teilt seine mobilen Daten als Hotspot, und das Handy verbindet sich damit. Das geht nur, wenn das Tablet oder der PC eine SIM-Karte hat (ein Mobilfunk-Modem).',
        },
        tip: { en: 'No SIM card in the tablet? Then let the phone camera be the hotspot, or take a router.', de: 'Keine SIM-Karte im Tablet? Dann lass die Handy-Kamera den Hotspot machen, oder nimm einen Router.' },
        more: ['setup-phone-hotspot', 'setup-router', 'phone-camera', 'which-setup'],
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
        id: 'setup-phone-hotspot',
        question: { en: 'Setup with 2 devices (phone camera as hotspot)', de: 'Aufbau mit 2 Geräten (Handy-Kamera als Hotspot)' },
        answer: {
            en: 'With 2 devices. The phone that films also shares its mobile data as a hotspot, and the tablet or PC joins it. Good when the tablet has no SIM card.',
            de: 'Mit 2 Geräten. Das Handy, das filmt, teilt auch seine mobilen Daten als Hotspot, und das Tablet oder der PC verbindet sich damit. Gut, wenn das Tablet keine SIM-Karte hat.',
        },
        tip: {
            en: 'The phone films and makes the Wi-Fi at the same time. That needs much battery: keep it plugged in.',
            de: 'Das Handy filmt und macht gleichzeitig das WLAN. Das braucht viel Akku: Lass es am Ladekabel.',
        },
        more: ['setup-hotspot', 'setup-router', 'phone-camera', 'which-setup'],
        async run(g) {
            await g.picture({ en: 'The phone that films needs a SIM card with mobile data.', de: 'Das Handy, das filmt, braucht eine SIM-Karte mit mobilen Daten.' },
                n => setup1b(g.lang, ['camera', 'mobile'], n));
            await g.picture({
                en: 'On the phone: turn on the mobile hotspot. You find it in the settings, e.g. under "Connections" or in the quick settings.',
                de: 'Auf dem Handy: Schalte den mobilen Hotspot ein. Du findest ihn in den Einstellungen, z. B. unter „Verbindungen“ oder in den Schnelleinstellungen.',
            }, n => setup1b(g.lang, ['hotspot'], n));
            await g.picture({ en: 'On the tablet or PC: join the Wi-Fi of the phone, like any other Wi-Fi.', de: 'Auf dem Tablet oder PC: Verbinde dich mit dem WLAN des Handys, wie mit jedem anderen WLAN.' },
                n => setup1b(g.lang, ['tablet', 'wifi'], n));
            await g.picture({ en: 'Now the video goes over the Wi-Fi of the phone straight to the tablet.', de: 'Jetzt geht das Video über das WLAN des Handys direkt zum Tablet.' },
                n => setup1b(g.lang, ['video'], n));
            await addPhone(g);
        },
    },
    {
        id: 'setup-router',
        question: { en: 'Setup with 3 devices (with router)', de: 'Aufbau mit 3 Geräten (mit Router)' },
        answer: {
            en: 'With 3 devices. The router makes the Wi-Fi. The tablet or PC and the phone join it. The router can also be a second phone: turn on its hotspot.',
            de: 'Mit 3 Geräten. Der Router macht das WLAN. Das Tablet oder der PC und das Handy verbinden sich damit. Der Router kann auch ein zweites Handy sein: Schalte seinen Hotspot ein.',
        },
        tip: {
            en: 'The router needs internet: e.g. the Wi-Fi at the club, or the mobile data of the second phone.',
            de: 'Der Router braucht Internet: z. B. das WLAN am Verein, oder die mobilen Daten des zweiten Handys.',
        },
        more: ['setup-hotspot', 'setup-phone-hotspot', 'phone-camera', 'which-setup'],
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
