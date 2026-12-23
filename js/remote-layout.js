/**
 * RemoteLayout - a box of buttons of the phone remote: a grid, and its editing.
 * Like the layout of the Studio tabs (PanelLayout): each button has its cells
 * in a fine grid. A normal button is 4 columns wide and 2 lines high.
 *
 * While editing:
 * - drag a button to any free place, narrower where only that much is free.
 *   On another button: the two trade places (another size: the others go down).
 * - drag its lower right corner: another size. The buttons in its way go down.
 * - Events tab: tap the eye of a button to hide it. The Scenes tab has the
 *   letters for that.
 *
 * Boxes: "scenes", "tags" (the events, all in one), or grouped "tags:<bar>", one for each bar.
 * Kept on the phone, for each box: { upright: grid, sideways: grid }, and for
 * each tab (all its boxes) hidden: [id].
 * A grid: { cols, at: { id: { r, c, w, h } } }. Not there: the normal layout.
 */
class RemoteLayout {
    static CORNER = 32; // px: a press this near the lower right corner resizes
    static SUB = 4; // grid columns of a normal button
    static LINES = 2; // grid lines of a normal button
    static MAX_LINES = 8;

    /** `key`: the box. `saved`: { box or tab: layout }, changed in place. `changed()`: keep it and show all boxes again. */
    constructor(key, saved, changed) {
        this.key = key;
        [this.tab] = key.split(':');
        this.saved = saved;
        this.changed = changed;
        this.box = document.createElement('section');
        this.box.className = 'phone-remote-box';
        this.box.innerHTML = `
            <h3 class="phone-remote-box-title"></h3>
            <div class="remote-chips phone-remote-hidden"><small>Hidden:</small></div>
            <div class="phone-remote-grid"></div>`;
        [this.titleEl, this.hiddenEl, this.grid] = this.box.children;
        const { grid } = this;
        this.tiles = [];
        this.all = [];
        this.editing = false;
        this.drag = null;
        grid.addEventListener('pointerdown', (e) => this.down(e));
        window.addEventListener('pointermove', (e) => this.move(e));
        ['pointerup', 'pointercancel'].forEach(name => window.addEventListener(name, () => this.up()));
    }

    get layout() { return this.saved[this.key] || {}; }

    get hidden() { return this.saved[this.tab]?.hidden || []; }

    /** The tiles that are not hidden. */
    get shown() { return this.tiles.filter(t => !this.hidden.includes(t.id)); }

    static get way() {
        return window.innerWidth > window.innerHeight ? 'sideways' : 'upright';
    }

    /** Hide the buttons `ids` of this tab, no others. */
    setHidden(ids) {
        this.saved[this.tab] = { ...this.saved[this.tab], hidden: ids };
        this.changed();
    }

    /** The normal layout again, with all buttons of this box. */
    reset() {
        const mine = this.tiles.map(t => t.id);
        delete this.layout.upright;
        delete this.layout.sideways;
        this.setHidden(this.hidden.filter(id => !mine.includes(id)));
    }

    /**
     * `tiles`: [{ id, text, own, color, press(button) }]. own: a name of the
     * user. press: adds what a tap does. `all`: the tiles of all boxes (they
     * share the size of a normal button). `title`: of the box, or empty.
     */
    show({ title = '', tiles, all, editing }) {
        this.titleEl.textContent = title;
        this.titleEl.classList.toggle('hidden', !title);
        this.tiles = tiles;
        this.all = all;
        this.editing = editing;
        this.render();
    }

    /**
     * Buttons beside each other for `count` buttons: 1 → 1, 2 → 2, 3-4 → 2 × 2,
     * 5-6 → 2 × 3; more: 3. Sideways: 2 lines (10 → 5 × 2), more than 10: 3 lines.
     */
    static fitting(count, sideways) {
        if (count <= 2) return Math.max(1, count);
        if (sideways) return count <= 4 ? 2 : Math.ceil(count / (count > 10 ? 3 : 2));
        return count <= 6 ? 2 : 3;
    }

    /** Normal buttons beside each other, now. */
    get fitting() {
        return RemoteLayout.fitting(this.all.filter(t => !this.hidden.includes(t.id)).length, RemoteLayout.way === 'sideways');
    }

    // ── Cells ──────────────────────────────────────────────────────────────

    static overlap(a, b) {
        return a.c < b.c + b.w && b.c < a.c + a.w && a.r < b.r + b.h && b.r < a.r + a.h;
    }

    static isFree(at, id, place) {
        return Object.entries(at).every(([other, cell]) => other === id || !RemoteLayout.overlap(cell, place));
    }

    /** The first free place of the normal size. */
    static firstFree(at, cols) {
        for (let r = 1; ; r++) {
            for (let c = 1; c + RemoteLayout.SUB - 1 <= cols; c++) {
                const place = { r, c, w: RemoteLayout.SUB, h: RemoteLayout.LINES };
                if (RemoteLayout.isFree(at, null, place)) return place;
            }
        }
    }

    /** `id` gets `place`: the buttons in its way go down, and the ones in their way too. Their order stays. */
    static pushDown(at, id, place) {
        const all = { [id]: place };
        const others = Object.entries(at).filter(([other]) => other !== id).sort(([, a], [, b]) => a.r - b.r);
        others.forEach(([other, cell]) => {
            let { r } = cell;
            for (let hit = true; hit;) {
                hit = Object.values(all).find(c => RemoteLayout.overlap(c, { ...cell, r }));
                if (hit) r = hit.r + hit.h;
            }
            all[other] = { ...cell, r };
        });
        return all;
    }

    /** Without the lines that no button is in. */
    static compact(at) {
        const cells = Object.values(at);
        const used = (r) => cells.some(cell => cell.r <= r && r < cell.r + cell.h);
        const gone = (r) => Array.from({ length: r - 1 }, (_, i) => i + 1).filter(line => !used(line)).length;
        return Object.fromEntries(Object.entries(at).map(([id, cell]) => [id, { ...cell, r: cell.r - gone(cell.r) }]));
    }

    /** The grid now: { cols, at }. Saved, or the normal one. New buttons get the first free place. */
    cells() {
        const { way } = RemoteLayout;
        const ids = this.shown.map(t => t.id);
        const saved = this.layout[way];
        const known = saved && ids.some(id => saved.at[id]) ? saved : null;
        const cols = known ? known.cols : this.fitting * RemoteLayout.SUB;
        const at = {};
        const free = [];
        ids.forEach(id => {
            const cell = known?.at[id];
            // Its place can be taken by now, e.g. it was away in another preset
            if (cell && RemoteLayout.isFree(at, id, cell)) at[id] = cell;
            else free.push(id);
        });
        // The order of the other way of holding the phone, if there is one
        const other = this.layout[way === 'sideways' ? 'upright' : 'sideways']?.at || {};
        const place = (id) => (other[id] ? other[id].r * 100 + other[id].c : Infinity);
        free.sort((a, b) => (place(a) === place(b) ? 0 : place(a) - place(b)));
        free.forEach(id => { at[id] = RemoteLayout.firstFree(at, cols); });
        return { cols, at: RemoteLayout.compact(at) };
    }

    // ── Drawing ────────────────────────────────────────────────────────────

    render() {
        this.drag = null;
        this.grid.innerHTML = '';
        this.grid.classList.toggle('editing', this.editing);
        this.grid.classList.toggle('events', this.tab === 'tags');
        this.shown.forEach(tile => this.grid.appendChild(this.button(tile)));
        this.renderHidden();
        this.arrange();
    }

    button({ id, text, own, color, press }) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'phone-remote-tile';
        button.dataset.id = id;
        button.textContent = text;
        button.toggleAttribute('data-no-i18n', Boolean(own));
        if (this.tab === 'tags') TimeshiftPlayer.paintEvent(button, color);
        else if (color) button.style.setProperty('--scene-color', color);
        if (!this.editing) {
            press(button);
        } else if (this.tab === 'tags') {
            const eye = document.createElement('span');
            eye.className = 'material-icons phone-remote-eye';
            eye.textContent = 'visibility';
            button.appendChild(eye);
        }
        return button;
    }

    /** The hidden buttons of this tab: a tap brings one back. */
    renderHidden() {
        const tiles = this.tiles.filter(t => this.hidden.includes(t.id));
        this.hiddenEl.classList.toggle('hidden', !this.editing || tiles.length === 0);
        this.hiddenEl.querySelectorAll('button').forEach(button => button.remove());
        tiles.forEach(({ id, text, color }) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'remote-chip';
            chip.title = 'Show this button again';
            chip.textContent = text;
            chip.style.setProperty('--chip-color', color);
            chip.addEventListener('click', () => this.setHidden(this.hidden.filter(h => h !== id)));
            this.hiddenEl.appendChild(chip);
        });
    }

    /** Each button in its cells. Also when the phone turns. */
    arrange({ cols, at } = this.cells()) {
        // While editing: room for one more line of buttons
        const lines = Math.max(...Object.values(at).map(({ r, h }) => r + h - 1), 1) + (this.editing ? RemoteLayout.LINES : 0);
        this.lines = this.drag ? Math.max(this.lines, lines) : lines;
        this.grid.style.setProperty('--columns', cols);
        this.box.style.setProperty('--lines', this.lines);
        [...this.grid.children].forEach(button => {
            const { r, c, w, h } = at[button.dataset.id];
            button.style.gridArea = `${r} / ${c} / span ${h} / span ${w}`;
        });
    }

    // ── Editing ────────────────────────────────────────────────────────────

    down(e) {
        const button = e.target.closest('.phone-remote-tile');
        if (!this.editing || !button) return;
        e.preventDefault();
        const { id } = button.dataset;
        if (e.target.closest('.phone-remote-eye')) {
            this.setHidden([...this.hidden, id]);
            return;
        }
        const box = button.getBoundingClientRect();
        const start = this.cells();
        const cell = start.at[id];
        const gap = parseFloat(getComputedStyle(this.grid).columnGap);
        this.drag = {
            id, button, start, cell, x: e.clientX, y: e.clientY,
            resize: box.right - e.clientX < RemoteLayout.CORNER && box.bottom - e.clientY < RemoteLayout.CORNER,
            // One column and one line, with the gap: as at the press, also when lines are added
            step: [(box.width + gap) / cell.w, (box.height + gap) / cell.h],
            // The cell under the finger
            finger: [cell.c + Math.floor((e.clientX - box.left) / ((box.width + gap) / cell.w)), cell.r + Math.floor((e.clientY - box.top) / ((box.height + gap) / cell.h))],
            at: start.at
        };
        button.classList.add('dragged');
    }

    /** Always from the layout at the press: a way back undoes what was pushed. */
    move(e) {
        if (!this.drag) return;
        const { start, x, y, step, resize } = this.drag;
        const dc = Math.round((e.clientX - x) / step[0]);
        const dr = Math.round((e.clientY - y) / step[1]);
        this.drag.at = resize ? this.sized(dc, dr) : this.moved(dc, dr);
        this.arrange({ cols: start.cols, at: this.drag.at });
    }

    sized(dc, dr) {
        const { id, cell, start: { cols, at } } = this.drag;
        const w = Math.max(1, Math.min(cols - cell.c + 1, cell.w + dc));
        const h = Math.max(1, Math.min(RemoteLayout.MAX_LINES, cell.h + dr));
        return RemoteLayout.pushDown(at, id, { ...cell, w, h });
    }

    moved(dc, dr) {
        const { id, cell, finger, start: { cols, at } } = this.drag;
        const place = { ...cell, r: Math.max(1, cell.r + dr), c: Math.max(1, Math.min(cols - cell.w + 1, cell.c + dc)) };
        if (RemoteLayout.isFree(at, id, place)) return { ...at, [id]: place };
        const under = { c: finger[0] + dc, r: finger[1] + dr, w: 1, h: 1 };
        const over = Object.keys(at).find(other => other !== id && RemoteLayout.overlap(at[other], under));
        if (over) {
            const there = at[over];
            if (there.w === cell.w && there.h === cell.h) return { ...at, [id]: there, [over]: cell };
            return RemoteLayout.pushDown(at, id, { ...place, r: there.r });
        }
        // Narrower, where only that much is free
        for (let w = cell.w - 1; w >= 1; w--) {
            if (RemoteLayout.isFree(at, id, { ...place, w })) return { ...at, [id]: { ...place, w } };
        }
        return this.drag.at;
    }

    up() {
        if (!this.drag) return;
        const { start: { cols }, at } = this.drag;
        const { way } = RemoteLayout;
        // The places of buttons that are not here now (another preset) are kept
        this.saved[this.key] = { ...this.layout, [way]: { cols, at: { ...this.layout[way]?.at, ...RemoteLayout.compact(at) } } };
        this.changed();
    }
}
