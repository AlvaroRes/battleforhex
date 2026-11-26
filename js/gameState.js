import { CONSTANTS } from './constants.js';
import { HexUtils } from './hexUtils.js';
import { START_POSITIONS, GameEngine } from './engine.js';
import { play } from './sfx.js';

// Client-side view of the game. The server owns the real state: this class
// renders whatever the server last sent and turns clicks into action requests.
// Nothing here changes the board directly.
export class GameState {
    constructor() {
        // Hex objects are created once and updated in place, because the
        // renderer keeps references to them (mesh.userData.hex, hoveredHex...).
        this.grid = HexUtils.generateGrid(CONSTANTS.GRID_RADIUS);
        this.startPositions = START_POSITIONS;

        // Read-only mirror of the rules, sharing our grid, used only to show
        // hints (valid tiles, reachable hexes). The server still decides.
        this.rules = new GameEngine();
        this.rules.grid = this.grid;
        this.lastAction = null;
        this._hintsKey = null;
        this._hints = null;

        this.version = -1;
        this.round = 1;
        this.currentPlayer = 1;
        this.phase = 'PLACEMENT';
        this.players = {
            1: { resources: { wood: 0, stone: 0, pasture: 0 } },
            2: { resources: { wood: 0, stone: 0, pasture: 0 } }
        };
        this.pools = JSON.parse(JSON.stringify(CONSTANTS.POOLS));
        this.winner = null;
        this.winReason = null;
        this.roundLimit = null;
        this.mode = null;
        this.modeName = '';
        this.hill = null;
        this.hillTurns = 0;
        this.hillHold = { 1: 0, 2: 0 };
        this.canSkipPlacement = false;
        this.canEndTurn = false;
        this.startBonus = { 1: 1, 2: 1 };

        // Local, UI-only state
        this.hoveredHex = null;
        this.selectedHex = null;
        this.buildMode = null;      // { type: 'UNIT'|'BUILDING', key }
        this.pendingHexId = null;   // hex chosen for terrain, waiting for type
        this.freeUnitType = null;   // chosen free unit, waiting for a hex
        this.freeBonus = null;      // chosen starting resource bonus
        this.abilityMode = null;    // { kind, type? } special action waiting for a target tile
        this.factions = { 1: 'KINGDOMS', 2: 'KINGDOMS' };
        this.reselectAfter = null;  // hex id to keep selected after a charge move
        this.waitingForServer = false;

        this.localPlayer = null;
        this.playerNames = { 1: 'Player 1', 2: 'Player 2' };
        this.socket = null;
        this.onGameOver = null;

        this.updateUI();
    }

    // ---------- Wiring ----------

    setLocalPlayer(id) {
        this.localPlayer = id;
        this.updateUI();
    }

    setPlayerNames(names) {
        this.playerNames = { ...this.playerNames, ...names };
        this.updateUI();
    }

    setSocket(socket) {
        this.socket = socket;
    }

    isMyTurn() {
        return this.winner === null && this.localPlayer !== null && this.currentPlayer === this.localPlayer;
    }

    send(action, payload = {}) {
        if (!this.socket || !this.isMyTurn()) return;
        this.waitingForServer = true;
        this.socket.emit('gameAction', { action, payload });
    }

    // ---------- Server -> client ----------

    applyState(state, events = []) {
        this.waitingForServer = false;
        if (!state || state.version < this.version) return; // stale packet
        const firstState = this.version < 0;
        this.version = state.version;

        const turnChanged = state.currentPlayer !== this.currentPlayer || state.phase !== this.phase;
        const playerChanged = state.currentPlayer !== this.currentPlayer || firstState;
        // Initiative: a new dice roll opens the round (can mean two turns in a row)
        const roll = state.initiative && state.initiative.round !== this.initiative?.round ? state.initiative : null;
        this.initiative = state.initiative || null;
        const prevPlayer = this.currentPlayer;
        // Resources collected at the start of a turn: show where they came from
        const inc = state.lastIncome;
        let income = null;
        if (inc && inc.seq !== this.incomeSeq) { this.incomeSeq = inc.seq; if (!firstState) income = inc; }

        this.round = state.round;
        this.currentPlayer = state.currentPlayer;
        this.phase = state.phase;
        this.players = state.players;
        this.pools = state.pools;
        this.winner = state.winner;
        if (this.winner === null) this._overPlayed = false;
        this.winReason = state.winReason;
        this.lastAction = state.lastAction || null;
        this.mode = state.mode || null;
        if (state.captureTiles) this.rules.rules.captureTiles = state.captureTiles;
        if (state.farms !== undefined) {
            this.rules.rules.farms = state.farms;
            this.rules.rules.farmCost = state.farmCost;
            this.rules.rules.farmStartRound = state.farmStartRound;
        }
        this.modeName = state.modeName || '';
        if (state.factions) {
            this.factions = state.factions;
            this.rules.rules.factions = state.factions;
        }
        this.hill = state.hill || null;
        this.hillTurns = state.hillTurns || 0;
        this.hillHold = state.hillHold || { 1: 0, 2: 0 };
        this.roundLimit = state.roundLimit;
        this.canSkipPlacement = state.canSkipPlacement;
        this.canEndTurn = state.canEndTurn;
        if (state.startBonus) this.startBonus = state.startBonus;
        if (state.playerNames) this.playerNames = state.playerNames;

        state.grid.forEach(h => {
            const hex = this.grid.get(h.id);
            if (!hex) return;
            hex.terrain = h.terrain;
            hex.owner = h.owner;
            hex.unit = h.unit;
            hex.building = h.building;
            hex.mine = h.mine || null;
        });

        events.forEach(e => this.log(e));

        // A charging unit stays selected after moving so it can still attack
        if (this.reselectAfter) {
            const t = this.grid.get(this.reselectAfter);
            this.reselectAfter = null;
            if (t && t.unit && t.unit.owner === this.localPlayer && !t.unit.hasActed) this.selectedHex = t;
        }

        // Drop local selections that no longer make sense
        if (this.selectedHex) {
            const u = this.selectedHex.unit;
            if (!u || u.owner !== this.localPlayer) this.clearSelection();
            else this.showUnitDetails(u);
        }
        if (turnChanged || !this.isMyTurn()) {
            this.buildMode = null;
            this.pendingHexId = null;
            this.hideSelector('terrain-selector');
            if (this.phase !== 'FREE_UNIT') { this.freeUnitType = null; this.freeBonus = null; }
        }

        this.refreshPhaseUI();
        this.updateUI();

        if (this.winner !== null) this.showGameOver();
        else if (roll) {
            // Two turns in a row: the player who just played wins the roll for the next round
            const double = !firstState && roll.round > 1 && roll.first === prevPlayer;
            this.showDicePopup(roll, double, () => {
                this.showTurnBanner();
                if (income) this.showIncome(income);
            });
        } else {
            if (playerChanged) this.showTurnBanner();
            if (income) this.showIncome(income);
        }
        if (roll && firstState) this.log(this.rollText(roll));
    }

    unitsLeft(type) {
        return this.pools.UNITS[CONSTANTS.UNITS[type].role] || 0;
    }

    /** Unit types the local player's faction can recruit. */
    myUnitTypes() {
        const f = CONSTANTS.FACTIONS[this.factions[this.localPlayer]] || CONSTANTS.FACTIONS.KINGDOMS;
        return f.units;
    }

    /** True while a popup that covers part of the screen is showing (the CPU waits). */
    isBusy() {
        const dice = document.getElementById('dice-popup');
        return (dice && !dice.classList.contains('hidden')) || performance.now() < (this._bannerUntil || 0);
    }

    nameOf(p) {
        return p === this.localPlayer ? 'You' : (this.playerNames?.[p] || `Player ${p}`);
    }

    /** Big dice popup at the start of a round: both rolls and who starts. */
    showDicePopup(roll, double, done) {
        const el = document.getElementById('dice-popup');
        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            clearInterval(this._diceSpin);
            clearTimeout(this._diceClose);
            el?.classList.add('hidden');
            done?.();
        };
        if (!el || this.localPlayer === null) return finish();
        this._diceFinish?.();          // a previous popup still open
        this._diceFinish = finish;
        const me = this.localPlayer, them = me === 1 ? 2 : 1;
        const order = [me, them];
        const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
        const face = (die, n) => {
            die.innerHTML = Array.from({ length: 9 }, (_, i) => `<span class="pip${PIPS[n].includes(i) ? ' on' : ''}"></span>`).join('');
        };
        order.forEach((p, i) => {
            document.getElementById(`dice-name-${i + 1}`).innerText = this.nameOf(p);
            const side = document.getElementById(`dice-side-${i + 1}`);
            side.className = `dice-side p${p}`;
        });
        document.getElementById('dice-title').innerText = `🎲 Round ${roll.round}`;
        document.getElementById('dice-result').innerText = '';
        document.getElementById('dice-note').innerText = '';
        el.classList.remove('hidden', 'settled');
        el.onclick = finish;
        play('dice');
        const dice = [document.getElementById('die-1'), document.getElementById('die-2')];
        const t0 = performance.now();
        clearInterval(this._diceSpin);
        this._diceSpin = setInterval(() => {
            if (performance.now() - t0 < 650) {
                dice.forEach(d => face(d, 1 + Math.floor(Math.random() * 6)));
                return;
            }
            clearInterval(this._diceSpin);
            order.forEach((p, i) => face(dice[i], roll[p]));
            order.forEach((p, i) => document.getElementById(`dice-side-${i + 1}`).classList.toggle('winner', roll.first === p));
            el.classList.add('settled');
            const who = roll.first === me ? 'You start' : `${this.nameOf(roll.first)} starts`;
            document.getElementById('dice-result').innerText = `${who} round ${roll.round}!`;
            if (double) {
                document.getElementById('dice-note').innerText = roll.first === me
                    ? '⚡ You play two turns in a row!'
                    : `⚠️ ${this.nameOf(roll.first)} plays two turns in a row!`;
            }
            this._diceClose = setTimeout(finish, double ? 1900 : 1300);
        }, 80);
    }

    /** Floating "+1" on every tile that produced, and a pulse on the resource counters. */
    showIncome(inc) {
        const total = { wood: 0, stone: 0, pasture: 0 };
        inc.sources.forEach(s => total[s.res]++);
        const icon = { wood: '🪵', stone: '🪨', pasture: '🌾' };
        const parts = Object.entries(total).filter(([, n]) => n > 0).map(([r, n]) => `+${n} ${icon[r]}`);
        const mine = inc.player === this.localPlayer;
        if (parts.length) {
            this.log(`💰 ${mine ? 'You collect' : `${this.nameOf(inc.player)} collects`} ${parts.join(' ')}`);
        } else if (mine) {
            this.log('💰 No income this turn: units standing on terrain (and farms) produce resources.');
        }
        this.renderer?.showIncome(inc.sources);
        if (mine && parts.length) play('income', { volume: 0.7, delay: 0.2 });
        Object.entries(total).forEach(([r, n]) => {
            if (!n) return;
            const el = document.getElementById(`p${inc.player}-${r}`)?.parentElement;
            if (!el) return;
            el.dataset.gain = `+${n}`;
            el.classList.remove('gain');
            void el.offsetWidth;
            el.classList.add('gain');
        });
    }

    /** What each player would collect at the start of their next turn, as things stand. */
    incomePreview(p) {
        const out = { wood: 0, stone: 0, pasture: 0 };
        const RES = { FOREST: 'wood', MOUNTAIN: 'stone', PLAIN: 'pasture' };
        this.grid.forEach(t => {
            if (!t.terrain) return;
            const u = t.unit;
            if (u && u.owner === p && !u.noIncome) out[RES[t.terrain]]++;
            if (t.building && t.building.type === 'FARM') {
                const smuggled = u && u.smuggle && u.owner !== t.building.owner;
                if ((smuggled ? u.owner : t.building.owner) === p) out[RES[t.terrain]]++;
            }
        });
        return out;
    }

    toggleThreats(on = !this.showThreats) {
        this.showThreats = on;
        this._hintsKey = null;
        document.getElementById('btn-threats')?.classList.toggle('active', on);
    }

    rollText(roll) {
        const me = this.localPlayer, them = me === 1 ? 2 : 1;
        const name = (p) => (p === me ? 'You' : this.playerNames[p]);
        return `🎲 Initiative: ${name(me)} ${roll[me]} · ${name(them)} ${roll[them]}. ` +
            `${roll.first === me ? 'You start' : `${this.playerNames[roll.first]} starts`} round ${roll.round}.`;
    }

    handleRejected(error, state) {
        this.log(`⛔ ${error}`);
        if (state) this.applyState(state);
        else this.waitingForServer = false;
    }

    // ---------- Input ----------

    handleHexHover(hex) {
        this.hoveredHex = hex;
    }

    handleHexClick(hex) {
        if (!hex || this.winner !== null) return;
        if (!this.isMyTurn()) {
            this.log("Not your turn!");
            return;
        }
        if (this.waitingForServer) return;

        const hexId = `${hex.q},${hex.r}`;
        const tile = this.grid.get(hexId);
        if (!tile) return;

        if (this.phase === 'PLACEMENT') {
            if (tile.terrain) return this.log('Tile already has terrain.');
            this.pendingHexId = hexId;
            this.showTerrainSelector();
        } else if (this.phase === 'FREE_UNIT') {
            if (!this.freeUnitType || !this.freeBonus) return this.log('Pick your free unit and starting bonus first.');
            this.send('placeFreeUnit', { type: this.freeUnitType, bonus: this.freeBonus, hexId });
        } else if (this.phase === 'ACTION') {
            this.handleAction(tile, hexId);
        }
        this.updateUI();
    }

    handleAction(tile, hexId) {
        if (this.abilityMode && this.selectedHex?.unit) {
            const from = `${this.selectedHex.q},${this.selectedHex.r}`;
            this.send('ability', { from, to: hexId, ...this.abilityMode });
            this.abilityMode = null;
            this.clearSelection();
            return;
        }
        if (this.buildMode) {
            const action = this.buildMode.type === 'UNIT' ? 'placeUnit' : 'placeBuilding';
            this.send(action, { type: this.buildMode.key, hexId });
            this.buildMode = null;
            return;
        }

        // Select own unit
        if (tile.unit && tile.unit.owner === this.localPlayer) {
            this.selectedHex = tile;
            this.showUnitDetails(tile.unit);
            if (tile.unit.fresh) this.log('💤 Just deployed: this unit can act next turn.');
            else if (tile.unit.hasActed) this.log('✓ This unit already acted this turn.');
            return;
        }

        const isEnemyTarget = (tile.unit && tile.unit.owner !== this.localPlayer) ||
            (tile.building && tile.building.type !== 'FARM' && tile.building.owner !== this.localPlayer);

        if (this.selectedHex && this.selectedHex.unit) {
            const unit = this.selectedHex.unit;
            const from = `${this.selectedHex.q},${this.selectedHex.r}`;
            if (isEnemyTarget) {
                this.send('attack', { from, to: hexId });
            } else {
                this.send('move', { from, to: hexId });
                if (unit.charge && !unit.hasMoved) this.reselectAfter = hexId;
            }
            this.clearSelection();
            return;
        }

        // Nothing selected: inspect enemy units
        if (tile.unit) this.showUnitDetails(tile.unit);
    }

    skipPlacement() {
        if (!this.isMyTurn() || this.waitingForServer || !this.canSkipPlacement) return;
        this.pendingHexId = null;
        this.hideSelector('terrain-selector');
        this.send('skipPlacement');
    }

    endTurn() {
        if (!this.isMyTurn() || this.waitingForServer || !this.canEndTurn) return;
        this.clearSelection();
        this.buildMode = null;
        this.send('endTurn');
    }

    clearSelection() {
        this.selectedHex = null;
        this.abilityMode = null;
        this.hideUnitDetails();
    }

    setBuildMode(type, key) {
        this.clearSelection();
        this.buildMode = { type, key };
    }

    // ---------- Phase UI ----------

    refreshPhaseUI() {
        const freeSel = document.getElementById('free-unit-selector');
        const choosing = this.phase === 'FREE_UNIT' && this.isMyTurn() && !(this.freeUnitType && this.freeBonus);
        if (!choosing) {
            freeSel.classList.add('hidden');
            return;
        }
        freeSel.classList.remove('hidden');
        document.getElementById('bonus-amount').innerText = `+${this.startBonus[this.localPlayer] || 1}`;

        const done = () => {
            if (this.freeUnitType && this.freeBonus) {
                freeSel.classList.add('hidden');
                this.log(`Click a tile of your territory to place your ${CONSTANTS.UNITS[this.freeUnitType].name}.`);
            }
        };
        const opts = freeSel.querySelector('.unit-options');
        const types = this.myUnitTypes();
        if (opts.dataset.types !== types.join()) {
            opts.dataset.types = types.join();
            opts.innerHTML = types.map(k => `<button class="btn" data-type="${k}">${CONSTANTS.UNITS[k].name} ${CONSTANTS.UNITS[k].symbol}<small class="free-tag">free</small></button>`).join('');
        }
        freeSel.querySelectorAll('.unit-options .btn').forEach(btn => {
            const type = btn.dataset.type;
            btn.disabled = this.unitsLeft(type) <= 0;
            btn.classList.toggle('chosen', this.freeUnitType === type);
            btn.onclick = () => { this.freeUnitType = type; this.refreshPhaseUI(); done(); };
        });
        freeSel.querySelectorAll('.bonus-options .btn').forEach(btn => {
            const bonus = btn.dataset.bonus;
            btn.classList.toggle('chosen', this.freeBonus === bonus);
            btn.onclick = () => { this.freeBonus = bonus; this.refreshPhaseUI(); done(); };
        });
    }

    showTerrainSelector() {
        const selector = document.getElementById('terrain-selector');
        selector.classList.remove('hidden');
        selector.querySelectorAll('.terrain-options .btn').forEach(btn => {
            const type = btn.dataset.type;
            btn.disabled = !(this.pools.TERRAIN[type] > 0);
            btn.onclick = () => {
                const hexId = this.pendingHexId;
                this.pendingHexId = null;
                selector.classList.add('hidden');
                if (hexId) this.send('placeTerrain', { hexId, type });
            };
        });
        document.getElementById('btn-cancel-terrain').onclick = () => {
            selector.classList.add('hidden');
            this.pendingHexId = null;
        };
    }

    hideSelector(id) {
        document.getElementById(id)?.classList.add('hidden');
    }

    showGameOver() {
        if (!this._overPlayed) {
            this._overPlayed = true;
            const won = this.winner !== 0 && (this.localPlayer == null || this.winner === this.localPlayer);
            play(won ? 'victory' : 'defeat');
        }
        const overlay = document.getElementById('game-over-overlay');
        const text = document.getElementById('winner-announcement');
        if (this.winner === 0) {
            text.innerText = "Draw! (round limit)";
            text.style.color = '#ffffff';
        } else {
            const name = this.playerNames[this.winner] || `Player ${this.winner}`;
            const suffix = this.winReason === 'forfeit' ? ' (opponent forfeited)'
                : this.winReason === 'rounds' ? ' (on points)'
                : this.winReason === 'hill' ? ' 👑 King of the Hill' : '';
            text.innerText = `${name} Wins!${suffix}`;
            text.style.color = this.winner === 1 ? CONSTANTS.COLORS.PLAYER.P1 : CONSTANTS.COLORS.PLAYER.P2;
        }
        overlay.classList.remove('hidden');
        this.hideSelector('terrain-selector');
        this.hideSelector('free-unit-selector');
        if (this.onGameOver) this.onGameOver();
    }

    // ---------- Unit status (my turn) ----------

    /**
     * What one of my units can do right now:
     *  'attack' (enemy in reach, or a Human can charge one), 'ready' (can act, nothing to hit),
     *  'fresh' (deployed this turn), 'done' (already acted). null for enemy units / not my turn.
     */
    unitStatus(hex) {
        const u = hex && hex.unit;
        if (!u || u.owner !== this.localPlayer || !this.isMyTurn()) return null;
        if (u.fresh) return 'fresh';
        if (u.hasActed) return 'done';
        if (this.phase !== 'ACTION') return 'ready';
        const R = this.rules;
        R.currentPlayer = this.localPlayer;
        const wallOf = (t) => (t.building && t.building.type !== 'FARM' ? t.building : null);
        const enemyAt = (t) => (t.unit && t.unit.owner !== u.owner) || (wallOf(t) && wallOf(t).owner !== u.owner);
        for (const t of this.grid.values()) {
            if (enemyAt(t) && R.attackDamage(u, hex, t)) return 'attack';
        }
        if (u.charge && !u.hasMoved) {
            for (const id of R.reachable(hex, u.move, u.owner, u)) {
                if (R.neighbors(this.grid.get(id)).some(enemyAt)) return 'attack';
            }
        }
        return 'ready';
    }

    static STATUS_TEXT = {
        attack: '🎯 Can attack now',
        ready: '▶ Can act (no target in reach)',
        fresh: '💤 Just deployed: acts next turn',
        done: '✓ Already acted this turn'
    };

    // ---------- Visual hints ----------

    /**
     * Hex ids to highlight: { move, attack, place, deploy, build }.
     * Only for the local player on their turn.
     */
    getHints() {
        const sel = this.selectedHex ? `${this.selectedHex.q},${this.selectedHex.r}` : '';
        const key = `${this.version}|${sel}|${this.buildMode?.type}:${this.buildMode?.key}|${this.freeUnitType}:${this.freeBonus}|${this.waitingForServer}|${this.showThreats}|${this.abilityMode?.kind}:${this.abilityMode?.type}`;
        if (key === this._hintsKey) return this._hints;
        this._hintsKey = key;

        const h = { move: new Set(), capture: new Set(), attack: new Set(), place: new Set(), deploy: new Set(), build: new Set(),
            threat: new Set(), attackInfo: new Map(), ability: new Set() };
        this._hints = h;
        const R = this.rules;
        // Threat view: every tile an enemy unit could hit on its next turn (a Human can move first)
        if (this.showThreats && this.localPlayer) {
            const foe = this.localPlayer === 1 ? 2 : 1;
            this.grid.forEach(t => {
                const u = t.unit;
                if (!u || u.owner !== foe) return;
                const origins = [t];
                if (u.charge) R.reachable(t, u.move, foe, u).forEach(id => origins.push(this.grid.get(id)));
                origins.forEach(o => this.grid.forEach((x, xid) => {
                    const d = HexUtils.distance(o, x);
                    if (!x.terrain || x.unit?.owner === foe || d < 1 || d > 3) return;
                    if (R.damageFor(u, d, null, o, x) > 0) h.threat.add(xid);
                }));
            });
        }
        if (!this.isMyTurn() || this.waitingForServer) return h;
        const me = this.localPlayer;
        R.currentPlayer = me;

        if (this.phase === 'PLACEMENT') {
            if (Object.values(this.pools.TERRAIN).some(n => n > 0)) {
                this.grid.forEach((t, id) => { if (R.canPlaceTerrainOn(t, me)) h.place.add(id); });
            }
        } else if (this.phase === 'FREE_UNIT' && this.freeUnitType && this.freeBonus) {
            const terr = R.territory(me);
            terr.forEach(id => { if (!this.grid.get(id).unit) h.deploy.add(id); });
        } else if (this.phase === 'ACTION') {
            if (this.buildMode) {
                const terr = R.territory(me);
                terr.forEach(id => {
                    const t = this.grid.get(id);
                    if (this.buildMode.type === 'UNIT' && !t.unit) h.deploy.add(id);
                    const farmBad = this.buildMode.key === 'FARM' && (R.isStart(t, 1) || R.isStart(t, 2));
                    if (this.buildMode.type === 'BUILDING' && !t.building && !farmBad && (!t.unit || t.unit.owner === me)) h.build.add(id);
                });
            } else if (this.selectedHex && this.selectedHex.unit && this.selectedHex.unit.owner === me) {
                const u = this.selectedHex.unit;
                if (this.abilityMode && !u.hasActed) {
                    const area = [this.selectedHex, ...R.neighbors(this.selectedHex)];
                    for (const t of area) if (this.abilityTarget(u, t, this.abilityMode)) h.ability.add(`${t.q},${t.r}`);
                    return h;
                }
                if (!u.hasActed && !u.hasMoved) {
                    const cap = u.sneak ? 'off' : R.rules.captureTiles;
                    R.reachable(this.selectedHex, u.move, me, u).forEach(id => {
                        const t = this.grid.get(id);
                        // Enemy tiles you'd capture by stopping there (bases never change owner)
                        const capturable = (cap && cap !== 'off' && cap !== 'hold' && t.owner && t.owner !== me &&
                            !(cap === 'notBases' && (R.isStart(t, 1) || R.isStart(t, 2)))) ||
                            (t.building && t.building.type === 'FARM' && t.building.owner !== me);
                        (capturable ? h.capture : h.move).add(id);
                    });
                }
                if (!u.hasActed) {
                    this.grid.forEach((t, id) => {
                        const enemy = (t.unit && t.unit.owner !== me) || (t.building && t.building.type !== 'FARM' && t.building.owner !== me);
                        if (!enemy) return;
                        const hit = R.attackDamage(u, this.selectedHex, t);
                        if (!hit) return;
                        const dmg = hit.dmg;
                        h.attack.add(id);
                        // Damage preview over the target
                        const wall = t.building && t.building.type !== 'FARM' ? t.building : null;
                        h.attackInfo.set(id, wall
                            ? (wall.hp <= dmg ? '🧱 💥' : `🧱 -${dmg}`)
                            : (t.unit.hp <= dmg ? `-${dmg} 💀` : `-${dmg}`));
                    });
                }
            }
        }
        return h;
    }

    showTurnBanner() {
        const el = document.getElementById('turn-banner');
        if (!el || this.localPlayer === null) return;
        const mine = this.isMyTurn();
        el.innerText = mine ? 'Your turn!' : `${this.playerNames[this.currentPlayer]}'s turn`;
        el.classList.toggle('enemy', !mine);
        // restart the CSS animation
        el.classList.add('hidden');
        void el.offsetWidth;
        el.classList.remove('hidden');
        this._bannerUntil = performance.now() + 1000;
        if (mine) play('turn', { volume: 0.8 });
    }

    // ---------- HUD ----------

    log(message) {
        const logDiv = document.getElementById('message-log');
        const entry = document.createElement('div');
        entry.className = 'log-entry';
        entry.innerText = message;
        logDiv.prepend(entry);
        while (logDiv.children.length > 4) logDiv.lastElementChild.remove();
        // Messages fade away so they never cover the board for long
        setTimeout(() => entry.classList.add('fading'), 6000);
        setTimeout(() => entry.remove(), 6800);
    }

    /** Can unit `u` use ability `mode` on tile `t`? (mirror of the engine checks) */
    abilityTarget(u, t, mode) {
        const me = this.localPlayer;
        const R = this.rules;
        if (mode.kind === 'heal') return !!(t.unit && t.unit.owner === me && t.unit.hp < t.unit.maxHp);
        if (mode.kind === 'repair') return !!(t.building && t.building.type !== 'FARM' && t.building.owner === me && t.building.hp < t.building.maxHp);
        if (mode.kind === 'shape') return !!(t.terrain && t.terrain !== mode.type && !R.isStart(t, 1) && !R.isStart(t, 2) && this.pools.TERRAIN[mode.type] > 0);
        if (mode.kind === 'mine') return !!(t.terrain && !t.building && !t.mine && !(t.unit && t.unit.owner !== me) && this.hill !== `${t.q},${t.r}`);
        return false;
    }

    static ABILITIES = {
        heal: { icon: '✚', label: 'Heal', help: 'Click one of your hurt units next to the Druid (or the Druid itself): +1 HP.' },
        shape: { icon: '🌿', label: 'Reshape', help: 'Click the Druid\'s tile or an adjacent one to turn it into' },
        repair: { icon: '🔧', label: 'Repair', help: 'Click one of your damaged walls next to the Engineer: +1 HP.' },
        mine: { icon: '💣', label: 'Mine', help: 'Click the Miner\'s tile or an adjacent one to hide a mine (2 damage to the first enemy that steps on it). Your rival can\'t see it.' }
    };

    setAbilityMode(kind, type) {
        this.buildMode = null;
        this.abilityMode = { kind, ...(type ? { type } : {}) };
        const a = GameState.ABILITIES[kind];
        const terrainName = { FOREST: 'forest 🌲', MOUNTAIN: 'mountain ⛰️', PLAIN: 'plain 🌾' };
        this.log(`${a.icon} ${a.help}${kind === 'shape' ? ` ${terrainName[type]}.` : ''}`);
        this.updateUI();
    }

    showUnitDetails(unit) {
        const owner = unit.owner === this.localPlayer ? '' : ' (enemy)';
        document.getElementById('ud-name').innerText = `${unit.symbol || ''} ${unit.name}${owner}`;
        document.getElementById('ud-hp').innerText = `${unit.hp}/${unit.maxHp || unit.hp}`;
        const atk = [unit.dmgAdj, unit.dmgRange, unit.dmgFar].filter(Boolean);
        document.getElementById('ud-atk').innerText = atk.length ? Math.max(...atk) : '–';
        const reach = unit.dmgFar ? 'Range 2-3' : unit.coastal ? 'Range 2 (3 on coast)'
            : unit.dmgRange > 0 && unit.dmgAdj > 0 ? 'Range 1-2' : unit.dmgRange > 0 ? 'Range 2' : unit.dmgAdj > 0 ? 'Melee' : 'No attack';
        document.getElementById('ud-rng').innerText = reach;
        document.getElementById('ud-mov').innerText = unit.move;
        const traits = [];
        if (unit.charge) traits.push('Charge: can move and attack in the same turn');
        if (unit.rangedArmor) traits.push(`Armor: ranged hits do ${unit.rangedArmor} less`);
        if ((unit.dmgRange > 0 || unit.dmgFar > 0) && !unit.dmgAdj) traits.push('Cannot hit adjacent targets');
        if (unit.push) traits.push('Push: melee hits shove the target back (blocked: +1 damage)');
        if (unit.abilities?.includes('heal')) traits.push('Heal: +1 HP to an adjacent ally');
        if (unit.abilities?.includes('shape')) traits.push('Reshape: changes the terrain of its tile or an adjacent one');
        if (unit.forestRegen) traits.push('Regrows +1 HP per turn in a forest');
        if (unit.forestCover) traits.push('In a forest it cannot be hit from range');
        if (unit.raise) traits.push(`Raise dead: units dying within ${unit.raise} come back as your Skeletons`);
        if (unit.noIncome) traits.push('Produces no resources');
        if (unit.phase) traits.push('Moves through units and walls');
        if (unit.drain) traits.push('Drain: heals the damage it deals');
        if (unit.builder) traits.push('Your walls cost 1 less while it lives');
        if (unit.abilities?.includes('repair')) traits.push('Repair: +1 HP to an adjacent wall');
        if (unit.siege) traits.push('Siege: double damage to walls');
        if (unit.tunnel) traits.push('Tunnels: from a mountain it can move to any free mountain within 3');
        if (unit.abilities?.includes('mine')) traits.push('Mine: hides a 2-damage trap (max 3)');
        if (unit.steal) traits.push('Plunder: every hit steals 1 resource');
        if (unit.coastal) traits.push('On a coast tile it shoots up to 3');
        if (unit.sneak) traits.push('Never captures tiles or farms');
        if (unit.smuggle) traits.push('Standing on an enemy farm, its harvest goes to you');
        document.getElementById('ud-traits').innerText = traits.join(' · ');
        const hex = [...this.grid.values()].find(h => h.unit === unit);
        const st = this.unitStatus(hex);
        const stEl = document.getElementById('ud-status');
        if (stEl) {
            stEl.innerText = st ? GameState.STATUS_TEXT[st] : '';
            stEl.className = st ? `status-${st}` : '';
        }
        document.getElementById('unit-details').classList.remove('hidden');
    }

    hideUnitDetails() {
        document.getElementById('unit-details').classList.add('hidden');
    }

    updateUI() {
        const name = this.playerNames[this.currentPlayer];
        document.getElementById('turn-indicator').innerText = this.isMyTurn() ? 'Your Turn' : `${name}'s Turn`;
        const dice = this.initiative && this.initiative.round === this.round && this.localPlayer
            ? ` · 🎲 ${this.initiative[this.localPlayer]}–${this.initiative[this.localPlayer === 1 ? 2 : 1]}` : '';
        document.getElementById('turn-counter').innerText = (this.roundLimit
            ? `Round: ${this.round} / ${this.roundLimit}` : `Round: ${this.round}`) + dice;
        const phaseHelp = {
            PLACEMENT: 'Place a tile next to your territory',
            FREE_UNIT: 'Pick your free unit and bonus',
            ACTION: 'Move, attack, recruit, build'
        };
        document.getElementById('phase-indicator').innerText = `Phase: ${this.phase}` +
            (this.isMyTurn() && phaseHelp[this.phase] ? ` · ${phaseHelp[this.phase]}` : '');
        const modeEl = document.getElementById('mode-indicator');
        if (modeEl) {
            if (this.hill) {
                const n = (p) => this.playerNames[p] || `Player ${p}`;
                modeEl.innerText = `👑 Hill (center): ${n(1)} ${this.hillHold[1]}/${this.hillTurns} · ${n(2)} ${this.hillHold[2]}/${this.hillTurns}`;
            } else {
                modeEl.innerText = this.modeName || '';
            }
        }

        [1, 2].forEach(p => {
            const r = this.players[p].resources;
            document.getElementById(`p${p}-wood`).innerText = r.wood;
            document.getElementById(`p${p}-stone`).innerText = r.stone;
            document.getElementById(`p${p}-pasture`).innerText = r.pasture;
            const next = this.incomePreview(p);
            for (const k of ['wood', 'stone', 'pasture']) {
                const el = document.getElementById(`p${p}-${k}-inc`);
                if (el) el.innerText = next[k] ? `+${next[k]}` : '';
            }
            document.getElementById(`p${p}-info`)?.classList.toggle('active', this.currentPlayer === p && this.winner === null);
            const h3 = document.querySelector(`#p${p}-info h3`);
            const fIcon = CONSTANTS.FACTIONS[this.factions?.[p]]?.icon || '';
            if (h3) {
                h3.innerText = `${fIcon} ${this.playerNames[p]}` + (this.localPlayer === p && this.playerNames[p] !== 'You' ? ' (you)' : '');
                h3.title = CONSTANTS.FACTIONS[this.factions?.[p]]?.name || '';
            }
        });

        document.getElementById('btn-end-turn').disabled = !this.isMyTurn() || !this.canEndTurn;
        this.updateReadyCounter();
        document.getElementById('btn-skip-placement').classList.toggle('hidden', !(this.isMyTurn() && this.canSkipPlacement));

        this.updatePoolsUI();
        this.populateBuildMenu();
    }

    updateReadyCounter() {
        const el = document.getElementById('ready-counter');
        if (!el) return;
        if (!this.isMyTurn() || this.phase !== 'ACTION') { el.innerHTML = ''; return; }
        const c = { attack: 0, ready: 0, fresh: 0, done: 0 };
        this.grid.forEach(h => { const st = this.unitStatus(h); if (st) c[st]++; });
        const parts = [];
        if (c.attack) parts.push(`<span class="rc attack" title="Can attack now">🎯 ${c.attack}</span>`);
        if (c.ready) parts.push(`<span class="rc ready" title="Can act, no target in reach">▶ ${c.ready}</span>`);
        if (c.fresh) parts.push(`<span class="rc fresh" title="Just deployed: acts next turn">💤 ${c.fresh}</span>`);
        if (c.done) parts.push(`<span class="rc done" title="Already acted">✓ ${c.done}</span>`);
        el.innerHTML = parts.join('');
    }

    updatePoolsUI() {
        // Compact summary on the toggle button: shared army tokens left
        const tog = document.getElementById('btn-pools-toggle');
        if (tog) {
            const R = CONSTANTS.ROLES;
            tog.innerHTML = `📦 ${Object.keys(R).map(k => `<span class="pc">${R[k].icon}${this.pools.UNITS[k] ?? ''}</span>`).join('')}`;
            tog.title = 'Shared pools: ' + Object.keys(R).map(k => `${R[k].name} ${this.pools.UNITS[k]}`).join(', ') + ' (click for details)';
        }
        // Each pool row: icon, pieces left and a bar (compact enough for small screens)
        const ICONS = {
            TERRAIN: { MOUNTAIN: ['⛰️', 'Mountain'], FOREST: ['🌲', 'Forest'], PLAIN: ['🌾', 'Plain'] },
            UNITS: Object.fromEntries(Object.entries(CONSTANTS.ROLES).map(([k, r]) => [k, [r.icon, r.name]])),
            BUILDINGS: Object.fromEntries(Object.entries(CONSTANTS.BUILDINGS).map(([k, b]) => [k, [b.symbol, b.name]]))
        };
        const render = (elId, group) => {
            const html = Object.entries(this.pools[group]).map(([key, count]) => {
                const [icon, name] = ICONS[group][key] || ['❔', key];
                const total = Math.max(count, CONSTANTS.POOLS[group][key] || count);
                // Compact row: icon, count left / total and a small bar
                const pct = total ? Math.round((count / total) * 100) : 0;
                const pips = `<span class="pr-icon">${icon}</span><span class="pr-bar"><i style="width:${pct}%"></i></span>` +
                    `<span class="pr-count">${count}<small>/${total}</small></span>`;
                // Unit piles are shared: say which units of each side use it
                const users = group === 'UNITS'
                    ? [...new Set([1, 2].flatMap(p => (CONSTANTS.FACTIONS[this.factions?.[p]]?.units || [])
                        .filter(u => CONSTANTS.UNITS[u].role === key).map(u => CONSTANTS.UNITS[u].name)))].join(' / ')
                    : '';
                const label = `${name}${users ? ` (${users})` : ''}: ${count} of ${total} left${group === 'UNITS' ? ', shared by both players' : ''}`;
                return `<div class="pool-row${count === 0 ? ' empty' : ''}" title="${label}" aria-label="${label}">${pips}</div>`;
            }).join('');
            document.getElementById(elId).innerHTML = html;
        };
        render('pool-terrain', 'TERRAIN');
        render('pool-units', 'UNITS');
        render('pool-buildings', 'BUILDINGS');
    }

    populateBuildMenu() {
        const menu = document.getElementById('build-menu');
        menu.innerHTML = '';
        if (this.phase !== 'ACTION' || !this.isMyTurn()) return;

        const res = this.players[this.localPlayer].resources;
        const add = (label, enabled, onClick, active) => {
            const btn = document.createElement('button');
            btn.className = 'btn unit-btn' + (active ? ' active' : '');
            btn.innerHTML = label;
            btn.onclick = onClick;
            if (!enabled) {
                btn.disabled = true;
                btn.style.opacity = 0.5;
            }
            menu.appendChild(btn);
        };

        // Special actions of the selected unit (Druid, Engineer, Miner)
        const sel = this.selectedHex?.unit;
        if (sel && sel.owner === this.localPlayer && sel.abilities && !sel.hasActed && !this.waitingForServer) {
            const on = (kind, type) => this.abilityMode?.kind === kind && this.abilityMode?.type === type;
            for (const kind of sel.abilities) {
                const a = GameState.ABILITIES[kind];
                if (kind === 'shape') {
                    for (const [type, icon] of [['FOREST', '🌲'], ['MOUNTAIN', '⛰️'], ['PLAIN', '🌾']]) {
                        add(`${a.icon}${icon} <span>To ${type.toLowerCase()}</span>`, this.pools.TERRAIN[type] > 0,
                            () => this.setAbilityMode(kind, type), on(kind, type));
                    }
                } else {
                    const full = kind === 'mine' && [...this.grid.values()].filter(t => t.mine && t.mine.owner === this.localPlayer).length >= CONSTANTS.MINES_PER_PLAYER;
                    add(`${a.icon} <span>${a.label}${full ? ' (max)' : ''}</span>`, !full, () => this.setAbilityMode(kind), on(kind, undefined));
                }
            }
            const sep = document.createElement('div');
            sep.className = 'separator';
            menu.appendChild(sep);
        }

        this.myUnitTypes().forEach((key) => {
            const unit = CONSTANTS.UNITS[key];
            const c = unit.cost;
            const affordable = res.wood >= c.wood && res.stone >= c.stone && res.pasture >= c.pasture;
            const ICONS = { wood: '🪵', stone: '🪨', pasture: '🌾' };
            const need = ['wood', 'stone', 'pasture'].filter(k => c[k]);
            const price = need.map(k => `${c[k]}${ICONS[k]}`).join(' ');
            const chips = need.map(k => `<b class="cost-chip${res[k] < c[k] ? ' short' : ''}" title="${c[k]} ${k}${res[k] < c[k] ? ` (you have ${res[k]})` : ''}">${c[k]}${ICONS[k]}</b>`).join('');
            add(`${unit.symbol} <span>${unit.name}</span><small class="unit-cost">${chips || '<b class="cost-chip">free</b>'}</small>`, affordable && this.unitsLeft(key) > 0,
                () => { this.setBuildMode('UNIT', key); this.updateUI(); },
                this.buildMode?.type === 'UNIT' && this.buildMode.key === key);
            menu.lastChild.title = `${unit.name}: ${price}`;
        });

        const rr = this.rules.rules;
        Object.entries(CONSTANTS.BUILDINGS).forEach(([key, b]) => {
            if (b.farm && rr.farms === false) return;
            const cost = this.rules.buildingCost(key, this.localPlayer);
            const early = b.farm && this.round < (rr.farmStartRound || 1);
            const affordable = res.wood + res.stone + res.pasture >= cost;
            const total = res.wood + res.stone + res.pasture;
            add(`${b.symbol} <span>${b.name}${early ? ` (round ${rr.farmStartRound})` : ''}</span><small class="unit-cost"><b class="cost-chip any${total < cost ? ' short' : ''}${cost < b.cost ? ' cheap' : ''}" title="${cost} of any resource">${cost} any</b></small>`,
                affordable && !early && (this.pools.BUILDINGS[key] || 0) > 0,
                () => { this.setBuildMode('BUILDING', key); this.updateUI(); },
                this.buildMode?.type === 'BUILDING' && this.buildMode.key === key);
        });
    }
}
