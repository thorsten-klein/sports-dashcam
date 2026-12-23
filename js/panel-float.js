/**
 * PanelFloat - tabs of the Studio sidebar can float, each in its own window.
 *
 * The small button under the pin detaches the tab that is open. Its window lies
 * over the Studio: its top bar moves it, its corner sizes it, −/+ make its
 * buttons smaller or bigger, and its last button puts it back into the sidebar.
 * The other tabs stay in the sidebar. Its opener on the rail shows or hides
 * the window. All is kept for next time.
 */
class PanelFloat {
    static KEY = 'sportsDashcam_panelFloats';
    static ZOOMS = [0.8, 0.9, 1, 1.15, 1.3, 1.5];
    static MIN_WIDTH = 240;
    static MIN_HEIGHT = 160;
    static GRAB = 60; // px of a window that stay in the Studio when moved out
    static TITLES = { info: 'Info', draw: 'Draw', scene: 'Events', list: 'List', collections: 'Collections', settings: 'Settings' };

    /** `ui`: the AnalysisUI. Its tabs, and its sidebar to show or hide. */
    constructor(ui) {
        this.ui = ui;
        this.main = ui.editor.main;
        this.panel = document.getElementById('analysisPanel');
        this.windows = new Map(); // tab: its window
        this.front = 30; // z-index of the window in front
        document.getElementById('analysisPanelDetach').addEventListener('click', () => {
            if (this.ui.panelTab) this.detach(this.ui.panelTab);
        });
        this.loading = true; // no saves while the saved windows come back
        Object.entries(PanelFloat.load()).forEach(([tab, saved]) => {
            if (PanelFloat.TITLES[tab]) this.detach(tab, saved || {});
        });
        this.loading = false;
        const again = () => this.placeAll();
        window.addEventListener('resize', again);
        document.addEventListener('fullscreenchange', again);
        document.addEventListener('editormaximize', again);
    }

    static load() {
        try {
            const saved = JSON.parse(localStorage.getItem(PanelFloat.KEY));
            return saved && typeof saved === 'object' ? saved : {};
        } catch (error) {
            return {};
        }
    }

    save() {
        if (this.loading) return;
        const all = {};
        this.windows.forEach((w, tab) => {
            all[tab] = { ...(w.rect || {}), zoom: PanelFloat.ZOOMS[w.zoom], shown: w.shown };
        });
        localStorage.setItem(PanelFloat.KEY, JSON.stringify(all));
    }

    static tabElement(tab) {
        return document.getElementById(`analysisPanel${tab[0].toUpperCase()}${tab.slice(1)}`);
    }

    isFloating(tab) {
        return this.windows.has(tab);
    }

    /** Its window is there and shown. */
    isShown(tab) {
        return Boolean(this.windows.get(tab)?.shown);
    }

    /** `tab` if it is in the sidebar, else the first tab that is (null: none). */
    docked(tab) {
        if (tab && !this.isFloating(tab)) return tab;
        return Object.keys(PanelFloat.TITLES).find(name => !this.isFloating(name)) || null;
    }

    /** Move a tab out of the sidebar into its own window. `saved`: its last place, size and so on. */
    detach(tab, saved = null) {
        if (this.isFloating(tab)) return;
        const content = PanelFloat.tabElement(tab);
        const win = document.createElement('div');
        win.className = 'analysis-panel analysis-float';
        win.dataset.float = tab;
        win.innerHTML = `
            <div class="analysis-float-bar" title="Drag: move the window">
                <span class="material-icons">drag_indicator</span>
                <span class="analysis-float-title">${PanelFloat.TITLES[tab]}</span>
                <span class="analysis-float-tools">
                    <button type="button" class="analysis-float-smaller" title="Smaller buttons">−</button>
                    <button type="button" class="analysis-float-bigger" title="Bigger buttons">+</button>
                    <button type="button" class="analysis-float-attach" title="Back into the sidebar"><span class="material-icons">input</span></button>
                </span>
            </div>
            <div class="analysis-float-body"></div>
            <div class="analysis-float-corner" title="Drag: size of the window"><span class="material-icons">south_east</span></div>`;
        const $ = (selector) => win.querySelector(selector);
        $('.analysis-float-body').append(content);
        content.classList.remove('hidden');
        this.main.append(win);
        const rect = ['x', 'y', 'w', 'h'].every(k => Number.isFinite(saved?.[k])) ? { x: saved.x, y: saved.y, w: saved.w, h: saved.h } : null;
        const zoom = PanelFloat.ZOOMS.indexOf(saved?.zoom);
        const w = { tab, win, content, rect, zoom: zoom < 0 ? PanelFloat.ZOOMS.indexOf(1) : zoom, shown: saved?.shown !== false };
        this.windows.set(tab, w);

        this.drag(w, $('.analysis-float-bar'), (start, dx, dy) => ({ ...start, x: start.x + dx, y: start.y + dy }));
        this.drag(w, $('.analysis-float-corner'), (start, dx, dy) => ({ ...start, w: start.w + dx, h: start.h + dy }));
        $('.analysis-float-smaller').addEventListener('click', () => this.setZoom(w, w.zoom - 1));
        $('.analysis-float-bigger').addEventListener('click', () => this.setZoom(w, w.zoom + 1));
        $('.analysis-float-attach').addEventListener('click', () => this.attach(tab));
        win.addEventListener('pointerdown', () => this.toFront(w), true);
        this.setZoom(w, w.zoom);
        this.show(tab, w.shown);

        // The sidebar shows another tab; none left: it hides
        if (!this.loading) {
            const next = this.docked(this.ui.panelTab);
            this.ui.showPanelTab(next);
            if (!next) this.ui.setPanel(false);
            this.save();
        }
    }

    /** Back into the sidebar, at its place among the tabs, and open there. */
    attach(tab) {
        const w = this.windows.get(tab);
        if (!w) return;
        this.windows.delete(tab);
        const names = Object.keys(PanelFloat.TITLES);
        const after = names.slice(names.indexOf(tab) + 1).map(PanelFloat.tabElement).find(el => el.parentElement === this.panel);
        this.panel.insertBefore(w.content, after || null);
        w.win.remove();
        this.save();
        this.ui.showPanelTab(tab);
        this.ui.setPanel(true);
    }

    /** Show or hide the window of a tab. */
    show(tab, on) {
        const w = this.windows.get(tab);
        w.shown = on;
        w.win.classList.toggle('hidden', !on);
        if (on) {
            this.toFront(w);
            this.place(w);
        }
        this.ui.markOpeners();
    }

    toggle(tab) {
        this.show(tab, !this.isShown(tab));
        this.save();
    }

    toFront(w) {
        if (w.win.style.zIndex === String(this.front)) return;
        this.front += 1;
        w.win.style.zIndex = String(this.front);
    }

    /**
     * Where a window may be, on the screen: the Studio below the top bar,
     * or all of the window when it is big. Never over the rail: its openers stay free.
     */
    bounds() {
        const full = this.main.classList.contains('maximized');
        // QuickDraw and the Studio move `main` between hosts: the one it is in now
        const box = full ? { left: 0, top: 0, right: innerWidth } : this.main.parentElement.getBoundingClientRect();
        const rail = document.getElementById('analysisOpeners').getBoundingClientRect();
        const right = Math.min(innerWidth, box.right, rail.width ? rail.left : Infinity);
        return { left: Math.max(0, box.left), top: Math.max(0, box.top), right, bottom: innerHeight };
    }

    /** First time: over the left of the video, the sidebar stays free; the next ones a bit lower and right. */
    defaultRect() {
        const { left, top, right, bottom } = this.bounds();
        const step = 30 * (this.windows.size - 1);
        const w = Math.min(380, Math.max(PanelFloat.MIN_WIDTH, (right - left) / 3));
        const h = Math.max(PanelFloat.MIN_HEIGHT, (bottom - top) * 0.7);
        return { x: left + 40 + step, y: top + 40 + step, w, h };
    }

    /** Keep it inside the Studio, at least its size, and show it there. */
    place(w) {
        const { left, top, right, bottom } = this.bounds();
        if (right <= left || !w.shown) return; // hidden: when it shows
        const rect = { ...(w.rect || this.defaultRect()) };
        rect.w = Math.round(Math.min(Math.max(rect.w, PanelFloat.MIN_WIDTH), right - left));
        rect.h = Math.round(Math.min(Math.max(rect.h, PanelFloat.MIN_HEIGHT), bottom - top));
        rect.x = Math.round(Math.min(Math.max(rect.x, left + PanelFloat.GRAB - rect.w), right - PanelFloat.GRAB));
        rect.y = Math.round(Math.min(Math.max(rect.y, top), bottom - 40));
        w.rect = rect;
        Object.assign(w.win.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
    }

    placeAll() {
        this.windows.forEach(w => this.place(w));
    }

    /** Drag a handle: `next(start, dx, dy)` gives the new place and size. */
    drag(w, handle, next) {
        let start = null;
        const end = () => {
            if (!start) return;
            start = null;
            this.save();
        };
        handle.addEventListener('pointerdown', (e) => {
            if (e.target.closest('button')) return;
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            start = { x0: e.clientX, y0: e.clientY, rect: { ...w.rect } };
        });
        handle.addEventListener('pointermove', (e) => {
            if (!start) return;
            if (e.buttons === 0) { // its "up" was lost (outside of the window)
                end();
                return;
            }
            w.rect = next(start.rect, e.clientX - start.x0, e.clientY - start.y0);
            this.place(w);
        });
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    }

    /** −/+: the size of the buttons in a window. */
    setZoom(w, index) {
        w.zoom = Math.min(PanelFloat.ZOOMS.length - 1, Math.max(0, index));
        w.win.style.setProperty('--panel-zoom', String(PanelFloat.ZOOMS[w.zoom]));
        w.win.querySelector('.analysis-float-smaller').disabled = w.zoom === 0;
        w.win.querySelector('.analysis-float-bigger').disabled = w.zoom === PanelFloat.ZOOMS.length - 1;
        this.save();
    }
}
