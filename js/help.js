/**
 * Help - questions and answers with pictures, over the whole window.
 *
 * help/build.js makes help/dist/<lang>.json and the pictures: it plays each
 * guide of help/guides in the real app. So the help fits the app.
 *
 *   Help.open();             // the first question, or the last one read
 *   Help.open('add-camera'); // this one
 *
 * A link to one answer: <app>?help=add-camera. The app opens it (js/app.js).
 * Beside each question is this link, like a permalink in a wiki: right click
 * to copy it, or click it to copy it at once.
 */
const Help = {
    FOLDER: 'help/dist/',
    PHONE: '(max-width: 760px)', // like in the CSS
    PARAM: 'help', // ?help=<guide>: the link to one answer
    COPIED_MS: 2000, // so long the link shows that it copied
    guides: null, // Map: id -> guide

    init() {
        const $ = id => document.getElementById(id);
        this.dialog = $('helpDialog');
        this.box = this.dialog.querySelector('.help-dialog');
        this.topics = $('helpTopics');
        this.answer = $('helpAnswer');
        this.search = $('helpSearch');
        $('helpBtn').addEventListener('click', () => this.open());
        $('helpClose').addEventListener('click', () => this.close());
        this.menu = $('helpMenu');
        this.menu.addEventListener('click', () => this.showNav(this.box.classList.contains('nav-closed')));
        $('helpShade').addEventListener('click', () => this.showNav(false));
        this.search.addEventListener('input', () => this.filter());
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.dialog.classList.contains('active')) this.close();
        });
    },

    async open(id = null) {
        this.dialog.classList.add('active');
        if (!this.guides && !(await this.load())) return;
        if (this.guides.has(id)) this.show(id);
        else if (!this.current) this.show(this.guides.keys().next().value, false);
    },

    close() {
        this.dialog.classList.remove('active');
        // A link opened the help: a reload shall not open it again
        const url = new URL(location.href);
        if (url.searchParams.has(this.PARAM)) {
            url.searchParams.delete(this.PARAM);
            history.replaceState(history.state, '', url);
        }
    },

    /** The link to the answer `id`, for others too. */
    url(id) {
        const url = new URL(location.pathname, location.origin);
        url.searchParams.set(this.PARAM, id);
        return url.href;
    },

    /** Copy the link of `anchor`. Its icon and tooltip tell that it worked. */
    async copyLink(anchor) {
        const icon = anchor.firstElementChild;
        try {
            await navigator.clipboard.writeText(anchor.href);
            icon.textContent = 'check';
            anchor.title = I18n.t('Link copied');
        } catch {
            // No clipboard (e.g. plain HTTP): the link is in the address bar, to copy by hand
            history.replaceState(history.state, '', anchor.href);
            anchor.title = I18n.t('Copy it from the address bar');
        }
        clearTimeout(this.copiedTimer);
        this.copiedTimer = setTimeout(() => {
            icon.textContent = 'link';
            anchor.title = I18n.t('Link to this answer');
        }, this.COPIED_MS);
    },

    /** Get the questions. False: no internet, or the help is not built (npm run help). */
    async load() {
        const response = await fetch(`${this.FOLDER}${I18n.lang}.json`).catch(() => null);
        const ok = Boolean(response?.ok);
        document.getElementById('helpMissing').classList.toggle('hidden', ok);
        this.box.querySelector('.help-body').classList.toggle('hidden', !ok);
        if (!ok) return false;
        const { topics } = await response.json();
        this.guides = new Map(topics.flatMap(t => t.guides).map(g => [g.id, g]));
        this.topics.replaceChildren(...topics.map(topic => {
            const section = document.createElement('section');
            const title = document.createElement('h3');
            title.append(this.icon(topic.icon), topic.title);
            section.append(title, ...topic.guides.map(guide => {
                const button = this.button('help-question', guide.id);
                button.append(guide.question);
                button.dataset.words = this.words(guide);
                return button;
            }));
            return section;
        }));
        return true;
    },

    /** Show or hide the questions: beside the answer, on a phone over it. */
    showNav(on) {
        this.box.classList.toggle('nav-closed', !on);
        this.menu.setAttribute('aria-expanded', on);
        // Where the reader is now
        if (on) this.topics.querySelector('.help-question.active').scrollIntoView({ block: 'center' });
    },

    /** Show one answer. `read`: on a phone, the questions make room for it. */
    show(id, read = true) {
        const guide = this.guides.get(id);
        this.current = id;
        this.topics.querySelectorAll('.help-question').forEach(b => b.classList.toggle('active', b.dataset.guide === id));
        const title = document.createElement('div');
        title.className = 'help-title';
        const question = document.createElement('h3');
        question.textContent = guide.question;
        const permalink = document.createElement('a');
        permalink.className = 'help-permalink';
        permalink.href = this.url(id);
        permalink.title = I18n.t('Link to this answer');
        permalink.setAttribute('aria-label', permalink.title);
        permalink.append(this.icon('link'));
        permalink.addEventListener('click', (event) => {
            event.preventDefault(); // the app stays; the link is copied
            this.copyLink(permalink);
        });
        title.append(question, permalink);
        const list = document.createElement('ol');
        list.className = 'help-steps';
        list.append(...guide.steps.map((step, i) => this.step(step, i + 1)));
        this.answer.replaceChildren(title, this.text('p', guide.answer), list);
        if (guide.tip) {
            const tip = document.createElement('div');
            tip.className = 'help-tip';
            tip.append(this.icon('lightbulb'), this.text('span', guide.tip));
            this.answer.append(tip);
        }
        if (guide.more.length) {
            const more = document.createElement('div');
            more.className = 'help-more';
            more.append(...guide.more.map(other => this.link(other)));
            this.answer.append(more);
        }
        if (read && matchMedia(Help.PHONE).matches) this.showNav(false);
        this.answer.scrollTop = 0;
        if (read) this.answer.focus({ preventScroll: true }); // the arrow keys scroll it
    },

    step({ image, width, height, text, link }, number) {
        const item = document.createElement('li');
        const line = document.createElement('div');
        line.className = 'help-step-text';
        const badge = document.createElement('span');
        badge.className = 'help-number';
        badge.textContent = number;
        const words = this.text('div', text);
        if (link) words.append(document.createElement('br'), this.link(link));
        line.append(badge, words);
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.width = width;
        img.height = height;
        img.classList.toggle('tall', height > width);
        img.alt = '';
        img.src = this.FOLDER + image;
        item.append(line, img);
        return item;
    },

    /** ['Click ', { text, icon }, '.']: the names of buttons are bold, with their icon. */
    text(tag, parts) {
        const el = document.createElement(tag);
        el.append(...parts.map(part => {
            if (typeof part === 'string') return part;
            const name = document.createElement('strong');
            if (part.icon) name.append(this.icon(part.icon));
            name.append(part.text);
            return name;
        }));
        return el;
    },

    icon(name) {
        const icon = document.createElement('span');
        icon.className = 'material-icons';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = name;
        return icon;
    },

    /** A button that opens the guide `id`. */
    button(className, id) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.dataset.guide = id;
        button.addEventListener('click', () => this.show(id));
        return button;
    },

    link(id) {
        const button = this.button('help-link', id);
        button.append(this.icon('arrow_forward'), this.guides.get(id).question);
        return button;
    },

    /** All words of a guide, for the search. */
    words({ question, answer, steps, tip }) {
        const parts = [question, ...answer, ...steps.flatMap(s => s.text), ...(tip || [])];
        return parts.map(p => p.text || p).join(' ').toLowerCase();
    },

    /** Show the questions that have all typed words. */
    filter() {
        const typed = this.search.value.toLowerCase().split(/\s+/);
        let found = 0;
        this.topics.querySelectorAll('section').forEach(section => {
            let any = false;
            section.querySelectorAll('.help-question').forEach(button => {
                const fits = typed.every(word => button.dataset.words.includes(word));
                button.classList.toggle('hidden', !fits);
                any = any || fits;
                found += fits;
            });
            section.classList.toggle('hidden', !any);
        });
        document.getElementById('helpNone').classList.toggle('hidden', found > 0);
    }
};
