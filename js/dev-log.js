/**
 * DevLog - collects the app's warnings and errors, for devices without a
 * console (tablets). Loaded first, so it sees the errors of all scripts.
 *
 * It always collects (the last MAX lines). Settings → Developer → "Error log
 * on screen" shows them in a box over the app. The Developer tab lists them
 * all, with Copy and Clear.
 *
 * The lines are kept in localStorage: after a crash or a reload they are
 * still there (a tablet may close the page while it sleeps).
 */
const DevLog = {
    MAX: 200,       // lines kept
    KEY: 'sportsDashcam_devLog',
    SHOWN: 6,       // lines in the box on screen
    lines: [],
    box: null,
    listeners: [],

    /** Catch console.warn, console.error and errors nobody caught. */
    install() {
        if (this.installed) return;
        this.installed = true;
        this.load();
        ['warn', 'error'].forEach(level => {
            const original = console[level].bind(console);
            console[level] = (...args) => {
                original(...args);
                this.add(level, args);
            };
        });
        window.addEventListener('error', (e) => this.add('error', [e.message, e.filename ? `(${e.filename.split('/').pop()}:${e.lineno})` : '']));
        window.addEventListener('unhandledrejection', (e) => this.add('error', ['Unhandled:', e.reason]));
    },

    /** One line: date, time, level, the text of each argument. */
    add(level, args) {
        const text = `${level === 'error' ? 'ERROR' : 'WARN'} ${args.map(a => DevLog.describe(a)).filter(Boolean).join(' ')}`;
        // The same again (e.g. each try to connect): one line, with a number
        if (text === this.lastText) this.lines.pop();
        this.repeats = text === this.lastText ? this.repeats + 1 : 1;
        this.lastText = text;
        this.lines.push(`${this.stamp()} ${text}${this.repeats > 1 ? ` (×${this.repeats})` : ''}`);
        if (this.lines.length > this.MAX) this.lines.shift();
        this.save();
        this.render();
        this.listeners.forEach(fn => fn());
    },

    /** Date and time now, like "2026-12-13 17:53:22". */
    stamp() {
        const now = new Date();
        const two = (n) => String(n).padStart(2, '0');
        return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${now.toTimeString().slice(0, 8)}`;
    },

    describe(value) {
        if (value instanceof Error) return `${value.name}: ${value.message}`;
        if (typeof value === 'string') return value;
        if (value && typeof value === 'object') {
            if (value.type && value.message) return `${value.type}: ${value.message}`;
            try {
                return JSON.stringify(value).slice(0, 300);
            } catch (error) {
                return String(value);
            }
        }
        return String(value);
    },

    text() {
        return this.lines.join('\n');
    },

    clear() {
        this.lines = [];
        this.lastText = null;
        this.save();
        this.render();
        this.listeners.forEach(fn => fn());
    },

    /** The lines of earlier pages, then a line for this page load. */
    load() {
        try {
            const saved = JSON.parse(localStorage.getItem(this.KEY) || '[]');
            if (Array.isArray(saved)) this.lines = saved.slice(-this.MAX);
        } catch (error) {
            this.lines = [];
        }
        if (this.lines.length) {
            this.lines.push(`--- Page loaded ${this.stamp()} ---`);
        }
    },

    save() {
        try {
            localStorage.setItem(this.KEY, JSON.stringify(this.lines));
        } catch (error) {
            // Storage full: the lines stay in memory
        }
    },

    /** Call `fn` when the lines change. */
    onChange(fn) {
        this.listeners.push(fn);
    },

    /** The box over the app: on or off. */
    show(on) {
        if (on && !this.box) {
            this.box = document.createElement('div');
            this.box.className = 'dev-log-box';
            this.box.id = 'devLogBox';
            document.body.appendChild(this.box);
        } else if (!on && this.box) {
            this.box.remove();
            this.box = null;
        }
        this.render();
    },

    render() {
        if (!this.box) return;
        const last = this.lines.slice(-this.SHOWN).reverse();
        this.box.textContent = last.length ? last.join('\n') : 'No warnings or errors';
        this.box.classList.toggle('has-error', this.lines.some(l => l.includes(' ERROR ')));
    }
};

DevLog.install();
