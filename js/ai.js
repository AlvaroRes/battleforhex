// Computer opponent. Works on a GameEngine instance (in the browser for
// single player, or in Node for simulations). Each call to nextAction()
// returns ONE action for the current turn, so the caller can play them with
// pauses and the player sees every move animate.

import { CONSTANTS } from './constants.js';
import { HexUtils } from './hexUtils.js';
import { START_POSITIONS } from './engine.js';

export const DIFFICULTIES = {
    // Tuned with tools/ai-arena.js (AI vs AI, current rules): hard beats normal ~80-85%, normal beats easy ~83%.
    easy: {
        name: 'Easy', icon: '🐣', description: 'Makes mistakes. Good for learning the rules.',
        noise: 2.5, attackChance: 0.75, safety: 0, counters: false, walls: false, recruitChance: 0.85, incomeBonus: 0, farmChance: 0.5, earlyFarms: 0, farmRaid: 1
    },
    normal: {
        name: 'Normal', icon: '⚔️', description: 'A fair fight: counters your units and protects its own.',
        noise: 1.6, attackChance: 0.9, safety: 0.3, counters: true, walls: true, recruitChance: 1, incomeBonus: 0, earlyFarms: 1
    },
    hard: {
        name: 'Hard', icon: '🐉', description: 'Never misses a move and gets +2 resources every turn.',
        noise: 0, attackChance: 1, safety: 0.3, counters: true, walls: true, recruitChance: 1, incomeBonus: 2, earlyFarms: 2
    }
};

const RESOURCE_OF = { MOUNTAIN: 'stone', FOREST: 'wood', PLAIN: 'pasture' };
const TERRAIN_OF = { stone: 'MOUNTAIN', wood: 'FOREST', pasture: 'PLAIN' };
const id = (h) => `${h.q},${h.r}`;

// ---- Unit roles, derived from the stats so every faction works ----
const U = CONSTANTS.UNITS;
/** Main resource of a unit: the biggest part of its cost. */
const RESOURCE_FOR_UNIT = Object.fromEntries(Object.entries(U).map(([k, u]) =>
    [k, ['stone', 'wood', 'pasture'].reduce((a, b) => (u.cost[b] > u.cost[a] ? b : a))]));
const TERRAIN_FOR_UNIT = Object.fromEntries(Object.entries(RESOURCE_FOR_UNIT).map(([k, r]) => [k, TERRAIN_OF[r]]));
const attacks = (u) => (u.dmgAdj || 0) + (u.dmgRange || 0) + (u.dmgFar || 0) > 0;
const isSupport = (u) => !attacks(u);
const isRanged = (u) => !u.dmgAdj && ((u.dmgRange || 0) > 0 || (u.dmgFar || 0) > 0);
const isFast = (u) => attacks(u) && u.move >= 2;
const isTank = (u) => attacks(u) && u.hp >= 3;
const UNIT_VALUE = Object.fromEntries(Object.entries(U).map(([k, u]) =>
    [k, 1 + u.hp * 0.5 + Math.max(u.dmgAdj || 0, u.dmgRange || 0, u.dmgFar || 0) * 0.5 + (u.abilities ? 0.8 : 0) + (u.raise ? 1.5 : 0)]));
/** Farthest distance a unit can hit from `tile`. */
function maxRange(e, u, tile) {
    if (u.dmgFar) return 3;
    if (u.coastal && tile && e.isEdge(tile)) return 3;
    if (u.dmgRange) return 2;
    return u.dmgAdj ? 1 : 0;
}

export class AIPlayer {
    constructor(playerId, difficulty = 'normal', rng = Math.random) {
        this.id = playerId;
        this.enemy = playerId === 1 ? 2 : 1;
        this.level = DIFFICULTIES[difficulty] ? difficulty : 'normal';
        this.cfg = DIFFICULTIES[this.level];
        this.rng = rng;
        this.turnKey = null;
        this.failed = new Set();
        this.actionsThisTurn = 0;
        this.wallsThisTurn = 0;
    }

    // ---------- Entry point ----------

    /** Next action for engine.currentPlayer === this.id, as { action, payload }. */
    nextAction(e) {
        const key = `${e.round}:${e.turnInRound}`;
        if (key !== this.turnKey) {
            this.turnKey = key;
            this.failed.clear();
            this.actionsThisTurn = 0;
            this.wallsThisTurn = 0;
            this.farmsThisTurn = 0;
            this.want = this.pickWantedUnit(e);
        }
        if (++this.actionsThisTurn > 40) return { action: 'endTurn', payload: {} };

        let a = null;
        if (e.phase === 'PLACEMENT') a = this.placement(e);
        else if (e.phase === 'FREE_UNIT') a = this.freeUnit(e);
        else if (e.phase === 'ACTION') {
            a = this.bestAttack(e) || this.bestCharge(e) || this.bestAbility(e) || this.bestMove(e) || this.earlyFarm(e) || this.recruit(e) || this.wall(e) || this.farm(e);
        }
        return a || { action: 'endTurn', payload: {} };
    }

    /** Resource the AI needs most right now (used for the hard income bonus). */
    bonusResource(e) {
        return RESOURCE_FOR_UNIT[this.want || this.pickWantedUnit(e)] || 'stone';
    }

    /** Tell the AI an action was rejected, so it doesn't try it again this turn. */
    reject(a) {
        this.failed.add(JSON.stringify(a));
    }

    ok(a) {
        return a && !this.failed.has(JSON.stringify(a)) ? a : null;
    }

    noise() {
        return this.cfg.noise ? (this.rng() - 0.5) * 2 * this.cfg.noise : 0;
    }

    // ---------- Board helpers ----------

    tiles(e) { return [...e.grid.values()]; }

    units(e, owner) { return this.tiles(e).filter(t => t.unit && t.unit.owner === owner); }

    /** Where to head: the hill (King of the Hill), enemy units, or the enemy base. */
    objectives(e) {
        const goals = [];
        if (e.rules.hill) {
            const hill = e.grid.get(e.rules.hill);
            if (hill) goals.push({ tile: hill, weight: 1.6 });
        }
        const enemies = this.units(e, this.enemy);
        for (const t of enemies) goals.push({ tile: t, weight: 1 });
        if (!enemies.length) goals.push({ tile: START_POSITIONS[this.enemy], weight: 0.8 });
        return goals;
    }

    objectiveDistance(e, tile, goals = this.objectives(e)) {
        let best = Infinity;
        for (const g of goals) best = Math.min(best, HexUtils.distance(tile, g.tile) / g.weight);
        return best;
    }

    /** Damage the enemy could deal to a unit standing on `tile` next turn (rough). */
    threat(e, tile, defender) {
        let total = 0;
        for (const t of this.units(e, this.enemy)) {
            const u = t.unit;
            const d = HexUtils.distance(t, tile);
            let dmg = e.damageFor(u, d, defender, t, tile);
            if (!dmg && u.charge && d <= u.move + 1) dmg = u.dmgAdj; // move then strike
            if (dmg && u.push && d === 1) dmg += 0.5;
            total += dmg || 0;
        }
        return total;
    }

    // ---------- Phases ----------

    /** Unit types of my faction (optionally limited by `allowed`, for balance studies). */
    myTypes(e) {
        return e.unitTypes(this.id).filter(k => !this.allowed || this.allowed.includes(k));
    }

    pickWantedUnit(e) {
        const types = this.myTypes(e);
        const avail = types.filter(k => e.unitsLeft(k) > 0);
        if (!avail.length) return types[0];
        if (!this.cfg.counters) {
            const fighters = avail.filter(k => attacks(U[k]));
            const pool = fighters.length && this.rng() < 0.8 ? fighters : avail;
            return pool[Math.floor(this.rng() * pool.length)];
        }
        const theirs = { ranged: 0, fast: 0, tank: 0, farms: 0 };
        for (const t of this.units(e, this.enemy)) {
            const u = t.unit;
            if (isRanged(u)) theirs.ranged++;
            if (isFast(u)) theirs.fast++;
            if (isTank(u)) theirs.tank++;
        }
        const mine = {};
        let front = 0, wounded = 0, walls = 0;
        for (const t of this.units(e, this.id)) {
            mine[t.unit.type] = (mine[t.unit.type] || 0) + 1;
            if (attacks(t.unit) && !isRanged(t.unit)) front++;
            if (t.unit.hp < t.unit.maxHp) wounded++;
        }
        for (const t of e.grid.values()) {
            if (t.building && t.building.owner === this.enemy && t.building.type === 'FARM') theirs.farms++;
            if (t.building && t.building.owner === this.id && t.building.type !== 'FARM') walls++;
        }
        const hill = e.rules.hill ? 1 : 0;
        const score = {};
        for (const k of avail) {
            const u = U[k];
            const n = mine[k] || 0;
            let s;
            if (u.smuggle) s = theirs.farms * 1.3 - n * 2;
            else if (u.abilities?.includes('heal')) s = 0.7 + wounded * 0.4 + front * 0.15 - n * 2;
            else if (u.builder) s = 0.4 + walls * 0.4 - n * 2.5;
            else if (u.raise) s = 1.2 + front * 0.3 - n * 1.5;
            else if (isRanged(u)) s = 0.8 + front * 0.6 - theirs.fast * 0.5 + (u.siege ? walls * 0 : 0);
            else if (isTank(u)) s = 1 + theirs.fast * 1.2 + hill * 0.8;
            else if (isFast(u)) s = 1 + theirs.ranged * 1.5 + hill;
            else s = 1.1; // cheap infantry (Skeletons, Miners)
            if (u.abilities?.includes('mine')) s += 0.3;
            score[k] = s + this.noise() * 0.3 - n * 0.4;
        }
        return avail.sort((a, b) => score[b] - score[a])[0];
    }

    placement(e) {
        const cands = this.tiles(e).filter(t => e.canPlaceTerrainOn(t, this.id));
        const types = Object.keys(e.pools.TERRAIN).filter(k => e.pools.TERRAIN[k] > 0);
        if (!cands.length || !types.length) {
            return e.round > 1 ? this.ok({ action: 'skipPlacement', payload: {} }) : null;
        }
        const goals = this.objectives(e);
        let best = null;
        for (const t of cands) {
            let s = -this.objectiveDistance(e, t, goals);
            // Growing next to own units lets them reach new terrain sooner
            if (e.neighbors(t).some(n => n.unit && n.unit.owner === this.id)) s += 0.5;
            s += this.noise();
            if (!best || s > best.s) best = { t, s };
        }
        let type = TERRAIN_FOR_UNIT[this.want];
        if (!types.includes(type)) type = types[Math.floor(this.rng() * types.length)];
        return this.ok({ action: 'placeTerrain', payload: { hexId: id(best.t), type } })
            || (e.round > 1 ? this.ok({ action: 'skipPlacement', payload: {} }) : null);
    }

    freeUnit(e) {
        const terr = [...e.territory(this.id)].map(i => e.grid.get(i)).filter(t => !t.unit);
        if (!terr.length) return null;
        const types = this.myTypes(e).filter(k => e.unitsLeft(k) > 0);
        const fighters = types.filter(k => attacks(U[k]));
        const pool = fighters.length ? fighters : types;
        let type;
        if (this.level === 'easy') type = pool[Math.floor(this.rng() * pool.length)];
        else {
            // A sturdy brawler (or the fastest one for King of the Hill)
            const key = (k) => e.rules.hill ? U[k].move * 2 + U[k].hp : U[k].hp * 2 + (U[k].dmgAdj || 0) + U[k].move * 0.5;
            type = [...pool].sort((a, b) => key(b) - key(a))[0];
        }
        const bonus = RESOURCE_FOR_UNIT[this.want] || 'stone';
        return this.ok({ action: 'placeFreeUnit', payload: { hexId: id(terr[0]), type, bonus } });
    }

    // ---------- Action phase ----------

    scoreAttack(e, attacker, from, target) {
        const b = target.building && target.building.type !== 'FARM' ? target.building : null;
        const wall = b && b.owner !== this.id ? b : null;
        const unit = target.unit && target.unit.owner !== this.id ? target.unit : null;
        if (!wall && !unit) return null;
        const hit = e.attackDamage({ ...attacker, owner: this.id }, from, target);
        if (!hit) return null;
        const dmg = hit.dmg;
        let s;
        if (wall) {
            // Only worth it when the wall shelters a unit or blocks the hill
            s = (unit ? 2 : 0.6) + (wall.hp <= dmg ? 1.5 : 0);
        } else {
            s = unit.hp <= dmg ? 10 + UNIT_VALUE[unit.type] * 2 : dmg * 1.6 + (unit.maxHp - unit.hp);
            if (e.rules.hill === id(target)) s += 6;
            // Push: off the hill, or into a wall for extra damage
            if (attacker.push && hit.dist === 1 && unit.hp > dmg) {
                s += 1 + (e.rules.hill === id(target) ? 4 : 0);
                const behind = e.grid.get(`${2 * target.q - from.q},${2 * target.r - from.r}`);
                if (!behind || !behind.terrain || behind.unit || (behind.building && behind.building.type !== 'FARM')) {
                    s += unit.hp <= dmg + 1 ? 9 : 1.5;
                }
            }
            if (attacker.steal) s += 0.6;
            if (unit.raise) s += 2; // take out Necromancers first
        }
        return s + this.noise();
    }

    bestAttack(e) {
        let best = null;
        for (const h of this.units(e, this.id)) {
            const u = h.unit;
            if (u.hasActed) continue;
            for (const t of this.tiles(e)) {
                const s = this.scoreAttack(e, u, h, t);
                if (s === null) continue;
                const a = { action: 'attack', payload: { from: id(h), to: id(t) } };
                if (this.failed.has(JSON.stringify(a))) continue;
                if (!best || s > best.s) best = { s, a };
            }
        }
        if (!best || best.s < 1) return null;
        if (this.rng() > this.cfg.attackChance) return null;
        return best.a;
    }

    /** Human charge: move next to a target and hit it in the same turn. */
    bestCharge(e) {
        let best = null;
        for (const h of this.units(e, this.id)) {
            const u = h.unit;
            if (!u.charge || u.hasActed || u.hasMoved) continue;
            for (const dest of e.reachable(h, u.move, this.id, u)) {
                const dt = e.grid.get(dest);
                if (dt.mine && dt.mine.owner !== this.id) continue;
                for (const n of e.neighbors(dt)) {
                    const s0 = this.scoreAttack(e, u, dt, n);
                    if (s0 === null) continue;
                    const risk = this.cfg.safety * this.threat(e, dt, u) / u.hp;
                    const s = s0 - risk * 2;
                    const a = { action: 'move', payload: { from: id(h), to: dest } };
                    if (this.failed.has(JSON.stringify(a))) continue;
                    if (!best || s > best.s) best = { s, a };
                }
            }
        }
        return best && best.s >= 4 ? best.a : null;
    }

    scorePosition(e, u, tile, goals) {
        let s = -this.objectiveDistance(e, tile, goals) * 1.2;
        if (e.rules.hill && e.rules.hill === id(tile)) s += 9 + (u.type === 'DWARF' ? 2 : 0);
        // Capture rule: stepping on an enemy tile steals it (worth more if it's part of their territory)
        const cap = u.sneak ? 'off' : e.rules.captureTiles;
        if (cap && cap !== 'off' && tile.owner === this.enemy && tile.terrain &&
            !((cap === 'notBases' || cap === 'hold') && (e.isStart(tile, 1) || e.isStart(tile, 2)))) {
            s += this.cfg.captureBonus ?? 1.5;
            if (e.territory(this.enemy).has(id(tile))) s += 1;
        }
        if (!u.noIncome) {
            if (tile.terrain && RESOURCE_OF[tile.terrain] === RESOURCE_FOR_UNIT[this.want]) s += 0.6;
            else if (tile.terrain) s += 0.25; // any terrain still pays something
        }
        const enemies = this.units(e, this.enemy);
        const nearest = enemies.length ? Math.min(...enemies.map(t => HexUtils.distance(t, tile))) : 99;
        if (isRanged(u)) {
            const reach = maxRange(e, u, tile);
            if (nearest >= 2 && nearest <= reach) s += 3;
            if (nearest === 1) s -= 3;
            if (u.forestCover && tile.terrain === 'FOREST') s += 1.2;
        }
        if (isSupport(u)) {
            // Stay behind the front line, next to friends
            if (nearest <= 1) s -= 4;
            else if (nearest === 2) s -= 1.5;
            s += objectiveBack(e, this, tile);
            if (u.abilities?.includes('heal')) {
                for (const n of e.neighbors(tile)) if (n.unit && n.unit.owner === this.id && n.unit.hp < n.unit.maxHp) s += 1.5;
            }
            if (u.builder) {
                for (const n of e.neighbors(tile)) if (n.building && n.building.owner === this.id && n.building.type !== 'FARM') s += 0.5;
            }
        }
        if (u.forestRegen && tile.terrain === 'FOREST' && u.hp < u.maxHp) s += 2;
        if (u.tunnel && tile.terrain === 'MOUNTAIN') s += 0.4;
        if (tile.mine && tile.mine.owner !== this.id) s -= 6;
        if (this.cfg.safety) {
            const th = this.threat(e, tile, u);
            s -= this.cfg.safety * (th / u.hp) * 2.5;
            if (th >= u.hp) s -= this.cfg.safety * 4;
        }
        if (tile.building && tile.building.owner === this.id) s += 1;
        // Farms: steal enemy ones (Smugglers milk them instead)
        if (tile.building && tile.building.type === 'FARM') {
            if (tile.building.owner === this.enemy) s += u.smuggle ? 6 : (this.cfg.farmRaid ?? 3);
        }
        return s + this.noise() * 0.5;
    }

    bestMove(e) {
        const goals = this.objectives(e);
        let best = null;
        for (const h of this.units(e, this.id)) {
            const u = h.unit;
            if (u.hasActed || u.hasMoved) continue;
            const here = this.scorePosition(e, u, h, goals);
            for (const dest of e.reachable(h, u.move, this.id, u)) {
                const s = this.scorePosition(e, u, e.grid.get(dest), goals) - here;
                const a = { action: 'move', payload: { from: id(h), to: dest } };
                if (this.failed.has(JSON.stringify(a))) continue;
                if (s > 0.4 && (!best || s > best.s)) best = { s, a };
            }
        }
        return best ? best.a : null;
    }

    recruit(e) {
        if (this.rng() > this.cfg.recruitChance) return null;
        const spots = [...e.territory(this.id)].map(i => e.grid.get(i)).filter(t => !t.unit);
        if (!spots.length) return null;
        const order = [this.want, ...this.myTypes(e).filter(k => k !== this.want)]
            .filter(k => this.myTypes(e).includes(k));
        const type = order.find(k => e.unitsLeft(k) > 0 && e.canAfford(CONSTANTS.UNITS[k].cost, this.id));
        if (!type) return null;
        const goals = this.objectives(e);
        const proto = { ...CONSTANTS.UNITS[type], type, owner: this.id, maxHp: CONSTANTS.UNITS[type].hp };
        let best = null;
        for (const t of spots) {
            const s = this.scorePosition(e, proto, t, goals);
            const a = { action: 'placeUnit', payload: { hexId: id(t), type } };
            if (this.failed.has(JSON.stringify(a))) continue;
            if (!best || s > best.s) best = { s, a };
        }
        if (best) this.want = this.pickWantedUnit(e);
        return best ? best.a : null;
    }

    wall(e) {
        if (!this.cfg.walls || this.wallsThisTurn >= 1) return null;
        const terr = e.territory(this.id);
        let best = null;
        for (const h of this.units(e, this.id)) {
            if (!terr.has(id(h)) || h.building) continue;
            const th = this.threat(e, h, h.unit);
            if (th < h.unit.hp) continue;
            const s = th + UNIT_VALUE[h.unit.type];
            if (!best || s > best.s) best = { s, h };
        }
        if (!best) return null;
        const type = e.canAffordGeneric(e.buildingCost('WALL_STONE', this.id), this.id) && e.pools.BUILDINGS.WALL_STONE > 0 ? 'WALL_STONE'
            : e.canAffordGeneric(e.buildingCost('WALL_WOOD', this.id), this.id) && e.pools.BUILDINGS.WALL_WOOD > 0 ? 'WALL_WOOD' : null;
        if (!type) return null;
        this.wallsThisTurn++;
        return this.ok({ action: 'placeBuilding', payload: { hexId: id(best.h), type } });
    }
}

/** Support units lean toward their own base side of the fight. */
function objectiveBack(e, ai, tile) {
    const own = ai.units(e, ai.id).filter(t => t !== tile && attacks(t.unit));
    if (!own.length) return 0;
    const d = Math.min(...own.map(t => HexUtils.distance(t, tile)));
    return d === 1 ? 1 : d === 2 ? 0.3 : -0.5 * d;
}

/** Druid, Engineer and Miner special actions. */
AIPlayer.prototype.bestAbility = function (e) {
    let best = null;
    const consider = (s, a) => {
        if (this.failed.has(JSON.stringify(a))) return;
        if (!best || s > best.s) best = { s, a };
    };
    const enemies = this.units(e, this.enemy);
    const nearestEnemy = (t) => enemies.length ? Math.min(...enemies.map(x => HexUtils.distance(x, t))) : 99;
    const wantTerrain = TERRAIN_FOR_UNIT[this.want];
    for (const h of this.units(e, this.id)) {
        const u = h.unit;
        if (!u.abilities || u.hasActed) continue;
        const area = [h, ...e.neighbors(h)];
        for (const t of area) {
            const base = { from: id(h), to: id(t) };
            if (u.abilities.includes('heal') && t.unit && t.unit.owner === this.id && t.unit.hp < t.unit.maxHp) {
                consider(3 + (t.unit.maxHp - t.unit.hp) + UNIT_VALUE[t.unit.type] * 0.3, { action: 'ability', payload: { ...base, kind: 'heal' } });
            }
            if (u.abilities.includes('repair') && t.building && t.building.owner === this.id && t.building.type !== 'FARM' && t.building.hp < t.building.maxHp) {
                consider(2.5 + (t.unit ? 1 : 0), { action: 'ability', payload: { ...base, kind: 'repair' } });
            }
            if (u.abilities.includes('shape') && t.terrain && !e.isStart(t, 1) && !e.isStart(t, 2)) {
                const shape = (type, s) => {
                    if (t.terrain !== type && e.pools.TERRAIN[type] > 0) consider(s, { action: 'ability', payload: { ...base, kind: 'shape', type } });
                };
                const tu = t.unit;
                if (tu && tu.owner === this.id) {
                    if ((tu.forestRegen && tu.hp < tu.maxHp) || (tu.forestCover && this.threat(e, t, tu) > 0)) shape('FOREST', 2.6);
                    else if (!tu.noIncome && wantTerrain) shape(wantTerrain, 1.1);
                }
                if (t.building && t.building.type === 'FARM' && t.building.owner === this.id && wantTerrain) shape(wantTerrain, 1.4);
                // Enemy Fairies lose their cover out of the forest
                if (tu && tu.owner === this.enemy && tu.forestCover && t.terrain === 'FOREST') shape('PLAIN', 2.2);
            }
            if (u.abilities.includes('mine') && e.minesOf(this.id) < CONSTANTS.MINES_PER_PLAYER &&
                t.terrain && !t.building && !t.mine && !t.unit) {
                const ne = nearestEnemy(t);
                if (ne <= 4 && ne < nearestEnemy(h) + 1) {
                    let s = 1.2 + (4 - ne) * 0.3;
                    if (e.rules.hill && HexUtils.distance(t, e.grid.get(e.rules.hill)) <= 1) s += 1;
                    if (t.owner === this.id) s += 0.4; // protects my land
                    consider(s + this.noise() * 0.3, { action: 'ability', payload: { ...base, kind: 'mine' } });
                }
            }
        }
    }
    return best && best.s >= 1 ? best.a : null;
};

/** Farms: build with leftovers (or early, when the enemy is far away). */
AIPlayer.prototype.farmSpot = function (e) {
    const me = this.id;
    const enemies = this.units(e, this.enemy);
    const want = RESOURCE_FOR_UNIT[this.want];
    let best = null;
    for (const i of e.territory(me)) {
        const t = e.grid.get(i);
        if (!t.terrain || t.building || e.isStart(t, 1) || e.isStart(t, 2)) continue;
        if (t.unit && t.unit.owner !== me) continue;
        const near = enemies.length ? Math.min(...enemies.map(x => HexUtils.distance(x, t))) : 9;
        if (near <= 2) continue; // would be stolen right away
        const s = Math.min(near, 5) + (RESOURCE_OF[t.terrain] === want ? 1.5 : 0) + this.noise() * 0.5;
        const a = { action: 'placeBuilding', payload: { hexId: i, type: 'FARM' } };
        if (this.failed.has(JSON.stringify(a))) continue;
        if (!best || s > best.s) best = { s, a };
    }
    return best ? best.a : null;
};

AIPlayer.prototype.canFarm = function (e) {
    return e.rules.farms && e.round >= (e.rules.farmStartRound || 1) && e.pools.BUILDINGS.FARM > 0 && e.canAffordGeneric(e.rules.farmCost, this.id) &&
        (this.farmsThisTurn || 0) < 1 && this.rng() < (this.cfg.farmChance ?? 1);
};

AIPlayer.prototype.farm = function (e) {
    if (!this.canFarm(e)) return null;
    const a = this.farmSpot(e);
    if (a) this.farmsThisTurn = (this.farmsThisTurn || 0) + 1;
    return a;
};

/** Invest before recruiting while the game is young and own farms are few. */
AIPlayer.prototype.earlyFarm = function (e) {
    const cap = this.cfg.earlyFarms ?? 0;
    if (!cap || e.round > 8) return null;
    let mine = 0;
    for (const t of e.grid.values()) if (t.building && t.building.type === 'FARM' && t.building.owner === this.id) mine++;
    if (mine >= cap) return null;
    return this.farm(e);
};

/** Play a whole turn synchronously (for simulations/tests). */
export function playTurn(engine, ai, maxSteps = 60) {
    for (let i = 0; i < maxSteps; i++) {
        if (engine.winner !== null || engine.currentPlayer !== ai.id) return;
        const a = ai.nextAction(engine);
        const r = engine.apply(ai.id, a.action, a.payload);
        if (!r.ok) {
            ai.reject(a);
            if (a.action === 'endTurn') return; // shouldn't happen, but never loop
        }
        if (a.action === 'endTurn' && r.ok) return;
    }
    if (engine.currentPlayer === ai.id && engine.winner === null) engine.apply(ai.id, 'endTurn');
}
