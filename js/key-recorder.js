/**
 * KeyNames - the name of a key pressed with Shift. The browser only tells the
 * character, e.g. "*" on a German keyboard. Shown is the key: "Shift + +".
 */
class KeyNames {
    static SHIFTED_KEY = 'sportsDashcam_shiftedKeys'; // { character: the key it is on }
    static plain = new Map(); // code of a key -> its character without Shift
    // For browsers that do not tell the layout: code + character -> key. German, and plus and minus of US
    static KNOWN = { 'Equal+': '=', 'Minus_': '-', 'BracketRight*': '+', "Backslash'": '#', 'Comma;': ',', 'Period:': '.', 'Slash_': '-', 'Minus?': 'ß', 'IntlBackslash>': '<' };

    static start() {
        // Chrome and Edge know the layout. All browsers: learn from the keys pressed
        navigator.keyboard?.getLayoutMap?.().then(map => map.forEach((key, code) => {
            if (!KeyNames.plain.has(code)) KeyNames.plain.set(code, key);
        })).catch(() => {});
        window.addEventListener('keydown', (e) => {
            if (e.key?.length === 1 && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) KeyNames.plain.set(e.code, e.key);
        }, true);
    }

    /** The character of the key without Shift, or null: no Shift, a letter, or not known. */
    static base({ key, code, shiftKey }) {
        if (!shiftKey || key?.length !== 1 || key === ' ' || key.toLowerCase() !== key.toUpperCase()) return null;
        const digit = /^Digit(\d)$/.exec(code)?.[1];
        const base = KeyNames.plain.get(code) || KeyNames.KNOWN[code + key] || digit;
        return base && base !== key ? base : null;
    }

    /** "Shift+7", and "Shift + +" or "Shift + -" for plus and minus. */
    static join(parts) {
        return parts.join(parts.length > 1 && /^[+-]$/.test(parts.at(-1)) ? ' + ' : '+');
    }

    /** Shift or Ctrl with the plus or minus key, on any layout: "shift++", "ctrl+-". Else null. */
    static plusMinus(e) {
        const ctrl = e.ctrlKey || e.metaKey;
        if (!ctrl && !e.shiftKey) return null;
        // US keyboard: plus is on the "=" key. With Ctrl it counts without Shift, as in browsers
        const key = ctrl && e.key === '=' ? '+' : e.key;
        const sign = [key, KeyNames.base(e)].find(k => k === '+' || k === '-');
        return sign ? `${ctrl ? 'ctrl' : 'shift'}+${sign}` : null;
    }

    /** A stored character that is Shift with plus or minus: as "shift++". To find a key used twice. */
    static same(key) {
        const base = KeyNames.shifted()[key];
        const sign = base && [key, base].find(k => k === '+' || k === '-');
        return sign ? `shift+${sign}` : key;
    }

    static shifted() {
        return JSON.parse(localStorage.getItem(KeyNames.SHIFTED_KEY) || '{}');
    }

    /** A key was picked that is stored as its character only: keep which key it is on. */
    static keep(e) {
        const { [e.key]: old, ...others } = KeyNames.shifted();
        const base = KeyNames.base(e);
        if (base || old) localStorage.setItem(KeyNames.SHIFTED_KEY, JSON.stringify(base ? { ...others, [e.key]: base } : others));
    }

    /** A character as shown: "Shift + +" for "*", if it was picked that way. */
    static show(key) {
        const same = KeyNames.same(key);
        const [, mod, sign] = /^(shift|ctrl)\+([+-])$/.exec(same) || [];
        if (sign) return KeyNames.join([mod === 'ctrl' ? 'Ctrl' : 'Shift', sign]);
        const base = KeyNames.shifted()[key];
        return base ? KeyNames.join(['Shift', base.toUpperCase()]) : key.toUpperCase();
    }
}

/**
 * KeyRecorder - the small dialog to set one hotkey: it shows the key that is
 * pressed and what is wrong with it (e.g. used already). Nothing changes
 * before a click on Apply. Escape closes it.
 */
class KeyRecorder {
    constructor() {
        this.dialog = document.getElementById('keyDialog');
        this.name = document.getElementById('keyDialogName');
        this.shown = document.getElementById('keyDialogKey');
        this.error = document.getElementById('keyDialogError');
        this.apply = document.getElementById('keyDialogApply');
        this.none = document.getElementById('keyDialogNone');
        this.resolve = null;
        this.apply.addEventListener('click', () => this.finish({ key: this.key }));
        this.none.addEventListener('click', () => this.finish({ key: null }));
        document.getElementById('keyDialogCancel').addEventListener('click', () => this.finish(null));
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.finish(null); });
        // On window: before all other keys
        window.addEventListener('keydown', (e) => this.onKey(e), true);
    }

    get isOpen() {
        return Boolean(this.resolve);
    }

    /**
     * Resolves with { key } on Apply (null: no key), or null on Cancel.
     * `name`: what the key is for. `current`: its key now, as text.
     * `read(event)`: the key pressed, or null: it cannot be used here.
     * `show(key)`: it as text. `problem(key)`: what is wrong with it, or null.
     * `none`: "No key" can be picked.
     */
    open({ name, current, read, show, problem, none = true }) {
        Object.assign(this, { read, show, problem, key: null });
        this.name.textContent = name;
        this.shown.textContent = current || '—';
        this.error.textContent = '';
        this.apply.disabled = true;
        this.none.classList.toggle('hidden', !none);
        this.dialog.classList.add('active');
        document.activeElement.blur(); // Space shall not press the button clicked before
        return new Promise(resolve => { this.resolve = resolve; });
    }

    finish(result) {
        if (!this.isOpen) return;
        const { resolve } = this;
        this.resolve = null;
        this.dialog.classList.remove('active');
        resolve(result);
    }

    onKey(e) {
        if (!this.isOpen) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === 'Escape') {
            this.finish(null);
            return;
        }
        if (['Control', 'Alt', 'AltGraph', 'Shift', 'Meta'].includes(e.key)) return; // the key itself comes next
        this.key = this.read(e);
        const problem = this.key === null ? 'This key cannot be used here.' : this.problem(this.key);
        this.shown.textContent = this.key === null ? '—' : this.show(this.key);
        this.error.textContent = problem || '';
        this.apply.disabled = Boolean(problem);
    }
}
