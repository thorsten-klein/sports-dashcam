/**
 * AnalysisPicker - a small dialog to pick players, by touch or keyboard.
 *
 * Modes:
 *   'sub':      a substitution. Out: who is on the court. In: the bench.
 *   'lineup':   who is on the court (tap to switch each player).
 *   'involved': the players of an event (scorer, fouler, ...).
 *   'filter':   players to filter by: involved, or on the court.
 *
 * Keys: type a number and Enter: that player (of the shown team) is
 * picked or not. Enter with no number: done. T: the other team.
 * Escape: cancel. The video goes on playing meanwhile.
 */
class AnalysisPicker {
    constructor() {
        this.dialog = document.getElementById('analysisPickerDialog');
        this.title = document.getElementById('analysisPickerTitle');
        this.teamsBox = document.getElementById('analysisPickerTeams');
        this.body = document.getElementById('analysisPickerBody');
        this.input = document.getElementById('analysisPickerInput');
        this.info = document.getElementById('analysisPickerInfo');
        this.resolve = null;
        document.getElementById('analysisPickerOk').addEventListener('click', () => this.finish(true));
        document.getElementById('analysisPickerCancel').addEventListener('click', () => this.finish(false));
        document.getElementById('analysisPickerClose').addEventListener('click', () => this.finish(false));
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.finish(false); });
        this.input.addEventListener('keydown', (e) => this.onKey(e));
        // The input may not have the focus yet (the dialog fades in): keys
        // pressed anywhere go to the picker while it is open
        document.addEventListener('keydown', (e) => {
            if (!this.isOpen || e.target === this.input || e.ctrlKey || e.metaKey || e.altKey) return;
            if (/^[0-9]$/.test(e.key)) {
                e.preventDefault();
                e.stopPropagation();
                this.input.value += e.key;
                this.input.focus();
                return;
            }
            if (['Enter', 'Escape', 't', 'T'].includes(e.key)) {
                e.stopPropagation();
                this.onKey(e);
            }
        }, true);
    }

    get isOpen() {
        return this.dialog.classList.contains('active');
    }

    /**
     * Open it. `options`: { mode, title, analysis, teamId, time, players }
     * (players: for 'involved' and 'filter', the picked "teamId:number" keys;
     * for 'filter' also where: 'involved' or 'court', match: 'one' or 'all').
     * For 'sub' also out, into: the numbers picked at first. onlyTeam: no other team to pick.
     * Resolves with { teamId, out, into } ('sub'), { teamId, players } ('lineup'),
     * { players } ('involved'), { players, where, match } ('filter'), or null (cancelled).
     */
    open(options) {
        if (this.resolve) this.finish(false);
        const { analysis, teamId, time } = options;
        this.mode = options.mode;
        this.where = options.where;
        this.match = options.match;
        this.analysis = analysis;
        this.time = time;
        this.teamId = analysis.team(teamId) ? teamId : analysis.teams[0].id;
        this.teams = options.onlyTeam ? [analysis.team(this.teamId)] : analysis.teams;
        this.title.textContent = options.title;
        // What is picked, per team: 'sub' { out, into }, else the numbers
        this.picked = new Map();
        analysis.teams.forEach(team => {
            if (this.mode === 'sub') this.picked.set(team.id, { out: new Set(options.out), into: new Set(options.into) });
            else if (this.mode === 'lineup') this.picked.set(team.id, new Set(analysis.onCourt(team.id, time)));
            else this.picked.set(team.id, new Set((options.players || []).filter(k => k.startsWith(`${team.id}:`)).map(k => k.slice(team.id.length + 1))));
        });
        this.render();
        this.dialog.classList.add('active');
        this.input.value = '';
        requestAnimationFrame(() => this.input.focus());
        return new Promise(resolve => { this.resolve = resolve; });
    }

    render() {
        const a = this.analysis;
        this.teamsBox.innerHTML = '';
        this.teams.forEach(team => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'choice-btn analysis-team-btn';
            button.dataset.team = team.id;
            button.style.setProperty('--team-color', team.color);
            button.textContent = team.name;
            button.classList.toggle('active', team.id === this.teamId);
            button.addEventListener('click', () => this.setTeam(team.id));
            this.teamsBox.appendChild(button);
        });

        this.body.innerHTML = '';
        const team = a.team(this.teamId);
        const picked = this.picked.get(team.id);
        if (this.mode === 'sub') {
            const on = a.onCourt(team.id, this.time);
            this.body.appendChild(this.row('Out', team, team.players.filter(p => on.includes(p.number)), picked.out, 'out'));
            this.body.appendChild(this.row('In', team, team.players.filter(p => !on.includes(p.number)), picked.into, 'in'));
            this.info.textContent = picked.out.size === picked.into.size
                ? `${picked.out.size} out, ${picked.into.size} in.`
                : `${picked.out.size} out, ${picked.into.size} in: not the same number.`;
        } else {
            if (this.mode === 'filter') {
                this.body.appendChild(this.choiceRow('where', [['involved', 'Involved'], ['court', 'On the court']]));
                this.body.appendChild(this.choiceRow('match', [['one', 'One of'], ['all', 'All of']]));
            }
            const label = { lineup: 'On court', involved: 'Involved', filter: 'Players' }[this.mode];
            this.body.appendChild(this.row(label, team, team.players, picked, 'pick'));
            if (this.mode === 'lineup') {
                this.info.textContent = `${picked.size} on the court.`;
            } else {
                const all = [...this.picked.entries()].flatMap(([id, set]) => [...set].map(n => a.playerLabel(`${id}:${n}`, a.teams.length > 1)));
                const join = this.mode === 'involved' ? ', ' : { one: ' or ', all: ' and ' }[this.match];
                this.info.textContent = all.length ? `Picked: ${all.join(join)}` : 'Nobody picked yet.';
            }
        }
    }

    /** Filter: buttons to pick one value of `field` ('where' or 'match'). */
    choiceRow(field, choices) {
        const row = document.createElement('div');
        row.className = 'analysis-picker-row';
        choices.forEach(([value, text]) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'choice-btn';
            button.dataset[field] = value;
            button.textContent = text;
            button.classList.toggle('active', value === this[field]);
            button.addEventListener('click', () => {
                this[field] = value;
                this.render();
                this.input.focus();
            });
            row.appendChild(button);
        });
        return row;
    }

    /** A row of player buttons; `set`: the picked numbers. */
    row(label, team, players, set, kind) {
        const row = document.createElement('div');
        row.className = 'analysis-picker-row';
        row.dataset.kind = kind;
        row.style.setProperty('--team-color', team.color);
        const name = document.createElement('span');
        name.className = 'analysis-label';
        name.textContent = label;
        row.appendChild(name);
        players.forEach(p => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'analysis-player';
            chip.dataset.player = p.number;
            chip.textContent = p.number;
            if (p.name) chip.title = p.name;
            chip.classList.toggle('keeper', p.keeper);
            chip.classList.toggle('on', set.has(p.number));
            chip.addEventListener('click', () => {
                this.toggle(p.number);
                this.input.focus();
            });
            row.appendChild(chip);
        });
        if (players.length === 0) row.append(' —');
        return row;
    }

    setTeam(teamId) {
        this.teamId = teamId;
        this.render();
        this.input.focus();
    }

    /** Pick a player of the shown team, or not. False if there is no such number. */
    toggle(number) {
        const team = this.analysis.team(this.teamId);
        if (!team.players.some(p => p.number === number)) return false;
        const picked = this.picked.get(team.id);
        let set = picked;
        if (this.mode === 'sub') set = this.analysis.onCourt(team.id, this.time).includes(number) ? picked.out : picked.into;
        if (set.has(number)) set.delete(number);
        else set.add(number);
        this.render();
        return true;
    }

    onKey(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation(); // a dialog below stays open
            this.finish(false);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const number = this.input.value.trim();
            this.input.value = '';
            if (!number) this.finish(true);
            else if (!this.toggle(number)) this.info.textContent = `No player #${number} in ${this.analysis.team(this.teamId).name}.`;
        } else if (e.key.toLowerCase() === 't') {
            e.preventDefault();
            const teams = this.teams;
            this.setTeam(teams[(teams.findIndex(t => t.id === this.teamId) + 1) % teams.length].id);
        }
    }

    finish(ok) {
        this.dialog.classList.remove('active');
        this.input.blur(); // the keys go back to the Studio
        const resolve = this.resolve;
        this.resolve = null;
        if (!resolve) return;
        if (!ok) return resolve(null);
        if (this.mode === 'sub') {
            const picked = this.picked.get(this.teamId);
            return resolve({ teamId: this.teamId, out: [...picked.out], into: [...picked.into] });
        }
        if (this.mode === 'lineup') return resolve({ teamId: this.teamId, players: [...this.picked.get(this.teamId)] });
        const players = [...this.picked.entries()].flatMap(([id, set]) => [...set].map(n => `${id}:${n}`));
        return resolve(this.mode === 'filter' ? { players, where: this.where, match: this.match } : { players });
    }
}
