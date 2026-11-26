// Authoritative game rules. Pure logic: no DOM, no network.
// Runs on the server (source of truth); the client imports it only for
// constants and helpers. Every action is validated here before it changes state.

import { CONSTANTS } from './constants.js';
import { HexUtils } from './hexUtils.js';

export const START_POSITIONS = {
    1: { q: 0, r: -3 }, // Top
    2: { q: 0, r: 3 }   // Bottom
};

export const DEFAULT_RULES = {
    // Who opens each round:
    //  'initiative' (default): both players roll a die, the higher one starts (ties re-roll).
    //     With initiativeRound1 the first round is rolled too. Studied with
    //     tools/study-initiative.js: player 1 wins ~50% in every mode, no compensation needed.
    //  'fixed': player 1 always opens. 'snake': order alternates (1-2, 2-1, 1-2...).
    turnOrder: 'initiative',
    initiativeRound1: true,
    // Compensation for the player who moves second in round 1, for the 'fixed' order
    // (one extra tile balanced it best; not needed with initiative).
    p2ExtraTiles: 0,
    // Extra starting resources for player 2, added to their chosen bonus.
    p2ExtraResources: 0,
    // After this round the game ends on points (see scoreOf).
    roundLimit: 30,
    // King of the Hill: hex id of the hill and turns in a row needed to win (0 = off)
    hill: null,
    hillTurns: 0,
    hillStartRound: 1,   // the hill only counts from this round on
    // A unit that ends its move on an enemy tile takes it over.
    // 'notBases' (default: bases can't be captured) | 'all' | 'off'
    // | 'hold' (taken at the start of your next turn if your unit is still there; bases excluded)
    captureTiles: 'notBases',
    // Farm building: +1 resource of its terrain per turn, captured by enemy units.
    farms: true,
    farmCost: 4,
    farmStartRound: 3,    // farms can be built from this round on
    // Faction of each player (see CONSTANTS.FACTIONS): which units they can recruit
    factions: { 1: 'KINGDOMS', 2: 'KINGDOMS' }
};

export const FACTIONS = CONSTANTS.FACTIONS;
export const FACTION_IDS = Object.keys(FACTIONS);

/** Game types the host can pick in the lobby. */
export const GAME_MODES = {
    conquest: {
        name: 'Conquest',
        icon: '⚔️',
        description: 'Wipe out the enemy army. After 30 rounds, most points wins.',
        rules: { roundLimit: 30 }
    },
    quick: {
        name: 'Quick match',
        icon: '⚡',
        description: 'Same as Conquest, but the game is decided on points after round 12.',
        rules: { roundLimit: 12 }
    },
    koth: {
        name: 'King of the Hill',
        icon: '👑',
        description: 'From round 4, keep one of your units on the center tile for 3 of your turns in a row. Elimination also wins.',
        rules: { roundLimit: 30, hill: '0,0', hillTurns: 3, hillStartRound: 4 }
    }
};

const TERRAIN_TYPES = Object.keys(CONSTANTS.POOLS.TERRAIN);
const RESOURCES = ['wood', 'stone', 'pasture'];
const TERRAIN_RESOURCE = { FOREST: 'wood', MOUNTAIN: 'stone', PLAIN: 'pasture' };
const idOf = (h) => `${h.q},${h.r}`;
const isFarm = (b) => !!(b && b.type === 'FARM');
const isWall = (b) => !!(b && b.type !== 'FARM');
const other = (p) => (p === 1 ? 2 : 1);
const CENTER = { q: 0, r: 0 };
const ABILITY_NAMES = { shape: 'reshapes the land', heal: 'heals', repair: 'repairs', mine: 'digs' };

export class GameEngine {
    constructor(playerNames = { 1: 'Player 1', 2: 'Player 2' }, rules = {}) {
        const mode = GAME_MODES[rules.mode] ? rules.mode : 'conquest';
        this.mode = mode;
        this.rules = { ...DEFAULT_RULES, ...GAME_MODES[mode].rules, ...rules, mode };
        const f = this.rules.factions || {};
        this.rules.factions = {
            1: FACTIONS[f[1]] ? f[1] : 'KINGDOMS',
            2: FACTIONS[f[2]] ? f[2] : 'KINGDOMS'
        };
        this.hillHold = { 1: 0, 2: 0 };
        this.grid = HexUtils.generateGrid(CONSTANTS.GRID_RADIUS);
        this.round = 1;
        this.currentPlayer = 1;
        this.phase = 'PLACEMENT'; // PLACEMENT -> (FREE_UNIT in round 1) -> ACTION
        this.players = {
            1: { resources: { wood: 1, stone: 1, pasture: 1 } },
            2: { resources: { wood: 1, stone: 1, pasture: 1 } }
        };
        this.pools = JSON.parse(JSON.stringify(CONSTANTS.POOLS));
        this.playerNames = { ...playerNames };
        this.turnInRound = 0; // 0 = first turn of the round, 1 = second
        this.winner = null;   // 1 | 2 | 0 (draw)
        this.winReason = null; // 'elimination' | 'forfeit' | 'rounds'
        this.version = 0;
        this.nextUnitId = 1;
        this.lastAction = null; // last accepted action, for client animations
        this.initiative = null; // last initiative roll { round, 1: n, 2: n, first }
        if (this.rules.turnOrder === 'initiative' && this.rules.initiativeRound1) {
            this.currentPlayer = this.rollInitiative().first;
        }
    }

    /** Both players roll a die; the higher one starts the round (ties re-roll). */
    rollInitiative(events) {
        let a, b;
        do { a = 1 + Math.floor(Math.random() * 6); b = 1 + Math.floor(Math.random() * 6); } while (a === b);
        const first = a > b ? 1 : 2;
        this.initiative = { round: this.round, 1: a, 2: b, first };
        events?.push(`🎲 Initiative: ${this.playerNames[1]} ${a}, ${this.playerNames[2]} ${b}. ${this.playerNames[first]} starts round ${this.round}.`);
        return this.initiative;
    }

    // ---------- Public API ----------

    /**
     * Apply an action on behalf of playerId.
     * Returns { ok: true, events } or { ok: false, error }. State only changes when ok.
     */
    apply(playerId, action, payload = {}) {
        if (this.winner !== null) return fail('The game is over.');
        if (playerId !== 1 && playerId !== 2) return fail('Unknown player.');
        if (playerId !== this.currentPlayer) return fail('Not your turn.');
        const handler = ACTIONS[action];
        if (!handler) return fail(`Unknown action: ${action}`);

        const events = [];
        const prevAction = this.lastAction;
        this.lastAction = null;
        const result = handler.call(this, payload || {}, events);
        if (!result.ok) {
            this.lastAction = prevAction;
            return result;
        }
        if (!this.lastAction) this.lastAction = { action, player: playerId, ...pickIds(payload) };
        this.lastAction.player = playerId;
        this.version++;
        return { ok: true, events };
    }

    forfeit(loserId) {
        if (this.winner !== null) return;
        this.winner = other(loserId);
        this.winReason = 'forfeit';
        this.version++;
    }

    startBonus(player) {
        return 1 + (player === 2 ? this.rules.p2ExtraResources : 0);
    }

    firstPlayerOfRound(round = this.round) {
        if (this.rules.turnOrder !== 'snake') return 1;
        return round % 2 === 1 ? 1 : 2;
    }

    /**
     * Public state. Mines are hidden: each player only sees their own
     * (viewer = 1 | 2; 'all' shows every mine, for tools and tests).
     */
    toJSON(viewer = 0) {
        return {
            version: this.version,
            round: this.round,
            roundLimit: this.rules.roundLimit,
            currentPlayer: this.currentPlayer,
            phase: this.phase,
            players: this.players,
            pools: this.pools,
            playerNames: this.playerNames,
            winner: this.winner,
            winReason: this.winReason,
            lastAction: this.lastAction,
            mode: this.mode,
            captureTiles: this.rules.captureTiles,
            farms: this.rules.farms,
            farmCost: this.rules.farmCost,
            farmStartRound: this.rules.farmStartRound,
            turnOrder: this.rules.turnOrder,
            initiative: this.initiative,
            lastIncome: this.lastIncome || null,
            modeName: GAME_MODES[this.mode].name,
            factions: this.rules.factions,
            hill: this.rules.hill,
            hillTurns: this.rules.hillTurns,
            hillHold: this.hillHold,
            canSkipPlacement: this.phase === 'PLACEMENT' && this.round > 1,
            canEndTurn: this.round > 1 || this.phase === 'ACTION',
            p2ExtraTiles: this.rules.p2ExtraTiles,
            startBonus: { 1: this.startBonus(1), 2: this.startBonus(2) },
            grid: [...this.grid.entries()].map(([id, h]) => ({
                id, q: h.q, r: h.r, terrain: h.terrain, owner: h.owner, unit: h.unit, building: h.building,
                mine: h.mine && (viewer === 'all' || h.mine.owner === viewer) ? h.mine : null
            }))
        };
    }

    // ---------- Territory ----------

    tile(hexId) {
        return typeof hexId === 'string' ? this.grid.get(hexId) : undefined;
    }

    isStart(tile, player) {
        const s = START_POSITIONS[player];
        return tile.q === s.q && tile.r === s.r;
    }

    neighbors(tile) {
        return HexUtils.getNeighbors(tile).map(n => this.grid.get(idOf(n))).filter(Boolean);
    }

    /** Ids of the player's own terrain tiles connected to their start (start acts as anchor). */
    territory(player) {
        const start = this.grid.get(idOf(START_POSITIONS[player]));
        const owned = new Set();
        const queue = [];
        if (start.owner === player) { owned.add(idOf(start)); queue.push(start); }
        // Anchor: own tiles touching the start count even if the start itself is empty.
        for (const n of this.neighbors(start)) {
            if (n.owner === player && !owned.has(idOf(n))) { owned.add(idOf(n)); queue.push(n); }
        }
        while (queue.length) {
            const cur = queue.shift();
            for (const n of this.neighbors(cur)) {
                if (n.owner === player && !owned.has(idOf(n))) { owned.add(idOf(n)); queue.push(n); }
            }
        }
        return owned;
    }

    canPlaceTerrainOn(tile, player = this.currentPlayer) {
        if (!tile || tile.terrain) return false;
        if (this.isStart(tile, other(player))) return false; // never block the enemy base
        if (this.isStart(tile, player)) return true;
        const start = this.grid.get(idOf(START_POSITIONS[player]));
        const terr = this.territory(player);
        return this.neighbors(tile).some(n => n === start || terr.has(idOf(n)));
    }

    canDeployOn(tile, player = this.currentPlayer, terr = this.territory(player)) {
        return !!tile && terr.has(idOf(tile)) && !tile.unit;
    }

    // ---------- Factions ----------

    factionOf(player) {
        return this.rules.factions[player];
    }

    /** Unit types the player can recruit. */
    unitTypes(player = this.currentPlayer) {
        return FACTIONS[this.factionOf(player)].units;
    }

    canRecruitType(type, player = this.currentPlayer) {
        return this.unitTypes(player).includes(type);
    }

    // ---- Shared army piles: one token per unit, by role ----
    roleOf(type) {
        return CONSTANTS.UNITS[type].role;
    }

    unitsLeft(type) {
        return this.pools.UNITS[this.roleOf(type)] || 0;
    }

    hasUnitWith(player, flag) {
        for (const h of this.grid.values()) if (h.unit && h.unit.owner === player && h.unit[flag]) return true;
        return false;
    }

    /** Generic cost of a building (Gnome Engineers make walls 1 cheaper). */
    buildingCost(type, player = this.currentPlayer) {
        const d = CONSTANTS.BUILDINGS[type];
        if (d.farm) return this.rules.farmCost;
        return this.hasUnitWith(player, 'builder') ? Math.max(1, d.cost - 1) : d.cost;
    }

    isEdge(tile) {
        return HexUtils.distance(tile, CENTER) === CONSTANTS.GRID_RADIUS;
    }

    // ---------- Economy ----------

    res(player = this.currentPlayer) {
        return this.players[player].resources;
    }

    canAfford(cost, player = this.currentPlayer) {
        const r = this.res(player);
        return r.wood >= cost.wood && r.stone >= cost.stone && r.pasture >= cost.pasture;
    }

    canAffordGeneric(amount, player = this.currentPlayer) {
        const r = this.res(player);
        return r.wood + r.stone + r.pasture >= amount;
    }

    /** Explicit payment {wood, stone, pasture} or automatic (most abundant first). */
    genericPayment(amount, pay) {
        const r = this.res();
        if (pay) {
            const p = {};
            let total = 0;
            for (const k of RESOURCES) {
                const v = pay[k] ?? 0;
                if (!Number.isInteger(v) || v < 0 || v > r[k]) return null;
                p[k] = v;
                total += v;
            }
            return total === amount ? p : null;
        }
        const p = { wood: 0, stone: 0, pasture: 0 };
        const left = { ...r };
        for (let i = 0; i < amount; i++) {
            const k = RESOURCES.reduce((a, b) => (left[b] > left[a] ? b : a));
            if (left[k] <= 0) return null;
            left[k]--;
            p[k]++;
        }
        return p;
    }

    gatherResources() {
        // +1 per own unit standing on matching terrain (any owner's terrain),
        // +1 per own farm (stacks with a unit on the same tile)
        const r = this.res();
        const me = this.currentPlayer;
        // Where each resource came from, so clients can show it on the board
        const sources = [];
        this.grid.forEach(hex => {
            if (!hex.terrain) return;
            const res = TERRAIN_RESOURCE[hex.terrain];
            const u = hex.unit;
            if (u && u.owner === me && !u.noIncome) { r[res]++; sources.push({ hex: idOf(hex), res, from: 'unit' }); }
            if (isFarm(hex.building)) {
                // A Smuggler standing on an enemy farm takes its harvest
                const smuggled = u && u.smuggle && u.owner !== hex.building.owner;
                const gets = smuggled ? u.owner : hex.building.owner;
                if (gets === me) {
                    r[res]++;
                    sources.push({ hex: idOf(hex), res, from: smuggled ? 'smuggle' : 'farm' });
                    this.farmIncome = (this.farmIncome || 0) + 1;
                }
            }
        });
        this.incomeSeq = (this.incomeSeq || 0) + 1;
        this.lastIncome = { seq: this.incomeSeq, player: me, round: this.round, sources };
    }

    newUnit(type, owner = this.currentPlayer) {
        const d = CONSTANTS.UNITS[type];
        // Freshly deployed units cannot act until their owner's next turn.
        // `fresh` marks a unit deployed this turn (shown as "acts next turn")
        return { ...d, id: this.nextUnitId++, maxHp: d.hp, owner, type, hasActed: true, hasMoved: true, fresh: true };
    }

    captureIfEnemyTile(tile, owner, events) {
        if (tile.unit && tile.unit.sneak && tile.unit.owner === owner) return; // Smugglers never take anything
        if (isFarm(tile.building) && tile.building.owner !== owner) {
            tile.building.owner = owner;
            this.farmCaptures = (this.farmCaptures || 0) + 1;
            events?.push(`🏠 ${this.playerNames[owner]} captures a farm!`);
        }
        const mode = this.rules.captureTiles;
        if (!mode || mode === 'off' || !tile.terrain || !tile.owner || tile.owner === owner) return;
        if (mode === 'hold' && !this._holdCheck) return; // 'hold' captures at turn start instead
        if ((mode === 'notBases' || mode === 'hold') && (this.isStart(tile, 1) || this.isStart(tile, 2))) return;
        tile.owner = owner;
        this.captures = (this.captures || 0) + 1;
        events?.push(`🚩 ${this.playerNames[owner]} captures a tile!`);
    }

    // ---------- Movement / combat helpers ----------

    /**
     * Tiles reachable by a unit walking around units and enemy walls.
     * Pass the unit for special movement: Specters (phase) pass through units and
     * walls; Miners (tunnel) standing on a mountain can pop out of any free mountain
     * within 3.
     */
    reachable(fromTile, range, owner, unit = null) {
        const out = new Set();
        const seen = new Set([idOf(fromTile)]);
        const phase = !!unit?.phase;
        const blocked = (n) => (isWall(n.building) && n.building.owner !== owner);
        let frontier = [fromTile];
        for (let d = 0; d < range; d++) {
            const next = [];
            for (const t of frontier) {
                for (const n of this.neighbors(t)) {
                    const id = idOf(n);
                    if (seen.has(id)) continue;
                    seen.add(id);
                    if (!n.terrain) continue;
                    if (phase) {
                        if (!n.unit && !blocked(n)) out.add(id);
                        next.push(n);
                        continue;
                    }
                    if (n.unit || blocked(n)) continue;
                    out.add(id);
                    next.push(n);
                }
            }
            frontier = next;
        }
        if (unit?.tunnel && fromTile.terrain === 'MOUNTAIN') {
            for (const t of this.grid.values()) {
                if (t !== fromTile && t.terrain === 'MOUNTAIN' && !t.unit && !blocked(t) &&
                    HexUtils.distance(fromTile, t) <= 3) out.add(idOf(t));
            }
        }
        return out;
    }

    /**
     * Base damage of a hit at distance `dist`. `from` / `to` (tiles) enable the
     * terrain rules: Gunners on the coast reach 3, Fairies in a forest can't be
     * shot from afar.
     */
    damageFor(attacker, dist, target = null, from = null, to = null) {
        let dmg = dist === 1 ? attacker.dmgAdj
            : dist === 2 ? attacker.dmgRange
            : dist === 3 ? (attacker.dmgFar || (attacker.coastal && from && this.isEdge(from) ? attacker.dmgRange : 0))
            : 0;
        if (dmg > 0 && dist >= 2 && target) {
            if (target.forestCover && to && to.terrain === 'FOREST') return 0;
            // Armored units shrug off part of a ranged hit (never below 1).
            if (target.rangedArmor) dmg = Math.max(1, dmg - target.rangedArmor);
        }
        return dmg;
    }

    /**
     * Full damage `unit` would deal from tile `from` to whatever is on tile `to`
     * (enemy unit, or the enemy wall covering it). { dmg, wall } or null.
     * Includes siege (x2 on walls) and the optional charge bonus.
     */
    attackDamage(unit, from, to) {
        const enemyUnit = to.unit && to.unit.owner !== unit.owner ? to.unit : null;
        const wall = isWall(to.building) ? to.building : null;
        if (wall && wall.owner === unit.owner) return null;   // own wall shelters whoever is inside
        if (!enemyUnit && !wall) return null;
        const dist = HexUtils.distance(from, to);
        let dmg = this.damageFor(unit, dist, wall ? null : enemyUnit, from, to);
        if (dmg <= 0) return null;
        if (wall && unit.siege) dmg *= 2;
        if (this.rules.chargeBonus && unit.charge && unit.hasMoved) dmg += this.rules.chargeBonus;
        return { dmg, wall: !!wall, dist };
    }

    // ---------- Unit effects ----------

    /** Removes a dead unit; a Necromancer nearby raises it as a Skeleton. */
    killUnit(tile, events) {
        const dead = tile.unit;
        events.push(`💀 ${dead.name} killed!`);
        this.pools.UNITS[this.roleOf(dead.type)]++;
        tile.unit = null;
        if (dead.type === 'SKELETON' || this.unitsLeft('SKELETON') <= 0) return;
        let necro = null;
        for (const h of this.grid.values()) {
            const u = h.unit;
            if (!u || !u.raise || HexUtils.distance(h, tile) > u.raise) continue;
            // the player whose turn it is has priority
            if (!necro || (u.owner === this.currentPlayer && necro.owner !== this.currentPlayer)) necro = u;
        }
        if (!necro || (isWall(tile.building) && tile.building.owner !== necro.owner)) return;
        const sk = this.newUnit('SKELETON', necro.owner);
        tile.unit = sk;
        this.pools.UNITS[this.roleOf('SKELETON')]--;
        this.raised = (this.raised || 0) + 1;
        if (this.lastAction) this.lastAction.raised = idOf(tile);
        events.push(`🦴 ${this.playerNames[necro.owner]}'s Necromancer raises a Skeleton!`);
    }

    /** Damage a unit; returns true if it died. */
    hurt(tile, dmg, events) {
        const u = tile.unit;
        u.hp -= dmg;
        if (u.hp <= 0) { this.killUnit(tile, events); return true; }
        return false;
    }

    /** A unit just entered `tile`: an enemy mine there goes off. Returns true if it died. */
    triggerMine(tile, events) {
        const u = tile.unit;
        if (!tile.mine || !u || tile.mine.owner === u.owner) return false;
        tile.mine = null;
        this.minesHit = (this.minesHit || 0) + 1;
        events.push(`💣 A hidden mine explodes under ${u.name}! (-${CONSTANTS.MINE_DAMAGE})`);
        if (this.lastAction) this.lastAction.mine = idOf(tile);
        return this.hurt(tile, CONSTANTS.MINE_DAMAGE, events);
    }

    /** Push the unit on `defHex` one tile away from `atkHex`. Blocked: +1 damage. */
    push(atkHex, defHex, events) {
        const dest = this.grid.get(`${2 * defHex.q - atkHex.q},${2 * defHex.r - atkHex.r}`);
        const u = defHex.unit;
        if (!dest || !dest.terrain || dest.unit || isWall(dest.building)) {
            events.push(`💢 ${u.name} is slammed against an obstacle! (-1)`);
            this.pushHits = (this.pushHits || 0) + 1;
            this.hurt(defHex, 1, events);
            return;
        }
        dest.unit = u;
        defHex.unit = null;
        this.pushes = (this.pushes || 0) + 1;
        if (this.lastAction) this.lastAction.pushed = { from: idOf(defHex), to: idOf(dest) };
        events.push(`💨 ${u.name} is pushed back!`);
        this.triggerMine(dest, events);
    }

    minesOf(player) {
        let n = 0;
        for (const h of this.grid.values()) if (h.mine && h.mine.owner === player) n++;
        return n;
    }

    // ---------- End of game ----------

    unitCount(player) {
        let n = 0;
        for (const h of this.grid.values()) if (h.unit && h.unit.owner === player) n++;
        return n;
    }

    scoreOf(player) {
        // Units count double, then territory size.
        return this.unitCount(player) * 2 + this.territory(player).size;
    }

    checkLossCondition(player) {
        if (this.round === 1) return false;
        if (this.unitCount(player) > 0) return false;
        const canAfford = this.unitTypes(player).some(k =>
            this.unitsLeft(k) > 0 && this.canAfford(CONSTANTS.UNITS[k].cost, player));
        if (!canAfford) return true;
        // Can deploy now, or can grow territory this turn and deploy there next turn.
        const terr = this.territory(player);
        for (const id of terr) if (!this.grid.get(id).unit) return false;
        const terrainLeft = TERRAIN_TYPES.some(t => this.pools.TERRAIN[t] > 0);
        if (terrainLeft) {
            for (const h of this.grid.values()) if (this.canPlaceTerrainOn(h, player)) return false;
        }
        return true;
    }
}

function pickIds(payload) {
    const out = {};
    for (const k of ['hexId', 'from', 'to', 'type']) if (typeof payload?.[k] === 'string') out[k] = payload[k];
    return out;
}

function fail(error) {
    return { ok: false, error };
}

const ACTIONS = {
    placeTerrain({ hexId, type }, events) {
        if (this.phase !== 'PLACEMENT') return fail('Not in placement phase.');
        const tile = this.tile(hexId);
        if (!tile) return fail('Invalid hex.');
        if (!TERRAIN_TYPES.includes(type)) return fail('Invalid terrain type.');
        if (this.pools.TERRAIN[type] <= 0) return fail(`No ${type} left in the pool.`);
        if (tile.terrain) return fail('Tile already has terrain.');
        if (this.isStart(tile, other(this.currentPlayer))) return fail("You cannot build on the enemy base.");
        if (!this.canPlaceTerrainOn(tile)) return fail('Tile must touch your base or your territory.');

        tile.terrain = type;
        tile.owner = this.currentPlayer;
        this.pools.TERRAIN[type]--;
        if (this.round === 1) {
            // Player 2 (moving second) places extra tiles in round 1
            this.tilesPlacedR1 = this.tilesPlacedR1 || { 1: 0, 2: 0 };
            const placed = ++this.tilesPlacedR1[this.currentPlayer];
            const allowed = 1 + (this.currentPlayer === 2 ? (this.rules.p2ExtraTiles || 0) : 0);
            if (placed < allowed) {
                this.phase = 'PLACEMENT';
                events.push(`➕ Second player bonus: place ${allowed - placed} more tile${allowed - placed > 1 ? 's' : ''}.`);
            } else {
                this.phase = 'FREE_UNIT';
            }
        } else {
            this.phase = 'ACTION';
        }
        return { ok: true };
    },

    skipPlacement() {
        if (this.phase !== 'PLACEMENT') return fail('Not in placement phase.');
        if (this.round === 1) return fail('You must place your first tile.');
        this.phase = 'ACTION';
        return { ok: true };
    },

    placeFreeUnit({ hexId, type, bonus }) {
        if (this.phase !== 'FREE_UNIT') return fail('Not in free unit phase.');
        if (!CONSTANTS.UNITS[type]) return fail('Invalid unit type.');
        if (!this.canRecruitType(type)) return fail(`Your faction can't recruit a ${CONSTANTS.UNITS[type].name}.`);
        if (!RESOURCES.includes(bonus)) return fail('Choose a starting resource bonus.');
        if (this.unitsLeft(type) <= 0) return fail(`No ${CONSTANTS.ROLES[this.roleOf(type)].name.toLowerCase()} tokens left in the shared pile.`);
        const tile = this.tile(hexId);
        if (!this.canDeployOn(tile)) return fail('Deploy on a free tile of your territory.');

        tile.unit = this.newUnit(type);
        this.pools.UNITS[this.roleOf(type)]--;
        this.res()[bonus] += this.startBonus(this.currentPlayer);
        this.phase = 'ACTION';
        return { ok: true };
    },

    placeUnit({ hexId, type }, events) {
        if (this.phase !== 'ACTION') return fail('Not in action phase.');
        const d = CONSTANTS.UNITS[type];
        if (!d) return fail('Invalid unit type.');
        if (!this.canRecruitType(type)) return fail(`Your faction can't recruit a ${d.name}.`);
        if (this.unitsLeft(type) <= 0) return fail(`No ${CONSTANTS.ROLES[this.roleOf(type)].name.toLowerCase()} tokens left in the shared pile.`);
        if (!this.canAfford(d.cost)) return fail('Not enough resources.');
        const tile = this.tile(hexId);
        if (!this.canDeployOn(tile)) return fail('Deploy on a free tile of your territory.');

        const r = this.res();
        for (const k of RESOURCES) r[k] -= d.cost[k];
        tile.unit = this.newUnit(type);
        this.pools.UNITS[this.roleOf(type)]--;
        this.lastAction = { action: 'placeUnit', hexId, type };
        this.triggerMine(tile, events);
        return { ok: true };
    },

    placeBuilding({ hexId, type, pay }) {
        if (this.phase !== 'ACTION') return fail('Not in action phase.');
        const d = CONSTANTS.BUILDINGS[type];
        if (!d) return fail('Invalid building type.');
        if (d.farm && !this.rules.farms) return fail('Farms are not used in this game.');
        if (d.farm && this.round < (this.rules.farmStartRound || 1)) return fail(`Farms can be built from round ${this.rules.farmStartRound}.`);
        if (this.pools.BUILDINGS[type] <= 0) return fail(`No ${type} left in the pool.`);
        const cost = this.buildingCost(type);
        if (!this.canAffordGeneric(cost)) return fail('Not enough resources.');
        const tile = this.tile(hexId);
        if (!tile || !this.territory(this.currentPlayer).has(idOf(tile))) return fail('Build inside your territory.');
        if (tile.building) return fail('Tile already has a building.');
        if (d.farm && (this.isStart(tile, 1) || this.isStart(tile, 2))) return fail('Farms cannot be built on a base.');
        if (tile.unit && tile.unit.owner !== this.currentPlayer) return fail('An enemy unit is standing there.');
        const payment = this.genericPayment(cost, pay);
        if (!payment) return fail('Invalid payment.');

        const r = this.res();
        for (const k of RESOURCES) r[k] -= payment[k];
        tile.building = { ...d, maxHp: d.hp, type, owner: this.currentPlayer };
        if (d.farm) this.farmsBuilt = (this.farmsBuilt || 0) + 1;
        this.pools.BUILDINGS[type]--;
        return { ok: true };
    },

    move({ from, to }, events) {
        if (this.phase !== 'ACTION') return fail('Not in action phase.');
        const src = this.tile(from);
        const dst = this.tile(to);
        if (!src || !dst) return fail('Invalid hex.');
        const unit = src.unit;
        if (!unit || unit.owner !== this.currentPlayer) return fail('No unit of yours there.');
        if (unit.hasActed || unit.hasMoved) return fail('Unit cannot move again this turn.');
        if (!this.reachable(src, unit.move, unit.owner, unit).has(idOf(dst))) {
            return fail('Destination not reachable (range, blocked path or enemy wall).');
        }
        dst.unit = unit;
        src.unit = null;
        unit.hasMoved = true;
        this.lastAction = { action: 'move', from, to };
        if (this.triggerMine(dst, events)) return { ok: true };
        this.captureIfEnemyTile(dst, unit.owner, events);
        // Charging units may still attack after moving; everyone else is done.
        if (!unit.charge) unit.hasActed = true;
        return { ok: true };
    },

    attack({ from, to }, events) {
        if (this.phase !== 'ACTION') return fail('Not in action phase.');
        const atkHex = this.tile(from);
        const defHex = this.tile(to);
        if (!atkHex || !defHex) return fail('Invalid hex.');
        const attacker = atkHex.unit;
        if (!attacker || attacker.owner !== this.currentPlayer) return fail('No unit of yours there.');
        if (attacker.hasActed) return fail('Unit cannot act this turn.');

        const enemyUnit = defHex.unit && defHex.unit.owner !== this.currentPlayer ? defHex.unit : null;
        const wall = isWall(defHex.building) ? defHex.building : null;
        const enemyWall = wall && wall.owner !== this.currentPlayer ? wall : null;
        if (!enemyUnit && !enemyWall) return fail('Nothing to attack there.');

        const hit = this.attackDamage(attacker, atkHex, defHex);
        if (!hit) {
            if (enemyUnit && enemyUnit.forestCover && defHex.terrain === 'FOREST' && HexUtils.distance(atkHex, defHex) >= 2) {
                return fail('The forest hides that Fairy from ranged attacks.');
            }
            return fail('Target out of range.');
        }
        const damage = hit.dmg;
        attacker.hasActed = true;
        attacker.hasMoved = true;

        const dist = HexUtils.distance(atkHex, defHex);
        this.lastAction = { action: 'attack', from, to, damage, ranged: dist >= 2, target: wall ? 'building' : 'unit' };

        // A wall on the tile absorbs the whole hit (farms don't protect).
        if (wall) {
            const b = wall;
            events.push(`⚔️ ${attacker.name} hits ${b.name} for ${damage} (HP ${b.hp}).`);
            b.hp -= damage;
            if (b.hp <= 0) {
                events.push(`💥 ${b.name} destroyed!`);
                this.pools.BUILDINGS[b.type]++;
                defHex.building = null;
            }
            return { ok: true };
        }

        // Damage persists between turns.
        events.push(`⚔️ ${attacker.name} hits ${enemyUnit.name} for ${damage}.`);
        // Corsairs plunder: every hit steals a resource
        if (attacker.steal) {
            const r = this.res(enemyUnit.owner);
            const have = RESOURCES.filter(k => r[k] > 0);
            if (have.length) {
                const k = have[Math.floor(Math.random() * have.length)];
                r[k]--;
                this.res(attacker.owner)[k]++;
                this.steals = (this.steals || 0) + 1;
                events.push(`🪙 ${attacker.name} steals 1 ${k}!`);
            }
        }
        // Specters drain life
        if (attacker.drain && attacker.hp < attacker.maxHp) {
            attacker.hp = Math.min(attacker.maxHp, attacker.hp + damage);
            events.push(`👻 ${attacker.name} drains life (${attacker.hp}/${attacker.maxHp}).`);
        }
        const victim = enemyUnit;
        if (this.hurt(defHex, damage, events)) {
            this.lastAction.killed = true;
            return { ok: true };
        }
        events.push(`🩸 ${victim.name} has ${victim.hp}/${victim.maxHp} HP left.`);
        if (attacker.push && dist === 1) this.push(atkHex, defHex, events);
        return { ok: true };
    },

    /**
     * Special actions (use the unit's turn, like an attack):
     *  heal (Druid): +1 HP to an adjacent ally (or itself)
     *  shape (Druid): change the terrain of its own or an adjacent tile (not a base)
     *  repair (Engineer): +1 HP to an adjacent own wall
     *  mine (Miner): hide a mine on its own or an adjacent tile
     */
    ability({ from, to, kind, type }, events) {
        if (this.phase !== 'ACTION') return fail('Not in action phase.');
        const src = this.tile(from);
        const dst = this.tile(to);
        if (!src || !dst) return fail('Invalid hex.');
        const u = src.unit;
        if (!u || u.owner !== this.currentPlayer) return fail('No unit of yours there.');
        if (!u.abilities || !u.abilities.includes(kind)) return fail(`${u.name} can't do that.`);
        if (u.hasActed) return fail('Unit cannot act this turn.');
        if (HexUtils.distance(src, dst) > 1) return fail('Pick your own tile or an adjacent one.');
        const me = this.currentPlayer;

        if (kind === 'heal') {
            const t = dst.unit;
            if (!t || t.owner !== me) return fail('Heal one of your units.');
            if (t.hp >= t.maxHp) return fail(`${t.name} is not hurt.`);
            t.hp++;
            events.push(`✚ ${u.name} heals ${t.name} (${t.hp}/${t.maxHp}).`);
        } else if (kind === 'shape') {
            if (!TERRAIN_TYPES.includes(type)) return fail('Pick a terrain type.');
            if (!dst.terrain) return fail('There is no land there to reshape.');
            if (dst.terrain === type) return fail(`It's already ${type.toLowerCase()}.`);
            if (this.isStart(dst, 1) || this.isStart(dst, 2)) return fail('Bases cannot be reshaped.');
            if (this.pools.TERRAIN[type] <= 0) return fail(`No ${type} left in the pool.`);
            this.pools.TERRAIN[dst.terrain]++;
            this.pools.TERRAIN[type]--;
            dst.terrain = type;
            this.shapes = (this.shapes || 0) + 1;
            events.push(`🌿 ${u.name} turns the land into ${type.toLowerCase()}.`);
        } else if (kind === 'repair') {
            const b = dst.building;
            if (!isWall(b) || b.owner !== me) return fail('Repair one of your walls.');
            if (b.hp >= b.maxHp) return fail('That wall is intact.');
            b.hp++;
            events.push(`🔧 ${u.name} repairs the ${b.name} (${b.hp}/${b.maxHp}).`);
        } else if (kind === 'mine') {
            if (!dst.terrain) return fail('Mines go on land.');
            if (dst.building) return fail('There is a building there.');
            if (dst.mine) return fail('There is already a mine there.');
            if (this.rules.hill === idOf(dst)) return fail('No mines on the hill.');
            if (dst.unit && dst.unit.owner !== me) return fail('An enemy unit is standing there.');
            if (this.minesOf(me) >= CONSTANTS.MINES_PER_PLAYER) return fail(`Max ${CONSTANTS.MINES_PER_PLAYER} mines on the board.`);
            dst.mine = { owner: me };
            this.minesLaid = (this.minesLaid || 0) + 1;
            events.push(`⛏️ ${this.playerNames[me]}'s ${u.name} digs something...`);
        } else {
            return fail('Unknown ability.');
        }
        u.hasActed = true;
        u.hasMoved = true;
        // Mines stay secret: no target in the public action
        this.lastAction = kind === 'mine' ? { action: 'ability', kind, from } : { action: 'ability', kind, from, to };
        return { ok: true };
    },

    endTurn(_payload, events) {
        if (this.round === 1 && this.phase !== 'ACTION') return fail('Place your first tile and free unit first.');

        if (this.turnInRound === 1) {
            if (this.round >= this.rules.roundLimit) {
                const s1 = this.scoreOf(1), s2 = this.scoreOf(2);
                this.winner = s1 === s2 ? 0 : (s1 > s2 ? 1 : 2);
                this.winReason = 'rounds';
                events.push(`⏱️ Round limit reached. Score ${s1} - ${s2}.`);
                return { ok: true };
            }
            this.round++;
            this.turnInRound = 0;
            this.currentPlayer = this.rules.turnOrder === 'initiative'
                ? this.rollInitiative(events).first
                : this.firstPlayerOfRound();
        } else {
            this.turnInRound = 1;
            this.currentPlayer = other(this.currentPlayer);
        }

        // New turn: the incoming player's units are ready again.
        this.grid.forEach(hex => {
            const u = hex.unit;
            if (u && u.owner === this.currentPlayer) {
                u.hasActed = false;
                u.hasMoved = false;
                u.fresh = false;
                // Ents heal in the forest
                if (u.forestRegen && hex.terrain === 'FOREST' && u.hp < u.maxHp) {
                    u.hp++;
                    events.push(`🌳 ${u.name} regrows in the forest (${u.hp}/${u.maxHp}).`);
                }
            }
        });
        this.phase = 'PLACEMENT';
        this.gatherResources();

        // 'hold' capture: units that survived a full round on enemy tiles take them
        if (this.rules.captureTiles === 'hold') {
            this._holdCheck = true;
            this.grid.forEach(hex => {
                if (hex.unit && hex.unit.owner === this.currentPlayer) this.captureIfEnemyTile(hex, this.currentPlayer, events);
            });
            this._holdCheck = false;
        }

        // King of the Hill: count consecutive own turns that start with a unit on the hill.
        if (this.rules.hill && this.rules.hillTurns > 0 && this.round >= (this.rules.hillStartRound || 1)) {
            const p = this.currentPlayer;
            const hill = this.grid.get(this.rules.hill);
            if (hill && hill.unit && hill.unit.owner === p) {
                this.hillHold[p]++;
                events.push(`👑 ${this.playerNames[p]} holds the hill (${this.hillHold[p]}/${this.rules.hillTurns})`);
                if (this.hillHold[p] >= this.rules.hillTurns) {
                    this.winner = p;
                    this.winReason = 'hill';
                    events.push(`🏆 ${this.playerNames[p]} is King of the Hill!`);
                    return { ok: true };
                }
            } else {
                this.hillHold[p] = 0;
            }
        }

        if (this.checkLossCondition(this.currentPlayer)) {
            this.winner = other(this.currentPlayer);
            this.winReason = 'elimination';
            events.push(`🏆 ${this.playerNames[this.winner]} wins!`);
        }
        return { ok: true };
    }
};
