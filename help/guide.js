const fs = require('fs');
const path = require('path');
const { FAKE_PEERJS, PEERJS_URL } = require('../tests/fake-peerjs');
const { devices, phoneIdle } = require('./devices');

const ROOT = path.join(__dirname, '..');
// The real address, so links and QR codes in the pictures look right. The files come from this folder.
const APP = 'https://thorsten-klein.github.io/sports-dashcam/';

/**
 * Plays one guide in its own, empty app. A guide's run(g) calls:
 *
 *   await g.step({ en: 'Click {button}.', de: 'Klicke auf {button}.' }, '#id');
 *
 * The step marks the button, takes a picture, and clicks it. {button} is the
 * name of the button as the app shows it. {#id} is the name of any other one.
 * So a new name in the app is also new in the help. Options:
 *   act:  what to do in place of the click: a function, or null for nothing
 *   name: { en, de } for a target with no name of its own
 *   link: the id of a guide that tells more
 *
 * No part of the app to show, e.g. how the devices connect? A drawing:
 *
 *   await g.picture({ en, de }, n => pictures.setup1(g.lang, ['tablet'], n));
 *
 * Two devices? After g.withPhone() each picture shows both, side by side.
 * g.on(g.phone) and g.on(g.pc) pick the one for the next steps.
 */
class Guide {
    constructor({ browser, lang, guide, folder }) {
        Object.assign(this, { browser, lang, guide, folder });
        this.steps = [];
        this.seen = new Set(); // the tabs and dialogs in the pictures
    }

    async play() {
        const context = await this.browser.newContext({ viewport: { width: 1280, height: 720 }, locale: this.lang, timezoneId: 'Europe/Berlin', serviceWorkers: 'block' });
        try {
            await context.addInitScript(lang => localStorage.setItem('sportsDashcam_language', lang), this.lang);
            // Only these answer. All else is blocked: the build sends nothing out.
            await context.route('**/*', route => this.serve(route));
            this.page = await context.newPage();
            this.page.setDefaultTimeout(15000);
            await this.openApp();
            await this.page.evaluate(() => { FullscreenControls.HIDE_AFTER = TimeshiftPlayer.HIDE_AFTER = 600000; }); // the controls stay
            await this.guide.run(this);
            this.answer = await this.parts(this.guide.answer);
            this.tip = this.guide.tip && await this.parts(this.guide.tip);
        } finally {
            await context.close();
        }
        const { id, question, more = [] } = this.guide;
        return { id, question: question[this.lang], answer: this.answer, steps: this.steps, tip: this.tip, more };
    }

    /** From now on each picture shows both devices: the app on a tablet or PC, and a phone beside it. */
    async withPhone() {
        this.pc = this.page;
        await this.pc.setViewportSize({ width: 1024, height: 700 });
        this.phone = await this.pc.context().newPage();
        this.phone.setDefaultTimeout(15000);
        await this.phone.setViewportSize({ width: 390, height: 760 });
        await this.phone.setContent(phoneIdle());
        this.stage = await this.pc.context().newPage(); // here both come together
        await this.stage.setViewportSize({ width: 1280, height: 720 });
    }

    /** The next steps are on this device: g.pc or g.phone. */
    on(device) {
        this.page = device;
    }

    /** Take the picture. Returns its size. */
    async shoot(file) {
        const out = { path: file, type: 'jpeg', quality: 80 };
        if (!this.phone) {
            await this.page.screenshot(out);
            return this.page.viewportSize();
        }
        const screens = await Promise.all([this.pc, this.phone].map(async p => (await p.screenshot()).toString('base64')));
        await this.stage.setContent(devices(this.lang, ...screens));
        await this.stage.screenshot({ ...out, quality: 88 });
        return this.stage.viewportSize();
    }

    /** The phone page, on a screen like a phone. */
    async openPhone() {
        await this.page.setViewportSize({ width: 390, height: 760 });
        await this.page.goto(`${APP}?send=sdc-0123456789abcdef`);
        await this.page.waitForFunction(() => window.phoneSenderPage);
    }

    /** Back to the app on a big screen. */
    async openApp() {
        await this.page.setViewportSize({ width: 1280, height: 720 });
        await this.page.goto(APP);
        await this.page.waitForFunction(() => window.sportsDashcamApp);
        await this.page.evaluate(() => window.sportsDashcamApp.ready);
    }

    serve(route) {
        const url = route.request().url().split('?')[0];
        if (url === PEERJS_URL) return route.fulfill({ contentType: 'text/javascript', body: FAKE_PEERJS });
        if (url.startsWith('https://cdn.jsdelivr.net/')) return route.continue();
        const file = path.join(ROOT, decodeURIComponent(url.slice(APP.length)) || 'index.html');
        if (!url.startsWith(APP) || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return route.abort();
        return route.fulfill({ path: file });
    }

    async step(text, target, { act, name, link } = {}) {
        const { page, lang } = this;
        const el = page.locator(target).first();
        await el.waitFor();
        await el.scrollIntoViewIfNeeded();
        const label = name ? { text: name[lang], icon: '' } : await el.evaluate(Guide.label);
        const parts = await this.parts(text, label);
        await page.waitForTimeout(400); // animations end
        (await page.evaluate(Guide.shown)).forEach(id => this.seen.add(id));
        await el.evaluate(Guide.mark, this.steps.length + 1);
        const screens = this.phone ? [this.pc, this.phone] : [page];
        for (const screen of screens) await screen.evaluate(Guide.cover, lang === 'de' ? 'Beispiel' : 'Example');
        const image = `${this.guide.id}-${this.steps.length + 1}.jpg`;
        const { width, height } = await this.shoot(path.join(this.folder, image));
        for (const screen of screens) await screen.evaluate(() => document.querySelectorAll('#helpMark, #helpCover').forEach(e => e.remove()));
        if (act) await act(el);
        else if (act === undefined) await el.click();
        this.steps.push({ image: `${lang}/${image}`, width, height, text: parts, link });
    }

    /**
     * A step with a drawing in place of the app, e.g. how the devices connect.
     * draw(number) gives the SVG (help/pictures.js); number is the one of this step.
     */
    async picture(text, draw, { link } = {}) {
        const { page, lang } = this;
        const parts = await this.parts(text);
        const number = this.steps.length + 1;
        await page.evaluate((svg) => {
            const box = document.createElement('div');
            box.id = 'helpPicture';
            box.setAttribute('data-no-i18n', '');
            box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#f8fafc;display:flex;align-items:center;justify-content:center';
            box.innerHTML = svg;
            const drawing = box.firstElementChild;
            drawing.style.cssText = 'width:100%;height:100%';
            (document.fullscreenElement || document.body).append(box);
        }, draw(number));
        const image = `${this.guide.id}-${number}.jpg`;
        await page.screenshot({ path: path.join(this.folder, image), type: 'jpeg', quality: 85 });
        await page.evaluate(() => document.getElementById('helpPicture').remove());
        const { width, height } = page.viewportSize();
        this.steps.push({ image: `${lang}/${image}`, width, height, text: parts, link });
    }

    /** 'Click {button} or {#id}.' → ['Click ', { text, icon }, ' or ', { text, icon }, '.'] */
    async parts(text, button) {
        const out = [];
        for (const part of text[this.lang].split(/(\{[^}]+\})/).filter(Boolean)) {
            if (!part.startsWith('{')) {
                out.push(part);
                continue;
            }
            const target = part.slice(1, -1);
            const label = target === 'button' ? button : await this.page.locator(target).first().evaluate(Guide.label, null, { timeout: 3000 });
            if (!label?.text) throw new Error(`${part} has no name in "${text[this.lang]}"`);
            out.push(label);
        }
        return out;
    }

    /** In the page: the name and icon of a button, as the user sees them. */
    static label(el) {
        const copy = el.cloneNode(true);
        const icon = copy.querySelector('.material-icons')?.textContent.trim() || '';
        copy.querySelectorAll('.material-icons, svg, input, select, kbd').forEach(e => e.remove());
        const clean = text => (text || '').replace(/\s+/g, ' ').trim();
        // A tooltip can be long, or end with a key: "Draw (D)"
        const tip = clean(el.title || el.getAttribute('aria-label')).split(': ')[0].replace(/ \([^()]+\)$/, '');
        return { text: clean(copy.textContent) || clean(el.labels?.[0]?.textContent) || tip, icon };
    }

    /** In the page: the ids of the tabs and dialogs that show now. */
    static shown() {
        const ids = [...document.querySelectorAll('.main-tab.active, .dialog-overlay.active')].map(el => el.id);
        if (ids.includes('settingsDialog')) ids.push(document.querySelector('.settings-tab.active').id);
        return ids;
    }

    /** In the page: a frame around the target, with the number of the step. */
    static mark(el, number) {
        const box = el.getBoundingClientRect();
        const mark = document.createElement('div');
        mark.id = 'helpMark';
        mark.setAttribute('data-no-i18n', '');
        const left = Math.max(3, box.left - 5);
        const top = Math.max(3, box.top - 5);
        const width = Math.min(innerWidth - 3, box.right + 5) - left;
        const height = Math.min(innerHeight - 3, box.bottom + 5) - top;
        mark.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;`
            + 'box-sizing:border-box;border:3px solid #f97316;border-radius:10px;z-index:2147483647;pointer-events:none;box-shadow:0 0 0 3px rgba(0,0,0,.45)';
        const badge = document.createElement('span');
        badge.textContent = number;
        // Beside the frame, so it hides no text. No room there: on its corner.
        const beside = 'top:50%;margin-top:-14px;';
        const side = left > 40 ? `${beside}right:calc(100% + 5px)`
            : left + width < innerWidth - 40 ? `${beside}left:calc(100% + 5px)` : 'top:4px;left:4px';
        badge.style.cssText = `position:absolute;${side};width:28px;height:28px;border-radius:50%;background:#f97316;color:#fff;font:700 15px/28px Inter,sans-serif;text-align:center`;
        mark.append(badge);
        (document.fullscreenElement || document.body).append(mark);
    }

    /** In the page: a note on each QR code. Nobody shall scan the codes in a picture. */
    static cover(example) {
        const cover = document.createElement('div');
        cover.id = 'helpCover';
        cover.setAttribute('data-no-i18n', '');
        cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
        document.querySelectorAll('.phone-qr').forEach(code => {
            const at = code.getBoundingClientRect();
            // A closed dialog has a size too, but it does not show
            if (!at.width || !code.innerHTML || code.closest('.dialog-overlay:not(.active)')) return;
            const note = document.createElement('span');
            note.textContent = example;
            note.style.cssText = `position:fixed;left:${at.left + at.width * 0.12}px;top:${at.top + at.height * 0.28}px;width:${at.width * 0.76}px;height:${at.height * 0.44}px;`
                + 'display:flex;align-items:center;justify-content:center;background:#fff;color:#0f172a;border-radius:8px;font:700 22px Inter,sans-serif';
            cover.append(note);
        });
        (document.fullscreenElement || document.body).append(cover);
    }
}

module.exports = { Guide };
