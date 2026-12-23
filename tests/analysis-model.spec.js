const { test, expect } = require('./test-config');

// Studio: the data of an analysis (js/analysis.js). Events, phases, who is
// on the court, scenes, filters, files. No screen here.

test.describe('Analysis model', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.sportsDashcamApp);
        await page.evaluate(() => window.sportsDashcamApp.ready);
    });

    test('Highlight: once also in what was saved before; its key only if it is free', async ({ page }) => {
        const r = await page.evaluate(() => {
            const old = (change = () => {}) => {
                const setup = Analysis.futsal();
                setup.types = setup.types.filter(t => t.id !== 'highlight');
                change(setup);
                return setup;
            };
            const run = (used) => {
                localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify({
                    plain: old(),
                    key: old(s => { s.types[0].key = '8'; }),
                    noBar: old(s => { s.groups.pop(); }),
                    has: Analysis.futsal(),
                    empty: {}
                }));
                localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(old()));
                Analysis.addHighlight(used);
                const keys = (data) => (data.types || []).filter(t => t.id === 'highlight').map(t => t.key);
                return [...Object.values(Analysis.readAll()).map(keys), keys(Analysis.loadSetup())];
            };
            const again = run([]); // done at the start of the page
            localStorage.removeItem(Analysis.HIGHLIGHT_KEY);
            const first = run([]);
            localStorage.removeItem(Analysis.HIGHLIGHT_KEY);
            return { again, first, used: run(['8']) };
        });
        expect(r.again).toEqual([[], [], [], [null], [], []]);
        expect(r.first).toEqual([[null], [null], [], [null], [], [null]]);
        expect(r.used).toEqual([[null], [null], [], [null], [], [null]]);
    });

    test('Paused: included in Futsal phases and migrated once into saved setups', async ({ page }) => {
        const r = await page.evaluate(() => {
            const old = () => {
                const setup = Analysis.futsal();
                setup.types = setup.types.filter(t => t.id !== 'paused');
                return setup;
            };
            localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify({ plain: old() }));
            localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(old()));
            localStorage.removeItem(Analysis.PAUSED_KEY);
            Analysis.addPaused([]);
            const has = (data) => (data.types || []).some(t => t.id === 'paused' && t.groupId === 'phases' && t.name === 'Paused');
            return {
                futsal: Analysis.futsal().types.some(t => t.id === 'paused' && t.groupId === 'phases'),
                saved: has(Analysis.readAll().plain),
                setup: has(Analysis.loadSetup())
            };
        });
        expect(r).toEqual({ futsal: true, saved: true, setup: true });
    });

    test('old videos: "Standard" becomes Kick-in, Corner-kick, ...; kept if a video uses it; only once', async ({ page }) => {
        const r = await page.evaluate(() => {
            const ids = ['kick-in', 'free-kick', 'corner-kick', 'throw-in', 'kick-off', 'penalty'];
            // An old setup: "Standard" in place of the six new ones
            const old = (events = []) => {
                const { groups, types, teams } = Analysis.futsal();
                const at = types.findIndex(t => t.id === 'kick-in');
                const list = types.filter(t => !ids.includes(t.id));
                list.splice(at, 0, { ...types[at], id: 'standard', name: 'Standard', key: '5' });
                return { groups, types: list, teams, events };
            };
            const run = (used) => {
                const penalty = old();
                penalty.types.push({ ...penalty.types[0], id: 'penalty', groupId: 'events', key: null });
                localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify({
                    unused: old(),
                    used: old([{ id: 'e1', typeId: 'standard', time: 3 }]),
                    penalty,
                    without: Analysis.futsal(),
                    noBar: { ...old(), groups: [] },
                    noTypes: { groups: Analysis.futsal().groups }
                }));
                localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(old()));
                Analysis.replaceStandard(used);
                const list = (data) => (data.types || []).filter(t => t.id === 'standard' || ids.includes(t.id)).map(t => `${t.id}:${t.key || ''}`).join(' ');
                return Object.fromEntries([...Object.entries(Analysis.readAll()), ['setup', Analysis.loadSetup()]].map(([id, data]) => [id, list(data)]));
            };
            const again = run([]); // done at the start of the page
            localStorage.removeItem(Analysis.STANDARDS_KEY);
            const first = run([]);
            localStorage.removeItem(Analysis.STANDARDS_KEY);
            return { again, first, keys: run(['5']) };
        });
        const all = 'kick-in: free-kick: corner-kick: throw-in: kick-off: penalty:';
        expect(r.again).toMatchObject({ unused: 'standard:5', setup: 'standard:5' });
        expect(r.first).toEqual({
            unused: all,
            used: 'standard:5 kick-in: free-kick: corner-kick: throw-in: kick-off: penalty:',
            penalty: all, // the one that is there is kept
            without: all,
            noBar: 'standard:5',
            noTypes: '',
            setup: all
        });
        expect(r.keys.unused).toBe('kick-in: free-kick: corner-kick: throw-in: kick-off: penalty:');
    });

    test('new default keys in what is saved: phases get letters, events none; once, own keys stay', async ({ page }) => {
        const r = await page.evaluate(() => {
            const before = { offense: '1', defense: '2', 'transition-offense': '3', 'transition-defense': '4', paused: null, 'kick-in': '5', foul: '6', goal: '7' };
            const old = (own = {}, endKey = '0') => {
                const setup = Analysis.futsal();
                setup.groups[0].endKey = endKey;
                setup.types.forEach(t => { t.key = { ...before, ...own }[t.id] ?? null; });
                return setup;
            };
            const run = () => {
                const less = old();
                less.types = less.types.filter(t => t.id !== 'paused');
                localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify({
                    plain: old(),
                    own: old({ offense: 'h', goal: 'w' }),
                    between: old({ paused: 'q', 'corner-kick': 'v', 'throw-in': 'w' }, null),
                    less,
                    noBar: { ...old(), groups: [] },
                    broken: {}
                }));
                localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(old()));
                Analysis.newKeys(['e']); // a key of the Studio
                const { broken, ...all } = Analysis.readAll();
                return [...Object.values(all), Analysis.loadSetup()].map(data =>
                    [...data.types.filter(t => t.key).map(t => `${t.id[0]}${t.key}`), data.groups[0]?.endKey].join(' '));
            };
            const again = run(); // done at the start of the page
            localStorage.removeItem(Analysis.NEW_KEYS_KEY);
            return { again, first: run() };
        });
        expect(r.again[0]).toBe('o1 d2 t3 t4 k5 f6 g7 0');
        expect(r.first).toEqual(['oa dd tq t4 ps w', 'oh dd tq t4 ps gw 0', 'oa dd tq t4 ps ', 'oa dd tq t4 w', 'oa dd tq t4 ps ', 'oa dd tq t4 ps w']);
    });

    test('a new analysis: the last setup, else Futsal; old data is read', async ({ page }) => {
        const r = await page.evaluate(() => {
            localStorage.removeItem(Analysis.SETUP_KEY);
            const futsal = new Analysis();
            localStorage.setItem(Analysis.SETUP_KEY, 'not json');
            const broken = new Analysis();
            localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify({ groups: [] }));
            const half = new Analysis();
            const own = { groups: [{ id: 'g', name: 'G', kind: 'moment', endKey: 'x' }], types: [{ id: 't', groupId: 'g' }], teams: [{ id: 'a', players: ['4', { number: 5 }] }] };
            localStorage.setItem(Analysis.SETUP_KEY, JSON.stringify(own));
            const last = new Analysis();
            const data = new Analysis({
                groups: [{ id: 'p', kind: 'phase', endKey: 'Enter' }, { id: 'm' }],
                types: [{ id: 'o', groupId: 'p', key: 'O', pre: '3', post: 'x', opposite: 'd' }, { id: 'd', groupId: 'p' }, { id: 'lost', groupId: 'nowhere' }, { id: 'g', groupId: 'm', goal: 1, ask: 1 }],
                teams: [{ id: 'a', name: 'A' }, { id: 'b', color: '#123456', players: [] }],
                events: [
                    { id: 'e1', typeId: 'o', teamId: 'a', time: '2', players: ['a:1', 'zz:2'], note: 'hi' },
                    { typeId: 'g', teamId: 'nope', time: 1 },
                    { typeId: 'end', groupId: 'p', time: 5 },
                    { typeId: 'end', groupId: 'm', time: 6 },
                    { typeId: 'lost', time: 1 },
                    { typeId: 'o', time: 'x' }
                ],
                lineups: [{ teamId: 'a', time: 3, players: [1, 2] }, { teamId: 'zz', time: 1 }, { teamId: 'b', time: 'x' }, { teamId: 'b', time: 0 }],
                filter: { op: 'any', items: [] }
            });
            return {
                futsal: futsal.types.map(t => t.key).join(''),
                broken: broken.groups.length,
                half: half.groups.length,
                last: { endKey: last.groups[0].endKey, players: last.teams[0].players, color: last.types[0].color },
                groups: data.groups,
                types: data.types.map(t => [t.id, t.key, t.pre, t.post, t.goal, t.ask, t.opposite, t.name, t.color]),
                teams: data.teams.map(t => [t.name, t.color]),
                events: data.events.map(e => [e.typeId, e.teamId, e.time, e.players, e.note, e.groupId]),
                firstId: data.events[0].id.startsWith('ev-'),
                lineups: data.lineups,
                filter: data.filter.op,
                noFilter: new Analysis({ ...Analysis.futsal(), filter: { op: 'all' } }).filter.items
            };
        });
        expect(r.futsal).toBe('adqes');
        expect(r.broken).toBe(2);
        expect(r.half).toBe(2);
        expect(r.last).toEqual({ endKey: null, players: [{ number: '4', name: '' }, { number: '5', name: '' }], color: '#94a3b8' });
        expect(r.groups).toEqual([{ id: 'p', name: '', kind: 'phase', endKey: null }, { id: 'm', name: '', kind: 'moment', endKey: null }]);
        expect(r.types).toEqual([
            ['o', 'o', 3, null, false, false, 'd', '', '#94a3b8'],
            ['d', null, null, null, false, false, null, '', '#94a3b8'],
            ['g', null, null, null, true, true, null, '', '#94a3b8']
        ]);
        expect(r.teams).toEqual([['A', '#94a3b8'], ['', '#123456']]);
        expect(r.events).toEqual([
            ['g', null, 1, [], '', undefined],
            ['o', 'a', 2, ['a:1'], 'hi', undefined],
            ['end', null, 5, [], '', 'p']
        ]);
        expect(r.firstId).toBe(true);
        expect(r.lineups).toEqual([{ id: expect.any(String), teamId: 'b', time: 0, players: [] }, { id: expect.any(String), teamId: 'a', time: 3, players: ['1', '2'] }]);
        expect(r.filter).toBe('any');
        expect(r.noFilter).toEqual([]);
    });

    test('seconds and keys', async ({ page }) => {
        const r = await page.evaluate(() => [
            Analysis.seconds(null), Analysis.seconds(undefined), Analysis.seconds(''), Analysis.seconds('x'),
            Analysis.seconds(-4), Analysis.seconds(999), Analysis.seconds('7'),
            Analysis.key('A'), Analysis.key(' x '), Analysis.key('Enter'), Analysis.key(null), Analysis.key(undefined)
        ]);
        expect(r).toEqual([null, null, null, null, 0, 300, 7, 'a', 'x', null, null, null]);
    });

    test('events, phases, keys', async ({ page }) => {
        const r = await page.evaluate(() => {
            const a = new Analysis(Analysis.futsal());
            const out = {};
            out.empty = a.isEmpty();
            const off = a.addEvent('offense', 'team-a', 2);
            const replaced = a.addEvent('defense', 'team-a', 2.01); // same moment: replaces Offense
            out.afterReplace = a.events.map(e => e.typeId);
            a.addEvent('goal', null, -1);
            a.addEvent('goal', 'team-b', 2.02); // a moment: does not replace
            const end = a.endPhase('phases', 8);
            out.phaseAt = [a.phaseAt('phases', 1), a.phaseAt('phases', 3)?.typeId, a.phaseAt('phases', 9)];
            out.groupOf = [a.groupOf(end).id, a.groupOf(replaced).id];
            out.keys = [a.keyAction('a').type.id, a.keyAction('w').endGroup.id, a.keyAction('z'), a.keyAction('Enter'), a.keyAction('')];
            out.event = [a.event(end.id) === end, a.event('nope')];
            a.updateEvent(replaced.id, { typeId: 'goal' }); // another bar: not changed
            a.updateEvent(replaced.id, { typeId: 'nope' });
            a.updateEvent(replaced.id, { typeId: 'offense', teamId: 'nope', time: -3, players: ['team-a:1', 'team-a:1'], note: '  go  ' });
            out.updated = { ...a.event(replaced.id) };
            a.updateEvent(replaced.id, { teamId: 'team-b' });
            out.team = a.event(replaced.id).teamId;
            a.removeEvent(off.id);
            a.removeEvent(end.id);
            out.count = a.events.length;
            out.notEmpty = a.isEmpty();
            out.player = [a.player('team-a', '7').number, a.player('team-a', '99'), a.player('nope', '1')];
            a.teams[0].players[0].name = 'Paul';
            out.labels = [a.playerLabel('team-a:1'), a.playerLabel('team-a:1', true), a.playerLabel('team-a:99'), a.playerLabel('team-b:2', true)];
            out.lookups = [a.group('nope'), a.type('nope'), a.team('nope'), a.typesOf('events').length];
            return out;
        });
        expect(r.empty).toBe(true);
        expect(r.afterReplace).toEqual(['defense']);
        expect(r.phaseAt).toEqual([null, 'defense', null]);
        expect(r.groupOf).toEqual(['phases', 'phases']);
        expect(r.keys).toEqual(['offense', 'phases', null, null, null]);
        expect(r.event).toEqual([true, null]);
        expect(r.updated).toMatchObject({ typeId: 'offense', teamId: null, time: 0, players: ['team-a:1'], note: 'go' });
        expect(r.team).toBe('team-b');
        expect(r.count).toBe(3);
        expect(r.notEmpty).toBe(false);
        expect(r.player).toEqual(['7', null, null]);
        expect(r.labels).toEqual(['#1 Paul', '#1 Paul (Team A)', '#99', '#2 (Team B)']);
        expect(r.lookups).toEqual([null, null, null, 9]);
    });

    // Start: 1, 2, 3. At 10: 2 out, 7 in. At 20: 3 out, 8 in. At 30: 7 out, 2 in.
    test.describe('mistakes with several substitutions', () => {
        /**
         * Run `edit` (code with `a`) as an edit at `time`; `more`: before it, `then`: a second edit there.
         * Returns the changes after it ("10: -2 +7"), what does not fit, and who is on the court at the end.
         */
        const run = (page, time, edit, { more = '', then = null } = {}) => page.evaluate(([time, edit, more, then]) => {
            const a = new Analysis(Analysis.futsal());
            a.setOnCourt('team-a', 0, ['1', '2', '3']);
            a.substitute('team-a', 10, ['2'], ['7']);
            a.substitute('team-a', 20, ['3'], ['8']);
            a.substitute('team-a', 30, ['7'], ['2']);
            a.setOnCourt('team-b', 15, ['1', '2']); // the other team: never changes
            const run = (code) => new Function('a', code)(a);
            run(more);
            a.editCourt('team-a', time, () => run(edit));
            if (then) a.editCourt('team-a', time, () => run(then));
            const saved = new Analysis(a.toJSON()); // all is kept in the file
            const text = (l, { out, into }) => `${l.time}: ${[...out.map(p => `-${p}`), ...into.map(p => `+${p}`)].join(' ')}`;
            return {
                changes: saved.lineups.filter(l => l.teamId === 'team-a').map(l => text(l, saved.substitutionOf(l))),
                wrong: saved.wrongSubstitutions().map(l => text(l, l.wrong)),
                end: saved.onCourt('team-a', 99).sort().join(),
                other: saved.onCourt('team-b', 99).join()
            };
        }, [time, edit, more, then]);
        const START = '0: +1 +2 +3';
        const LATER = ['20: -3 +8', '30: -7 +2'];

        test('wrong player in, edited: the later ones keep who goes out and comes in', async ({ page }) => {
            // 9 comes in, not 7. But at 30 it is 7 who goes out
            const edit = `a.setOnCourt('team-a', 10, ['1', '3', '9'])`;
            const r = await run(page, 10, edit);
            expect(r).toEqual({ changes: [START, '10: -2 +9', ...LATER], wrong: ['30: -7'], end: '1,2,8,9', other: '1,2' });
            // Edited back: all fits again
            const back = await run(page, 10, edit, { then: `a.setOnCourt('team-a', 10, ['1', '3', '7'])` });
            expect(back).toEqual({ changes: [START, '10: -2 +7', ...LATER], wrong: [], end: '1,2,8', other: '1,2' });
        });

        test('a player goes out who goes out again later', async ({ page }) => {
            const r = await run(page, 10, `a.setOnCourt('team-a', 10, ['1', '2', '7'])`);
            expect(r.changes).toEqual([START, '10: -3 +7', ...LATER]);
            expect(r.wrong).toEqual(['20: -3', '30: +2']); // 2 never went out
        });

        test('a player comes in who comes in again later', async ({ page }) => {
            const r = await run(page, 10, `a.setOnCourt('team-a', 10, ['1', '3', '8'])`);
            expect(r.changes).toEqual([START, '10: -2 +8', ...LATER]);
            expect(r.wrong).toEqual(['20: +8', '30: -7']);
        });

        test('the same substitution twice', async ({ page }) => {
            const r = await run(page, 10, `a.setOnCourt('team-a', 10, ['1', '7', '8'])`);
            expect(r.changes).toEqual([START, '10: -2 -3 +7 +8', ...LATER]);
            expect(r.wrong).toEqual(['20: -3 +8']);
            expect(r.end).toBe('1,2,8');
        });

        test('one forgotten, added later: the ones after it do not undo it', async ({ page }) => {
            const r = await run(page, 5, `a.substitute('team-a', 5, ['1'], ['4'])`);
            expect(r.changes).toEqual([START, '5: -1 +4', '10: -2 +7', ...LATER]);
            expect(r.wrong).toEqual([]);
            expect(r.end).toBe('2,4,8');
        });

        test('one too many, deleted', async ({ page }) => {
            const fits = await run(page, 20, `a.removeLineup(a.lineupAt('team-a', 20))`);
            expect(fits.changes).toEqual([START, '10: -2 +7', '30: -7 +2']);
            expect(fits.wrong).toEqual([]);
            expect(fits.end).toBe('1,2,3');
            // Deleted, but the player who came in goes out later
            const r = await run(page, 10, `a.removeLineup(a.lineupAt('team-a', 10))`);
            expect(r.changes).toEqual([START, ...LATER]);
            expect(r.wrong).toEqual(['30: -7 +2']);
            expect(r.end).toBe('1,2,8');
        });

        test('wrong first lineup, edited or deleted', async ({ page }) => {
            const fits = await run(page, 0, `a.setOnCourt('team-a', 0, ['5', '2', '3'])`);
            expect(fits.changes).toEqual(['0: +5 +2 +3', '10: -2 +7', ...LATER]);
            expect(fits.wrong).toEqual([]);
            expect(fits.end).toBe('2,5,8');
            // Deleted: the next one is the first lineup now, the players stay
            const r = await run(page, 0, `a.removeLineup(a.lineupAt('team-a', 0))`);
            expect(r.changes).toEqual(['10: +1 +3 +7', ...LATER]);
            expect(r.wrong).toEqual([]);
            // A lineup before the first one
            const early = await run(page, 0, `a.setOnCourt('team-a', 0, ['1', '2', '4'])`, { more: `a.removeLineup(a.lineupAt('team-a', 0))` });
            expect(early.changes).toEqual(['0: +1 +2 +4', '10: -2 -4 +3 +7', ...LATER]);
            expect(early.wrong).toEqual([]);
        });

        test('a whole new lineup later stays as it is', async ({ page }) => {
            const r = await run(page, 10, `a.setOnCourt('team-a', 10, ['1', '3', '9'])`, {
                more: `a.removeLineup(a.lineupAt('team-a', 30)); a.setOnCourt('team-a', 25, ['4', '5', '7'], true); a.substitute('team-a', 30, ['7'], ['2'])`
            });
            expect(r.changes).toEqual([START, '10: -2 +9', '20: -3 +8', '25: -1 -9 -8 +4 +5 +7', '30: -7 +2']);
            expect(r.wrong).toEqual([]);
        });

        test('two at the same moment: both count; a whole new lineup is kept in the file and in parts of a match', async ({ page }) => {
            const r = await run(page, 10.02, `a.substitute('team-a', 10.02, ['1'], ['4'])`);
            expect(r.changes[1]).toBe('10.02: -1 -2 +7 +4');
            expect(r.wrong).toEqual([]);
            expect(r.end).toBe('2,4,8');
            expect(await page.evaluate(() => {
                const a = new Analysis(Analysis.futsal());
                a.setOnCourt('team-a', 0, ['1']);
                a.setOnCourt('team-a', 5, ['2'], true);
                a.substitute('team-a', 8, ['2'], ['3']);
                const full = (x) => x.lineups.map(l => Boolean(l.full));
                return [full(new Analysis(a.toJSON())), full(Analysis.merge([{ analysis: a, offset: 0 }, { analysis: a, offset: 10 }]))];
            })).toEqual([[false, true, false], [true, true, false, true, true, false]]);
        });
    });

    test('who is on the court: lineups, changes, substitutions', async ({ page }) => {
        const r = await page.evaluate(() => {
            const a = new Analysis(Analysis.futsal());
            const out = {};
            out.none = a.onCourt('team-a', 5);
            a.setOnCourt('team-a', -1, ['1', '2', '3', 4, '5']);
            a.setOnCourt('team-a', 0.01, ['1', '2', '3', '4', '5']); // the same moment: replaced
            a.setOnCourt('team-b', 0, ['1']);
            a.substitute('team-a', 10, ['2'], ['6']);
            a.setOnCourt('team-a', 10.02, ['1', '3', '4', '5', '6', '7']); // same moment: replaced
            out.lineups = a.lineups.map(l => [l.teamId, l.time, l.players.join(',')]);
            out.at = [a.onCourt('team-a', 9).join(','), a.onCourt('team-a', 11).join(',')];
            out.during = a.onCourtDuring('team-a', 5, 20).sort((x, y) => x - y).join(',');
            a.removeLineup(a.lineups[0]);
            out.left = a.lineups.length;
            return out;
        });
        expect(r.none).toEqual([]);
        expect(r.lineups).toEqual([['team-b', 0, '1'], ['team-a', 0.01, '1,2,3,4,5'], ['team-a', 10.02, '1,3,4,5,6,7']]);
        expect(r.at).toEqual(['1,2,3,4,5', '1,3,4,5,6,7']);
        expect(r.during).toBe('1,2,3,4,5,6,7');
        expect(r.left).toBe(2);
    });

    test('scenes, time ranges and the filter: AND, OR, XOR, NOT, opposite phases', async ({ page }) => {
        const r = await page.evaluate(() => {
            const a = new Analysis(Analysis.futsal());
            a.types.find(t => t.id === 'goal').pre = 4;
            a.setOnCourt('team-a', 0, ['1', '7']);
            a.setOnCourt('team-a', 15, ['1', '9']);
            a.addEvent('offense', 'team-a', 10);
            a.addEvent('defense', null, 20);
            a.endPhase('phases', 30);
            a.addEvent('transition-offense', 'team-b', 40);
            const goal = a.addEvent('goal', 'team-a', 12);
            a.updateEvent(goal.id, { players: ['team-a:7'], note: 'nice' });
            a.addEvent('foul', 'team-b', 50);
            a.addEvent('kick-in', null, 0.5);
            const defaults = { moment: { pre: 10, post: 2 }, phase: { pre: 1, post: 0 } };
            const scenes = a.scenes(60, defaults);
            const s = (id) => scenes.find(x => x.type.id === id);
            const match = (filter) => scenes.filter(sc => Analysis.matches(filter, sc)).map(sc => sc.type.id).join(',');
            const c = (field, value, extra = {}) => ({ field, value, not: false, ...extra });
            return {
                count: scenes.length,
                offense: [s('offense').start, s('offense').end, s('offense').from, s('offense').to, s('offense').players.join(',')],
                lastPhase: [s('transition-offense').end, s('transition-offense').views.map(v => `${v.type.id}/${v.team.id}`)],
                noTeamViews: s('defense').views.length,
                goal: [s('goal').from, s('goal').to, s('goal').players.join(','), s('goal').involved],
                kickIn: [s('kick-in').from, s('kick-in').to],
                noDefaults: a.scenes(60).find(x => x.type.id === 'foul').from,
                ranges: Analysis.ranges(scenes).map(x => [x.from, x.to, x.scenes.length]),
                short: Analysis.ranges([{ from: 1, to: 1.01 }]).length,
                all: match(Analysis.emptyFilter()),
                type: match({ op: 'all', items: [c('type', 'goal')] }),
                group: match({ op: 'all', items: [c('group', 'phases')] }),
                team: match({ op: 'all', items: [c('team', 'team-b')] }),
                noTeam: match({ op: 'all', items: [c('team', '')] }),
                noTeam2: match({ op: 'all', items: [c('team', null)] }),
                // Defense of team A: the Transition Offense of team B is Transition Defense for A
                opposite: match({ op: 'all', items: [c('type', 'transition-defense'), c('team', 'team-a')] }),
                player: match({ op: 'all', items: [c('player', '9', { team: 'team-a' })] }),
                involved: match({ op: 'all', items: [c('involved', '7', { team: 'team-a' })] }),
                note: match({ op: 'all', items: [c('note')] }),
                any: match({ op: 'any', items: [c('type', 'goal'), c('type', 'foul')] }),
                one: match({ op: 'one', items: [c('group', 'events'), c('team', 'team-a')] }),
                not: match({ op: 'all', not: true, items: [c('group', 'phases')] }),
                wants: [
                    a.wantsPhases(Analysis.emptyFilter()),
                    a.wantsPhases({ op: 'all', items: [c('type', 'goal'), c('player', '7', { team: 'team-a' })] }),
                    a.wantsPhases({ op: 'any', items: [c('type', 'goal'), { op: 'all', items: [c('type', 'defense')] }] }),
                    a.wantsPhases({ op: 'all', items: [c('group', 'phases')] }),
                    a.wantsPhases({ op: 'all', items: [c('group', 'events')] }),
                    a.wantsPhases({ op: 'all', items: [c('group', 'gone'), c('type', 'gone')] })
                ],
                notCond: match({ op: 'all', items: [c('group', 'events', { not: true }), c('team', 'team-a')] })
            };
        });
        expect(r.count).toBe(6);
        expect(r.offense).toEqual([10, 20, 9, 20, 'team-a:1,team-a:7,team-a:9']);
        expect(r.lastPhase).toEqual([60, ['transition-offense/team-b', 'transition-defense/team-a']]);
        expect(r.noTeamViews).toBe(1);
        expect(r.goal).toEqual([8, 14, 'team-a:1,team-a:7', ['team-a:7']]);
        expect(r.kickIn).toEqual([0, 2.5]);
        expect(r.noDefaults).toBe(50);
        expect(r.ranges).toEqual([[0, 2.5, 1], [8, 30, 3], [39, 60, 2]]);
        expect(r.short).toBe(0);
        expect(r.all).toBe('kick-in,offense,goal,defense,transition-offense,foul');
        expect(r.type).toBe('goal');
        expect(r.group).toBe('offense,defense,transition-offense');
        // Offense of team A is Defense of team B: it counts for B too
        expect(r.team).toBe('offense,transition-offense,foul');
        expect(r.noTeam).toBe('kick-in,defense');
        expect(r.noTeam2).toBe('kick-in,defense');
        expect(r.opposite).toBe('transition-offense');
        expect(r.player).toBe('offense,defense,transition-offense,foul');
        expect(r.involved).toBe('goal');
        expect(r.note).toBe('goal');
        expect(r.any).toBe('goal,foul');
        expect(r.one).toBe('kick-in,offense,transition-offense,foul');
        expect(r.not).toBe('kick-in,goal,foul');
        expect(r.wants).toEqual([false, false, true, true, false, false]);
        expect(r.notCond).toBe('offense,transition-offense');
    });

    test('saving: per video, the last setup, saved filters, files, joining parts', async ({ page }) => {
        const r = await page.evaluate(() => {
            const out = {};
            localStorage.setItem(Analysis.STORAGE_KEY, 'not json');
            out.badAll = Analysis.readAll();
            localStorage.setItem(Analysis.FILTERS_KEY, 'not json');
            out.badFilters = Analysis.savedFilters();
            localStorage.removeItem(Analysis.FILTERS_KEY);
            out.noFilters = Analysis.savedFilters();
            Analysis.storeFilters([{ name: 'x', filter: Analysis.emptyFilter() }]);
            out.filters = Analysis.savedFilters().map(f => f.name);

            const a = new Analysis(Analysis.futsal());
            a.teams[0].name = 'Us';
            a.addEvent('goal', 'team-a', 3);
            a.endPhase('phases', 1);
            a.setOnCourt('team-a', 0, ['1']);
            out.has = [Analysis.has('clip1')];
            a.save('clip1');
            out.has.push(Analysis.has('clip1'));
            out.loaded = Analysis.load('clip1').events.length;
            out.fresh = Analysis.load('clip2').teams[0].name; // the last setup
            out.setup = Object.keys(a.setup());
            const file = JSON.stringify(a.toFile({ filename: 'v', duration: 5 }));
            const read = Analysis.fromFile(file);
            out.file = [read.video.filename, read.analysis.events.length, read.analysis.events.find(e => e.typeId === 'end').groupId];
            out.noVideo = Analysis.fromFile(JSON.stringify({ ...a.toFile(), video: undefined })).video;
            out.errors = ['{', '"x"', 'null', JSON.stringify({ format: Analysis.FORMAT, version: 99 }), JSON.stringify({ format: Analysis.FORMAT, version: 1, groups: [] })]
                .map(text => { try { Analysis.fromFile(text); return 'ok'; } catch (e) { return e.message; } });

            const b = new Analysis(Analysis.futsal());
            b.addEvent('foul', 'team-b', 2);
            b.setOnCourt('team-b', 1, ['3']);
            const merged = Analysis.merge([{ analysis: a, offset: 0 }, { analysis: b, offset: 100 }]);
            // A deleted video: its analysis is gone
            out.removed = [Analysis.has('clip1')];
            Analysis.remove('clip1');
            out.removed.push(Analysis.has('clip1'));
            out.merged = [merged.teams[0].name, merged.events.map(e => e.time), merged.lineups.map(l => l.time)];
            return out;
        });
        expect(r.badAll).toEqual({});
        expect(r.badFilters).toEqual([]);
        expect(r.noFilters).toEqual([]);
        expect(r.filters).toEqual(['x']);
        expect(r.has).toEqual([false, true]);
        expect(r.loaded).toBe(2);
        expect(r.fresh).toBe('Us');
        expect(r.setup).toEqual(['groups', 'types', 'teams']);
        expect(r.file).toEqual(['v', 2, 'phases']);
        expect(r.noVideo).toBe(null);
        expect(r.errors).toEqual([
            'This is not an analysis file (no JSON).',
            'This is not an analysis file.',
            'This is not an analysis file.',
            'This analysis file is from a newer version of the app.',
            'The analysis file is damaged.'
        ]);
        expect(r.removed).toEqual([true, false]);
        expect(r.merged).toEqual(['Us', [1, 3, 102], [0, 101]]);
    });
});
