/**
 * MetadataImport - bring the data of another video (or of a metadata file) into
 * a video, in two steps (the list of step 1 also picks what "Reset metadata" deletes):
 *   1. what to import: a list to unfold, from all events down to a single one;
 *   2. the offset: the video, below it bars with what comes in, and a list of all
 *      items with both times: in the other video and in this one. Click on an
 *      item, change the offset, and see if it fits.
 *
 * An import only adds. Something imported before (the same id) is replaced.
 * "Keep in sync": the Studio data goes through VideoLinks, the rest is copied once.
 *
 * What came in is kept in the store "sync" as { clipId: 'import:<clip>', import: [...] },
 * one for each video or file it came from:
 *   { source, from, offset, items: { [key]: { time, shown, record, sound } } }
 * `time`: in the other video; `shown`: in this one, null: outside of it (then its
 * `record` waits here, a voice with its `sound`). So the offset can be changed later, and nothing gets lost.
 */
class MetadataImport {
    static PREFIX = 'import:';
    static LATER = 'Nothing here yet. What you add later is synced.';
    static SYNCED = ['phases', 'events', 'lineups', 'collections'];

    constructor(app) {
        this.app = app;
        this.imports = new Map(); // clipId -> its imports, see above
        this.job = null; // the import that runs
        this.preview = null; // the open offset dialog
    }

    init() {
        const click = (id, run) => document.getElementById(id).addEventListener('click', run);
        this.pickDialog = document.getElementById('importPickDialog');
        this.offsetDialog = document.getElementById('importOffsetDialog');
        this.tree = document.getElementById('importTree');
        ['closeImportPick', 'cancelImportPick'].forEach(id => click(id, () => this.pickDialog.classList.remove('active')));
        ['closeImportOffset', 'cancelImportOffset'].forEach(id => click(id, () => this.closeOffset()));
        click('importPickAll', () => this.pick(this.job.keys, true));
        click('importPickNone', () => this.pick(this.job.keys, false));
        click('importPickNext', () => this.next());
        click('importOffsetBack', () => {
            this.closeOffset();
            this.pickDialog.classList.add('active');
        });
        click('importOffsetOk', () => {
            const { offset, done } = this.preview;
            this.closeOffset();
            done(offset);
        });
        this.offsetInput = document.getElementById('importOffset');
        this.offsetInput.addEventListener('input', () => this.offsetInput.classList.toggle('invalid', VideoMetadata.parseOffset(this.offsetInput.value) === null));
        this.offsetInput.addEventListener('change', () => this.setOffset(VideoMetadata.parseOffset(this.offsetInput.value) ?? this.preview.offset));
        this.offsetInput.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.setOffset(this.preview.offset + (e.deltaY < 0 ? 1 : -1));
        }, { passive: false });
        this.offsetDialog.querySelectorAll('[data-by]').forEach(button => {
            button.addEventListener('click', () => this.setOffset(this.preview.offset + Number(button.dataset.by)));
        });
        click('importOffsetHere', () => this.moveHere(this.preview.selected));
        const answer = (id, value) => click(id, () => this.stopAnswer(value));
        this.stopDialog = document.getElementById('stopSyncDialog');
        answer('stopSyncKeep', 'keep');
        answer('stopSyncDrop', 'drop');
        ['closeStopSync', 'cancelStopSync'].forEach(id => answer(id, null));
        click('importPlay', () => {
            const { player } = this.preview;
            if (player?.playing) player.pause();
            else player?.play();
        });
        this.offsetDialog.querySelectorAll('[data-step]').forEach(button => {
            button.addEventListener('click', () => this.preview.player?.step(Number(button.dataset.step)));
        });
        this.seekBar = document.getElementById('importSeek');
        this.seekBar.addEventListener('input', () => this.preview.player?.seek(Number(this.seekBar.value)));
    }

    /** After DeviceSync.init(): it opens the store. */
    async load() {
        for (const r of await this.app.cacheManager.getSyncs()) if (r.import) this.imports.set(r.clipId.slice(MetadataImport.PREFIX.length), r.import);
    }

    /** The imports of a video, each with its own offset. */
    of(clipId) {
        return this.imports.get(clipId) || [];
    }

    async store(clipId, entries) {
        const left = entries.filter(e => Object.keys(e.items).length);
        this.imports.set(clipId, left);
        await this.app.cacheManager.putSync({ clipId: MetadataImport.PREFIX + clipId, import: left });
    }

    /** Note an import. From the same video with the same offset as before: one entry for both. */
    async keep(clipId, entry) {
        const origin = (e) => e.source || e.from;
        const same = this.of(clipId).find(e => origin(e) === origin(entry));
        if (same?.offset === entry.offset) entry.items = { ...same.items, ...entry.items };
        await this.forget(clipId, Object.keys(entry.items));
        await this.store(clipId, [...this.of(clipId).filter(e => origin(e) !== origin(entry)), entry]);
    }

    /** These items do not belong to an import any more. */
    async forget(clipId, keys) {
        const gone = new Set(keys);
        const left = (items) => Object.fromEntries(Object.entries(items).filter(([key]) => !gone.has(key)));
        await this.store(clipId, this.of(clipId).map(e => ({ ...e, items: left(e.items) })));
    }

    // ── Step 1: what to import ─────────────────────────────────────────────

    /**
     * Start an import into the video of the open Video Settings.
     * `data`: see VideoMetadata; `from`: name of the file or video; `source`: the
     * clip id of the other video (null: a file); `sync`: keep both the same.
     */
    start({ data, from, clipId, source = null, sync = false }) {
        const analysis = data.analysis && new Analysis(data.analysis).toJSON(); // old data gets its ids
        const withId = (item) => ({ ...item, id: item.id || EditorDrawing.newId() });
        const editor = data.editor && { ...data.editor, freezes: (data.editor.freezes || []).map(withId), drawings: (data.editor.drawings || []).map(withId) };
        const sounds = new Map();
        const voices = (data.voices || []).map(({ type, data: base64, ...voice }) => {
            const id = `${voice.id}_${clipId}`; // two videos must not share a voice
            sounds.set(id, { blob: VideoMetadata.fromBase64(base64, type) });
            return { ...voice, id };
        });
        this.openPick({ data, from, clipId, source, sync, sounds, imported: analysis?.imported || [], records: SyncRecords.own({ analysis, editor, voices }) });
    }

    /** "Reset metadata": pick what to delete. Nothing is picked at the start. */
    async startReset(clipId) {
        const { record } = this.app.itemSettings;
        const own = await this.app.deviceSync.own(clipId);
        const data = { analysis: own.analysis, video: { notes: record.notes || '' } };
        this.openPick({ data, from: record.filename || record.cameraName, clipId, sync: false, reset: true, records: SyncRecords.own(own) });
    }

    /** The dialog with the list. */
    openPick(job) {
        this.job = { ...job, off: new Set() };
        this.job.nodes = this.nodes();
        this.job.keys = this.job.nodes.flatMap(n => n.keys);
        const { from, sync, reset, keys } = this.job;
        if (reset) this.job.off = new Set(keys);
        this.boxes = [];
        const nodes = this.job.nodes.map(node => this.treeRow(node));
        if (!nodes.length) {
            const note = document.createElement('p');
            note.className = 'phone-import-note';
            note.textContent = reset ? 'There is nothing to delete.' : sync ? MetadataImport.LATER : 'There is nothing to import.';
            nodes.push(note);
        }
        this.tree.replaceChildren(...nodes);
        document.getElementById('importPickFrom').textContent = from;
        document.getElementById('importPickSync').classList.toggle('hidden', !sync);
        document.getElementById('importPickReset').classList.toggle('hidden', !reset);
        document.getElementById('importPickTitle').textContent = reset ? 'Reset metadata: what?' : 'Import: what?';
        const next = document.getElementById('importPickNext');
        next.textContent = reset ? 'Reset' : 'Next';
        next.classList.toggle('btn-danger', Boolean(reset));
        next.classList.toggle('btn-primary', !reset);
        this.showPicked();
        this.pickDialog.classList.add('active');
    }

    static kindOf(records, key) {
        const kind = VideoLinks.kind(key);
        return kind === 'events' && SyncMerge.place(records, key, records[key]) ? 'phases' : kind;
    }

    /** "0:05.00 Goal · Team A · #7". */
    static text(records, key) {
        return `${EditorUI.clock(records[key].time)} ${MetadataImport.label(records, key)}`;
    }

    /** The same without the time. */
    static label(records, key) {
        const r = records[key];
        const team = records[`teams/${r.teamId}`]?.name;
        const numbers = (list) => list.map(p => `#${p.split(':').pop()}`).join(' ');
        const name = {
            events: () => [r.name || records[`types/${r.typeId}`]?.name || I18n.t('End of the phase'), team, numbers(r.players || [])],
            lineups: () => [I18n.t('Substitution'), team, numbers(r.players)],
            freezes: () => [I18n.t('Drawing')],
            shapes: () => [I18n.t('Drawing')],
            voices: () => [`${I18n.t('Voice')} · ${Number(r.duration).toFixed(1)}s`]
        }[VideoLinks.kind(key)]();
        return name.filter(Boolean).join(' · ');
    }

    /** The list: { name, keys, children, own } with `own`: a name typed by the user (not translated). */
    nodes() {
        const { records, data, sync, source, reset } = this.job;
        const all = Object.keys(records);
        const sorted = (keys) => keys.sort((a, b) => records[a].time - records[b].time);
        const leaf = (key) => ({ name: MetadataImport.text(records, key), keys: [key], children: [], own: true });
        const node = (name, children) => ({ name, keys: children.flatMap(c => c.keys), children });
        const byType = (kind) => all.filter(k => k.startsWith('types/')).map(type => {
            const id = type.slice('types/'.length);
            const keys = sorted(all.filter(k => MetadataImport.kindOf(records, k) === kind && records[k].typeId === id));
            return { ...node(records[type].name, keys.map(leaf)), own: true };
        }).filter(n => n.keys.length);
        const of = (kind) => sorted(all.filter(k => VideoLinks.kind(k) === kind && VideoLinks.timed(k, records[k])));
        const single = (name, key) => ({ name, keys: [key], children: [] });
        const phases = node('Phases', byType('phases'));
        const scenes = (data.tags || []).map(s => ({ name: `${s.label || 'A'} · ${s.filename || ''}`, keys: [`tags/${s.id}`], children: [], own: true }));
        const collections = all.filter(k => k.startsWith('collections/') && !records[k].hidden && (records[k].events.length || records[k].rule || records[k].name))
            .map(key => ({ name: records[key].name || key.slice('collections/'.length), keys: [key], children: [], own: true }));
        return [
            node('Scenes', scenes),
            node('Events', byType('events')),
            // In sync: all or none. A phase lasts until the next one, so one alone does not work
            sync ? { ...phases, children: [] } : phases,
            node('Substitutions', of('lineups').map(leaf)),
            node('Collections', collections),
            node('Drawings', sorted([...of('freezes'), ...of('shapes')]).map(leaf)),
            node('Voice overlays', of('voices').map(leaf)),
            !sync && data.analysis && single('Teams, players and event types', 'setup'),
            records['field/main'] && single('Field', 'field/main'),
            data.video?.notes && single('Notes', 'notes'),
            !source && !reset && data.video?.filename && single('Name of the video', 'name')
        ].filter(n => n && n.keys.length);
    }

    /** A line of the list. What is below it is made when it is unfolded. */
    treeRow(node) {
        const box = document.createElement('div');
        box.className = 'import-node';
        box.innerHTML = `
            <div class="import-line">
                <button type="button" class="icon-button import-fold" aria-expanded="false" title="Show the items"><span class="material-icons">chevron_right</span></button>
                <label><input type="checkbox"><span class="import-name"></span><small></small></label>
            </div>`;
        const fold = box.querySelector('.import-fold');
        const check = box.querySelector('input');
        const name = box.querySelector('.import-name');
        if (node.own) name.setAttribute('data-no-i18n', '');
        name.textContent = node.name;
        check.addEventListener('change', () => this.pick(node.keys, check.checked));
        this.boxes.push({ check, count: box.querySelector('small'), node });
        fold.classList.toggle('empty', !node.children.length);
        fold.disabled = !node.children.length;
        fold.addEventListener('click', () => {
            const open = fold.getAttribute('aria-expanded') !== 'true';
            fold.setAttribute('aria-expanded', String(open));
            fold.title = open ? 'Hide the items' : 'Show the items';
            if (open && box.children.length === 1) {
                const list = document.createElement('div');
                list.className = 'import-children';
                list.append(...node.children.map(child => this.treeRow(child)));
                box.append(list);
                this.showPicked();
            }
            box.lastElementChild.classList.toggle('hidden', !open);
        });
        return box;
    }

    pick(keys, on) {
        keys.forEach(key => (on ? this.job.off.delete(key) : this.job.off.add(key)));
        this.showPicked();
    }

    showPicked() {
        const { off, keys, sync } = this.job;
        this.boxes.forEach(({ check, count, node }) => {
            const picked = node.keys.filter(k => !off.has(k)).length;
            check.checked = picked === node.keys.length;
            check.indeterminate = picked > 0 && !check.checked;
            count.textContent = node.keys.length > 1 || node.children.length ? `${picked} / ${node.keys.length}` : '';
        });
        document.getElementById('importPickNext').disabled = keys.every(k => off.has(k)) && !(sync && !keys.length); // in sync: also before the first event
    }

    // ── What was picked ────────────────────────────────────────────────────

    /** The picked records (without the teams and event types). */
    chosen() {
        const { records, off, reset } = this.job;
        const out = {};
        const open = new Map(); // bar -> is its phase picked?
        const events = Object.keys(records).filter(k => k.startsWith('events/')).sort((a, b) => records[a].time - records[b].time);
        for (const key of events) {
            const record = records[key];
            const bar = SyncMerge.place(records, key, record);
            if (!bar) {
                if (!off.has(key)) out[key] = record;
                continue;
            }
            const end = record.typeId === Analysis.END;
            const before = Boolean(open.get(bar));
            const picked = !end && !off.has(key);
            open.set(bar, picked);
            if (picked || (end && before)) out[key] = record;
            else if (before) {
                // This phase stays out, but the one before must end here
                out[`events/end-${key.slice('events/'.length)}`] = { typeId: Analysis.END, groupId: records[`types/${record.typeId}`].groupId, teamId: null, time: record.time, players: [], note: '' };
            }
        }
        for (const [key, record] of Object.entries(records)) {
            const kind = VideoLinks.kind(key);
            if (kind === 'shapes' && record.freezeId ? !off.has(`freezes/${record.freezeId}`)
                : ['lineups', 'freezes', 'shapes', 'voices', 'field'].includes(kind) && !off.has(key)) out[key] = record;
            // A hidden one is only a note that it was deleted
            if (kind === 'collections' && !off.has(key) && (!record.hidden || reset)) out[key] = record;
        }
        return out;
    }

    /** Teams, players, bars and event types. */
    static setupOf(records) {
        return Object.fromEntries(Object.entries(records).filter(([key]) => VideoLinks.SETUP.includes(VideoLinks.kind(key))));
    }

    /** The picked live scenes. */
    scenes() {
        return (this.job.data.tags || []).filter(s => !this.job.off.has(`tags/${s.id}`));
    }

    /** "Next": the offset. Nothing with a time: import at once. */
    next() {
        const { job } = this;
        if (job.reset) {
            this.reset();
            return;
        }
        this.pickDialog.classList.remove('active');
        const marks = [...this.marks({ ...MetadataImport.setupOf(job.records), ...this.chosen() }), ...this.sceneMarks(this.scenes())];
        if (!marks.length && !job.sync) {
            this.run(0);
            return;
        }
        this.openOffset({ clipId: job.clipId, marks, offset: 0, isImport: true, done: (offset) => this.run(offset) });
    }

    // ── Reset ──────────────────────────────────────────────────────────────

    /** Delete what is picked (asked first). */
    async reset() {
        const { app, job } = this;
        const { clipId, keys, records, from } = job;
        const picked = keys.filter(k => !job.off.has(k));
        const links = app.videoLinks.of(clipId);
        const others = links.map(l => `"${app.videoLinks.name(VideoLinks.other(l, clipId))}"`).join(', ');
        const question = others ? `Delete the selected data of "${from}"? What is in sync is also deleted in ${others}. This cannot be undone.`
            : `Delete the selected data of "${from}"? This cannot be undone.`;
        if (!(await Modal.confirm(question, { title: 'Reset metadata', ok: 'Reset', danger: true }))) return;
        this.pickDialog.classList.remove('active');
        try {
            // Turn it around: chosen() then gives what stays
            const all = { ...job, off: new Set(picked) };
            this.job = all;
            const left = this.chosen();
            if (records['imported/main']) left['imported/main'] = records['imported/main']; // the live scenes do not add their events again
            for (const [key, r] of Object.entries(left)) {
                if (VideoLinks.kind(key) !== 'collections') continue;
                const stays = (id) => !records[`events/${id}`] || left[`events/${id}`];
                left[key] = { ...r, events: r.events.filter(stays), ...(r.dropped && { dropped: r.dropped.filter(stays) }) };
            }
            const setup = MetadataImport.setupOf(records);
            // Teams and event types as in a new video, and those that something still needs
            const next = picked.includes('setup')
                ? { ...SyncRecords.own({ analysis: new Analysis().toJSON() }), ...VideoLinks.join({ ...setup, ...left }, {}, true) }
                : { ...setup, ...left };
            await app.deviceSync.putOwn(clipId, next, '', new Map());
            // All deleted: also what waits outside of the video
            if (picked.length === keys.length) await this.store(clipId, []);
            else await this.forget(clipId, picked);
            const settings = app.itemSettings;
            if (picked.includes('notes')) settings.saveRecord({ filename: settings.record.filename || settings.record.cameraName, notes: '' });
            settings.open(settings.record, settings.isFullVideo);
            app.showToast('Metadata deleted');
        } catch (error) {
            console.error('The reset failed:', error);
            await Modal.alert(error.message, { title: 'Reset metadata' });
        }
    }

    // ── Step 2: the offset ─────────────────────────────────────────────────

    /** What the bars and the list show: [{ lane, name, label, color, time, end }], times of the other video. */
    marks(records) {
        const marks = [];
        const bars = new Map(); // phase bar -> its open phase
        const keys = Object.keys(records).filter(k => VideoLinks.timed(k, records[k])).sort((a, b) => records[a].time - records[b].time);
        for (const key of keys) {
            const r = records[key];
            const kind = VideoLinks.kind(key);
            const bar = kind === 'events' ? SyncMerge.place(records, key, r) : null;
            if (bar && bars.get(bar)) bars.get(bar).end = r.time;
            if (r.typeId === Analysis.END) {
                bars.delete(bar);
                continue;
            }
            const type = records[`types/${r.typeId}`];
            const lane = {
                events: () => records[`groups/${r.groupId || type?.groupId}`]?.name || 'Events', lineups: () => 'Substitutions', freezes: () => 'Drawings', shapes: () => 'Drawings', voices: () => 'Voice overlays'
            }[kind]();
            const mark = {
                lane, time: r.time, end: bar ? Infinity : null, label: MetadataImport.label(records, key), name: r.name || type?.name || '',
                color: type?.color || { lineups: records[`teams/${r.teamId}`]?.color, voices: '#4DD0E1' }[kind] || '#FFEB3B'
            };
            if (bar) bars.set(bar, mark);
            marks.push(mark);
        }
        return marks;
    }

    sceneMarks(scenes) {
        const start = this.job.data.video?.start;
        if (!Number.isFinite(start)) return [];
        return scenes.map(s => {
            const time = (EditorUI.sceneMoment(s) - start) / 1000;
            return { lane: 'Scenes', time, end: null, name: s.label || 'A', label: `${s.label || 'A'} · ${s.filename || ''}`, color: SportsDashcamApp.SCENE_COLORS[s.label] || '#94a3b8' };
        });
    }

    /** The dialog with the preview. `done(offset)`: after OK. */
    async openOffset({ clipId, marks, offset, isImport, done }) {
        const preview = { clipId, marks, done, offset: 0, player: null, selected: null, length: Number(this.app.videoLinks.video(clipId)?.duration) || null };
        this.preview = preview;
        document.getElementById('importOffsetTitle').textContent = isImport ? 'Import: set the offset' : 'Edit offset';
        document.getElementById('importOffsetOk').textContent = isImport ? 'Import' : 'Save';
        document.getElementById('importOffsetBack').classList.toggle('hidden', !isImport);
        document.getElementById('importOffsetScenes').classList.toggle('hidden', isImport);
        this.renderLanes();
        this.renderItems();
        this.setOffset(offset);
        this.offsetDialog.classList.add('active');
        const [video, image, message] = ['importVideo', 'importImage', 'importVideoMessage'].map(id => document.getElementById(id));
        [video, image].forEach(el => el.classList.add('hidden'));
        message.classList.remove('hidden');
        message.textContent = 'Loading the video ...';
        const clip = await this.app.cacheManager.getPlayableClip(clipId).catch(() => null);
        if (this.preview !== preview) return; // closed meanwhile
        if (!clip) {
            message.textContent = 'The video could not be loaded. The offset can be set without it.';
            return;
        }
        message.classList.add('hidden');
        (Array.isArray(clip.data) ? image : video).classList.remove('hidden');
        preview.player = EditorUI.createPlayer(clip, video, image, () => this.showPlayer());
        this.goToSelected();
        this.showPlayer();
    }

    closeOffset() {
        const { preview } = this;
        this.preview = null;
        preview?.player?.destroy();
        this.offsetDialog.classList.remove('active');
    }

    /** The length of the video (s). Not known: up to the last item. */
    get length() {
        const { length, player, marks, offset } = this.preview;
        return length || player?.duration || Math.max(1, ...marks.map(m => m.time + offset + 1));
    }

    renderLanes() {
        const { preview } = this;
        const box = document.getElementById('importLanes');
        const lanes = [...new Set(preview.marks.map(m => m.lane))].map(name => {
            const lane = document.createElement('div');
            lane.className = 'analysis-lane';
            lane.innerHTML = '<span class="analysis-lane-label"></span><div class="analysis-lane-track"></div>';
            lane.firstElementChild.textContent = name;
            lane.lastElementChild.append(...preview.marks.filter(m => m.lane === name).map(mark => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = mark.end === null ? 'analysis-moment' : 'analysis-phase';
                button.setAttribute('data-no-i18n', '');
                button.style.setProperty('--type-color', mark.color);
                button.style.setProperty('--team-color', 'transparent');
                button.title = `${EditorUI.clock(mark.time)} ${mark.label}`;
                if (mark.end !== null) button.textContent = mark.name;
                button.addEventListener('click', () => {
                    this.select(mark);
                    this.showRow(mark);
                });
                mark.button = button;
                return button;
            }));
            return lane;
        });
        const head = document.createElement('div');
        head.className = 'import-playhead';
        box.replaceChildren(...lanes, head);
    }

    /** All items in time order: the name, the time in the other video, the time here. */
    renderItems() {
        const { marks } = this.preview;
        const rows = [...marks].sort((a, b) => a.time - b.time).map(mark => {
            const row = document.createElement('div');
            row.className = 'import-item';
            row.innerHTML = `
                <button type="button" class="import-item-go" data-no-i18n><i></i><span></span><time></time><time></time></button>
                <button type="button" class="icon-button" title="This happens at the video position: move all items to fit"><span class="material-icons">my_location</span></button>`;
            const [go, here] = row.children;
            const [dot, label, there, now] = go.children;
            dot.style.background = mark.color;
            label.textContent = mark.label;
            there.textContent = EditorUI.clock(mark.time);
            go.addEventListener('click', () => this.select(mark));
            here.addEventListener('click', () => this.moveHere(mark));
            Object.assign(mark, { row, now, here });
            return row;
        });
        if (!rows.length) {
            const note = document.createElement('p');
            note.className = 'phone-import-note';
            note.textContent = MetadataImport.LATER;
            rows.push(note);
        }
        document.getElementById('importItems').replaceChildren(...rows);
        this.select(null);
    }

    /** Scroll the list to an item. Only the list, not the dialog. */
    showRow({ row }) {
        const list = document.getElementById('importItems');
        list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    }

    /** The item happens where the video is now: the offset that fits. */
    moveHere(mark) {
        const { time } = this.preview.player;
        this.mark(mark);
        this.setOffset(time - mark.time);
    }

    mark(mark) {
        const { preview } = this;
        preview.selected = mark;
        preview.marks.forEach(m => [m.button, m.row].forEach(el => el.classList.toggle('selected', m === mark)));
    }

    select(mark) {
        this.mark(mark);
        this.goToSelected();
        this.showOffset();
    }

    /** The video goes where the selected item is now. */
    goToSelected() {
        const { selected, player, offset } = this.preview;
        if (selected && player) player.seek(Math.min(this.length, Math.max(0, selected.time + offset)));
    }

    setOffset(seconds) {
        this.preview.offset = Math.round(seconds * 100) / 100;
        this.offsetInput.value = VideoMetadata.clock(this.preview.offset);
        this.offsetInput.classList.remove('invalid');
        this.goToSelected();
        this.showOffset();
    }

    /** "0:05.00"; before the start of the video: "−0:05.00". */
    static clock(seconds) {
        return `${seconds < 0 ? '−' : ''}${EditorUI.clock(Math.abs(seconds))}`;
    }

    /** The items at their place in this video. */
    showOffset() {
        const { marks, offset, selected, player } = this.preview;
        const { length } = this;
        marks.forEach(({ button, row, now, here, time, end }) => {
            const from = time + offset;
            const to = end === null ? from : Math.min(length, end + offset);
            const out = from > length || to < 0;
            [button, row].forEach(el => el.classList.toggle('outside', out));
            Utils.setText(now, MetadataImport.clock(from));
            here.disabled = !player;
            // Outside of the video: at the start or the end of its bar
            const after = 'calc(100% - 14px)';
            button.style.left = out && from > 0 ? after : `${Math.max(0, from) / length * 100}%`;
            if (end !== null) button.style.width = out ? '14px' : `${(to - Math.max(0, from)) / length * 100}%`;
        });
        document.getElementById('importSelected').textContent = selected ? `${EditorUI.clock(selected.time)} ${selected.label}` : '';
        document.getElementById('importSelectedAt').textContent = selected ? `Here at ${MetadataImport.clock(selected.time + offset)}` : 'Click on an item in the bars or in the list. The video goes there.';
        document.getElementById('importOffsetHere').disabled = !selected || !player;
    }

    /** The player moved. */
    showPlayer() {
        const { player } = this.preview || {};
        if (!player) return;
        const { length } = this;
        this.seekBar.max = length;
        this.seekBar.value = player.time;
        document.getElementById('importTime').textContent = `${EditorUI.clock(player.time)} / ${EditorUI.clock(length)}`;
        document.querySelector('#importPlay .material-icons').textContent = player.playing ? 'pause' : 'play_arrow';
        document.querySelector('#importLanes .import-playhead').style.left = `${Math.min(100, player.time / length * 100)}%`;
        this.showOffset(); // its length may be known only now
    }

    // ── The import ─────────────────────────────────────────────────────────

    async run(offset) {
        const { app, job } = this;
        try {
            const more = await this.put(offset);
            app.showToast(`${job.source ? 'Imported from' : 'Loaded'} ${job.from}${more.length ? ` (${more.join(', ')})` : ''}`, more.length ? 6000 : undefined);
        } catch (error) {
            console.error('The import failed:', error);
            await Modal.alert(error.message, { title: 'Import metadata' });
        }
    }

    async put(offset) {
        const { app, job } = this;
        const { clipId, data, off, sync } = job;
        const settings = app.itemSettings;
        const chosen = this.chosen();
        const studio = (key) => MetadataImport.SYNCED.includes(MetadataImport.kindOf(chosen, key)) || VideoLinks.kind(key) === 'events';
        // In sync: the Studio data goes through the link
        const copied = Object.fromEntries(Object.entries(chosen).filter(([key]) => !(sync && studio(key))));
        const setup = !sync && job.keys.includes('setup') && !off.has('setup');
        await this.copy(copied, offset, setup);

        const library = TeamLibrary.load();
        const missing = setup || Object.keys(chosen).some(studio) ? (data.teams || []).filter(t => !library.some(own => own.id === t.id)) : [];
        if (missing.length) TeamLibrary.save([...library, ...missing]);

        // The live scenes: cut out of this video again (can take a moment)
        const scenes = this.scenes();
        const cutting = (i) => app.showToast(`Cutting live scene ${i + 1} of ${scenes.length} ...`, 60000);
        const live = await VideoMetadata.restoreScenes(app, { ...data, tags: scenes }, clipId, cutting, offset, settings.record);
        const picked = (key) => job.keys.includes(key) && !off.has(key);
        const { record } = settings;
        // What the user typed in the open dialog is not lost
        settings.saveRecord({
            filename: picked('name') ? data.video.filename : settings.nameInput.value.trim() || record.filename || record.cameraName,
            notes: picked('notes') ? data.video.notes : settings.notesInput.value.trim(),
            ...(picked('name') && !settings.isFullVideo && data.video.label && { label: data.video.label }),
            ...live.video
        });
        // What the other video does not have yet is in sync too. Not a kind that was left out
        const kinds = MetadataImport.SYNCED.filter(kind => {
            const all = job.keys.filter(k => MetadataImport.kindOf(job.records, k) === kind);
            return !all.length || all.some(k => !off.has(k));
        });
        if (sync && kinds.length) await app.videoLinks.connect(job.source, clipId, offset, { kinds, skip: [...off].filter(k => kinds.includes(MetadataImport.kindOf(job.records, k))) });
        // From now on the link moves them, not an older import
        if (sync && kinds.length) await this.forget(clipId, Object.keys(job.records).filter(k => kinds.includes(MetadataImport.kindOf(job.records, k))));
        // Open in QuickDraw or the Studio: it shows the new scenes
        const editor = app.editorUI;
        if (live.made && editor.item?.clipId === clipId) await editor.open(editor.item, { tab: editor.analysis.studio ? 'studio' : 'editor', show: false });
        settings.open(settings.record, settings.isFullVideo); // the dialog shows what came in
        return [
            missing.length && `${missing.length} new team${missing.length === 1 ? '' : 's'} in the settings`,
            live.made && `${live.made} live scene${live.made === 1 ? '' : 's'}`,
            live.failed && `${live.failed} live scene${live.failed === 1 ? '' : 's'} could not be cut`,
            live.outside && `${live.outside} live scene${live.outside === 1 ? ' is' : 's are'} not in this video`
        ].filter(Boolean);
    }

    /** Put the picked records into the video. `setup`: also all teams and event types. */
    async copy(chosen, offset, setup) {
        const { app, job } = this;
        const { clipId } = job;
        const items = Object.keys(chosen);
        const entry = { source: job.source, from: job.from, offset, items: {} };
        if (items.length || setup) {
            const own = SyncRecords.own(await app.deviceSync.own(clipId));
            const studio = items.some(k => ['events', 'lineups', 'collections'].includes(VideoLinks.kind(k)));
            // No Studio data yet: the bars and teams of a new video
            if (studio && !setup && !Object.keys(own).some(k => k.startsWith('groups/'))) Object.assign(own, SyncRecords.own({ analysis: new Analysis().toJSON() }));
            items.forEach(key => { delete own[key]; }); // imported before: again
            const scenes = new Set(this.scenes().map(s => `tag:${s.id}`));
            const { placed, moved } = this.place({ ...MetadataImport.setupOf(job.records), ...chosen }, offset, clipId, (id) => scenes.has(id));
            entry.items = moved;
            for (const [key, item] of Object.entries(moved)) {
                if (item.shown === null && key.startsWith('voices/')) item.sound = await MetadataImport.sound(job.sounds.get(key.slice('voices/'.length)).blob);
            }
            const out = VideoLinks.join(own, studio || setup ? placed : MetadataImport.withoutSetup(placed), setup);
            if (studio) out['imported/main'] = { ids: [...new Set([...(own['imported/main']?.ids || []), ...job.imported])] };
            await app.deviceSync.putOwn(clipId, out, '', job.sounds);
        }
        await this.keep(clipId, entry);
    }

    /** A sound as bytes. Safari cannot always store a blob again that it read from its database. */
    static async sound(blob) {
        return { type: blob.type, data: await blob.arrayBuffer() };
    }

    static withoutSetup(records) {
        return Object.fromEntries(Object.entries(records).filter(([key]) => !VideoLinks.SETUP.includes(VideoLinks.kind(key))));
    }

    /**
     * `records` (times of the other video) at their place in this one:
     * { placed: the records in it, moved: for each item its times (see the top) }.
     */
    place(records, offset, clipId, keep) {
        const length = Number(this.app.videoLinks.video(clipId)?.duration) || Infinity;
        const view = VideoLinks.window(records, 0, Math.max(0, -offset), length - offset, keep);
        const placed = {};
        for (const [key, record] of Object.entries(view)) {
            placed[key] = VideoLinks.timed(key, record) ? { ...record, time: Math.max(0, VideoLinks.round(record.time + offset)) } : record;
        }
        const moved = {};
        for (const [key, record] of Object.entries(records)) {
            const timed = VideoLinks.timed(key, record);
            if (timed && placed[key]) moved[key] = { time: record.time, shown: placed[key].time };
            else if (timed || (VideoLinks.kind(key) === 'shapes' && !placed[key])) moved[key] = { time: record.time, shown: null, record };
        }
        return { placed, moved };
    }

    // ── Edit offset ────────────────────────────────────────────────────────

    /** Was it copied together with this link? Then both move together. */
    static together(entry, link) {
        return entry.source === link.source && entry.offset === link.offset;
    }

    /** Does an import belong to a link of this video? */
    linked(clipId, entry) {
        return this.app.videoLinks.links.some(l => l.target === clipId && MetadataImport.together(entry, l));
    }

    /** The copied items with their times in the other video. What the user moved here stays moved. */
    copiedNow({ offset, items }, own) {
        const out = {};
        for (const [key, { time, shown, record }] of Object.entries(items)) {
            if (shown === null) out[key] = record;
            else if (own[key]) out[key] = { ...own[key], time: own[key].time === shown ? time : VideoLinks.round(own[key].time - offset) };
        }
        // The shapes go with their drawing
        for (const [key, record] of Object.entries(own)) if (record.freezeId && out[`freezes/${record.freezeId}`]) out[key] = record;
        return out;
    }

    /** For one import of this video (`entry`), or for a link with what was copied together with it. */
    async editOffset(clipId, { link = null, entry = this.of(clipId).find(e => MetadataImport.together(e, link)) }) {
        const own = SyncRecords.own(await this.app.deviceSync.own(clipId));
        const marks = entry ? this.marks({ ...MetadataImport.setupOf(own), ...this.copiedNow(entry, own) }) : [];
        if (link) {
            // Not what was made in this video: it stays where it is
            const shared = Object.entries(this.app.videoLinks.shared(link, this.app.videoLinks.records(link.source))).filter(([key]) => !link.gave.includes(key) || !MetadataImport.SYNCED.includes(VideoLinks.kind(key)));
            marks.unshift(...this.marks(Object.fromEntries(shared)));
        }
        const { offset } = link || entry;
        this.openOffset({
            clipId, marks, offset, isImport: false,
            done: async (next) => {
                if (next === offset) return;
                try {
                    if (link) await this.app.videoLinks.setOffset(link, next);
                    if (entry) await this.move(clipId, entry, next);
                    this.app.itemSettings.renderLinks();
                    this.app.showToast(`New offset: ${VideoMetadata.clock(next)}`);
                } catch (error) {
                    await Modal.alert(error.message, { title: 'Edit offset' });
                }
            }
        });
    }

    /** Another offset for what was copied. */
    async move(clipId, entry, offset) {
        const { app } = this;
        const stored = await app.deviceSync.own(clipId);
        const own = SyncRecords.own(stored);
        const records = this.copiedNow(entry, own);
        const { placed, moved } = this.place({ ...MetadataImport.setupOf(own), ...records }, offset, clipId, () => true);
        const sounds = new Map();
        for (const [key, item] of Object.entries(moved)) {
            if (!key.startsWith('voices/')) continue;
            const id = key.slice('voices/'.length);
            const waited = entry.items[key]?.sound;
            if (item.shown === null) item.sound = waited || await MetadataImport.sound(stored.voices.find(v => v.id === id).blob);
            else if (waited) sounds.set(id, waited);
        }
        Object.keys(records).forEach(key => { delete own[key]; });
        // An event that waited may need a type or team that is gone now: it goes on waiting
        for (const key of Object.keys(placed)) {
            const lost = SyncMerge.needs(key, placed[key]).some(need => !placed[need] && !own[need]);
            if (!lost) continue;
            moved[key] = { time: records[key].time, shown: null, record: records[key] };
            delete placed[key];
        }
        // First keep what goes outside, then change the video
        const before = this.of(clipId);
        await this.store(clipId, before.map(e => (e === entry ? { ...entry, offset, items: moved } : e)));
        try {
            await app.deviceSync.putOwn(clipId, { ...own, ...placed }, '', sounds);
        } catch (error) {
            await this.store(clipId, before); // the video did not change
            throw error;
        }
    }

    // ── Stop sync ──────────────────────────────────────────────────────────

    /** Ask what happens to the data in this video, then end the link. */
    async stopSync(link, clipId) {
        const { app } = this;
        const text = (id, name) => { document.getElementById(id).textContent = name; };
        text('stopSyncOther', app.videoLinks.name(VideoLinks.other(link, clipId)));
        text('stopSyncThis', app.videoLinks.name(clipId));
        this.stopDialog.classList.add('active');
        const answer = await new Promise(resolve => { this.stopAnswer = resolve; });
        this.stopDialog.classList.remove('active');
        if (!answer) return;
        try {
            if (answer === 'keep') await app.videoLinks.unlink(link);
            else await this.drop(link, clipId);
            app.showToast('Sync stopped');
        } catch (error) {
            console.error('The sync could not be stopped:', error);
            await Modal.alert(error.message, { title: 'Stop sync' });
        }
        app.itemSettings.loadTeams();
        app.itemSettings.renderLinks();
    }

    /** End a link and delete what this video has from the other one, also what was copied with it. */
    async drop(link, clipId) {
        const { app } = this;
        app.videoLinks.merge(link); // the last changes
        const entry = clipId === link.target && this.of(clipId).find(e => MetadataImport.together(e, link));
        const gone = new Set([...app.videoLinks.received(link, clipId), ...Object.keys(entry ? entry.items : {})]);
        await app.videoLinks.unlink(link, false); // first: the other video keeps its data
        const own = SyncRecords.own(await app.deviceSync.own(clipId));
        const left = Object.entries(own).filter(([key, r]) => !gone.has(key) && !gone.has(`freezes/${r.freezeId}`)).map(([key, r]) => {
            if (VideoLinks.kind(key) !== 'collections') return [key, r];
            const stays = (id) => !gone.has(`events/${id}`);
            return [key, { ...r, events: r.events.filter(stays), ...(r.dropped && { dropped: r.dropped.filter(stays) }) }];
        });
        await app.deviceSync.putOwn(clipId, Object.fromEntries(left), '', new Map());
        await this.forget(clipId, [...gone]);
    }

    /** A link ends: its items are copies from now on, their offset can still be changed. */
    async keepLink(link) {
        const now = this.app.videoLinks.records(link.target) || {};
        const items = {};
        for (const [key, record] of Object.entries(link.base)) if (VideoLinks.timed(key, record) && now[key] && !link.gave.includes(key)) items[key] = { time: record.time, shown: VideoLinks.round(record.time + link.offset) };
        await this.keep(link.target, { source: link.source, from: this.app.videoLinks.name(link.source) || link.from, offset: link.offset, items });
    }
}
