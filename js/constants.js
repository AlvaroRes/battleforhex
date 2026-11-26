export const CONSTANTS = {
    HEX_SIZE: 40,
    GRID_RADIUS: 3,
    CANVAS_WIDTH: 800,
    CANVAS_HEIGHT: 600,

    COLORS: {
        BG: '#0f3460',
        GRID_LINE: '#16213e',
        HIGHLIGHT: 'rgba(255, 255, 255, 0.3)',
        HIGHLIGHT_VALID: 'rgba(0, 255, 0, 0.3)',
        HIGHLIGHT_INVALID: 'rgba(255, 0, 0, 0.3)',

        TERRAIN: {
            EMPTY: '#2a2a40',
            MOUNTAIN: '#8c7b75', // Stone
            FOREST: '#2d6a4f',   // Wood
            PLAIN: '#d8f3dc'     // Pasture
        },

        PLAYER: {
            P1: '#e94560', // Red-ish
            P2: '#4cc9f0'  // Blue-ish
        }
    },

    UNITS: {
        // ---- Free Kingdoms ----
        // Dwarf: armored tank (ranged hits do 1 less). Elf: fragile artillery (cannot hit adjacent).
        // Human: fast skirmisher that can move AND attack in the same turn (charge).
        DWARF: { name: 'Dwarf', role: 'LINE', blurb: "Armored tank. Ranged hits do 1 less.", hp: 3, move: 1, dmgAdj: 2, dmgRange: 0, rangedArmor: 1, cost: { stone: 2, wood: 0, pasture: 0 }, symbol: '🛡️' },
        ELF: { name: 'Elf', role: 'RANGED', blurb: "Archer: 2 damage at range 2, but nothing up close.", hp: 1, move: 1, dmgAdj: 0, dmgRange: 2, cost: { stone: 0, wood: 2, pasture: 0 }, symbol: '🏹' },
        HUMAN: { name: 'Human', role: 'SPECIAL', blurb: "Knight: moves 2 and attacks in the same turn.", hp: 2, move: 2, dmgAdj: 2, dmgRange: 0, charge: true, cost: { stone: 0, wood: 0, pasture: 2 }, symbol: '⚔️' },

        // Faction stats balanced with tools/study-factions.js (AI vs AI, every pairing):
        // every faction wins 47-54% overall in Conquest, with the shared army piles.

        // ---- Orcs: push ----
        // Melee hits from push units shove the target one tile away; if it can't move
        // (edge, water, unit or wall behind it) it takes 1 extra damage.
        BRUTE: { name: 'Brute', role: 'LINE', blurb: "Tough brawler (4 HP). Its hits push enemies back.", hp: 4, move: 1, dmgAdj: 2, dmgRange: 0, push: true, cost: { stone: 2, wood: 0, pasture: 0 }, symbol: '👹' },
        AXE_THROWER: { name: 'Axe Thrower', role: 'RANGED', blurb: "Throws axes: 1 damage at range 1 or 2.", hp: 2, move: 1, dmgAdj: 1, dmgRange: 1, cost: { stone: 0, wood: 2, pasture: 0 }, symbol: '🪓' },
        WOLF_RIDER: { name: 'Wolf Rider', role: 'SPECIAL', blurb: "Fastest unit (moves 3). Charges and pushes.", hp: 2, move: 3, dmgAdj: 1, dmgRange: 0, charge: true, push: true, cost: { stone: 0, wood: 0, pasture: 2 }, symbol: '🐺' },

        // ---- Sylvans: terrain ----
        DRUID: { name: 'Druid', role: 'SPECIAL', blurb: "Heals allies and reshapes the land. No attack.", hp: 1, move: 1, dmgAdj: 0, dmgRange: 0, abilities: ['heal', 'shape'], cost: { stone: 0, wood: 0, pasture: 2 }, symbol: '🌿' },
        ENT: { name: 'Ent', role: 'LINE', blurb: "Living tree (3 HP). Regrows every turn in a forest.", hp: 3, move: 1, dmgAdj: 2, dmgRange: 0, forestRegen: true, cost: { stone: 0, wood: 2, pasture: 0 }, symbol: '🌳' },
        FAIRY: { name: 'Fairy', role: 'RANGED', blurb: "Archer that can't be shot while in a forest.", hp: 1, move: 1, dmgAdj: 0, dmgRange: 2, forestCover: true, cost: { stone: 0, wood: 1, pasture: 1 }, symbol: '🧚' },

        // ---- Undead: raise the dead ----
        NECROMANCER: { name: 'Necromancer', role: 'RANGED', blurb: "Shoots at range 2. Deaths next to it rise as Skeletons.", hp: 3, move: 1, dmgAdj: 0, dmgRange: 2, raise: 1, cost: { stone: 0, wood: 2, pasture: 0 }, symbol: '🧙' },
        SKELETON: { name: 'Skeleton', role: 'LINE', blurb: "Cheap (1 stone) fighter, but produces no resources.", hp: 2, move: 1, dmgAdj: 2, dmgRange: 0, noIncome: true, cost: { stone: 1, wood: 0, pasture: 0 }, symbol: '🦴' },
        SPECTER: { name: 'Specter', role: 'SPECIAL', blurb: "Walks through units and walls. Heals by hitting.", hp: 2, move: 2, dmgAdj: 2, dmgRange: 0, phase: true, drain: true, cost: { stone: 0, wood: 0, pasture: 2 }, symbol: '👻' },

        // ---- Gnomes: building and traps ----
        ENGINEER: { name: 'Engineer', role: 'SPECIAL', blurb: "Makes your walls cheaper and repairs them. No attack.", hp: 2, move: 1, dmgAdj: 0, dmgRange: 0, builder: true, abilities: ['repair'], cost: { stone: 0, wood: 0, pasture: 2 }, symbol: '🔧' },
        CATAPULT: { name: 'Catapult', role: 'RANGED', blurb: "Shoots at range 2 and 3. Double damage to walls.", hp: 2, move: 1, dmgAdj: 0, dmgRange: 2, dmgFar: 2, siege: true, cost: { stone: 0, wood: 2, pasture: 0 }, symbol: '🎯' },
        MINER: { name: 'Miner', role: 'LINE', blurb: "Hits for 3, tunnels between mountains, hides mines.", hp: 2, move: 1, dmgAdj: 3, dmgRange: 0, tunnel: true, abilities: ['mine'], cost: { stone: 2, wood: 0, pasture: 0 }, symbol: '⛏️' },

        // ---- Corsairs: plunder ----
        CORSAIR: { name: 'Corsair', role: 'LINE', blurb: "Charges and steals a resource with every hit.", hp: 2, move: 2, dmgAdj: 2, dmgRange: 0, charge: true, steal: true, cost: { stone: 0, wood: 1, pasture: 2 }, symbol: '🗡️' },
        GUNNER: { name: 'Gunner', role: 'RANGED', blurb: "Shoots at range 2, or 3 from the edge of the island.", hp: 1, move: 1, dmgAdj: 0, dmgRange: 2, coastal: true, cost: { stone: 0, wood: 2, pasture: 0 }, symbol: '💥' },
        SMUGGLER: { name: 'Smuggler', role: 'SPECIAL', blurb: "Sneaky: takes the harvest of enemy farms. No attack.", hp: 2, move: 2, dmgAdj: 0, dmgRange: 0, sneak: true, smuggle: true, cost: { stone: 1, wood: 0, pasture: 1 }, symbol: '💰' }
    },

    // Unit roles = the three shared token piles
    ROLES: {
        LINE: { name: 'Line', icon: '🛡️', description: 'Front line fighters' },
        RANGED: { name: 'Ranged', icon: '🏹', description: 'Shooters' },
        SPECIAL: { name: 'Special', icon: '⚡', description: 'Fast or special units' }
    },

    // Each player picks a faction: it decides which three units they can recruit.
    FACTIONS: {
        KINGDOMS: { name: 'Free Kingdoms', icon: '🏰', units: ['DWARF', 'ELF', 'HUMAN'],
            mechanic: 'The classic army: a tank, an archer and a charging knight.' },
        ORCS: { name: 'Orcs', icon: '🪓', units: ['BRUTE', 'AXE_THROWER', 'WOLF_RIDER'],
            mechanic: 'Push: melee hits shove enemies back. Blocked? +1 damage.' },
        SYLVANS: { name: 'Sylvans', icon: '🌳', units: ['DRUID', 'ENT', 'FAIRY'],
            mechanic: 'Terrain: the Druid reshapes tiles and heals; the forest protects them.' },
        UNDEAD: { name: 'Undead', icon: '💀', units: ['NECROMANCER', 'SKELETON', 'SPECTER'],
            mechanic: 'Death is not the end: units dying near a Necromancer rise as Skeletons.' },
        GNOMES: { name: 'Gnomes', icon: '⚙️', units: ['ENGINEER', 'CATAPULT', 'MINER'],
            mechanic: 'Building and traps: cheap walls, long range siege and hidden mines.' },
        CORSAIRS: { name: 'Corsairs', icon: '🏴‍☠️', units: ['CORSAIR', 'GUNNER', 'SMUGGLER'],
            mechanic: 'Plunder: hits steal resources and the Smuggler milks enemy farms.' }
    },

    // Hidden mines placed by Gnome Miners (max on the board per player)
    MINES_PER_PLAYER: 3,
    MINE_DAMAGE: 2,

    BUILDINGS: {
        WALL_STONE: { name: 'Fortress', hp: 3, cost: 2, symbol: '🧱' }, // Cost is generic
        WALL_WOOD: { name: 'Palisade', hp: 1, cost: 1, symbol: '🪵' },
        // Farm: +1 resource of its terrain per turn. Does not block or absorb hits;
        // an enemy unit that steps on it captures it.
        FARM: { name: 'Farm', hp: 0, cost: 4, farm: true, symbol: '🏠' }
    },

    POOLS: {
        TERRAIN: { MOUNTAIN: 12, FOREST: 12, PLAIN: 12 },
        // Shared army: every unit takes a token of its role, whatever the faction.
        // Both players draw from the same 3 piles, so recruiting denies the rival.
        UNITS: { LINE: 7, RANGED: 7, SPECIAL: 7 },
        BUILDINGS: { WALL_STONE: 5, WALL_WOOD: 5, FARM: 6 }
    }
};
