/**
 * PresetLibrary - the presets of the Studio, kept in the settings.
 * A preset: { id, name, groups, types } (its bars and event types, see Analysis).
 * A video takes a copy: a later change of the preset does not change the video.
 */
class PresetLibrary {
    static KEY = 'sportsDashcam_presets';
    static CUSTOM_KEY = 'sportsDashcam_analysisCustom'; // the last own bars and types: { groups, types }

    /** The preset that is there from the start. */
    static soccer() {
        return PresetLibrary.clean({ id: 'soccer', name: 'Soccer / Futsal', ...Analysis.futsal() });
    }

    /** Only the known fields, as in a video. */
    static clean({ id, name, groups, types }) {
        const analysis = new Analysis({ groups, types, teams: [] });
        return { id: String(id), name: String(name || ''), groups: analysis.groups, types: analysis.types };
    }

    static load() {
        try {
            const saved = localStorage.getItem(PresetLibrary.KEY);
            if (saved) return JSON.parse(saved).map(PresetLibrary.clean);
        } catch (error) {
            console.warn('The presets are damaged:', error);
        }
        return [PresetLibrary.soccer()];
    }

    static save(presets) {
        localStorage.setItem(PresetLibrary.KEY, JSON.stringify(presets));
    }

    /** The own bars and types kept when a preset was picked, or null. */
    static loadCustom() {
        return JSON.parse(localStorage.getItem(PresetLibrary.CUSTOM_KEY));
    }

    static saveCustom({ groups, types }) {
        localStorage.setItem(PresetLibrary.CUSTOM_KEY, JSON.stringify({ groups, types }));
    }

    static same(a, b) {
        return JSON.stringify([a.groups, a.types]) === JSON.stringify([b.groups, b.types]);
    }

    /** The id of the preset with these bars and types, or '' (Custom: changed by the user). */
    static match(setup) {
        return PresetLibrary.load().find(p => PresetLibrary.same(p, setup))?.id || '';
    }

    /** `name`, or with a number when a preset has it already: "New preset 2". */
    static freeName(name, presets) {
        let free = name;
        for (let n = 2; presets.some(p => p.name === free); n++) free = `${name} ${n}`;
        return free;
    }
}

/**
 * SetupRows - the rows to change bars and event types: in the Options of the
 * Studio (AnalysisUI) and in the settings (PresetSettings). Those have
 * editSetup(edit), renderSetup() and `groupRows`, the box of the bars.
 */
class SetupRows {
    constructor() {
        this.openTypes = new Set(); // event types with all their fields shown
        this.setupFields = []; // { input, prop, get }: see bind()
    }

    /** Add something to the setup, and scroll to its new row: the last one of `selector` in `box`. */
    async addSetup(edit, box, selector) {
        await this.editSetup(edit);
        [...box().querySelectorAll(selector)].pop().scrollIntoView({ block: 'nearest' });
    }

    /** A field of the setup. `get(setup)`: its value, `set(setup, value)`: change it. */
    bind(input, get, set, prop = 'value') {
        this.setupFields.push({ input, prop, get });
        if (set) input.addEventListener('change', () => this.editSetup(s => set(s, input[prop])));
    }

    /** A bar and its event types (the end key: in the Keys dialog). */
    groupRow({ id, kind }, types) {
        const group = (s) => s.groups.find(g => g.id === id);
        const card = document.createElement('div');
        card.className = 'analysis-setup-card analysis-setup-group';
        card.dataset.group = id;
        card.innerHTML = `
            <div class="analysis-setup-row">
                <input type="text" class="analysis-name" placeholder="Bar name" title="Bar name">
                <button type="button" class="analysis-list-menu analysis-remove" title="Remove this bar and its types"><span class="material-icons">delete</span></button>
            </div>
            <div class="analysis-setup-row">
                <select class="analysis-kind" title="Kind">
                    <option value="phase">Phases: one at a time</option>
                    <option value="moment">Events: single moments</option>
                </select>
            </div>
            <div class="analysis-setup-types"></div>
            <button type="button" class="analysis-tool analysis-add-type"><span class="material-icons">add</span>Event type</button>`;
        const $ = (selector) => card.querySelector(selector);
        this.bind($('.analysis-name'), s => group(s).name, (s, v) => { group(s).name = v; });
        this.bind($('.analysis-kind'), s => group(s).kind, (s, v) => { group(s).kind = v; });
        $('.analysis-remove').addEventListener('click', () => this.editSetup(s => {
            s.groups = s.groups.filter(g => g.id !== id);
            s.types = s.types.filter(t => t.groupId !== id);
        }));
        $('.analysis-setup-types').append(...types.map(t => this.typeRow(t.id, kind, types.filter(other => other !== t))));
        $('.analysis-add-type').addEventListener('click', () => this.addSetup(s => {
            const type = { id: Analysis.newId('type'), groupId: id, name: 'New event', color: '#94a3b8', key: null, pre: null, post: null, goal: false, ask: false, opposite: null };
            this.openTypes.add(type.id);
            s.types.push(type);
        }, () => this.groupRows.querySelector(`[data-group="${id}"]`), '.analysis-setup-type'));
        return card;
    }

    /** An event type: color and name (its key: in the Keys dialog); a click on the arrow shows the rest. `others`: the types of the same bar. */
    typeRow(id, kind, others) {
        const type = (s) => s.types.find(t => t.id === id);
        const open = this.openTypes.has(id);
        const box = document.createElement('div');
        box.className = 'analysis-setup-type';
        box.innerHTML = `
            <div class="analysis-setup-row">
                <input type="color" title="Color">
                <input type="text" class="analysis-name" placeholder="Name" title="Name">
                <button type="button" class="analysis-list-menu analysis-more" title="More settings" aria-expanded="${open}"><span class="material-icons">${open ? 'expand_less' : 'expand_more'}</span></button>
            </div>
            <div class="analysis-setup-row analysis-type-more">
                <label title="Seconds of the scene before. Empty: the default from Settings → Studio">Before <input type="number" class="analysis-pre" min="0" max="300" step="1" placeholder="Default"></label>
                <label title="Seconds of the scene after. Empty: the default from Settings → Studio">After <input type="number" class="analysis-post" min="0" max="300" step="1" placeholder="Default"></label>
                <label title="After the key, pick the players (scorer, fouler)"><input type="checkbox" class="analysis-ask"> Ask who</label>
                <label class="analysis-opposite-label" title="The same phase seen by the other team (Offense ↔ Defense), for the filter">Opposite <select class="analysis-opposite"></select></label>
                <button type="button" class="analysis-tool analysis-remove"><span class="material-icons">delete</span>Remove</button>
            </div>`;
        const $ = (selector) => box.querySelector(selector);
        $('.analysis-type-more').classList.toggle('hidden', !open);
        $('.analysis-more').addEventListener('click', () => {
            if (open) this.openTypes.delete(id);
            else this.openTypes.add(id);
            this.renderSetup();
        });
        this.bind($('[type=color]'), s => type(s).color, (s, v) => { type(s).color = v; });
        this.bind($('.analysis-name'), s => type(s).name, (s, v) => { type(s).name = v; });
        this.bind($('.analysis-pre'), s => type(s).pre ?? '', (s, v) => { type(s).pre = Analysis.seconds(v); });
        this.bind($('.analysis-post'), s => type(s).post ?? '', (s, v) => { type(s).post = Analysis.seconds(v); });
        this.bind($('.analysis-ask'), s => type(s).ask, (s, v) => { type(s).ask = v; }, 'checked');
        const opposite = $('.analysis-opposite');
        opposite.add(new Option('—', ''));
        others.forEach(({ id: other }) => {
            const option = new Option('', other);
            opposite.add(option);
            this.bind(option, s => s.types.find(t => t.id === other).name, null, 'text');
        });
        this.bind(opposite, s => type(s).opposite || '', (s, v) => { type(s).opposite = v || null; });
        $('.analysis-opposite-label').classList.toggle('hidden', kind !== 'phase');
        $('.analysis-remove').addEventListener('click', () => this.editSetup(s => { s.types = s.types.filter(t => t.id !== id); }));
        return box;
    }
}

/**
 * PresetSettings - the "Presets" tab of the settings. One preset is open at a
 * time, to change its bars and event types. Each change is saved at once.
 */
class PresetSettings extends SetupRows {
    constructor(app) {
        super();
        const $ = (id) => document.getElementById(id);
        this.app = app;
        this.box = $('presetList');
        this.openId = null;
        this.restoreButton = $('presetRestore');
        $('presetAdd').addEventListener('click', () => this.add('New preset', {
            groups: [
                { id: 'phases', name: 'Phases', kind: 'phase', endKey: null },
                { id: 'events', name: 'Events', kind: 'moment', endKey: null }
            ],
            types: []
        }));
        $('presetFromStudio').addEventListener('click', () => this.add('My preset', app.editorUI.analysis.analysis || Analysis.loadSetup()));
        this.restoreButton.addEventListener('click', () => this.restore());
    }

    /** Change the presets, save them and show them, also in the Studio. */
    edit(fn) {
        const presets = PresetLibrary.load();
        fn(presets);
        PresetLibrary.save(presets);
        this.renderSetup();
        this.app.editorUI.analysis.renderSetup();
    }

    /** A new preset with these bars and types. It opens, to type its name. */
    add(name, { groups, types }) {
        this.openId = Analysis.newId('preset');
        this.edit(presets => presets.push(PresetLibrary.clean({ id: this.openId, name: PresetLibrary.freeName(name, presets), groups, types })));
        this.box.lastElementChild.querySelector('.preset-name').select();
    }

    /** Change the open preset. A bar goes with its types: asked first, there is no undo here. */
    async editSetup(edit) {
        const next = PresetLibrary.load().find(p => p.id === this.openId);
        const { groups, types } = next;
        edit(next);
        if (next.groups.length < groups.length && next.types.length < types.length
            && !(await Modal.confirm('Remove this bar and its event types from the preset?', { ok: 'Remove', danger: true }))) return;
        this.edit(presets => presets.splice(presets.findIndex(p => p.id === next.id), 1, next));
    }

    async remove({ id, name }) {
        if (!(await Modal.confirm(`Delete the preset "${name}"? Your videos keep their bars and events.`, { ok: 'Delete', danger: true }))) return;
        this.edit(presets => presets.splice(presets.findIndex(p => p.id === id), 1));
    }

    /** "Soccer / Futsal" as it was at the start. */
    async restore() {
        const { id, name } = PresetLibrary.soccer();
        const changed = PresetLibrary.load().some(p => p.id === id);
        if (changed && !(await Modal.confirm(`Your changes to the preset "${name}" will be lost.`, { ok: 'Restore', danger: true }))) return;
        this.edit(presets => {
            const at = presets.findIndex(p => p.id === id);
            presets.splice(Math.max(0, at), at < 0 ? 0 : 1, PresetLibrary.soccer());
        });
    }

    renderSetup() {
        const presets = PresetLibrary.load();
        const open = presets.find(p => p.id === this.openId);
        // The same rows: only their values, so a field keeps the focus
        const key = JSON.stringify([presets.map(p => p.id), open && [open.id, open.groups.map(g => [g.id, g.kind]), open.types.map(t => [t.id, t.groupId])], [...this.openTypes]]);
        if (key !== this.rowsKey) {
            this.rowsKey = key;
            this.setupFields = [];
            const scroller = this.box.closest('.dialog-content');
            const top = scroller.scrollTop;
            this.box.replaceChildren(...presets.map(p => this.card(p, p === open)));
            scroller.scrollTop = top;
        }
        this.setupFields.forEach(({ input, prop, get }) => { input[prop] = get(open); });
        presets.forEach((p, i) => {
            const card = this.box.children[i];
            card.querySelector('.preset-name').value = p.name;
            card.querySelector('.preset-info').textContent = p.groups.map(g => {
                const count = p.types.filter(t => t.groupId === g.id).length;
                return `${g.name}: ${count}`;
            }).join(' · ');
        });
        const soccer = PresetLibrary.soccer();
        this.restoreButton.classList.toggle('hidden', presets.some(p => p.id === soccer.id && p.name === soccer.name && PresetLibrary.same(p, soccer)));
    }

    card(preset, open) {
        const card = document.createElement('div');
        card.className = 'team-lib-card preset-card';
        card.dataset.preset = preset.id;
        card.innerHTML = `
            <div class="team-lib-head">
                <input type="text" class="preset-name" placeholder="Name" title="Name">
                <button type="button" class="icon-button preset-open" title="Bars and event types" aria-expanded="${open}"><span class="material-icons">${open ? 'expand_less' : 'expand_more'}</span></button>
                <button type="button" class="icon-button preset-copy" title="Copy this preset"><span class="material-icons">content_copy</span></button>
                <button type="button" class="icon-button preset-remove" title="Delete this preset"><span class="material-icons">delete</span></button>
            </div>
            <small class="form-hint preset-info"></small>`;
        const $ = (selector) => card.querySelector(selector);
        const now = () => PresetLibrary.load().find(p => p.id === preset.id);
        $('.preset-name').addEventListener('change', (e) => this.edit(presets => {
            const name = e.target.value.replace(/\s+/g, ' ').trim();
            const others = presets.filter(p => p.id !== preset.id);
            if (name) presets.find(p => p.id === preset.id).name = PresetLibrary.freeName(name, others); // empty: the old one stays
        }));
        $('.preset-open').addEventListener('click', () => {
            this.openId = open ? null : preset.id;
            this.renderSetup();
        });
        $('.preset-copy').addEventListener('click', () => this.add(`Copy of ${now().name}`, now()));
        $('.preset-remove').addEventListener('click', () => this.remove(now()));
        if (open) {
            this.groupRows = document.createElement('div');
            this.groupRows.append(...preset.groups.map(g => this.groupRow(g, preset.types.filter(t => t.groupId === g.id))));
            const add = document.createElement('button');
            add.type = 'button';
            add.className = 'analysis-tool preset-add-bar';
            add.innerHTML = '<span class="material-icons">add</span>Bar';
            add.addEventListener('click', () => this.addSetup(s => {
                s.groups.push({ id: Analysis.newId('group'), name: 'New bar', kind: 'moment', endKey: null });
            }, () => this.groupRows, '.analysis-setup-group'));
            card.append(this.groupRows, add);
        }
        return card;
    }
}
