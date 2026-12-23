/**
 * ContextMenu - a small menu at the mouse or finger.
 *
 *   ContextMenu.open([{ icon, text, run, disabled }], x, y); // icon: a name or an <svg>; disabled: grey
 *   ContextMenu.attach(element, (x, y) => ...); // right click or long press
 *
 * A click beside it, Escape, scrolling or a new window size closes it.
 */
const ContextMenu = {
    HOLD_MS: 500, // a press this long opens the menu
    MOVE_PX: 10, // moved further: that is scrolling, not a long press
    SCROLL_MS: 200,
    element: null,
    openedAt: 0,
    closedBy: null, // the pointerdown beside the menu that closed it
    anchor: null,
    suppressAnchor: null,

    init() {
        if (this.element) return;
        this.element = document.createElement('div');
        this.element.className = 'context-menu hidden';
        this.element.setAttribute('role', 'menu');
        document.addEventListener('pointerdown', (e) => {
            this.suppressAnchor = null;
            if (this.element.contains(e.target) || this.element.classList.contains('hidden')) return;
            const anchor = this.anchor;
            this.close();
            this.closedBy = e;
            if (anchor && anchor.contains(e.target)) this.suppressAnchor = anchor;
        }, true);
        // Tapping the same anchor button that opened the menu closes it instead of reopening
        document.addEventListener('click', (e) => {
            const anchor = this.suppressAnchor;
            this.suppressAnchor = null;
            if (anchor && anchor.contains(e.target)) {
                e.stopPropagation();
                e.preventDefault();
            }
        }, true);
        // Open: the keys belong to the menu
        window.addEventListener('keydown', (e) => {
            if (this.element.classList.contains('hidden')) return;
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            e.stopImmediatePropagation();
            if (step) {
                e.preventDefault();
                const items = [...this.element.querySelectorAll('button:not(:disabled)')];
                if (items.length) items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
            } else if (e.key === 'Escape') {
                this.close();
            }
        }, true);
        document.addEventListener('scroll', () => {
            // The end of a scroll from before the click does not count
            if (performance.now() - this.openedAt > this.SCROLL_MS) this.close();
        }, true);
        window.addEventListener('resize', () => this.close());
    },

    open(items, x, y, anchor = null) {
        this.init();
        this.anchor = anchor;
        this.element.replaceChildren(...items.map(item => {
            if (item instanceof HTMLElement) return item;
            const { icon, text, run, disabled = false } = item;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'context-menu-item';
            button.disabled = disabled;
            button.setAttribute('role', 'menuitem');
            button.innerHTML = icon.startsWith('<svg') ? icon : `<span class="material-icons">${icon}</span>`;
            button.append(I18n.t(text)); // now, not later: the place depends on the width
            button.addEventListener('click', () => {
                this.close();
                run();
            });
            return button;
        }));
        // In fullscreen only what is inside of it can be seen
        (document.fullscreenElement || document.body).appendChild(this.element);
        this.element.classList.remove('hidden');
        this.openedAt = performance.now();
        // Not over the edge of the window; if it doesn't fit below the anchor, open above it so the anchor stays visible
        const { width, height } = this.element.getBoundingClientRect();
        this.element.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
        const top = anchor && y + height > innerHeight - 8
            ? Math.max(8, anchor.getBoundingClientRect().top - height - 4)
            : Math.max(8, Math.min(y, innerHeight - height - 8));
        this.element.style.top = `${top}px`;
        this.element.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    },

    /** The button that opened it gets the event "menuclose". */
    close() {
        const { anchor } = this;
        this.anchor = null;
        this.element.classList.add('hidden');
        if (anchor) anchor.dispatchEvent(new Event('menuclose'));
    },

    /** `open(x, y)` on a right click or a long press. No click comes after a long press. */
    attach(element, open) {
        let timer = null;
        let start = null; // where the press began, null: not pressed
        let held = false;
        const show = (x, y) => {
            clearTimeout(timer);
            held = start !== null;
            open(x, y);
        };
        const stop = () => {
            clearTimeout(timer);
            start = null;
        };
        element.addEventListener('pointerdown', (e) => {
            held = false;
            if (e.button !== 0) return;
            start = { x: e.clientX, y: e.clientY };
            timer = setTimeout(() => show(e.clientX, e.clientY), this.HOLD_MS);
        });
        element.addEventListener('pointermove', (e) => {
            if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > this.MOVE_PX) stop();
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(name => element.addEventListener(name, stop));
        // Right click. Android: also its own long press.
        element.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            // No place given (e.g. a menu key): at the element
            const r = element.getBoundingClientRect();
            show(Number.isFinite(e.clientX) ? e.clientX : r.left, Number.isFinite(e.clientY) ? e.clientY : r.bottom);
        });
        element.addEventListener('click', (e) => {
            if (held) e.stopImmediatePropagation(); // also the element's own click
            held = false;
        }, true);
    }
};
