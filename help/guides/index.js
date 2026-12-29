// The topics of the help, in this order. Each one is a file with its guides.
module.exports = [
    { id: 'start', icon: 'rocket_launch', title: { en: 'First steps', de: 'Erste Schritte' }, guides: require('./start') },
    { id: 'setups', icon: 'hub', title: { en: 'Setups at the field', de: 'Aufbau am Spielfeld' }, guides: require('./setups') },
    { id: 'cameras', icon: 'videocam', title: { en: 'Cameras', de: 'Kameras' }, guides: require('./cameras') },
    { id: 'recording', icon: 'fiber_manual_record', title: { en: 'Recording and scenes', de: 'Aufnahme und Szenen' }, guides: require('./recording') },
    { id: 'live', icon: 'live_tv', title: { en: 'Live picture and rewind', de: 'Live-Bild und Zurückspulen' }, guides: require('./live') },
    { id: 'videos', icon: 'video_library', title: { en: 'Watching and sharing', de: 'Ansehen und Teilen' }, guides: require('./videos') },
    { id: 'quickdraw', icon: 'draw', title: { en: 'Drawing on a video', de: 'Auf ein Video zeichnen' }, guides: require('./quickdraw') },
    { id: 'studio', icon: 'analytics', title: { en: 'Analyzing a game', de: 'Ein Spiel analysieren' }, guides: require('./studio') },
    { id: 'data', icon: 'devices', title: { en: 'Devices, data and settings', de: 'Geräte, Daten und Einstellungen' }, guides: require('./data') },
];
