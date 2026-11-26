// Low-poly models for the faction units (the Free Kingdoms models live in renderer.js).
// Each builder returns a THREE.Group about 2 units tall, facing +z, standing at y = 0.
import * as THREE from 'three';

const PLAYER_COLOR = { 1: 0xe94560, 2: 0x3fb7e8 };
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0, flatShading: true, ...extra });
const metal = (color = 0xa7b0b8) => mat(color, { metalness: 0.55, roughness: 0.4 });

function mesh(geo, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    return m;
}

/** Plain body + head; returns the group so each model adds its own details. */
function figure({ body = 0x666666, skin = 0xf0c39c, bodyH = 1.0, bodyR = [0.32, 0.5], headR = 0.28, headY = null }) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(bodyR[0], bodyR[1], bodyH, 8), mat(body), 0, bodyH / 2 + 0.05));
    g.add(mesh(new THREE.SphereGeometry(headR, 8, 6), mat(skin), 0, headY ?? bodyH + headR + 0.05));
    return g;
}

// ---------------- Orcs ----------------

function brute(owner) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: 0x5a4632, skin: 0x6fa04a, bodyH: 1.0, bodyR: [0.48, 0.62], headR: 0.32 });
    g.add(mesh(new THREE.CylinderGeometry(0.63, 0.63, 0.16, 8), mat(team), 0, 0.55));
    // tusks + jaw
    const tusk = new THREE.ConeGeometry(0.05, 0.18, 4);
    g.add(mesh(tusk, mat(0xf3ead8), -0.12, 1.3, 0.27, -0.4), mesh(tusk, mat(0xf3ead8), 0.12, 1.3, 0.27, -0.4));
    // spiked shoulder pads
    for (const s of [-1, 1]) {
        g.add(mesh(new THREE.SphereGeometry(0.24, 6, 4), metal(0x7d7468), s * 0.55, 1.0, 0));
        g.add(mesh(new THREE.ConeGeometry(0.07, 0.25, 4), metal(0xcfc6b8), s * 0.62, 1.22, 0));
    }
    // big club
    g.add(mesh(new THREE.CylinderGeometry(0.07, 0.16, 1.2, 6), mat(0x6b4423), 0.72, 0.95, 0.15, 0.3, 0, -0.2));
    g.add(mesh(new THREE.SphereGeometry(0.22, 6, 4), mat(0x5b3a1e), 0.84, 1.5, 0.32));
    return g;
}

function axeThrower(owner) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: 0x6b5233, skin: 0x7fb257, bodyH: 0.95, bodyR: [0.3, 0.45], headR: 0.27 });
    g.add(mesh(new THREE.BoxGeometry(0.62, 0.35, 0.06), mat(team), 0, 0.8, -0.3, 0.2));
    // mohawk
    g.add(mesh(new THREE.BoxGeometry(0.06, 0.18, 0.4), mat(team), 0, 1.5, 0));
    // axes on the back + one in hand
    const axe = () => {
        const a = new THREE.Group();
        a.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 5), mat(0x6b4423)));
        a.add(mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.05, 6, 1, false, 0, Math.PI), metal(), 0.0, 0.24, 0, Math.PI / 2, 0, 0));
        return a;
    };
    const hand = axe(); hand.position.set(0.48, 1.05, 0.2); hand.rotation.z = -0.5; g.add(hand);
    for (const s of [-1, 1]) { const b = axe(); b.position.set(s * 0.18, 1.05, -0.35); b.rotation.z = s * 0.5; g.add(b); }
    return g;
}

function wolfRider(owner) {
    const team = PLAYER_COLOR[owner];
    const g = new THREE.Group();
    const fur = mat(0x6d6a66);
    // wolf
    g.add(mesh(new THREE.BoxGeometry(0.55, 0.45, 1.25), fur, 0, 0.6, 0));
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.38, 0.45), fur, 0, 0.82, 0.75));
    g.add(mesh(new THREE.BoxGeometry(0.22, 0.18, 0.3), mat(0x55524e), 0, 0.72, 1.05));
    for (const s of [-1, 1]) g.add(mesh(new THREE.ConeGeometry(0.08, 0.2, 4), fur, s * 0.13, 1.08, 0.72));
    for (const [x, z] of [[-0.2, 0.45], [0.2, 0.45], [-0.2, -0.45], [0.2, -0.45]]) {
        g.add(mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.45, 5), fur, x, 0.22, z));
    }
    g.add(mesh(new THREE.ConeGeometry(0.1, 0.55, 5), fur, 0, 0.75, -0.8, -1.1));
    // rider
    g.add(mesh(new THREE.BoxGeometry(0.6, 0.12, 0.5), mat(team), 0, 0.88, -0.05));
    g.add(mesh(new THREE.CylinderGeometry(0.2, 0.28, 0.6, 7), mat(0x5a4632), 0, 1.2, -0.05));
    g.add(mesh(new THREE.SphereGeometry(0.22, 8, 6), mat(0x7fb257), 0, 1.68, -0.05));
    g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.3, 4), mat(0x6b4423), 0.32, 1.4, 0.2, 0.9));
    g.add(mesh(new THREE.ConeGeometry(0.07, 0.25, 4), metal(), 0.32, 1.82, 0.78, 0.9 + Math.PI / 2));
    return g;
}

// ---------------- Sylvans ----------------

function druid(owner) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: 0x6d7f3a, skin: 0xe8c9a0, bodyH: 1.2, bodyR: [0.2, 0.48], headR: 0.26 });
    g.add(mesh(new THREE.ConeGeometry(0.3, 0.45, 7), mat(0x4e6b2a), 0, 1.75, 0));          // hood
    g.add(mesh(new THREE.ConeGeometry(0.2, 0.45, 6), mat(0xeeeeee), 0, 1.2, 0.18, Math.PI)); // beard
    g.add(mesh(new THREE.CylinderGeometry(0.31, 0.33, 0.12, 7), mat(team), 0, 0.85, 0));
    // staff with a glowing leaf
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.8, 5), mat(0x6b4423), 0.45, 0.95, 0.1));
    g.add(mesh(new THREE.OctahedronGeometry(0.16), mat(0x7dff6a, { emissive: 0x3fbf2f, emissiveIntensity: 0.8 }), 0.45, 1.95, 0.1));
    return g;
}

function ent(owner) {
    const team = PLAYER_COLOR[owner];
    const g = new THREE.Group();
    const bark = mat(0x6b4a2b);
    g.add(mesh(new THREE.CylinderGeometry(0.38, 0.55, 1.4, 7), bark, 0, 0.75, 0));
    for (const s of [-1, 1]) {
        g.add(mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.9, 5), bark, s * 0.55, 1.1, 0.05, 0, 0, s * 0.7));
        g.add(mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.45, 5), bark, s * 0.22, 0.12, 0));
    }
    g.add(mesh(new THREE.IcosahedronGeometry(0.62, 0), mat(0x3f7a33), 0, 1.75, 0));
    g.add(mesh(new THREE.IcosahedronGeometry(0.42, 0), mat(0x4e9a3e), 0.3, 2.0, -0.15));
    // glowing eyes + team sash of leaves
    for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.06, 5, 4), mat(0xfff59d, { emissive: 0xffe066, emissiveIntensity: 1 }), s * 0.13, 1.2, 0.36));
    g.add(mesh(new THREE.TorusGeometry(0.47, 0.06, 4, 8), mat(team), 0, 0.85, 0, Math.PI / 2));
    g.scale.setScalar(1.05);
    return g;
}

function fairy(owner) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: team, skin: 0xffe0c8, bodyH: 0.7, bodyR: [0.12, 0.3], headR: 0.22 });
    g.children.forEach(c => { c.position.y += 0.5; });
    g.add(mesh(new THREE.ConeGeometry(0.24, 0.35, 6), mat(0xffd1f0), 0, 1.4, -0.05));   // hair
    const wing = new THREE.CircleGeometry(0.45, 6);
    const wm = mat(0xd8f6ff, { transparent: true, opacity: 0.6, side: THREE.DoubleSide, emissive: 0x9fe7ff, emissiveIntensity: 0.4 });
    for (const s of [-1, 1]) g.add(mesh(wing, wm, s * 0.35, 1.05, -0.15, 0, s * 0.6, s * 0.3));
    // sparkle wand
    g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 4), mat(0xffffff), 0.3, 0.95, 0.15, 0.4));
    g.add(mesh(new THREE.OctahedronGeometry(0.09), mat(0xfff59d, { emissive: 0xffe066, emissiveIntensity: 1 }), 0.3, 1.2, 0.27));
    g.userData.floating = true;
    return g;
}

// ---------------- Undead ----------------

function necromancer(owner) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: 0x2b2238, skin: 0xd7d3c8, bodyH: 1.3, bodyR: [0.22, 0.5], headR: 0.25 });
    g.add(mesh(new THREE.ConeGeometry(0.33, 0.6, 7), mat(0x1d1726), 0, 1.75, -0.03));
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.12, 7), mat(team), 0, 0.9, 0));
    for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.05, 5, 4), mat(0x7dff6a, { emissive: 0x3fff3f, emissiveIntensity: 1 }), s * 0.09, 1.6, 0.22));
    // staff with a skull
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.9, 5), mat(0x3b2f2a), 0.48, 0.95, 0.1));
    g.add(mesh(new THREE.SphereGeometry(0.15, 6, 5), mat(0xece6d6), 0.48, 1.98, 0.1));
    return g;
}

function skeleton(owner) {
    const team = PLAYER_COLOR[owner];
    const bone = mat(0xece6d6);
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 4), bone, 0, 0.9, 0));         // spine
    for (let i = 0; i < 3; i++) g.add(mesh(new THREE.TorusGeometry(0.2 - i * 0.03, 0.03, 3, 8), bone, 0, 1.15 - i * 0.14, 0, Math.PI / 2));
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.08, 0.1), bone, 0, 0.55, 0));                  // hips
    for (const s of [-1, 1]) {
        g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 4), bone, s * 0.14, 0.27, 0));
        g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 4), bone, s * 0.3, 0.95, 0.05, 0, 0, s * 0.3));
    }
    g.add(mesh(new THREE.SphereGeometry(0.22, 7, 5), bone, 0, 1.48, 0));
    for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.05, 4, 3), mat(0x111111), s * 0.08, 1.5, 0.19));
    g.add(mesh(new THREE.BoxGeometry(0.06, 0.8, 0.04), metal(0x8c8478), 0.42, 0.95, 0.2, 0.3));
    g.add(mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.05, 6), mat(team), -0.36, 0.95, 0.12, Math.PI / 2, 0, 0.2));
    return g;
}

function specter(owner) {
    const team = PLAYER_COLOR[owner];
    const g = new THREE.Group();
    const ghost = mat(0xcfe8ff, { transparent: true, opacity: 0.7, emissive: 0x8fb8ff, emissiveIntensity: 0.5 });
    g.add(mesh(new THREE.ConeGeometry(0.5, 1.4, 8, 1, true), ghost, 0, 0.95, 0, Math.PI));
    g.add(mesh(new THREE.SphereGeometry(0.33, 8, 6), ghost, 0, 1.7, 0));
    for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.06, 5, 4), mat(0x101030), s * 0.11, 1.75, 0.28));
    g.add(mesh(new THREE.TorusGeometry(0.36, 0.05, 4, 10), mat(team, { emissive: team, emissiveIntensity: 0.4 }), 0, 1.3, 0, Math.PI / 2));
    g.userData.floating = true;
    return g;
}

// ---------------- Gnomes ----------------

function gnome(owner, hatColor) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: team, skin: 0xf2c09b, bodyH: 0.7, bodyR: [0.3, 0.4], headR: 0.26 });
    g.add(mesh(new THREE.ConeGeometry(0.27, 0.7, 7), mat(hatColor), 0, 1.35, 0));
    g.add(mesh(new THREE.ConeGeometry(0.22, 0.45, 6), mat(0xeeeeee), 0, 0.8, 0.18, Math.PI));
    g.add(mesh(new THREE.SphereGeometry(0.08, 5, 4), mat(0xe99a8a), 0, 1.0, 0.25));
    return g;
}

function engineer(owner) {
    const g = gnome(owner, 0x3b6ea5);
    g.add(mesh(new THREE.TorusGeometry(0.12, 0.04, 4, 8), metal(0xd4a017), 0, 1.12, 0.22));     // goggles
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.65, 5), metal(), 0.42, 0.65, 0.15, 0, 0, -0.3));
    g.add(mesh(new THREE.BoxGeometry(0.28, 0.12, 0.12), metal(0x7d7468), 0.52, 0.95, 0.15));     // hammer head
    g.add(mesh(new THREE.BoxGeometry(0.35, 0.35, 0.25), mat(0x8b5a2b), -0.2, 0.55, -0.35));       // toolbox
    return g;
}

function catapult(owner) {
    const team = PLAYER_COLOR[owner];
    const g = new THREE.Group();
    const wood = mat(0x8b5a2b);
    g.add(mesh(new THREE.BoxGeometry(0.9, 0.15, 1.2), wood, 0, 0.35, 0));
    for (const [x, z] of [[-0.5, 0.45], [0.5, 0.45], [-0.5, -0.45], [0.5, -0.45]]) {
        g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.08, 8), mat(0x5b3d1e), x, 0.22, z, 0, 0, Math.PI / 2));
    }
    for (const s of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.08, 0.7, 0.1), wood, s * 0.3, 0.75, 0));
    g.add(mesh(new THREE.BoxGeometry(0.1, 0.1, 1.3), wood, 0, 0.95, -0.1, -0.6));                 // arm
    g.add(mesh(new THREE.SphereGeometry(0.2, 6, 5), mat(0x8a8178), 0, 1.35, -0.62));               // boulder
    g.add(mesh(new THREE.BoxGeometry(0.5, 0.3, 0.06), mat(team), 0, 0.6, 0.62));                  // banner
    g.add(mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), mat(0x6f6a63), 0, 0.62, -0.35));             // counterweight
    return g;
}

function miner(owner) {
    const g = gnome(owner, 0xd4a017);
    g.add(mesh(new THREE.SphereGeometry(0.07, 5, 4), mat(0xfff59d, { emissive: 0xffe066, emissiveIntensity: 1 }), 0, 1.22, 0.24)); // lamp
    const pick = new THREE.Group();
    pick.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8, 5), mat(0x6b4423)));
    pick.add(mesh(new THREE.BoxGeometry(0.55, 0.07, 0.07), metal(), 0, 0.38, 0, 0, 0, 0.15));
    pick.position.set(0.45, 0.85, 0.15);
    pick.rotation.z = -0.4;
    g.add(pick);
    return g;
}

// ---------------- Corsairs ----------------

function pirate(owner, coat) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: coat, skin: 0xd9a77c, bodyH: 1.05, bodyR: [0.28, 0.42], headR: 0.26 });
    g.add(mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.06, 10), mat(0x1d1d1d), 0, 1.5, 0));      // hat brim
    g.add(mesh(new THREE.CylinderGeometry(0.22, 0.27, 0.25, 8), mat(0x1d1d1d), 0, 1.63, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.1, 8), mat(team), 0, 1.0, 0));            // sash
    return g;
}

function corsair(owner) {
    const g = pirate(owner, 0x7a1f2b);
    g.add(mesh(new THREE.TorusGeometry(0.28, 0.035, 4, 8, Math.PI * 0.9), metal(), 0.45, 1.05, 0.25, 0, 0, -1.2)); // cutlass
    g.add(mesh(new THREE.BoxGeometry(0.12, 0.08, 0.02), mat(0x111111), -0.09, 1.38, 0.24));       // eye patch
    return g;
}

function gunner(owner) {
    const g = pirate(owner, 0x24435c);
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.1, 6), metal(0x4a4a4a), 0.4, 1.05, 0.2, 1.2));   // musket barrel
    g.add(mesh(new THREE.BoxGeometry(0.1, 0.12, 0.4), mat(0x6b4423), 0.4, 0.82, -0.18, 1.2));
    g.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.2, 6), mat(0x6b4423), -0.3, 0.7, -0.25));        // powder keg
    return g;
}

function smuggler(owner) {
    const team = PLAYER_COLOR[owner];
    const g = figure({ body: 0x3a3a3a, skin: 0xd9a77c, bodyH: 1.0, bodyR: [0.26, 0.42], headR: 0.25 });
    g.add(mesh(new THREE.ConeGeometry(0.32, 0.45, 7), mat(0x2a2a2a), 0, 1.55, -0.02));            // hood
    g.add(mesh(new THREE.SphereGeometry(0.3, 7, 5), mat(0xb08d57), -0.32, 0.95, -0.3));           // loot sack
    g.add(mesh(new THREE.TorusGeometry(0.08, 0.03, 4, 8), mat(team), -0.32, 1.24, -0.3, Math.PI / 2));
    for (let i = 0; i < 3; i++) g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.03, 8), mat(0xffd166, { metalness: 0.6 }), 0.32, 0.6 + i * 0.035, 0.2));
    return g;
}

export const UNIT_MODELS = {
    BRUTE: brute, AXE_THROWER: axeThrower, WOLF_RIDER: wolfRider,
    DRUID: druid, ENT: ent, FAIRY: fairy,
    NECROMANCER: necromancer, SKELETON: skeleton, SPECTER: specter,
    ENGINEER: engineer, CATAPULT: catapult, MINER: miner,
    CORSAIR: corsair, GUNNER: gunner, SMUGGLER: smuggler
};

/** Small spiked mine, only drawn for its owner. */
export function createMineMesh(owner) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.SphereGeometry(0.28, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(0x2d2d2d, { metalness: 0.4 })));
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g.add(mesh(new THREE.ConeGeometry(0.05, 0.18, 4), metal(0x6f6a63), Math.cos(a) * 0.24, 0.12, Math.sin(a) * 0.24, 0, 0, 0));
    }
    const light = mesh(new THREE.SphereGeometry(0.07, 6, 4), mat(PLAYER_COLOR[owner], { emissive: PLAYER_COLOR[owner], emissiveIntensity: 1 }), 0, 0.27, 0);
    light.name = 'light';
    g.add(light);
    return g;
}
