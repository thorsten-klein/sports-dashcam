// Test fixture that auto-collects JS coverage from Chromium and writes
// Istanbul-format JSON files into .nyc_output for nyc to merge.
// Firefox / WebKit don't support page.coverage — they fall through silently.
const { test: base, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const v8toIstanbul = require('v8-to-istanbul');

const projectRoot = path.join(__dirname, '..');
const coverageDir = path.join(projectRoot, '.nyc_output');

if (!fs.existsSync(coverageDir)) {
    fs.mkdirSync(coverageDir, { recursive: true });
}

// In the page: a canvas as a JPEG blob. Not canvas.toBlob: on a busy page
// Chromium takes 1 s for each picture, so a test video of 40 took too long.
const JPEG = () => {
    window.__jpeg = (canvas, quality) => {
        const data = atob(canvas.toDataURL('image/jpeg', quality).split(',')[1]);
        return new Blob([Uint8Array.from(data, c => c.charCodeAt(0))], { type: 'image/jpeg' });
    };
};

// Run `use` with a page; Chromium: its coverage is saved.
async function withCoverage(page, browserName, use) {
    const canCollect = browserName === 'chromium';
    if (canCollect) {
        await page.coverage.startJSCoverage({
            resetOnNavigation: false,
            reportAnonymousScripts: true,
        });
    }

    // The Add Camera dialog opens in "Phone" mode and loads PeerJS and a
    // QR code library from a CDN. Block them, so tests need no network.
    // tests/phone-camera.spec.js serves fakes instead.
    await page.route(/cdn\.jsdelivr\.net\/npm\/(peerjs|qrcode-generator)@/, route => route.abort());

    await use(page);

    if (canCollect) {
        try {
            const coverage = await page.coverage.stopJSCoverage();
            await saveCoverage(coverage);
        } catch (_) {
            // Page may already be closed; ignore.
        }
    }
}

// Run `use` with a WebKit window that has its own profile folder.
async function withWebkit(playwright, launchOptions, use) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'webkit-profile-'));
    const context = await playwright.webkit.launchPersistentContext(folder, launchOptions);
    // WebKit drops these objects when nobody holds them, and with them the fakes a test put there
    await context.addInitScript(JPEG);
    await context.addInitScript(() => { window.__kept = [navigator.mediaDevices, screen.orientation, navigator.storage, navigator.wakeLock]; });
    await use(context);
    // Sometimes WebKit does not close in time: go on, its process ends with the worker
    await Promise.race([context.close(), new Promise(r => setTimeout(r, 10000))]);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
}

const otherDevice = () => async ({ browser, browserName, playwright }, use, testInfo) => {
    const run = async (context) => {
        const page = await context.newPage();
        await withCoverage(page, browserName, use);
    };
    if (browserName === 'webkit') {
        await withWebkit(playwright, testInfo.project.use.launchOptions, run);
        return;
    }
    const context = await browser.newContext();
    await context.addInitScript(JPEG);
    await run(context);
    await context.close();
};

const test = base.extend({
    // WebKit: the usual window is like a private one, and there Safari cannot
    // store a Blob in IndexedDB (no videos). So: a window with its own profile folder.
    context: async ({ browserName, playwright, context: usual }, use, testInfo) => {
        await usual.addInitScript(JPEG);
        if (browserName !== 'webkit') {
            await use(usual);
            return;
        }
        await withWebkit(playwright, testInfo.project.use.launchOptions, use);
    },

    page: async ({ page, browserName }, use) => {
        await withCoverage(page, browserName, use);
    },

    // A second and a third device: windows with their own storage. Only for tests that ask for them.
    tablet: otherDevice(),
    phone: otherDevice(),
});

async function saveCoverage(coverageData) {
    if (!coverageData || coverageData.length === 0) return;

    // A page that was reloaded has each script more than once. Each copy
    // goes into its own file: nyc adds them up. (In one object the last
    // copy would replace the others, and code run before the reload would
    // count as not run.)
    let istanbulCoverage = {};

    for (const entry of coverageData) {
        // Only instrument this project's JS files served from the local dev server.
        if (!entry.url.startsWith('http://localhost:8000/js/')) continue;

        const relativePath = entry.url.replace('http://localhost:8000/', '');
        const filePath = path.join(projectRoot, relativePath);

        if (!fs.existsSync(filePath)) continue;

        try {
            const converter = v8toIstanbul(filePath);
            await converter.load();
            converter.applyCoverage(entry.functions);
            const fileCoverage = converter.toIstanbul();
            if (Object.keys(fileCoverage).some(key => key in istanbulCoverage)) {
                writeCoverage(istanbulCoverage);
                istanbulCoverage = {};
            }
            Object.assign(istanbulCoverage, fileCoverage);
        } catch (_) {
            // Skip files that can't be processed
        }
    }

    writeCoverage(istanbulCoverage);
}

function writeCoverage(istanbulCoverage) {
    if (Object.keys(istanbulCoverage).length === 0) return;
    const timestamp = Date.now();
    const random = Math.random().toString(36).slice(2, 8);
    const coverageFile = path.join(coverageDir, `coverage-${timestamp}-${random}.json`);
    fs.writeFileSync(coverageFile, JSON.stringify(istanbulCoverage));
}

/**
 * In the open Settings dialog: switch on the scene letters A to the n-th one
 * (e.g. 3: A B C), all others off.
 */
async function setSceneCount(page, n) {
    await page.evaluate((count) => {
        const controller = window.sportsDashcamApp.settingsController;
        controller.selectedScenes = SportsDashcamApp.SCENE_LETTERS.slice(0, count);
        controller.renderSceneToggles();
        controller.save(); // like a click on a letter
    }, n);
}

/** Add a scene. The filters show only when there is one. */
const addScene = (page) => page.evaluate(() => {
    const app = window.sportsDashcamApp;
    app.sceneUI.renderScene(app.sceneManager.addScene('cam', 'Cam', { filename: 'Scene', duration: 1, size: 1, label: 'A', durationKnown: true }));
    app.sceneUI.updateScenesEmptyState();
});

module.exports = { test, expect, setSceneCount, addScene };
