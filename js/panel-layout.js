/**
 * PanelLayout - the layout of each tab of the Studio sidebar can be changed.
 *
 * Each tab has a bar at the top with "Edit". While editing:
 * - drag a box: it moves among the boxes beside it,
 * - drag its lower right corner: it gets another size, in steps of a quarter
 *   of its normal size. Smaller: the rest of its place stays empty.
 * Nothing else reacts to a press then. "Done" ends it, "Reset" goes back to
 * the default. All is kept for each tab.
 *
 * Rows of buttons (ROWS) become a grid at the first change: 12 columns for a
 * button of the longest line (older layouts: 4), fewer where the gaps between
 * the columns would not fit. Each button gets the cells
 * where it is, so nothing moves then. Its text stays on one line if it lost
 * less than a column to the grid. Drag it to any free place, also to another line. Its
 * corner: wider or narrower by grid columns, 1 or 2 lines high (beside a
 * button 2 lines high, two buttons fit one above the other). Higher: the
 * buttons below it go down a line. Too wide for a free place: it
 * gets narrower to fit there.
 *
 * "Ungroup": the boxes whose buttons are all in rows (e.g. Phases, Events,
 * On the court) give up their frame and title. All their buttons are in one
 * grid then, to be mixed freely. "Regroup" brings the boxes back.
 *
 * The button pressed last stays selected: its size stays in view.
 *
 * Events tab: Phases, Events and "On the court" are boxes of the same level, in
 * the part that sticks to the bottom. The app draws Phases and Events in a
 * holder of their own: it steps aside (CSS: contents).
 *
 * Boxes keep their order by CSS `order` (the app keeps its own DOM order).
 * Parts that the app draws again get their place and size again.
 *
 * Tablet mode: the buttons of a row that wraps are spread evenly over its
 * lines, e.g. 6 buttons in 2 lines: 3 and 3, not 5 and 1.
 */
class PanelLayout {
    static KEY = 'sportsDashcam_panelLayout';
    static TABS = { info: 'analysisPanelInfo', draw: 'analysisPanelDraw', tag: 'analysisPanelEvents', list: 'analysisPanelList', collections: 'analysisPanelCollections', settings: 'analysisPanelSettings' };
    static CORNER = 18; // px: a press this near the lower right corner resizes
    static STEP = 0.25; // sizes: in quarters of the normal size
    static MAX = 4; // at most 4 times as wide or high
    // Buttons in lists are not single parts: they come and go with the rows
    static LISTS = '.analysis-panel-list, .analysis-results-list, .analysis-jump-list, .analysis-collections';
    static BUTTONS = 'button, .quick-field';
    static ROWS = '.analysis-group, .analysis-court-actions, .editor-tools-drawing, .follow-tools';
    static SUB = 12; // grid columns for each button: fine, so a button keeps its width
    static OLD_SUB = 4; // layouts saved before

    constructor() {
        this.saved = PanelLayout.load();
        this.styled = new Set(); // the elements with a place or size from here
        this.editing = null; // the tab id while editing
        this.drag = null;
        this.tabs = Object.values(PanelLayout.TABS).map(id => document.getElementById(id));
        this.watchers = new Map(); // tab: its MutationObservers
        this.tabs.forEach(tab => {
            tab.prepend(this.bar(tab));
            const parts = new MutationObserver(() => this.later(tab));
            parts.observe(tab, { childList: true, subtree: true });
            const shown = new MutationObserver(() => this.later(tab));
            shown.observe(tab, { attributes: true, attributeFilter: ['class'] }); // shown or hidden
            this.watchers.set(tab, [parts, shown]);
            // While editing: a press moves or sizes, it does not click
            tab.addEventListener('pointerdown', (e) => this.down(tab, e), true);
            tab.addEventListener('click', (e) => {
                if (this.editing === tab.id && !e.target.closest('.layout-edit-bar')) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }, true);
            this.apply(tab);
        });
        // Another width: the lines of buttons again
        const resized = new ResizeObserver(() => this.tabs.forEach(tab => this.later(tab)));
        this.tabs.forEach(tab => resized.observe(getComputedStyle(tab).display === 'contents' ? tab.parentElement : tab)); // "contents" has no box
        new MutationObserver(() => this.tabs.forEach(tab => this.later(tab)))
            .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); // tablet mode on or off
        window.addEventListener('pointermove', (e) => this.move(e));
        window.addEventListener('pointerup', () => this.up());
        window.addEventListener('pointercancel', () => this.up());
    }

    static load() {
        try {
            // The Events tab had another id in older versions
            const { analysisPanelTag, ...saved } = JSON.parse(localStorage.getItem(PanelLayout.KEY)) || {};
            return analysisPanelTag ? { analysisPanelEvents: analysisPanelTag, ...saved } : saved;
        } catch (error) {
            return {};
        }
    }

    save() {
        try {
            localStorage.setItem(PanelLayout.KEY, JSON.stringify(this.saved));
        } catch (error) {
            // Only a convenience
        }
    }

    /** "Edit", and while editing: a hint, "Reset" and "Done". */
    bar(tab) {
        const bar = document.createElement('div');
        bar.className = 'layout-edit-bar';
        bar.innerHTML = `
            <span class="layout-edit-hint hidden">Drag to move. Drag the corner to resize.</span>
            <button type="button" class="btn btn-secondary btn-small layout-edit-group hidden" title="All buttons of the boxes in one grid, to mix them freely">Ungroup</button>
            <button type="button" class="btn btn-secondary btn-small layout-edit-reset hidden" title="Back to the default layout of this tab">Reset</button>
            <button type="button" class="btn btn-primary btn-small layout-edit-done hidden">Done</button>
            <button type="button" class="icon-button layout-edit-start" title="Edit the layout: move and resize the boxes and buttons"><span class="material-icons">edit</span></button>`;
        bar.querySelector('.layout-edit-start').addEventListener('click', () => this.edit(tab, true));
        bar.querySelector('.layout-edit-done').addEventListener('click', () => this.edit(tab, false));
        bar.querySelector('.layout-edit-group').addEventListener('click', () => this.ungroup(tab, !this.saved[tab.id]?.ungrouped));
        bar.querySelector('.layout-edit-reset').addEventListener('click', () => {
            delete this.saved[tab.id];
            this.save();
            this.apply(tab);
        });
        return bar;
    }

    edit(tab, on) {
        if (on && this.editing && this.editing !== tab.id) this.edit(document.getElementById(this.editing), false);
        this.editing = on ? tab.id : null;
        this.selected = null;
        tab.classList.toggle('layout-editing', on);
        const bar = tab.querySelector(':scope > .layout-edit-bar');
        bar.querySelector('.layout-edit-start').classList.toggle('hidden', on);
        bar.querySelectorAll('.layout-edit-hint, .layout-edit-reset, .layout-edit-done').forEach(el => el.classList.toggle('hidden', !on));
        this.renderGroupButton(tab);
        this.mark(tab);
    }

    /** "Ungroup" or "Regroup": the button shows what a press does. Only with two boxes or more to join. */
    renderGroupButton(tab) {
        const button = tab.querySelector(':scope > .layout-edit-bar .layout-edit-group');
        const ungrouped = Boolean(this.saved[tab.id]?.ungrouped);
        button.textContent = ungrouped ? 'Regroup' : 'Ungroup';
        button.title = ungrouped ? 'The boxes back, each with its buttons' : 'All buttons of the boxes in one grid, to mix them freely';
        button.classList.toggle('hidden', this.editing !== tab.id || (!ungrouped && this.flatSections(tab).length < 2));
    }

    /** Boxes whose buttons are all in rows of buttons: these can be joined. */
    flatSections(tab) {
        return [...tab.querySelectorAll('.analysis-section')].filter(section => section.querySelector(PanelLayout.ROWS)
            && [...section.querySelectorAll(PanelLayout.BUTTONS)].every(el => el.closest(PanelLayout.ROWS)));
    }

    /** The part around all joined boxes: the grid when ungrouped. */
    flatRoot(tab, sections) {
        let root = sections[0]?.parentElement;
        while (root && root !== tab && !sections.every(section => root.contains(section))) root = root.parentElement;
        return root || tab;
    }

    /** The parts a grid places: the joined boxes and rows give their own parts. */
    gridKids(container) {
        return [...container.children].flatMap(el => (el.matches('.layout-flat, .layout-flat-row') ? this.gridKids(el) : [el]));
    }

    /**
     * Ungroup: the buttons of those boxes in one grid, each where it is now.
     * Regroup: the boxes again, their buttons in their normal places.
     */
    ungroup(tab, on) {
        const layout = this.layoutOf(tab);
        const sections = this.flatSections(tab);
        const root = this.flatRoot(tab, sections);
        const rows = sections.flatMap(section => [...section.querySelectorAll(PanelLayout.ROWS)]);
        const buttons = this.items(tab).filter(el => rows.includes(el.parentElement));
        // The grids and cells of before: not any more
        [...rows, root].forEach(el => delete layout.grid[this.key(tab, el)]);
        // A higher button stays higher
        const heights = Object.fromEntries(buttons.map(el => [this.key(tab, el), PanelLayout.lines(layout.cell[this.key(tab, el)])]).filter(([, h]) => h > 1));
        buttons.forEach(el => delete layout.cell[this.key(tab, el)]);
        if (on) {
            // Measured while the boxes are still there, then joined
            layout.ungrouped = true;
            this.toGrid(tab, root, buttons);
            // Only where the line below is free
            Object.entries(heights).forEach(([key, h]) => {
                const c = layout.cell[key];
                if (c && PanelLayout.free(layout.cell, key, { ...c, h })) c.h = h;
            });
        } else {
            delete layout.ungrouped;
        }
        this.save();
        this.apply(tab);
    }

    /** While editing: each part that can move or be sized gets a frame (CSS). */
    mark(tab) {
        tab.querySelectorAll('.layout-item').forEach(el => el.classList.remove('layout-item'));
        tab.querySelectorAll('.layout-selected').forEach(el => el.classList.remove('layout-selected'));
        if (this.editing !== tab.id) return;
        this.items(tab).forEach(el => {
            el.classList.add('layout-item');
            if (this.selected === this.key(tab, el)) el.classList.add('layout-selected');
        });
    }

    /** The boxes and buttons of a tab. */
    items(tab) {
        // Not the holder of Phases and Events: its boxes are on the level of the holder's box.
        // A box alone on its level has nothing to swap with: no box to edit.
        const holders = this.holders(tab);
        const all = [...new Set([...tab.children, ...tab.querySelectorAll('.analysis-section')])]
            .filter(el => !el.matches('.layout-edit-bar') && !holders.includes(el));
        const count = new Map();
        all.forEach(el => count.set(this.boxParent(tab, el), (count.get(this.boxParent(tab, el)) || 0) + 1));
        const boxes = all.filter(el => count.get(this.boxParent(tab, el)) > 1);
        const buttons = [...tab.querySelectorAll(PanelLayout.BUTTONS)]
            .filter(el => !el.closest(`${PanelLayout.LISTS}, .layout-edit-bar`) && !el.parentElement.closest(PanelLayout.BUTTONS));
        // Joined boxes have no place of their own: not to move
        return [...new Set([...boxes, ...buttons])].filter(el => !el.matches('.layout-flat, .layout-flat-row, .layout-flat-root'));
    }

    /** The holder of Phases and Events, drawn by the app. */
    holders(tab) {
        return [...tab.querySelectorAll('.analysis-marking > .analysis-buttons')];
    }

    /** The box a part is on the level of: for the boxes in a holder, the box around the holder. */
    boxParent(tab, el) {
        const parent = el.parentElement;
        return this.holders(tab).includes(parent) ? parent.parentElement : parent;
    }

    /** A name for an element that stays when it is drawn again. */
    static name(el) {
        if (el.id) return `#${el.id}`;
        const data = Object.entries(el.dataset).filter(([k]) => !k.startsWith('layout')).map(([k, v]) => `${k}=${v}`).join(',');
        if (data) return `[${data}]`;
        const title = el.matches('section') && el.querySelector(':scope > h3')?.textContent.trim();
        if (title) return `section:${title}`;
        if (el.matches(PanelLayout.BUTTONS)) {
            const text = el.textContent.trim().slice(0, 30);
            if (text) return `${el.tagName}:${text}`;
        }
        // Else: its class and its place among the ones with that class
        const kind = el.classList[0] || el.tagName;
        const same = [...el.parentElement.children].filter(c => (c.classList[0] || c.tagName) === kind);
        return `${kind}:${same.indexOf(el)}`;
    }

    /** The path of names from the tab down to the element. */
    key(tab, el) {
        const names = [];
        for (let node = el; node && node !== tab; node = node.parentElement) names.unshift(PanelLayout.name(node));
        return names.join('/');
    }

    /** Draw it again soon: the app changed a part. */
    later(tab) {
        if (this.pending?.has(tab)) return;
        (this.pending ??= new Set()).add(tab);
        requestAnimationFrame(() => {
            this.pending.delete(tab);
            this.apply(tab);
        });
    }

    /** The layout of a tab, made if there is none yet. */
    layoutOf(tab) {
        const layout = (this.saved[tab.id] ??= {});
        ['order', 'size', 'grid', 'cell'].forEach(part => { layout[part] ??= {}; });
        return layout;
    }

    /** The saved order and sizes on the parts that are there now. */
    apply(tab) {
        const layout = this.saved[tab.id] || {};
        const { order = {}, size = {}, grid = {}, cell = {} } = layout;
        // Parts that left this tab (or a reset): their own look again
        this.styled.forEach(el => {
            if (el.dataset.layoutTab !== tab.id) return;
            ['order', 'width', 'height', 'flex', 'max-width', 'margin-right', 'margin-bottom', 'overflow',
                'grid-column', 'grid-row', 'grid-template-columns', 'min-width', 'min-height', 'align-items', 'align-self', 'white-space', '--layout-step'].forEach(name => el.style.removeProperty(name));
            if (el.dataset.layoutFlex || el.dataset.layoutGrid) el.style.removeProperty('display');
            if (el.dataset.layoutFlex) el.style.removeProperty('flex-direction');
            el.classList.remove('layout-flat', 'layout-flat-row', 'layout-flat-root', 'layout-level');
            ['layoutFlex', 'layoutGrid', 'layoutTab', 'layoutSize'].forEach(name => delete el.dataset[name]);
            this.styled.delete(el);
        });
        const style = (el) => {
            el.dataset.layoutTab = tab.id;
            this.styled.add(el);
        };
        tab.querySelector(':scope > .layout-edit-bar').style.order = '-1';
        // Ungrouped: the boxes give their buttons to the box around them (CSS: display contents)
        if (layout.ungrouped) {
            const sections = this.flatSections(tab);
            const root = this.flatRoot(tab, sections);
            const flat = (el, name) => {
                el.classList.add(name);
                style(el);
            };
            flat(root, 'layout-flat-root');
            sections.forEach(section => {
                flat(section, 'layout-flat');
                // The parts between: around the box, and from the box down to its rows
                for (let node = section.parentElement; node !== root; node = node.parentElement) flat(node, 'layout-flat-row');
                section.querySelectorAll(PanelLayout.ROWS).forEach(row => {
                    for (let node = row; node !== section; node = node.parentElement) flat(node, 'layout-flat-row');
                });
            });
        }
        // The holders step aside
        this.holders(tab).forEach(el => {
            el.classList.add('layout-level');
            style(el);
        });
        const items = this.items(tab);
        const grids = [...new Set(items.map(el => this.gridOf(el)).filter(Boolean))].filter(el => grid[this.key(tab, el)]);
        // Boxes (and buttons outside the grids): their order
        new Set(items.map(el => this.boxParent(tab, el))).forEach(parent => {
            if (grids.includes(parent) || parent.classList.contains('layout-flat-row')) return;
            const list = order[parent === tab ? '' : this.key(tab, parent)];
            if (!list) return;
            const children = items.filter(el => this.boxParent(tab, el) === parent);
            const rank = (el) => {
                const i = list.indexOf(PanelLayout.name(el));
                return i < 0 ? list.length + children.indexOf(el) : i;
            };
            // Order works only in a flex box or a grid
            if (parent !== tab && getComputedStyle(parent).display === 'block') {
                parent.style.display = 'flex';
                parent.style.flexDirection = 'column';
                parent.dataset.layoutFlex = '1';
                style(parent);
            }
            [...children].sort((a, b) => rank(a) - rank(b)).forEach((el, i) => {
                el.style.order = String(i + 1);
                style(el);
            });
        });
        this.balance(tab, grids);
        // The grids: each button in its cell. New buttons: in the next free place.
        grids.forEach(container => {
            const { cols, sub = PanelLayout.OLD_SUB } = grid[this.key(tab, container)];
            container.style.display = 'grid';
            container.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
            container.style.alignItems = 'start'; // a higher button: the others keep their height
            container.dataset.layoutGrid = '1';
            style(container);
            container.style.setProperty('--layout-step', `${PanelLayout.geometry(container, cols).step}px`);
            const buttons = this.gridButtons(tab, container);
            // The rest (e.g. a hint, the players on the court): a line of its own. The edit bar: the first line.
            const kids = this.gridKids(container);
            const bar = kids.find(el => el.matches('.layout-edit-bar'));
            const shift = bar ? 1 : 0;
            kids.filter(el => !buttons.includes(el)).forEach(el => {
                el.style.gridColumn = '1 / -1';
                if (el === bar) el.style.gridRow = '1';
                style(el);
            });
            buttons.forEach(el => {
                style(el);
                el.style.minWidth = '0';
                const c = cell[this.key(tab, el)];
                if (!c) {
                    el.style.gridColumn = `span ${Math.min(Math.round(sub), cols)}`;
                    return;
                }
                el.style.gridColumn = `${c.c} / span ${c.w}`;
                const h = PanelLayout.lines(c);
                el.style.gridRow = `${c.r + shift} / span ${h}`;
                if (h > 1) {
                    // As high as its lines, and at least two of its own (a line below may be empty)
                    el.style.minHeight = `${2 * el.offsetHeight + (parseFloat(getComputedStyle(container).rowGap) || 0)}px`;
                    el.style.alignSelf = 'stretch';
                }
                el.dataset.layoutSize = `${PanelLayout.share(c.w / sub)} × ${h}`; // in buttons and lines
            });
            // The grid rounds a width to its columns. A button that lost a bit
            // of it: its text stays on one line, else it wrapped and got higher.
            const step = PanelLayout.geometry(container, cols).step;
            buttons.forEach(el => {
                el.style.whiteSpace = 'nowrap';
                if (el.scrollWidth > el.clientWidth + step) el.style.removeProperty('white-space');
            });
        });
        // Boxes: a share of the normal place. First measure all, then change them.
        const sized = items.filter(el => !this.gridOf(el) || !grids.includes(this.gridOf(el)))
            .map(el => ({ el, size: size[this.key(tab, el)] }))
            .filter(({ size: s }) => s && s.fw)
            .map(item => ({ ...item, box: item.el.getBoundingClientRect() }))
            .filter(({ box }) => box.width > 0);
        sized.forEach(({ el, size: s, box }) => {
            const { fw, fh = 1 } = s;
            el.style.flex = 'none';
            el.style.width = `${fw * box.width}px`;
            el.style.height = `${fh * box.height}px`;
            el.style.maxWidth = '100%';
            el.style.overflow = 'hidden';
            // Smaller: the rest of its place stays free
            if (fw < 1) el.style.marginRight = `${(1 - fw) * box.width}px`;
            if (fh < 1) el.style.marginBottom = `${(1 - fh) * box.height}px`;
            el.dataset.layoutSize = `${PanelLayout.share(fw)} × ${PanelLayout.share(fh)}`;
            style(el);
        });
        this.mark(tab);
        this.renderGroupButton(tab);
        // What changed here was done by this: no new round for it (else it runs on every frame)
        this.watchers.get(tab).forEach(watcher => watcher.takeRecords());
    }

    /**
     * The grid a button can be in: its row of buttons, or (ungrouped) the box
     * around the joined boxes. Null: not a button of a row.
     */
    gridOf(el) {
        const row = el.parentElement;
        if (!row || !row.matches(PanelLayout.ROWS) || !el.matches(PanelLayout.BUTTONS)) return null;
        return row.classList.contains('layout-flat-row') ? row.closest('.layout-flat-root') : row;
    }

    /** The buttons of a grid. */
    gridButtons(tab, container) {
        return this.items(tab).filter(el => this.gridOf(el) === container);
    }

    /** 0.5: "½", 1.25: "1¼". */
    static share(n) {
        const whole = Math.floor(n);
        const part = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[Math.round((n - whole) * 4) / 4] || '';
        return `${whole || (part ? '' : '0')}${part}`;
    }

    /**
     * Tablet mode: each row of buttons that needs more than one line gets the
     * same number of buttons in each line. Not the rows in a grid.
     */
    balance(tab, grids = []) {
        const on = document.documentElement.classList.contains('tablet-mode');
        tab.querySelectorAll(PanelLayout.ROWS).forEach(row => {
            const items = [...row.children];
            items.forEach(el => el.style.removeProperty('flex-basis'));
            if (!on || grids.includes(row) || row.classList.contains('layout-flat-row') || row.offsetParent === null) return;
            const shown = items.filter(el => el.offsetParent !== null);
            const lines = new Set(shown.map(el => el.offsetTop)).size;
            if (lines < 2) return;
            const each = Math.ceil(shown.length / lines);
            const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
            shown.forEach(el => { el.style.flexBasis = `calc((100% - ${(each - 1) * gap}px) / ${each} - 0.5px)`; });
            // Too wide for that many in a line: the lines are not as planned. Then as it was.
            if (new Set(shown.map(el => el.offsetTop)).size !== Math.ceil(shown.length / each)) shown.forEach(el => el.style.removeProperty('flex-basis'));
        });
    }

    /**
     * A row of buttons (or the joined boxes) becomes a grid: 4 columns for each
     * button of the longest line. Each button gets the cells where it is now,
     * so nothing moves or changes its size.
     */
    toGrid(tab, container, buttons = this.gridButtons(tab, container)) {
        const layout = this.layoutOf(tab);
        const key = this.key(tab, container);
        if (layout.grid[key]) return;
        const shown = buttons.filter(el => el.offsetParent !== null)
            .map(el => ({ el, box: el.getBoundingClientRect() }))
            .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left);
        const lines = [];
        shown.forEach(item => {
            const line = lines[lines.length - 1];
            if (line && item.box.top < line[0].box.bottom - 4) line.push(item);
            else lines.push([item]);
        });
        // Fine columns, but each at least twice its gap: the grid puts a gap between all of them
        const most = Math.max(1, ...lines.map(line => line.length));
        const { step, gap } = PanelLayout.geometry(container, 1);
        const fit = gap > 0 ? Math.floor(step / (2 * gap)) : Infinity;
        const cols = Math.max(most * PanelLayout.OLD_SUB, Math.min(most * PanelLayout.SUB, fit));
        layout.grid[key] = { cols, sub: cols / most };
        // Measured in its own row: joined boxes lose their padding, the buttons keep their share
        lines.forEach((line, r) => line.forEach(({ el, box }) => {
            const geom = PanelLayout.geometry(el.parentElement, cols);
            const c = Math.max(1, Math.min(cols, Math.round((box.left - geom.left) / geom.step) + 1));
            const end = Math.max(c, Math.min(cols, Math.round((box.right - geom.left + geom.gap) / geom.step)));
            layout.cell[this.key(tab, el)] = { r: r + 1, c, w: end - c + 1 };
        }));
    }

    /** Where the columns and lines of a grid are on the screen. */
    static geometry(container, cols) {
        const box = container.getBoundingClientRect();
        const cs = getComputedStyle(container);
        const left = box.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
        const top = box.top + parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth);
        const inner = container.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const gap = parseFloat(cs.columnGap) || 0;
        const rowGap = parseFloat(cs.rowGap) || 0;
        const step = (inner + gap) / cols;
        const tracks = cs.display === 'grid' ? cs.gridTemplateRows.split(' ').map(parseFloat).filter(Number.isFinite) : [];
        return {
            left,
            step,
            gap,
            colAt: (x) => Math.floor((x - left) / step) + 1,
            // Below the last line: a new line
            rowAt: (y) => {
                let start = top;
                for (let i = 0; i < tracks.length; i++) {
                    start += tracks[i] + rowGap;
                    if (y < start) return i + 1;
                }
                return tracks.length + 1;
            }
        };
    }

    /** How many lines high: 1 or 2 (older layouts: fh). */
    static lines(c) {
        return Math.min(2, Math.max(1, Math.round(c?.h ?? c?.fh ?? 1)));
    }

    /** The cells after `key` gets `place`: the buttons in its way go down, and the ones in their way too. */
    static pushDown(cells, key, place) {
        const all = { ...cells, [key]: place };
        const queue = [key];
        while (queue.length) {
            const k = queue.shift();
            const p = all[k];
            Object.keys(all).forEach(other => {
                if (other === k || other === key || PanelLayout.free({ [other]: all[other] }, k, p)) return;
                all[other] = { ...all[other], r: p.r + PanelLayout.lines(p) };
                queue.push(other);
            });
        }
        return all;
    }

    /** Would this cell overlap another button of the grid? */
    static free(cells, key, place) {
        const h = PanelLayout.lines(place);
        return Object.entries(cells).every(([k, c]) => k === key || !c
            || place.c + place.w <= c.c || c.c + c.w <= place.c || place.r + h <= c.r || c.r + PanelLayout.lines(c) <= place.r);
    }

    /** A press while editing: on a corner it sizes, else it moves. */
    down(tab, e) {
        if (this.editing !== tab.id || e.target.closest('.layout-edit-bar')) return;
        e.preventDefault();
        e.stopPropagation(); // not a tap on the button
        const items = this.items(tab);
        // The smallest part under the finger: a button before its box
        const el = items.filter(item => item.contains(e.target)).sort((a, b) => (a.contains(b) ? 1 : b.contains(a) ? -1 : 0))[0];
        if (!el) return;
        const container = this.gridOf(el);
        if (container) {
            this.toGrid(tab, container);
            this.apply(tab);
        }
        const box = el.getBoundingClientRect();
        const corner = e.clientX > box.right - PanelLayout.CORNER && e.clientY > box.bottom - PanelLayout.CORNER;
        const key = this.key(tab, el);
        this.drag = { tab, el, key, corner, x: e.clientX, y: e.clientY, w: box.width, h: box.height };
        if (container) {
            const layout = this.layoutOf(tab);
            const { cols, sub = PanelLayout.OLD_SUB } = layout.grid[this.key(tab, container)];
            const geom = PanelLayout.geometry(container, cols);
            const c = layout.cell[key] || { r: 1, c: 1, w: Math.round(sub) };
            layout.cell[key] = c;
            // Where in the button it was taken: that place stays under the finger. Its normal height: without its own share.
            Object.assign(this.drag, { container, cols, start: { ...c }, offC: geom.colAt(e.clientX) - c.c, offR: geom.rowAt(e.clientY) - c.r, unitH: box.height / PanelLayout.lines(c) });
        } else {
            // A box: its normal place is its size now, without its own share
            const s = this.saved[tab.id]?.size?.[key];
            Object.assign(this.drag, { slotW: box.width / (s?.fw || 1), slotH: box.height / (s?.fh || 1) });
        }
        el.classList.add('layout-dragging');
        this.selected = key;
        this.mark(tab);
    }

    move(e) {
        const d = this.drag;
        if (!d) return;
        e.preventDefault();
        if (d.container) this.moveInGrid(d, e);
        else if (d.corner) this.sizeBox(d, e);
        else this.moveBox(d, e);
    }

    /** A button of a grid: to another cell, or another size. */
    moveInGrid(d, e) {
        const layout = this.layoutOf(d.tab);
        const cells = Object.fromEntries(this.gridButtons(d.tab, d.container)
            .map(el => [this.key(d.tab, el), layout.cell[this.key(d.tab, el)]]).filter(([, c]) => c));
        const me = cells[d.key];
        const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
        const geom = PanelLayout.geometry(d.container, d.cols);
        let place = null;
        if (d.corner) {
            // Wider or higher only into free cells
            let w = clamp(Math.round((d.w + e.clientX - d.x + geom.gap) / geom.step), 1, d.cols - me.c + 1);
            if (!PanelLayout.free(cells, d.key, { ...me, w })) w = me.w;
            const h = (d.h + e.clientY - d.y) / d.unitH >= 1.5 ? 2 : 1;
            place = { ...me, w, h };
            delete place.fh;
            if (h === 1) delete place.h;
            if (h > 1 && !PanelLayout.free(cells, d.key, place)) {
                if (PanelLayout.lines(me) === 2 && me.w === w) return;
                Object.assign(layout.cell, PanelLayout.pushDown(cells, d.key, place));
                this.apply(d.tab);
                return;
            }
        } else {
            const r = Math.max(1, geom.rowAt(e.clientY) - d.offR);
            const c = clamp(geom.colAt(e.clientX) - d.offC, 1, d.cols);
            // Its own width, or narrower where only that much is free
            for (let w = Math.min(d.start.w, d.cols - c + 1); w >= 1 && !place; w--) {
                const tried = { ...d.start, r, c, w };
                if (PanelLayout.free(cells, d.key, tried)) place = tried;
            }
            if (!place) return;
        }
        if (me.r === place.r && me.c === place.c && me.w === place.w && PanelLayout.lines(me) === PanelLayout.lines(place) && !me.fh) return;
        layout.cell[d.key] = place;
        this.apply(d.tab);
    }

    /** A box: another size, in quarters of its normal size. */
    sizeBox(d, e) {
        const layout = this.layoutOf(d.tab);
        const snap = (n) => Math.min(PanelLayout.MAX, Math.max(PanelLayout.STEP, Math.round(n / PanelLayout.STEP) * PanelLayout.STEP));
        const fw = snap((d.w + e.clientX - d.x) / d.slotW);
        const fh = snap((d.h + e.clientY - d.y) / d.slotH);
        const old = layout.size[d.key];
        if (old?.fw === fw && old?.fh === fh) return;
        if (fw === 1 && fh === 1) delete layout.size[d.key]; // its normal size again
        else layout.size[d.key] = { fw, fh };
        this.apply(d.tab);
    }

    /** A box: to the place of the box under the finger, beside it. */
    moveBox(d, e) {
        const layout = this.layoutOf(d.tab);
        const parent = this.boxParent(d.tab, d.el);
        const items = this.items(d.tab).filter(el => this.boxParent(d.tab, el) === parent);
        const over = document.elementsFromPoint(e.clientX, e.clientY).map(node => items.find(el => el !== d.el && el.contains(node))).find(Boolean);
        // Once for each box it comes over: else the two would swap back and forth
        if (over === d.over) return;
        d.over = over;
        if (!over) return;
        const shown = [...items].sort((a, b) => Number(a.style.order || 0) - Number(b.style.order || 0) || items.indexOf(a) - items.indexOf(b));
        const from = shown.indexOf(d.el);
        const to = shown.indexOf(over);
        shown.splice(from, 1);
        shown.splice(to, 0, d.el);
        layout.order[parent === d.tab ? '' : this.key(d.tab, parent)] = shown.map(el => PanelLayout.name(el));
        this.apply(d.tab);
    }

    up() {
        const d = this.drag;
        if (!d) return;
        this.drag = null;
        d.el.classList.remove('layout-dragging');
        this.save();
    }
}
