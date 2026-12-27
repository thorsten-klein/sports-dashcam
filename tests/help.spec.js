const { test, expect } = require('./test-config');

// The help dialog, with a small help. The real one is made by help/build.js:
// that build also checks that the guides fit the app.

const step = (more = {}) => ({ image: 'en/a-1.jpg', width: 1280, height: 720, text: ['Click ', { text: 'Add Camera', icon: 'add' }, '.'], ...more });
const HELP = {
    topics: [
        { id: 'start', icon: 'rocket_launch', title: 'First steps', guides: [
            { id: 'what-is', question: 'What can I do?', answer: ['Record games.'], more: ['add'], steps: [step({ link: 'add' })] }
        ] },
        { id: 'cameras', icon: 'videocam', title: 'Cameras', guides: [
            { id: 'add', question: 'How can I add a camera?', answer: ['See ', { text: 'Cameras', icon: '' }], tip: ['Use a tripod.'], more: [], steps: [step(), step({ width: 390, height: 700 })] }
        ] }
    ]
};
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function start(page, { url = '/', lang = 'en' } = {}) {
    await page.route('**/help/dist/**', route => (route.request().url().endsWith('.json')
        ? route.fulfill({ json: HELP })
        : route.fulfill({ contentType: 'image/png', body: PIXEL })));
    await page.addInitScript(l => localStorage.setItem('sportsDashcam_language', l), lang);
    await page.goto(url);
    await page.waitForFunction(() => window.sportsDashcamApp || window.phoneSenderPage);
}

const question = (page, id) => page.locator(`#helpTopics [data-guide="${id}"]`);

test('help button: left of the info button; the help fills the window', async ({ page }) => {
    await start(page);
    const help = await page.locator('#helpBtn').boundingBox();
    const info = await page.locator('#infoBtn').boundingBox();
    const settings = await page.locator('#settingsBtn').boundingBox();
    expect(help.x).toBeLessThan(info.x);
    expect(help.x).toBeGreaterThan(settings.x);

    await page.locator('#helpBtn').click();
    await expect(page.locator('#helpDialog')).toHaveClass(/active/);
    const size = page.viewportSize();
    await expect.poll(async () => {
        const box = await page.locator('.help-dialog').boundingBox();
        return [box.x, box.y, box.width, box.height].map(Math.round);
    }).toEqual([0, 0, size.width, size.height]);
});

test('the first question is open; links, the tip and the names of buttons', async ({ page }) => {
    await start(page);
    await page.locator('#helpBtn').click();
    const answer = page.locator('#helpAnswer');
    await expect(answer.locator('h3')).toHaveText('What can I do?');
    await expect(question(page, 'what-is')).toHaveClass(/active/);
    await expect(answer.locator('.help-step-text strong')).toContainText('Add Camera');
    await expect(answer.locator('.help-tip')).toHaveCount(0);

    await answer.locator('.help-steps .help-link').click();
    await expect(answer.locator('h3')).toHaveText('How can I add a camera?');
    await expect(question(page, 'add')).toHaveClass(/active/);
    await expect(answer.locator('.help-tip')).toContainText('Use a tripod.');
    await expect(answer.locator('.help-more')).toHaveCount(0);
    await expect(answer.locator('img')).toHaveCount(2);
    await expect(answer.locator('img.tall')).toHaveCount(1);
    await expect(answer.locator('img').first()).toHaveAttribute('src', 'help/dist/en/a-1.jpg');
});

test('×, Escape: closed. Opened again: the same answer. From code: a given one', async ({ page }) => {
    await start(page);
    const dialog = page.locator('#helpDialog');
    await page.locator('#helpBtn').click();
    await question(page, 'add').click();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toHaveClass(/active/);
    await page.keyboard.press('Escape'); // closed: nothing happens
    await page.locator('#helpBtn').click();
    await expect(page.locator('#helpAnswer h3')).toHaveText('How can I add a camera?');
    await page.locator('#helpClose').click();
    await expect(dialog).not.toHaveClass(/active/);
    await page.evaluate(() => Help.open('what-is'));
    await expect(page.locator('#helpAnswer h3')).toHaveText('What can I do?');
});

test('link to an answer: beside the question; a click copies it; opening it opens the help there', async ({ page }) => {
    await page.addInitScript(() => {
        window.copied = [];
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copied.push(text); } } });
    });
    await start(page);
    await page.locator('#helpBtn').click();
    await question(page, 'add').click();
    const permalink = page.locator('#helpAnswer .help-permalink');
    const link = await permalink.getAttribute('href');
    expect(new URL(link).searchParams.get('help')).toBe('add');
    await permalink.click();
    await expect(permalink).toHaveText('check');
    expect(await page.evaluate(() => window.copied)).toEqual([link]);
    expect(new URL(page.url()).searchParams.has('help')).toBe(false); // the app stayed
    await expect(permalink).toHaveText('link', { timeout: 5000 }); // after a short time

    await start(page, { url: link });
    await expect(page.locator('#helpDialog')).toHaveClass(/active/);
    await expect(page.locator('#helpAnswer h3')).toHaveText('How can I add a camera?');
    await page.locator('#helpClose').click();
    expect(new URL(page.url()).searchParams.has('help')).toBe(false);
});

test('link to an answer: no clipboard: the link is in the address bar', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('not allowed')) } });
    });
    await start(page);
    await page.locator('#helpBtn').click();
    await page.locator('#helpAnswer .help-permalink').click();
    await expect(page.locator('#helpAnswer .help-permalink')).toHaveAttribute('title', /address bar/);
    expect(new URL(page.url()).searchParams.get('help')).toBe('what-is');
});

test('link to an unknown answer: the help opens at the first one', async ({ page }) => {
    await start(page, { url: '/?help=gone' });
    await expect(page.locator('#helpDialog')).toHaveClass(/active/);
    await expect(page.locator('#helpAnswer h3')).toHaveText('What can I do?');
});

test('search: also the words of the steps and tips', async ({ page }) => {
    await start(page);
    await page.locator('#helpBtn').click();
    await expect(question(page, 'add')).toBeVisible();
    await page.locator('#helpSearch').fill('TRIPOD camera');
    await expect(question(page, 'add')).toBeVisible();
    await expect(question(page, 'what-is')).toBeHidden();
    await expect(page.locator('#helpTopics h3').first()).toBeHidden(); // no empty topic
    await page.locator('#helpSearch').fill('zebra');
    await expect(page.locator('#helpNone')).toBeVisible();
    await page.locator('#helpSearch').fill('');
    await expect(question(page, 'what-is')).toBeVisible();
    await expect(page.locator('#helpNone')).toBeHidden();
});

test('no help there: a message; later it loads', async ({ page }) => {
    await start(page);
    let answer = route => route.abort();
    await page.route('**/help/dist/en.json', route => answer(route));
    await page.locator('#helpBtn').click();
    await expect(page.locator('#helpMissing')).toBeVisible();
    await page.locator('#helpClose').click();
    answer = route => route.fulfill({ status: 404 });
    await page.locator('#helpBtn').click();
    await expect(page.locator('#helpMissing')).toBeVisible();
    await page.locator('#helpClose').click();
    answer = route => route.fulfill({ json: HELP });
    await page.locator('#helpBtn').click();
    await expect(page.locator('#helpAnswer h3')).toHaveText('What can I do?');
    await expect(page.locator('#helpMissing')).toBeHidden();
});

test('a PC: the menu button hides and shows the sidebar; a question leaves it open', async ({ page }) => {
    await start(page);
    await page.locator('#helpBtn').click();
    const nav = page.locator('#helpNav');
    const menu = page.locator('#helpMenu');
    const width = async () => (await page.locator('#helpAnswer').boundingBox()).width;
    await question(page, 'add').click();
    await expect(nav).toBeVisible();
    const beside = await width();
    await menu.click();
    await expect(nav).toBeHidden();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    expect(await width()).toBeGreaterThan(beside); // more room for the answer
    // A link in the answer, and the help opened again: it stays hidden
    await page.evaluate(() => Help.open('what-is'));
    await expect(nav).toBeHidden();
    await menu.click();
    await expect(nav).toBeVisible();
    await expect(page.locator('#helpShade')).toBeHidden();
});

test('a phone: the questions slide in over the answer, from a button that stays', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await start(page, { url: '/?send=pc-peer' }); // the phone page has the button too
    await page.locator('#helpBtn').click();
    const nav = page.locator('#helpNav');
    const menu = page.locator('#helpMenu');
    await expect(nav).toBeVisible(); // first: what is there
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await question(page, 'add').click();
    await expect(nav).toBeHidden();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#helpAnswer h3')).toHaveText('How can I add a camera?');

    // The button stays when the answer scrolls. The question of now is marked.
    await page.locator('#helpAnswer').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await menu.click();
    await expect(nav).toBeVisible();
    await expect(question(page, 'add')).toHaveClass(/active/);
    await menu.click(); // the same button closes it
    await expect(nav).toBeHidden();
    await menu.click();
    await page.locator('#helpShade').click({ position: { x: 345, y: 300 } }); // beside it: closed, same answer
    await expect(nav).toBeHidden();
    await expect(page.locator('#helpAnswer h3')).toHaveText('How can I add a camera?');
});

test('the top bar fits a small phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await start(page);
    const info = await page.locator('#infoBtn').boundingBox();
    expect(info.x + info.width).toBeLessThanOrEqual(360);
    expect(await page.locator('.header-content').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test('German: the German help', async ({ page }) => {
    await start(page, { lang: 'de' });
    const asked = page.waitForRequest(/help\/dist\/de\.json/);
    await page.locator('#helpBtn').click();
    await asked;
    await expect(page.locator('#helpTitle')).toHaveText('Hilfe');
});
