/**
 * CreateEvent - the Studio dialog to set an event (Ctrl+E) or a phase (Ctrl+D)
 * with the keyboard: arrow keys pick one, Enter or Space adds it. The team
 * is below: arrow keys or T; Shift: this event for the other team. The key of
 * an event works too. Escape closes it.
 */
class CreateEvent {
    constructor(studio) {
        this.studio = studio;
        this.dialog = document.getElementById('createEventDialog');
        this.list = document.getElementById('createEventList');
        this.teamsBox = document.getElementById('createEventTeams');
        document.getElementById('createEventClose').addEventListener('click', () => this.close());
        this.dialog.addEventListener('click', (e) => { if (e.target === this.dialog) this.close(); });
        document.addEventListener('keydown', (e) => this.onKey(e), true);
    }

    get isOpen() {
        return this.dialog.classList.contains('active');
    }

    /** `kind`: 'phase' or 'moment'. It gets the time of now: picking it does not move it. */
    open(kind) {
        const { analysis, time, markTime } = this.studio;
        const phases = kind === 'phase';
        const at = phases ? time : markTime;
        document.getElementById('createEventTitle').textContent = phases ? 'Create phase' : 'Create event';
        this.buttons = [];
        this.list.replaceChildren(...analysis.groups.filter(g => g.kind === kind).map(group => {
            const section = document.createElement('section');
            section.innerHTML = '<h3 class="analysis-section-title"></h3><div class="analysis-group"></div>';
            section.firstChild.textContent = group.name;
            analysis.typesOf(group.id).forEach(type => {
                section.lastChild.appendChild(this.button(type.name, type.key, type.color, team => this.studio.addEvent(type.id, at, team)));
            });
            if (phases && analysis.phaseAt(group.id, time)) {
                section.lastChild.appendChild(this.button('End', group.endKey, 'var(--outline-solid)', () => this.studio.endPhase(group.id, time)));
            }
            return section;
        }));
        if (!phases && analysis.teams.length) {
            const section = document.createElement('section');
            section.innerHTML = '<h3 class="analysis-section-title">On the court</h3><div class="analysis-group"></div>';
            section.lastChild.appendChild(this.button('Substitution', AnalysisUI.commandKeys().substitution, 'var(--outline-solid)', team => this.studio.substitution(team, at)));
            this.list.appendChild(section);
        }
        this.event = this.buttons[0]; // the event picked last: a team gives the focus back to it
        this.renderTeams();
        this.dialog.classList.add('active');
        this.pick(this.event);
    }

    /** The teams, the first one is picked. */
    renderTeams() {
        const { teams } = this.studio.analysis;
        document.getElementById('createEventTeamTitle').classList.toggle('hidden', !teams.length);
        this.teamsBox.replaceChildren(...teams.map(team => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'choice-btn analysis-team-btn';
            button.dataset.team = team.id;
            button.style.setProperty('--team-color', team.color);
            button.textContent = team.name;
            button.addEventListener('click', () => {
                this.setTeam(team.id);
                this.pick(this.event);
            });
            button.addEventListener('focus', () => { this.picked = button; });
            this.buttons.push(button);
            return button;
        }));
        this.setTeam(this.studio.currentTeam());
    }

    setTeam(id) {
        this.team = id;
        this.teamsBox.querySelectorAll('button').forEach(button => {
            button.classList.toggle('active', button.dataset.team === id);
            button.setAttribute('aria-pressed', String(button.dataset.team === id));
        });
    }

    /** The team that is not picked; only one team: that one. */
    otherTeam() {
        return this.studio.analysis.teams.find(team => team.id !== this.team)?.id ?? this.team;
    }

    /** The button of an event: a click runs `add(team)`. */
    button(name, key, color, add) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'analysis-type-btn';
        button.dataset.key = key || '';
        button.style.setProperty('--type-color', color);
        button.innerHTML = AnalysisUI.kbd(key);
        button.append(name);
        button.addEventListener('click', (e) => {
            this.close();
            add(e.shiftKey ? this.otherTeam() : this.team);
        });
        button.addEventListener('focus', () => { this.event = this.picked = button; });
        this.buttons.push(button);
        return button;
    }

    /**
     * Focus a button. Just opened, the window does not take the focus yet:
     * `picked` keeps the button for fast keys, and the next frame focuses it.
     */
    pick(button) {
        this.picked = button;
        button?.focus();
        requestAnimationFrame(() => {
            if (this.isOpen && !this.dialog.contains(document.activeElement)) this.picked?.focus();
        });
    }

    close() {
        this.dialog.classList.remove('active');
    }

    onKey(e) {
        if (!this.isOpen || e.key === 'Tab') return;
        e.preventDefault();
        e.stopPropagation();
        const focused = document.activeElement;
        const button = this.dialog.contains(focused) ? this.buttons.find(b => b === focused) : this.picked;
        const own = this.buttons.find(b => b.dataset.key === e.key.toLowerCase());
        if (e.key === 'Escape') this.close();
        else if (e.key.startsWith('Arrow')) this.move(button, e.key.slice(5));
        else if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        else if (e.key === 'Enter' || e.key === ' ') (button || focused).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: e.shiftKey }));
        else if (own) own.dispatchEvent(new MouseEvent('click', { shiftKey: e.shiftKey }));
        else if (e.key.toLowerCase() === 't') this.setTeam(this.otherTeam());
    }

    /** Left and right: the one before or after. Up and down: the nearest one in the next line. */
    move(from, way) {
        const { buttons } = this;
        const at = buttons.indexOf(from);
        if (at < 0) {
            this.pick(buttons[0]);
        } else if (way === 'Left' || way === 'Right') {
            this.pick(buttons[(at + (way === 'Right' ? 1 : -1) + buttons.length) % buttons.length]);
        } else {
            const place = (b) => {
                const r = b.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top };
            };
            const here = place(from);
            const down = way === 'Down' ? 1 : -1;
            const next = buttons.map(b => ({ b, ...place(b) })).filter(p => (p.y - here.y) * down > 1);
            const line = Math.min(...next.map(p => (p.y - here.y) * down));
            const [nearest] = next.filter(p => (p.y - here.y) * down < line + 1)
                .sort((p, q) => Math.abs(p.x - here.x) - Math.abs(q.x - here.x));
            if (nearest) this.pick(nearest.b);
        }
    }
}
