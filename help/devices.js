/** Pages for the pictures with two devices (Guide.withPhone). `screen`, `code`: a PNG in base64. */
const FONT = "Inter, Roboto, 'Segoe UI', Arial, sans-serif";
const WORDS = {
    en: { pc: 'Tablet or PC', phone: 'Phone', example: 'Example', open: 'Open the link' },
    de: { pc: 'Tablet oder PC', phone: 'Handy', example: 'Beispiel', open: 'Link öffnen' },
};

const page = (css, body) => `<!DOCTYPE html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;height:100vh;font-family:${FONT};${css}}</style>${body}`;

/** Both screens side by side, each in a frame like the device, with its name. */
function devices(lang, pc, phone) {
    const device = (screen, width, radius, name) => `<figure style="margin:0;text-align:center">
        <img src="data:image/png;base64,${screen}" style="display:block;width:${width + 20}px;border:10px solid #1e293b;border-radius:${radius}px;background:#1e293b">
        <figcaption style="margin-top:12px;font-size:24px;font-weight:700;color:#0f172a">${name}</figcaption></figure>`;
    return page('background:#f8fafc;display:flex;align-items:center;justify-content:center;gap:30px',
        device(pc, 850, 18, WORDS[lang].pc) + device(phone, 298, 30, WORDS[lang].phone));
}

/** The phone before it is used: only a clock. */
const phoneIdle = () => page('background:linear-gradient(#1e3a8a,#0f172a);color:#fff;text-align:center;padding-top:130px;font-size:84px;font-weight:300', '15:30');

/** The camera app of the phone, in front of the QR code. */
function phoneScans(lang, code) {
    const t = WORDS[lang];
    return page('background:#111827;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:36px',
        `<div style="position:relative;padding:18px;border:5px solid #facc15;border-radius:22px">
            <img src="data:image/png;base64,${code}" style="display:block;width:250px">
            <span style="position:absolute;left:20%;top:32%;width:60%;height:36%;display:flex;align-items:center;justify-content:center;background:#fff;color:#0f172a;border-radius:8px;font-size:26px;font-weight:700">${t.example}</span>
        </div>
        <span style="padding:14px 26px;border-radius:30px;background:#facc15;color:#111827;font-size:22px;font-weight:700">${t.open}</span>
        <span style="width:72px;height:72px;border:6px solid #fff;border-radius:50%"></span>`);
}

module.exports = { devices, phoneIdle, phoneScans };
