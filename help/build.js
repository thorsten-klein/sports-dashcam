#!/usr/bin/env node
/**
 * Build the user help: play each guide in the real app and take the pictures.
 *
 *   node help/build.js                    all guides, all languages
 *   node help/build.js record-game        only this guide (the others stay)
 *   node help/build.js --lang=de --show   one language, with a visible browser
 *
 * Out: help/dist/<lang>.json and help/dist/<lang>/<guide>-<n>.jpg (not in git).
 * The libraries for QR codes come from the internet, like in the app.
 * It fails when a button of a guide is gone, or a part of the app has no guide.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('@playwright/test');
const { Guide } = require('./guide');
const topics = require('./guides');
const noGuide = require('./no-guide');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(__dirname, 'dist');
const LANGS = ['en', 'de'];
const PARALLEL = Math.min(8, os.cpus().length); // so many guides at the same time, in one browser

/** All parts of the app that need a guide: main tabs, settings tabs, dialogs. */
function appParts() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    return [...html.matchAll(/<(?:div|button)\b[^>]*class="(?:main-tab|settings-tab|dialog-overlay)(?: [^"]*)?"[^>]*\bid="([^"]+)"/g)].map(m => m[1]);
}

function checkParts(seen) {
    const parts = appParts();
    const problems = parts.filter(id => !seen.has(id) && !(id in noGuide))
        .map(id => `#${id} is in no guide. Write one, or add it to help/no-guide.js.`);
    Object.keys(noGuide).forEach(id => {
        if (!parts.includes(id)) problems.push(`#${id} is in help/no-guide.js, but not in the app. Remove it there.`);
        else if (seen.has(id)) problems.push(`#${id} has a guide now. Remove it from help/no-guide.js.`);
    });
    return problems;
}

/** Links to guides that do not exist. */
function checkLinks(guides) {
    const ids = new Set(guides.map(g => g.id));
    return guides.flatMap(g => (g.more || []).filter(id => !ids.has(id)).map(id => `${g.id}: "more" names the unknown guide ${id}.`));
}

async function main() {
    const args = process.argv.slice(2);
    const only = args.filter(a => !a.startsWith('--'));
    const oneLang = args.find(a => a.startsWith('--lang='))?.slice(7);
    const langs = oneLang ? [oneLang] : LANGS;
    const all = topics.flatMap(t => t.guides);
    const unknown = only.filter(id => !all.some(g => g.id === id));
    if (unknown.length || langs.some(l => !LANGS.includes(l))) throw new Error(`Unknown: ${[...unknown, oneLang || ''].join(' ')}`);

    const full = !only.length && !oneLang;
    if (full) fs.rmSync(DIST, { recursive: true, force: true });
    const browser = await chromium.launch({
        headless: !args.includes('--show'),
        args: ['--disable-audio-output', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    });
    const problems = [];
    const seen = new Set();
    const done = new Map(); // '<lang> <guide>' -> the finished guide
    const jobs = langs.flatMap(lang => all.filter(g => !only.length || only.includes(g.id)).map(guide => ({ lang, guide })));
    langs.forEach(lang => fs.mkdirSync(path.join(DIST, lang), { recursive: true }));
    const worker = async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
            const { lang, guide } = job;
            const run = new Guide({ browser, lang, guide, folder: path.join(DIST, lang) });
            try {
                done.set(`${lang} ${guide.id}`, await run.play());
                console.log(`ok    ${lang} ${guide.id}: ${run.steps.length} steps`);
            } catch (error) {
                problems.push(`${lang} ${guide.id}, step ${run.steps.length + 1}: ${error.message.split('\n').slice(0, 5).join('\n  ')}`);
                console.log(`FAIL  ${lang} ${guide.id}`);
            }
            run.seen.forEach(id => seen.add(id));
        }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    for (const lang of langs) {
        const file = path.join(DIST, `${lang}.json`);
        if (only.length && fs.existsSync(file)) { // the others stay
            JSON.parse(fs.readFileSync(file, 'utf8')).topics.flatMap(t => t.guides).forEach(g => {
                if (!only.includes(g.id)) done.set(`${lang} ${g.id}`, g);
            });
        }
        const out = topics.map(({ id, icon, title, guides }) => ({
            id, icon, title: title[lang], guides: guides.map(g => done.get(`${lang} ${g.id}`)).filter(Boolean)
        }));
        fs.writeFileSync(file, JSON.stringify({ topics: out.filter(t => t.guides.length) }, null, 1));
    }
    await browser.close();
    if (full) problems.push(...checkLinks(all), ...checkParts(seen));
    if (problems.length) {
        console.error(`\n${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
