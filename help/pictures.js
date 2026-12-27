/**
 * Drawings for the help, where the app has nothing to show: how the devices
 * connect at the field. Each one is an SVG of the size of a picture (1280×720).
 * Guide.picture() puts it on the screen and takes the picture.
 *
 * `focus` names the parts to mark, like a step marks a button: a frame, and
 * on the first one the number of the step. The others fade. Lines get no frame.
 */
const W = 1280;
const H = 720;
const FONT = "Inter, Roboto, 'Segoe UI', Arial, sans-serif";
const INK = '#0f172a';
const DEVICE = '#1e293b';
const WIFI = '#2563eb';
const NET = '#16a34a';
const VIDEO = '#f97316'; // like the frame of a step
const MARK = '#f97316';

const WORDS = {
    en: {
        setup1: '2 devices · tablet as hotspot', setup1b: '2 devices · phone camera as hotspot', cameraSim: 'Phone = camera\nwith SIM card', setup2: '3 devices · with router',
        tabletSim: 'Tablet or PC\nwith SIM card', tablet: 'Tablet or PC', camera: 'Phone = camera',
        hotspot: 'Hotspot', mobile: 'Mobile data', internet: 'Internet', wifi: 'Wi-Fi', video: 'Video',
        router: 'Wi-Fi router', alt: '2nd phone\nwith hotspot', or: 'or',
    },
    de: {
        setup1: '2 Geräte · Tablet als Hotspot', setup1b: '2 Geräte · Handy-Kamera als Hotspot', cameraSim: 'Handy = Kamera\nmit SIM-Karte', setup2: '3 Geräte · mit Router',
        tabletSim: 'Tablet oder PC\nmit SIM-Karte', tablet: 'Tablet oder PC', camera: 'Handy = Kamera',
        hotspot: 'Hotspot', mobile: 'Mobile Daten', internet: 'Internet', wifi: 'WLAN', video: 'Video',
        router: 'WLAN-Router', alt: '2. Handy\nmit Hotspot', or: 'oder',
    },
};

const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Text, centered on x. '\n' makes more lines. */
function text(x, y, words, { size = 26, weight = 600, color = INK, anchor = 'middle' } = {}) {
    const lines = String(words).split('\n');
    const spans = lines.map((line, i) => `<tspan x="${x}" dy="${i ? size * 1.2 : 0}">${esc(line)}</tspan>`).join('');
    return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${spans}</text>`;
}

/** A word on a white pill, e.g. on a line. */
function tag(x, y, words, color) {
    const width = String(words).length * 14 + 28;
    return `<rect x="${x - width / 2}" y="${y - 22}" width="${width}" height="40" rx="20" fill="#ffffff" stroke="${color}" stroke-width="2"/>`
        + text(x, y + 7, words, { size: 22, weight: 700, color });
}

/** A small football field, on the screens. */
function field(x, y, w, h) {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#15803d"/>`
        + `<rect x="${x + 8}" y="${y + 8}" width="${w - 16}" height="${h - 16}" fill="none" stroke="#dcfce7" stroke-width="2"/>`
        + `<line x1="${x + w / 2}" y1="${y + 8}" x2="${x + w / 2}" y2="${y + h - 8}" stroke="#dcfce7" stroke-width="2"/>`
        + `<circle cx="${x + w / 2}" cy="${y + h / 2}" r="${Math.min(w, h) / 6}" fill="none" stroke="#dcfce7" stroke-width="2"/>`;
}

/** A SIM card, its top left corner on (x, y), with the word beside it. */
function simCard(x, y) {
    return `<path d="M${x} ${y} h40 v56 h-52 v-44 z" fill="#facc15" stroke="#a16207" stroke-width="2"/>`
        + `<rect x="${x - 2}" y="${y + 16}" width="30" height="24" rx="4" fill="#fde68a" stroke="#a16207" stroke-width="2"/>`
        + text(x + 54, y + 34, 'SIM', { size: 18, weight: 800, color: '#a16207', anchor: 'start' });
}

function tablet(cx, cy, label, { sim = false } = {}) {
    const w = 260;
    const h = 176;
    const x = cx - w / 2;
    const y = cy - h / 2;
    let svg = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="20" fill="${DEVICE}"/>`
        + field(x + 16, y + 16, w - 32, h - 32)
        + `<circle cx="${x + 34}" cy="${y + 34}" r="7" fill="#ef4444"/>`; // it records
    if (sim) svg += simCard(x + w - 34, y - 22);
    svg += text(cx, y + h + 42, label);
    const lines = label.split('\n').length;
    return { svg, box: [x - 10, y - (sim ? 32 : 10), w + 20 + (sim ? 70 : 0), h + 52 + lines * 31] };
}

/** A phone. `tripod`: it films. `hotspot`: it makes a Wi-Fi. `sim`: a SIM card on its corner. */
function phone(cx, cy, label, { tripod = false, hotspot = false, small = false, sim = false } = {}) {
    const w = small ? 70 : 84;
    const h = small ? 130 : 156;
    const x = cx - w / 2;
    const y = cy - h / 2;
    let svg = '';
    if (tripod) {
        svg += `<g stroke="#475569" stroke-width="6" stroke-linecap="round">`
            + `<line x1="${cx}" y1="${y + h}" x2="${cx}" y2="${y + h + 40}"/>`
            + `<line x1="${cx}" y1="${y + h + 40}" x2="${cx - 44}" y2="${y + h + 92}"/>`
            + `<line x1="${cx}" y1="${y + h + 40}" x2="${cx + 44}" y2="${y + h + 92}"/>`
            + `<line x1="${cx}" y1="${y + h + 40}" x2="${cx}" y2="${y + h + 96}"/></g>`;
    }
    svg += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${DEVICE}"/>`
        + `<rect x="${x + 7}" y="${y + 18}" width="${w - 14}" height="${h - 36}" rx="4" fill="${hotspot ? '#dbeafe' : '#334155'}"/>`;
    if (tripod) svg += field(x + 7, y + 18, w - 14, h - 36) + `<circle cx="${x + w - 18}" cy="${y + 30}" r="6" fill="#ef4444"/>`;
    if (hotspot) svg += waves(cx, y + h / 2 + 22, small ? 0.55 : 0.65);
    if (sim) svg += simCard(x + w - 24, y - 22);
    const below = y + h + (tripod ? 96 : 0) + 38;
    svg += text(cx, below, label);
    const lines = label.split('\n').length;
    return { svg, box: [x - 30, y - 10, w + 60, below - y + 10 + (lines - 1) * 31 + 12] };
}

function router(cx, cy, label) {
    const w = 170;
    const h = 56;
    const x = cx - w / 2;
    const y = cy - h / 2;
    const svg = `<g stroke="${DEVICE}" stroke-width="7" stroke-linecap="round">`
        + `<line x1="${x + 30}" y1="${y}" x2="${x + 18}" y2="${y - 56}"/><line x1="${x + w - 30}" y1="${y}" x2="${x + w - 18}" y2="${y - 56}"/></g>`
        + `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${DEVICE}"/>`
        + [0, 1, 2, 3].map(i => `<circle cx="${x + 40 + i * 30}" cy="${cy}" r="6" fill="#4ade80"/>`).join('')
        + waves(cx, y - 14, 0.7)
        + text(cx, y + h + 40, label);
    return { svg, box: [x - 12, y - 80, w + 24, h + 80 + 56] };
}

/** The Wi-Fi sign, standing on (x, y). */
function waves(x, y, scale = 1) {
    const arc = r => {
        const d = r * Math.SQRT1_2;
        return `<path d="M${x - d} ${y - d} A${r} ${r} 0 0 1 ${x + d} ${y - d}" fill="none" stroke="${WIFI}" stroke-width="${7 * scale}" stroke-linecap="round"/>`;
    };
    return `<circle cx="${x}" cy="${y}" r="${6 * scale}" fill="${WIFI}"/>` + [24, 44, 64].map(r => arc(r * scale)).join('');
}

function cloud(cx, cy, label) {
    const svg = `<g fill="#e0e7ff"><circle cx="${cx - 62}" cy="${cy + 8}" r="42"/><circle cx="${cx}" cy="${cy - 16}" r="56"/>`
        + `<circle cx="${cx + 62}" cy="${cy + 8}" r="42"/><rect x="${cx - 104}" y="${cy + 6}" width="208" height="44" rx="22"/></g>`
        + text(cx, cy + 30, label, { size: 28, weight: 700, color: '#3730a3' });
    return { svg, box: [cx - 116, cy - 82, 232, 144] };
}

/** A line between two devices, with a word on it. */
function line(x1, y1, x2, y2, words, color, { dash = '14 12', at = 0.5 } = {}) {
    const mx = x1 + (x2 - x1) * at;
    const my = y1 + (y2 - y1) * at;
    const svg = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${dash}"/>`
        + (words ? tag(mx, my, words, color) : '');
    return { svg, frame: false }; // in focus, it only stays bright
}

/** A thick arrow along a path, e.g. the way of the video. */
function arrow(d, words, x, y, box) {
    const svg = `<path d="${d}" fill="none" stroke="${VIDEO}" stroke-width="10" stroke-linecap="round" marker-end="url(#head)"/>`
        + tag(x, y, words, VIDEO);
    return { svg, box };
}

/** The parts together. The parts in `focus` get the frame of a step, with its number. */
function draw(title, parts, focus = [], number = 0) {
    const marked = focus.length > 0;
    const body = Object.entries(parts).map(([key, part]) => {
        const faded = marked && !focus.includes(key);
        return `<g opacity="${faded ? 0.22 : 1}">${part.svg}</g>`;
    }).join('');
    const frames = focus.filter(key => parts[key].frame !== false).map((key, i) => {
        const [x, y, w, h] = parts[key].box;
        let frame = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="none" stroke="${MARK}" stroke-width="5"/>`;
        if (i === 0 && number) {
            // On the top left corner of the frame: there, it hides no line
            frame += `<circle cx="${x + 4}" cy="${y + 4}" r="18" fill="${MARK}"/>`
                + text(x + 4, y + 11, number, { size: 20, weight: 700, color: '#ffffff' });
        }
        return frame;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`
        + `<defs><marker id="head" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse">`
        + `<path d="M0 0 L10 5 L0 10 z" fill="${VIDEO}"/></marker></defs>`
        + `<rect width="${W}" height="${H}" fill="#f8fafc"/>`
        + text(40, 60, title, { size: 30, weight: 800, anchor: 'start' })
        + body + frames + '</svg>';
}

/**
 * 2 devices, the tablet as hotspot: the tablet has a SIM card and makes a hotspot. The phone joins it.
 * Parts: internet, mobile, tablet, hotspot, camera, wifi, video.
 */
function setup1(lang, focus, number) {
    const t = WORDS[lang];
    return draw(t.setup1, {
        internet: cloud(640, 130, t.internet),
        mobile: line(450, 360, 560, 185, t.mobile, NET, { dash: '4 12' }),
        tablet: tablet(330, 470, t.tabletSim, { sim: true }),
        hotspot: { svg: waves(250, 360, 1) + text(250, 270, t.hotspot, { size: 24, weight: 700, color: WIFI }), box: [170, 240, 160, 130] },
        camera: phone(950, 460, t.camera, { tripod: true }),
        wifi: line(890, 430, 480, 430, t.wifi, WIFI),
        video: arrow('M890 510 L490 510', t.video, 690, 510, [470, 482, 440, 56]),
    }, focus, number);
}

/** The router: a Wi-Fi router, or a second phone with its hotspot. One of both, in one box. */
function routerOrPhone(t) {
    const box = [410, 210, 460, 280];
    const svg = `<rect x="${box[0]}" y="${box[1]}" width="${box[2]}" height="${box[3]}" rx="22" fill="#ffffff" stroke="#cbd5e1" stroke-width="3" stroke-dasharray="10 8"/>`
        + router(530, 330, t.router).svg
        + text(650, 340, t.or, { size: 24, weight: 600, color: '#64748b' })
        + phone(770, 320, t.alt, { hotspot: true, small: true }).svg;
    return { svg, box: [box[0] - 6, box[1] - 6, box[2] + 12, box[3] + 12] };
}

/**
 * 3 devices, with router: a router, or a second phone with its hotspot, makes the Wi-Fi.
 * Parts: internet, net, router, tablet, camera, wifiTablet, wifiCamera, video.
 */
function setup2(lang, focus, number) {
    const t = WORDS[lang];
    return draw(t.setup2, {
        internet: cloud(640, 110, t.internet),
        net: line(640, 166, 640, 206, '', NET, { dash: '4 12' }),
        router: routerOrPhone(t),
        tablet: tablet(220, 560, t.tablet),
        camera: phone(1060, 460, t.camera, { tripod: true }),
        wifiTablet: line(250, 466, 404, 340, t.wifi, WIFI),
        wifiCamera: line(1040, 376, 876, 330, t.wifi, WIFI),
        video: arrow('M990 590 Q660 700 370 610', t.video, 670, 650, [360, 580, 640, 100]),
    }, focus, number);
}

/**
 * 2 devices, the phone camera as hotspot: the phone that films has a SIM card and makes a hotspot. The tablet joins it.
 * Parts: like setup1.
 */
function setup1b(lang, focus, number) {
    const t = WORDS[lang];
    return draw(t.setup1b, {
        internet: cloud(640, 130, t.internet),
        mobile: line(915, 345, 720, 185, t.mobile, NET, { dash: '4 12' }),
        tablet: tablet(330, 470, t.tablet),
        hotspot: { svg: waves(1150, 380, 1) + text(1150, 290, t.hotspot, { size: 24, weight: 700, color: WIFI }), box: [1070, 260, 160, 130] },
        camera: phone(950, 440, t.cameraSim, { tripod: true, sim: true }),
        wifi: line(890, 430, 480, 430, t.wifi, WIFI),
        video: arrow('M890 510 L490 510', t.video, 690, 510, [470, 482, 440, 56]),
    }, focus, number);
}

module.exports = { setup1, setup1b, setup2 };
