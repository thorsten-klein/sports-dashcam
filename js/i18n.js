/**
 * I18n - the app in English or German.
 *
 * All texts are written in English. In another language, the page and all
 * that the app adds later are translated with one dictionary (js/i18n-de.js):
 * text, title, placeholder and aria-label. In English nothing happens.
 *
 *   I18n.lang            // 'en' or 'de'
 *   I18n.t('Settings')   // 'Einstellungen' in German
 *   I18n.set('de')       // save it; the app loads again
 *
 * Keys with {0}, {1} ... are patterns: 'Tag {0} at {1}' also fits 'Tag B at 0:04'.
 * A text that needs another word in one place: <span data-i18n="Settings (sidebar)">Settings</span>.
 * Material icon names, typed text and [data-no-i18n] stay as they are.
 */
const I18n = {
    KEY: 'sportsDashcam_language',
    LANGS: ['en', 'de'],
    ATTRS: ['title', 'placeholder', 'aria-label'],
    SKIP: '.material-icons, .material-icons-outlined, script, style, textarea, svg, code, pre, .live-stats, [contenteditable="true"], [data-no-i18n]',
    lang: 'en',
    dicts: {},
    exact: new Map(),
    missing: new Set(), // texts with words and no translation: to find what is left (tests)
    done: new Set(), // translated texts: seen again, they are not missing
    patterns: [], // { prefix, re, out }

    /** Add texts for a language: { English: translation }. */
    add(lang, entries) {
        this.dicts[lang] = Object.assign(this.dicts[lang] || {}, entries);
    },

    /** The saved language; none saved: the browser's, if we have it. */
    saved() {
        const saved = localStorage.getItem(this.KEY);
        if (this.LANGS.includes(saved)) return saved;
        return /^de\b/i.test(navigator.language) ? 'de' : 'en';
    },

    /** Save the language and load the app again in it. */
    set(lang) {
        if (!this.LANGS.includes(lang)) return;
        localStorage.setItem(this.KEY, lang);
        if (lang !== this.lang) location.reload();
    },

    /** Pick the language, translate the page and all that comes later. */
    init() {
        this.lang = this.saved();
        document.documentElement.lang = this.lang;
        const dict = this.dicts[this.lang];
        if (this.lang === 'en' || !dict) return;
        Object.entries(dict).forEach(([key, value]) => {
            this.done.add(this.norm(value));
            if (!/\{\d\}/.test(key)) {
                this.exact.set(this.norm(key), value);
                return;
            }
            const parts = key.split(/(\{\d\})/);
            const source = parts.map(p => (/^\{\d\}$/.test(p) ? '(.+?)' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
            const order = parts.filter(p => /^\{\d\}$/.test(p)).map(p => Number(p[1]));
            this.patterns.push({ prefix: parts[0], re: new RegExp(`^${source}$`, 's'), order, out: value });
        });
        // The longest prefix first, then the most fixed text: the most exact pattern wins
        const fixed = p => p.re.source.replace(/\(\.\+\?\)/g, '').length;
        this.patterns.sort((a, b) => b.prefix.length - a.prefix.length || fixed(b) - fixed(a));
        this.translateTree(document.body);
        new MutationObserver(changes => this.changed(changes)).observe(document.body, {
            childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: this.ATTRS
        });
    },

    norm(text) {
        return text.replace(/\s+/g, ' ').trim();
    },

    /** The translation of `text`; none: `text` itself. */
    t(text) {
        if (this.lang === 'en' || typeof text !== 'string') return text;
        const key = this.norm(text);
        if (!key) return text;
        const done = this.exact.get(key);
        if (done !== undefined) return this.keepSpace(text, done);
        for (const p of this.patterns) {
            if (!key.startsWith(p.prefix)) continue;
            const m = p.re.exec(key);
            if (!m) continue;
            const values = m.slice(1);
            const out = p.out.replace(/\{(\d)\}/g, (_, i) => {
                const v = values[p.order.indexOf(Number(i))] ?? '';
                return this.exact.get(v) ?? v;
            });
            this.done.add(this.norm(out));
            return this.keepSpace(text, out);
        }
        // A known text with a key hint: 'Draw (D)' → 'Zeichnen (D)'
        const hint = /^(.+?)( \([^()]+\))$/.exec(key);
        if (hint && this.exact.has(hint[1])) return this.keepSpace(text, this.exact.get(hint[1]) + hint[2]);
        if (/[A-Za-z]{3}/.test(key) && !this.isDone(key)) this.missing.add(key);
        return text;
    },

    /** `text` is already translated, or made by the app from a translated text. */
    isDone(text) {
        if (this.done.has(text)) return true;
        const stem = /^(.+?) \([^()]+\)$/.exec(text)?.[1];
        if (stem && this.done.has(stem)) return true;
        return [...this.done].some(d => d.startsWith(text + ' ('));
    },

    /** `out` with the spaces before and after of `text`. */
    keepSpace(text, out) {
        const [, before, , after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
        return before + out + after;
    },

    skipped(el) {
        return Boolean(el?.closest?.(this.SKIP));
    },

    /** A textarea's text is typed by the user; its placeholder is ours. */
    attrsSkipped(el) {
        return el.tagName === 'TEXTAREA' ? this.skipped(el.parentElement) : this.skipped(el);
    },

    translateText(node) {
        // Already taken out again (e.g. an icon name replaced at once): nothing to do
        if (!node.parentElement || this.skipped(node.parentElement)) return;
        const key = node.parentElement?.dataset.i18n;
        if (key) {
            const out = this.t(key);
            if (out !== key && out !== node.nodeValue) node.nodeValue = out;
            return;
        }
        const out = this.t(node.nodeValue);
        if (out !== node.nodeValue) node.nodeValue = out;
    },

    translateAttrs(el) {
        this.ATTRS.forEach(name => {
            const value = el.getAttribute(name);
            if (!value) return;
            const out = this.t(value);
            if (out !== value) el.setAttribute(name, out);
        });
    },

    translateTree(root) {
        if (root.nodeType === Node.TEXT_NODE) {
            this.translateText(root);
            return;
        }
        if (root.nodeType !== Node.ELEMENT_NODE) return;
        if (!this.attrsSkipped(root)) this.translateAttrs(root);
        if (this.skipped(root)) return;
        root.querySelectorAll('[title], [placeholder], [aria-label]').forEach(el => {
            if (!this.attrsSkipped(el)) this.translateAttrs(el);
        });
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) this.translateText(node);
    },

    changed(changes) {
        changes.forEach(c => {
            if (c.type === 'childList') c.addedNodes.forEach(n => this.translateTree(n));
            else if (c.type === 'characterData') this.translateText(c.target);
            else if (c.type === 'attributes' && !this.attrsSkipped(c.target)) this.translateAttrs(c.target);
        });
    }
};
