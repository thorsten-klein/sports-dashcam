/**
 * AnalysisPicker - a small dialog to pick players, by touch or keyboard.
 *
 * Modes:
 *   'sub':      a substitution. Out: who is on the court. In: the bench.
 *   'lineup':   who is on the court (tap to switch each player).
 *   'involved': the players of an event (scorer, fouler, ...).
 *   'team':     only a team: a tap on it is all.
 *   'filter':   players to filter by: involved, or on the court.
 *
 * Keys: type a number and Enter: that player (of the shown team) is
 * picked or not. Enter with no number: done. T: the other team.
 * A substitution needs as many players out as in. Or "None" on one side,
 * e.g. for a 2 min penalty. N: "None" for the side with nobody picked.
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
        this.ok = document.getElementById('analysisPickerOk');
        this.ok.addEventListener('click', () => this.finish(true));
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
                this.input.focus(); // typed on a keyboard: no screen keyboard comes
                return;
            }
            if (['Enter', 'Escape', 't', 'T'].includes(e.key) || (this.mode === 'sub' && ['n', 'N'].includes(e.key))) {
                e.stopPropagation();
                this.onKey(e);
            }
        }, true);
    }

    /**
     * Focus the number field, for typing. Not on a touch screen: there it
     * would open the screen keyboard, and players are picked by tap.
     * Keys of a real keyboard reach the picker anyway (see above).
     */
    focusInput() {
        if (!window.matchMedia('(pointer: coarse)').matches) this.input.focus();
    }

    get isOpen() {
        return this.dialog.classList.contains('active');
    }

    /**
     * Open it. `options`: { mode, title, analysis, teamId, time, players }
     * (players: for 'involved' and 'filter', the picked "teamId:number" keys;
     * for 'filter' also where: 'court' (the default) or 'involved', match: 'one' or 'all').
     * For 'sub' also out, into: the numbers picked at first; none: 'out' or 'into', the side with "None". onlyTeam: no other team to pick.
     * Resolves with { teamId, out, into } ('sub'),
     * { players, teamId } ('involved'; teamId: the team shown last. 'team': no players), { players, where, match } ('filter'), or null (cancelled).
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
            if (this.mode === 'sub') {
                const defaultNone = analysis.onCourt(team.id, time).length === 0 ? 'out' : null;
                this.picked.set(team.id, { out: new Set(options.out), into: new Set(options.into), none: options.none || defaultNone });
            } else {
                this.picked.set(team.id, new Set((options.players || []).filter(k => k.startsWith(`${team.id}:`)).map(k => k.slice(team.id.length + 1))));
            }
        });
        this.render();
        this.dialog.classList.toggle('team-only', this.mode === 'team');
        this.dialog.classList.add('active');
        this.input.value = '';
        requestAnimationFrame(() => this.focusInput());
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
            button.classList.toggle('active', team.id === this.teamId && this.mode !== 'team');
            button.addEventListener('click', () => {
                this.setTeam(team.id);
                if (this.mode === 'team') this.finish(true);
            });
            this.teamsBox.appendChild(button);
        });

        this.body.innerHTML = '';
        const team = a.team(this.teamId);
        const picked = this.picked.get(team.id);
        const on = this.mode === 'sub' ? a.onCourt(team.id, this.time) : [];
        this.ok.disabled = this.mode === 'sub' && on.length > 0 && !picked.none && picked.out.size !== picked.into.size;
        if (this.mode === 'sub') {
            const rows = [
                this.row('Out', team, team.players.filter(p => on.includes(p.number)), picked.out, 'out'),
                this.row('In', team, team.players.filter(p => !on.includes(p.number)), picked.into, 'in')
            ];
            rows[0].appendChild(this.noneButton('out', 'Nobody goes out'));
            rows[1].appendChild(this.noneButton('into', 'Nobody comes in'));
            this.body.append(...rows);
            const label = (text, cls = '') => {
                const span = document.createElement('span');
                if (cls) span.className = cls;
                span.textContent = text;
                return span;
            };
            const side = (text, kind, key) => {
                if (picked.none === key) return [label(`${text} None`)];
                return picked[key].size ? [label(text), ...[...picked[key]].map(n => this.circled(team, n, kind))] : [];
            };
            const sides = [side('Out:', 'out', 'out'), side('In:', 'in', 'into')].filter(s => s.length);
            const all = sides.flatMap((s, i) => {
                if (i && s[0]) s[0].classList.add('analysis-picker-side-sep');
                return i ? [' ', ...s] : s;
            });
            this.info.replaceChildren(...(all.length ? all : ['Nobody picked yet.']));
            if (this.ok.disabled) {
                const why = document.createElement('div');
                why.className = 'analysis-picker-why';
                why.textContent = `${picked.out.size} out, ${picked.into.size} in: not the same number.`;
                this.info.append(why);
            }
        } else {
            if (this.mode === 'filter') {
                this.body.appendChild(this.choiceRow('where', [['court', 'On the court'], ['involved', 'Directly involved']]));
                this.body.appendChild(this.choiceRow('match', [['one', 'One of'], ['all', 'All of']]));
            }
            const label = { involved: 'Involved', filter: 'Players' }[this.mode];
            this.body.appendChild(this.row(label, team, team.players, picked, 'pick'));
            const all = [...this.picked.entries()].flatMap(([id, set]) => [...set].map(n => this.circled(a.team(id), n, 'pick')));
            // Filter: "or" / "and" between the players
            const join = this.mode === 'filter' ? [{ one: 'or', all: 'and' }[this.match]] : [];
            this.info.replaceChildren(...(all.length ? all.flatMap((player, i) => (i ? [...join, player] : [player])) : ['Nobody picked yet.']));
        }
    }

    /** "None" for a side of a substitution ('out' or 'into'). */
    noneButton(side, title) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'analysis-player analysis-none';
        button.textContent = 'None';
        button.title = `${title}, e.g. a 2 min penalty (N)`;
        button.classList.toggle('on', this.picked.get(this.teamId).none === side);
        button.addEventListener('click', () => {
            this.toggleNone(side);
            this.focusInput();
        });
        return button;
    }

    /** "None" for a side, or not: nobody is picked there. Only one side can have it. */
    toggleNone(side) {
        const picked = this.picked.get(this.teamId);
        picked.none = picked.none === side ? null : side;
        picked[side].clear();
        this.render();
    }

    /** A picked player for the info line: the number in a dot in the team color, a circle around, the name right of it. */
    circled(team, number, kind) {
        const player = document.createElement('span');
        player.className = 'analysis-picked';
        player.dataset.kind = kind;
        player.style.setProperty('--team-color', team.color);
        player.title = this.analysis.playerLabel(`${team.id}:${number}`, this.analysis.teams.length > 1);
        const name = this.analysis.player(team.id, number)?.name;
        player.append(this.dot(number), ...(name ? [name] : []));
        player.classList.toggle('named', Boolean(name));
        return player;
    }

    dot(number) {
        const dot = document.createElement('span');
        dot.className = 'analysis-player-dot';
        dot.textContent = number;
        return dot;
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
                this.focusInput();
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
            // The number in a dot in the team color, the name right of it
            chip.append(this.dot(p.number));
            if (p.name) {
                const name = document.createElement('span');
                name.className = 'analysis-player-name';
                name.textContent = p.name;
                chip.append(' ', name);
                chip.title = p.name;
            }
            chip.classList.toggle('on', set.has(p.number));
            chip.addEventListener('click', () => {
                this.toggle(p.number);
                this.focusInput();
            });
            row.appendChild(chip);
        });
        if (players.length === 0) row.append(' —');
        return row;
    }

    setTeam(teamId) {
        this.teamId = teamId;
        this.render();
        this.focusInput();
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
        if (this.mode === 'sub' && set === picked[picked.none]) picked.none = null; // somebody after all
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
            if (!number) {
                if (!this.ok.disabled) this.finish(true);
            } else if (!this.toggle(number)) this.info.textContent = `No player #${number} in ${this.analysis.team(this.teamId).name}.`;
        } else if (this.mode === 'sub' && e.key.toLowerCase() === 'n') {
            e.preventDefault();
            const { out, into } = this.picked.get(this.teamId);
            if (out.size && !into.size) this.toggleNone('into');
            else if (into.size && !out.size) this.toggleNone('out');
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
        const players = [...this.picked.entries()].flatMap(([id, set]) => [...set].map(n => `${id}:${n}`));
        return resolve(this.mode === 'filter' ? { players, where: this.where, match: this.match } : { players, teamId: this.teamId });
    }
}
