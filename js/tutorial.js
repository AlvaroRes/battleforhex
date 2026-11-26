// Playable tutorial: a scripted game against a passive rival.
// Each step explains one rule and waits for the player to do it on the board.
// Speaks the same socket-like protocol as the server ('gameAction' in,
// 'state' / 'actionRejected' out), so the normal game UI drives it.

import { GameEngine } from './engine.js';

const ME = 1, RIVAL = 2;

class Emitter {
    constructor() { this.handlers = {}; }
    on(event, fn) { (this.handlers[event] ||= []).push(fn); }
    fire(event, data) { for (const fn of this.handlers[event] || []) fn(data); }
}

// Put terrain (and optionally a ready unit) straight on the board.
function put(e, id, terrain, owner, unitType) {
    const h = e.grid.get(id);
    if (terrain && !h.terrain) e.pools.TERRAIN[terrain]--;
    h.terrain = terrain;
    h.owner = owner;
    if (unitType) {
        h.unit = { ...e.newUnit(unitType), owner, hasActed: false, hasMoved: false, fresh: false };
        e.pools.UNITS[e.roleOf(unitType)]--;
    }
    return h;
}

const unitAt = (e, id) => e.grid.get(id)?.unit || null;
const total = (r) => r.wood + r.stone + r.pasture;

/**
 * Steps. Fields:
 *  title, text      what the panel shows
 *  targets          hex ids highlighted on the board
 *  allow(a, p, e)   true if the player's action is part of this step
 *  done(e)          the step is complete (checked after each accepted action)
 *  next             true: info step, the player clicks Next
 *  enter(e)         runs when the step starts (set up the board)
 *  afterTurn(t)     after the player's endTurn: the rival plays (scripted)
 */
const STEPS = [
    {
        title: 'Welcome to The Battle for Hex!',
        text: 'Two armies fight over a small island. You win by wiping out the enemy army.\n\nYour base is the red ring, the rival\'s base is the blue one. Drag to rotate the board and scroll (or pinch) to zoom.',
        next: true
    },
    {
        title: 'Grow your territory',
        text: 'Each turn you can place one terrain tile touching your territory.\n\nEach terrain gives one resource: 🌲 Forest → wood, ⛰️ Mountain → stone, 🌾 Plain → pasture.\n\n👉 Tap your base (highlighted) and choose 🌾 Plain.',
        targets: ['0,-3'],
        allow: (a, p) => (a === 'placeTerrain' && p.hexId === '0,-3' && p.type === 'PLAIN') || 'Tap your base and choose 🌾 Plain.',
        done: (e) => e.grid.get('0,-3').terrain === 'PLAIN'
    },
    {
        title: 'Your first unit',
        text: 'You get one free unit. There are three kinds:\n🛡️ Dwarf: tough (3 HP), its armor blocks 1 damage from arrows.\n🏹 Elf: shoots 2 tiles away, but can\'t hit someone next to it.\n⚔️ Human: fast (moves 2) and can move AND attack in the same turn.\n\n👉 Pick the ⚔️ Human (any bonus) and place it on your base.',
        targets: ['0,-3'],
        allow: (a, p) => (a === 'placeFreeUnit' && p.type === 'HUMAN' && p.hexId === '0,-3') || 'Pick the ⚔️ Human and place it on your base.',
        done: (e) => unitAt(e, '0,-3')?.type === 'HUMAN'
    },
    {
        title: 'End your turn',
        text: 'That\'s all for now. A unit that was just placed can\'t act until your next turn.\n\n👉 Press End Turn. The rival will play its turn.',
        allow: (a) => a === 'endTurn' || 'Press End Turn.',
        done: (e) => e.round === 2 && e.currentPlayer === ME,
        afterTurn: (t) => {
            t.rival('placeTerrain', { hexId: '0,3', type: 'MOUNTAIN' });
            t.rival('placeFreeUnit', { hexId: '0,3', type: 'DWARF', bonus: 'stone' });
            t.rival('endTurn');
        }
    },
    {
        title: 'Resources',
        text: 'A new round! At the start of your turn every unit standing on terrain gives you 1 resource of that terrain. Your Human stands on a Plain, so you got +1 🌾 pasture (look at your resources at the top).\n\nMore units on the right terrain = more income. That\'s the whole economy.',
        next: true
    },
    {
        title: 'Expand',
        text: 'Elves cost 2 wood, so you\'ll need forests.\n\n👉 Place a 🌲 Forest on the highlighted tile.',
        targets: ['0,-2'],
        allow: (a, p) => (a === 'placeTerrain' && p.hexId === '0,-2' && p.type === 'FOREST') || 'Place a 🌲 Forest on the highlighted tile.',
        done: (e) => e.grid.get('0,-2').terrain === 'FOREST'
    },
    {
        title: 'Move',
        text: 'Select a unit to see where it can go (green tiles).\n\n👉 Select your Human and move it onto the new forest.',
        targets: ['0,-2'],
        allow: (a, p) => (a === 'move' && p.from === '0,-3' && p.to === '0,-2') || 'Select your Human and move it to the forest.',
        done: (e) => unitAt(e, '0,-2')?.type === 'HUMAN'
    },
    {
        title: 'Recruit',
        enter: (e) => { e.players[ME].resources.wood = Math.max(2, e.players[ME].resources.wood); },
        text: 'Units cost 2 resources: 🛡️ Dwarf 2 stone, 🏹 Elf 2 wood, ⚔️ Human 2 pasture. We gave you 2 wood for this lesson.\n\nNew units go on a free tile of your territory.\n\n👉 Pick the 🏹 Elf in the bottom bar and place it on your base.',
        targets: ['0,-3'],
        allow: (a, p) => (a === 'placeUnit' && p.type === 'ELF' && p.hexId === '0,-3') || 'Pick the 🏹 Elf and place it on your base.',
        done: (e) => unitAt(e, '0,-3')?.type === 'ELF'
    },
    {
        title: 'End your turn',
        text: '👉 Press End Turn.\n\nWatch out: the rival is coming…',
        allow: (a) => a === 'endTurn' || 'Press End Turn.',
        done: (e) => e.round === 3 && e.currentPlayer === ME,
        afterTurn: (t) => {
            const e = t.engine;
            t.rival('skipPlacement');
            put(e, '0,2', 'FOREST', RIVAL);
            put(e, '0,1', 'PLAIN', RIVAL);
            put(e, '0,0', 'PLAIN', RIVAL, 'ELF');
            t.rival('endTurn');
        }
    },
    {
        title: 'An enemy Elf!',
        text: 'The rival pushed an Elf into the middle of the island.\n\nYour Human can charge: move and attack in the same turn. First you need ground to stand on.\n\n👉 Place a 🌾 Plain on the highlighted tile.',
        targets: ['0,-1'],
        allow: (a, p) => (a === 'placeTerrain' && p.hexId === '0,-1') || 'Place a tile on the highlighted spot.',
        done: (e) => !!e.grid.get('0,-1').terrain
    },
    {
        title: 'Charge!',
        text: 'Humans hit for 2. The Elf only has 1 HP.\n\n👉 Move your Human next to the Elf (highlighted tile), then tap the Elf (red) to attack.',
        targets: ['0,-1', '0,0'],
        allow: (a, p) => (a === 'move' && p.from === '0,-2' && p.to === '0,-1') ||
            (a === 'attack' && p.from === '0,-1' && p.to === '0,0') || 'Move the Human to the highlighted tile, then attack the Elf.',
        done: (e) => !unitAt(e, '0,0')
    },
    {
        title: 'End your turn',
        text: 'First blood! Damage stays on units until they die, so a hurt unit stays hurt.\n\n👉 Press End Turn.',
        allow: (a) => a === 'endTurn' || 'Press End Turn.',
        done: (e) => e.round === 4 && e.currentPlayer === ME,
        afterTurn: (t) => {
            const e = t.engine;
            t.rival('skipPlacement');
            put(e, '1,-2', 'MOUNTAIN', RIVAL, 'HUMAN');
            t.rival('endTurn');
        }
    },
    {
        title: 'Capture tiles',
        text: 'A unit that ends its move on an enemy tile takes it over (bases can\'t be taken). Captures can cut the enemy territory in two!\n\n👉 Press Skip tile (no tile this turn), then move your Human onto the enemy tile where the Elf was.',
        targets: ['0,0'],
        allow: (a, p) => (a === 'skipPlacement') || (a === 'move' && p.from === '0,-1' && p.to === '0,0') || 'Move your Human onto the highlighted enemy tile.',
        done: (e) => e.grid.get('0,0').owner === ME
    },
    {
        title: 'Arrows',
        text: 'An enemy Human sneaked next to your base! Elves shoot exactly 2 tiles away for 2 damage (only 1 against a 🛡️ Dwarf\'s armor).\n\n👉 Select your Elf and shoot the enemy Human (red).',
        targets: ['1,-2'],
        allow: (a, p) => (a === 'skipPlacement') || (a === 'attack' && p.from === '0,-3' && p.to === '1,-2') || 'Select your Elf and attack the enemy Human.',
        done: (e) => !unitAt(e, '1,-2')
    },
    {
        title: 'Walls',
        enter: (e) => { e.players[ME].resources.stone = Math.max(2, e.players[ME].resources.stone); },
        text: 'Walls protect your land: enemies can\'t walk through them and they take the hits aimed at that tile.\n🧱 Fortress: 3 HP, costs 2 resources. 🪵 Palisade: 1 HP, costs 1. Any resource pays for buildings.\n\n👉 Build a 🧱 Fortress on the highlighted forest.',
        targets: ['0,-2'],
        allow: (a, p) => (a === 'skipPlacement') || (a === 'placeBuilding' && p.type === 'WALL_STONE' && p.hexId === '0,-2') || 'Build a Fortress on the highlighted tile.',
        done: (e) => e.grid.get('0,-2').building?.type === 'WALL_STONE'
    },
    {
        title: 'Farms',
        enter: (e) => { const r = e.players[ME].resources; if (total(r) < e.rules.farmCost) r.pasture += e.rules.farmCost - total(r); },
        text: `From round 3 you can build 🏠 Farms: they cost 4 resources and give +1 of their terrain every turn. But they don't defend themselves: an enemy unit that steps on your farm steals it.\n\n👉 Build a 🏠 Farm on the highlighted tile.`,
        targets: ['0,-1'],
        allow: (a, p) => (a === 'skipPlacement') || (a === 'placeBuilding' && p.type === 'FARM' && p.hexId === '0,-1') || 'Build a farm on the highlighted tile.',
        done: (e) => e.grid.get('0,-1').building?.type === 'FARM'
    },
    {
        title: 'Reading the board 👀',
        text: 'The game helps you see what is going on:\n• At the start of each turn, every tile that pays you shows a "+1" and your counters flash.\n• The small green number next to each resource is what you will collect next turn.\n• With a unit selected, red targets show the damage you would deal (💀 = it dies).\n• Press 👁 Threats (or the T key) to see in red every tile the enemy can hit next turn.',
        next: true
    },
    {
        title: 'A shared army',
        text: 'Units come from three piles of 7 tokens, shared by BOTH players: 🛡️ Line, 🏹 Ranged and ⚡ Special. Every unit takes a token of its pile (the Dwarf is Line, the Elf Ranged, the Human Special).\n\nSo recruiting also takes units away from your rival! When a unit dies its token goes back. Watch the "Army (shared)" panel.',
        next: true
    },
    {
        title: 'Six factions',
        text: 'Before a game each player picks a faction (main menu). Each has one unit per pile and its own trick:\n🏰 Free Kingdoms: the classic army you are using.\n🪓 Orcs: melee hits push enemies back.\n🌳 Sylvans: reshape the land, heal, hide in forests.\n💀 Undead: the dead rise as your Skeletons.\n⚙️ Gnomes: cheap walls, long range siege, hidden mines.\n🏴‍☠️ Corsairs: hits steal resources, smugglers milk farms.',
        next: true
    },
    {
        title: 'Special actions',
        enter: (e) => {
            const h = put(e, '-1,-2', 'PLAIN', ME, 'DRUID');
            h.unit.hasActed = false;
            h.unit.hasMoved = false;
        },
        text: 'Some units have special actions instead of attacking. A Sylvan 🌿 Druid joined you for practice: it can heal an ally or change the terrain of its tile (or the one next to it).\n\n👉 Select the Druid, press 🌿🌲 "To forest" in the bottom bar and tap the Druid\'s own tile.',
        targets: ['-1,-2'],
        allow: (a, p) => (a === 'ability' && p.from === '-1,-2' && p.kind === 'shape' && p.type === 'FOREST') || 'Select the Druid, press "To forest" and tap its tile.',
        done: (e) => (e.shapes || 0) > 0
    },
    {
        title: 'Who goes first? 🎲',
        text: 'In real games both players roll a die at the start of every round, and the higher roll plays first. If you win the roll right after playing last, you get two turns in a row, so keep your units safe!',
        next: true
    },
    {
        title: 'How to win',
        text: '⚔️ Conquest: wipe out the enemy army. After 30 rounds, most points wins (2 per unit + 1 per tile).\n⚡ Quick match: same, decided on points after round 12.\n👑 King of the Hill: from round 4, hold the center tile for 3 of your turns in a row.\n\nTip: mix your units. Tough units beat shooters, shooters beat fast ones, fast ones beat tough ones.',
        next: true
    },
    {
        title: 'You\'re ready!',
        text: 'That\'s everything. The best way to learn now is a game against the CPU on Easy with the Free Kingdoms, then try the other factions. The full rules are in the manual.',
        next: true,
        last: true
    }
];

export class TutorialGame extends Emitter {
    constructor({ name = 'Player' } = {}) {
        super();
        this.engine = new GameEngine({ [ME]: name, [RIVAL]: 'Rival' },
            { mode: 'conquest', turnOrder: 'fixed', initiativeRound1: false });
        this.stepIndex = 0;
        this.connected = true;
        this.stopped = false;
        this.busy = false;
    }

    get step() { return STEPS[this.stepIndex]; }
    get stepCount() { return STEPS.length; }

    start() {
        this.enterStep();
        this.broadcast([]);
    }

    enterStep() {
        this.step.enter?.(this.engine);
        this.fire('step', { index: this.stepIndex, count: STEPS.length, step: this.step });
    }

    next() {
        if (this.stepIndex >= STEPS.length - 1) return;
        this.stepIndex++;
        this.enterStep();
        this.broadcast([]);
    }

    /** A scripted move for the rival (always legal in the script). */
    rival(action, payload = {}) {
        const res = this.engine.apply(RIVAL, action, payload);
        if (!res.ok) console.warn('tutorial rival:', action, res.error);
        return res;
    }

    emit(event, data) {
        if (event !== 'gameAction' || this.stopped || this.busy) return;
        const { action, payload = {} } = data || {};
        const step = this.step;
        const ok = step.allow ? step.allow(action, payload, this.engine) : 'Read the tip and press Next.';
        if (ok !== true) {
            this.fire('actionRejected', { error: `📖 ${ok}`, state: this.engine.toJSON() });
            return;
        }
        const res = this.engine.apply(ME, action, payload);
        if (!res.ok) {
            this.fire('actionRejected', { error: res.error, state: this.engine.toJSON() });
            return;
        }
        this.broadcast(res.events);
        if (action === 'endTurn' && step.afterTurn) {
            this.busy = true;
            setTimeout(() => {
                if (this.stopped) return;
                step.afterTurn(this);
                this.engine.version++;
                this.busy = false;
                this.broadcast(['🎓 The rival played its turn.']);
                this.checkDone();
            }, 900);
            return;
        }
        this.checkDone();
    }

    checkDone() {
        if (this.step.done?.(this.engine)) setTimeout(() => !this.stopped && this.next(), 500);
    }

    broadcast(events) {
        this.fire('state', { state: this.engine.toJSON(), events });
    }

    targets() {
        return new Set(this.step.targets || []);
    }

    stop() { this.stopped = true; }
}
