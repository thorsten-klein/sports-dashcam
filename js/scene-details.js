/**
 * SceneDetails - after a long press on a scene button while recording: pick
 * the event type, the team and players, all optional. The
 * Studio makes events of them when it opens the video (Analysis.addSceneDetails).
 *
 * The choices come from the Studio's setup for the next video (bars, event
 * types, teams) and its saved players.
 */
class SceneDetails {
    constructor() {
        this.dialog = document.getElementById('sceneDetailsDialog');
        this.title = document.getElementById('sceneDetailsTitle');
        this.body = document.getElementById('sceneDetailsBody');
        this.resolve = null;
        document.getElementById('sceneDetailsOk').addEventListener('click', () => this.finish(true));
        document.getElementById('sceneDetailsCancel').addEventListener('click', () => this.finish(false));
        document.getElementById('sceneDetailsClose').addEventListener('click', () => this.finish(false));
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.finish(false); });
        // Keys anywhere while it is open: its buttons get the focus only once it shows
        document.addEventListener('keydown', (e) => {
            if (!this.isOpen) return;
            if (e.key === 'Escape') this.finish(false);
            else if (e.key === 'Enter' && !e.target.closest('button')) this.finish(true);
            else return;
            e.preventDefault();
            e.stopPropagation();
        }, true);
    }

    get isOpen() {
        return this.dialog.classList.contains('active');
    }

    /**
     * Open it for scene `label`. Resolves with { typeId, teamId, players }
     * (each may be empty) on "Save" (or `ok`), or null on Cancel.
     * `details`: the ones picked before (a scene adjusted later).
     */
    open(label, { details = null, ok = 'Save' } = {}) {
        if (this.resolve) this.finish(false);
        this.setup = new Analysis({}); // the setup and players of the next video
        this.picked = { typeId: details?.typeId ?? null, teamId: details?.teamId ?? null, players: new Set(details?.players) };
        this.shownTeam = this.picked.teamId || this.setup.teams[0]?.id || null;
        document.getElementById('sceneDetailsOk').textContent = ok;
        const name = window.sportsDashcamApp.sceneName(label);
        this.title.textContent = name ? `${name}: details` : `Scene ${label}: details`;
        SportsDashcamApp.paintScene(this.title, label);
        this.render();
        this.dialog.classList.add('active');
        document.getElementById('sceneDetailsOk').focus({ preventScroll: true });
        return new Promise(resolve => { this.resolve = resolve; });
    }

    finish(ok) {
        if (!this.resolve) return;
        const resolve = this.resolve;
        this.resolve = null;
        this.dialog.classList.remove('active');
        const { typeId, teamId, players } = this.picked;
        resolve(ok ? { typeId, teamId, players: [...players] } : null);
    }

    render() {
        const a = this.setup;
        const events = a.types.filter(t => a.group(t.groupId)?.kind === 'moment'); // phases: in the Studio
        const rows = [
            this.row('Event', events.map(t => this.chip(t.name, t.color, this.picked.typeId === t.id, () => this.pick('typeId', t.id), { type: t.id }))),
            this.row('Team', a.teams.map(t => this.chip(t.name, t.color, this.picked.teamId === t.id, () => {
                this.shownTeam = t.id;
                this.pick('teamId', t.id);
            }, { team: t.id })))
        ];
        const team = a.team(this.shownTeam);
        if (team) {
            rows.push(this.row(`Players (${team.name})`, team.players.map(p => {
                const key = `${team.id}:${p.number}`;
                const chip = this.chip(p.name ? `${p.number} ${p.name}` : p.number, team.color, this.picked.players.has(key), () => this.togglePlayer(key, team.id), { player: key });
                chip.classList.add('scene-details-player');
                return chip;
            })));
        }
        this.body.replaceChildren(...rows);
    }

    /** One choice of a kind, or none (tapped again). */
    pick(field, id) {
        this.picked[field] = this.picked[field] === id ? null : id;
        if (field === 'teamId') this.keepPlayersOf(this.picked.teamId);
        this.render();
    }

    /** Players of one team only: those of another team go. */
    keepPlayersOf(teamId) {
        const { players } = this.picked;
        [...players].filter(key => !key.startsWith(`${teamId}:`)).forEach(key => players.delete(key));
    }

    /** A player: its team is picked with it. */
    togglePlayer(key, teamId) {
        const { players } = this.picked;
        this.picked.teamId = teamId;
        this.keepPlayersOf(teamId);
        if (players.has(key)) players.delete(key);
        else players.add(key);
        this.render();
    }

    row(name, chips) {
        const row = document.createElement('div');
        row.className = 'scene-details-row';
        const label = document.createElement('span');
        label.className = 'scene-details-label';
        label.textContent = name;
        const box = document.createElement('div');
        box.className = 'scene-details-chips';
        box.append(...(chips.length ? chips : ['—']));
        row.append(label, box);
        return row;
    }

    chip(text, color, on, onClick, data) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'analysis-jump-chip';
        button.textContent = text;
        button.style.setProperty('--type-color', color);
        button.classList.toggle('active', on);
        button.setAttribute('aria-pressed', String(on));
        Object.assign(button.dataset, data);
        button.addEventListener('click', onClick);
        return button;
    }

    /**
     * Make `button` scene with details on a long press (or right click): the
     * moment is when it was pressed. `scene(at, details)` scenes; `moment()`
     * gives the moment at the press (default: now).
     */
    static attach(app, button, label, scene, moment = () => Date.now()) {
        let pressed = null;
        button.addEventListener('pointerdown', () => { pressed = moment(); });
        ContextMenu.attach(button, async () => {
            if (app.sceneDetails.isOpen) return; // Android: the hold and its own long press
            const at = pressed ?? moment();
            pressed = null;
            const details = await app.sceneDetails.open(label);
            if (details) scene(at, details);
        });
    }
}
