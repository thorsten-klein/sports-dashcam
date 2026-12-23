/**
 * TeamLibrary - the teams for all videos, kept in the settings.
 * A team: { id, name, color, squad: [{ id, number, name }] }.
 * number: the default number of the player. A video takes a team from here
 * (Studio, Settings tab), then picks who plays and the numbers for that game.
 */
class TeamLibrary {
    static KEY = 'sportsDashcam_teams';
    // The colors to pick for a team: easy to tell apart, on dark and light shirts
    static COLORS = [
        '#e53935', '#d81b60', '#8e24aa', '#5e35b1', '#3949ab',
        '#1e88e5', '#039be5', '#00acc1', '#00897b', '#43a047',
        '#7cb342', '#c0ca33', '#fdd835', '#ffb300', '#fb8c00',
        '#f4511e', '#6d4c41', '#757575', '#ffffff', '#212121'
    ];

    static load() {
        try {
            const teams = JSON.parse(localStorage.getItem(TeamLibrary.KEY)) || [];
            return teams.map(t => ({
                id: String(t.id),
                name: String(t.name || ''),
                color: String(t.color || '#94a3b8'),
                squad: (t.squad || []).map(p => ({ id: String(p.id), number: String(p.number ?? ''), name: String(p.name || '') }))
            }));
        } catch (error) {
            return [];
        }
    }

    static save(teams) {
        localStorage.setItem(TeamLibrary.KEY, JSON.stringify(teams));
    }

    /**
     * A round button in the color; a click shows the 20 colors to pick from.
     * `pick(color)`: one was picked (the button shows it already).
     */
    static colorButton(value, pick, title = 'Color') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'team-color-btn';
        button.title = title;
        button.style.background = value;
        button.setAttribute('aria-haspopup', 'menu');
        button.addEventListener('click', () => {
            const grid = document.createElement('div');
            grid.className = 'editor-colors team-colors';
            grid.append(...TeamLibrary.COLORS.map(color => {
                const swatch = document.createElement('button');
                swatch.type = 'button';
                swatch.className = 'editor-color' + (color === value ? ' active' : '');
                swatch.style.backgroundColor = color;
                swatch.dataset.color = color;
                swatch.title = 'Color';
                swatch.addEventListener('click', () => {
                    ContextMenu.close();
                    value = color;
                    button.style.background = color;
                    pick(color);
                });
                return swatch;
            }));
            const { left, bottom } = button.getBoundingClientRect();
            ContextMenu.open([grid], left, bottom + 4, button);
        });
        return button;
    }

    /** The first default name not in `names`: "Team A", "Team B", ... "Team Z", "Team AA". */
    static freeName(names) {
        const letters = (n) => (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
        for (let n = 0; ; n++) {
            const name = `Team ${letters(n)}`;
            if (!names.includes(name)) return name;
        }
    }

    static team(id) {
        return TeamLibrary.load().find(t => t.id === id) || null;
    }

    /** Sorted by number; players without a number at the end. */
    static sort(squad) {
        return squad.sort((a, b) => (a.number === '') - (b.number === '') || a.number.localeCompare(b.number, undefined, { numeric: true }));
    }

    /** The number after the highest one. */
    static nextNumber(squad) {
        return String(Math.max(0, ...squad.map(p => Number(p.number)).filter(Number.isFinite)) + 1);
    }
}

/**
 * TeamSettings - the "My Teams" tab of the settings: teams with their squad.
 * Each change is saved at once.
 */
class TeamSettings {
    constructor(box, addButton, app) {
        this.box = box;
        this.app = app;
        addButton.addEventListener('click', () => {
            this.edit(teams => {
                // The first color no team has yet
                const color = TeamLibrary.COLORS.find(c => !teams.some(t => t.color === c)) || TeamLibrary.COLORS[0];
                teams.push({ id: Analysis.newId('lib'), name: TeamLibrary.freeName(teams.map(t => t.name)), color, squad: [] });
            });
            this.box.lastElementChild?.querySelector('.team-lib-name')?.select();
        });
    }

    /** Change the teams, save them and draw them again. */
    edit(fn, render = true) {
        const teams = TeamLibrary.load();
        fn(teams);
        TeamLibrary.save(teams);
        if (render) this.render();
    }

    render() {
        const teams = TeamLibrary.load();
        this.box.replaceChildren(...teams.map(team => this.teamCard(team)));
        if (!teams.length) {
            const empty = document.createElement('small');
            empty.className = 'form-hint';
            empty.textContent = 'No teams yet.';
            this.box.append(empty);
        }
    }

    teamCard(team) {
        const card = document.createElement('div');
        card.className = 'team-lib-card';
        card.innerHTML = `
            <div class="team-lib-head">
                <input type="text" class="team-lib-name" placeholder="Name" title="Name">
                <button type="button" class="icon-button team-lib-remove" title="Delete this team"><span class="material-icons">delete</span></button>
            </div>
            <div class="team-lib-squad"></div>
            <button type="button" class="btn btn-secondary btn-small team-lib-add"><span class="material-icons">person_add</span>Add player</button>`;
        const $ = (selector) => card.querySelector(selector);
        const change = (fn) => this.edit(teams => fn(teams.find(t => t.id === team.id)), false);
        $('.team-lib-head').prepend(TeamLibrary.colorButton(team.color, color => change(t => { t.color = color; })));
        $('.team-lib-name').value = team.name;
        $('.team-lib-name').addEventListener('change', (e) => change(t => { t.name = e.target.value.trim(); }));
        $('.team-lib-remove').addEventListener('click', () => this.remove(team));
        $('.team-lib-squad').append(...team.squad.map(player => this.playerRow(team, player)));
        $('.team-lib-add').addEventListener('click', () => {
            this.edit(teams => {
                const t = teams.find(x => x.id === team.id);
                t.squad.push({ id: Analysis.newId('pl'), number: TeamLibrary.nextNumber(t.squad), name: '' });
            });
            // The new player: type the name
            const rows = [...this.box.querySelectorAll('.team-lib-card')].find(c => c.dataset.team === team.id)?.querySelectorAll('.team-lib-player-name');
            rows?.[rows.length - 1]?.focus();
        });
        card.dataset.team = team.id;
        return card;
    }

    /** A player of the squad: default number, name, remove. */
    /** The names of the videos that use this team. */
    videosWith(team) {
        const { sceneManager, fullVideoManager } = this.app;
        const names = new Map([
            ...sceneManager.getAllScenes().map(t => [t.clipId, t.filename]),
            ...fullVideoManager.getAllFullVideos().map(v => [v.sessionId, v.filename || v.cameraName])
        ]);
        return Analysis.usingTeam(team.id).map(clipId => names.get(clipId) || 'A deleted video');
    }

    /** Delete a team: the message says which videos use it. Then it goes from them too. */
    async remove(team) {
        const used = this.videosWith(team);
        const MAX = 8;
        const list = used.slice(0, MAX).map(name => `• ${name}`).join('\n') + (used.length > MAX ? `\n… and ${used.length - MAX} more` : '');
        const message = used.length
            ? `Delete the team ${team.name || ''}? ${used.length === 1 ? 'This video uses it' : `These ${used.length} videos use it`}:\n${list}\n\nIt is taken out of ${used.length === 1 ? 'it' : 'them'} too. The events stay, without a team.`
            : `Delete the team ${team.name || ''}? No video uses it.`;
        if (!(await Modal.confirm(message, { ok: 'Delete', danger: true }))) return;
        Analysis.dropTeam(team.id);
        this.edit(teams => teams.splice(teams.findIndex(t => t.id === team.id), 1));
        // Open in the Studio: show it without the team
        const ui = this.app.editorUI.analysis;
        if (ui.clipId && ui.analysis?.teams.some(t => t.library === team.id)) {
            ui.load(ui.clipId);
            ui.refresh();
        }
    }

    playerRow(team, player) {
        const row = document.createElement('div');
        row.className = 'team-lib-player';
        row.innerHTML = `
            <input type="text" class="team-lib-number" inputmode="numeric" maxlength="4" placeholder="#" title="Default number">
            <input type="text" class="team-lib-player-name" placeholder="Name" title="Name">
            <button type="button" class="icon-button team-lib-player-remove" title="Remove this player"><span class="material-icons">close</span></button>`;
        const [number, name, remove] = row.children;
        const change = (fn, render = false) => this.edit(teams => fn(teams.find(t => t.id === team.id).squad.find(p => p.id === player.id)), render);
        number.value = player.number;
        number.addEventListener('change', () => {
            const value = number.value.replace(/[\s:]/g, '');
            const taken = value && TeamLibrary.team(team.id).squad.some(p => p.id !== player.id && p.number === value);
            if (taken) {
                number.value = player.number;
                Modal.alert(`#${value} is already in the squad.`, { title: 'Number' });
                return;
            }
            player.number = value;
            this.edit(teams => {
                const squad = teams.find(t => t.id === team.id).squad;
                squad.find(p => p.id === player.id).number = value;
                TeamLibrary.sort(squad);
            });
        });
        name.value = player.name;
        name.addEventListener('change', () => change(p => { p.name = name.value.replace(/\s+/g, ' ').trim(); }));
        remove.addEventListener('click', () => this.edit(teams => {
            const squad = teams.find(t => t.id === team.id).squad;
            squad.splice(squad.findIndex(p => p.id === player.id), 1);
        }));
        return row;
    }
}
