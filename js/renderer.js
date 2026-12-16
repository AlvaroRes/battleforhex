import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HexUtils } from './hexUtils.js';
import { UNIT_MODELS, createMineMesh } from './unitModels.js';
import { drawRichText } from './icons.js';
import { play } from './sfx.js';

// ---------------------------------------------------------------------------
// Look & feel constants
// ---------------------------------------------------------------------------
const HEX_SIZE = 2;          // layout spacing (matches hexTo3D)
const TILE_RADIUS = 1.86;    // visual tile radius (small gap between tiles)
const TILE_BASE_Y = -0.6;    // tiles sit on the island top

const TOP_HEIGHT = { EMPTY: 0.18, PLAIN: 0.42, FOREST: 0.48, MOUNTAIN: 0.85 };
const TOP_COLOR = { EMPTY: 0xd6c79a, PLAIN: 0xa5d16b, FOREST: 0x4e8a3e, MOUNTAIN: 0x9a968f };
const SIDE_COLOR = { EMPTY: 0x9c8659, PLAIN: 0x7a6440, FOREST: 0x6b5232, MOUNTAIN: 0x6f6a63 };

const PLAYER_COLOR = { 1: 0xe94560, 2: 0x3fb7e8 };
const HINT_COLOR = { ability: 0xb48cff, threat: 0xc4122f, tutorial: 0xffd166, move: 0x7dff6a, capture: 0xff8c1a, attack: 0xff4040, place: 0xffffff, deploy: 0xffd166, build: 0xffa64d };

// Phones/tablets get lighter settings (fewer pixels, smaller shadow map, simpler sea).
const LOW_POWER = typeof window !== 'undefined' &&
    (window.matchMedia('(pointer: coarse)').matches || Math.min(window.screen.width, window.screen.height) < 600);

const lerp = (a, b, t) => a + (b - a) * t;
const easeOutBack = (t) => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// Deterministic pseudo-random per hex so decorations never "jump" between frames/clients.
function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => {
        h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
        return ((h >>> 0) % 100000) / 100000;
    };
}

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0, flatShading: true, ...extra });

export class Renderer {
    constructor(canvas, gameState) {
        this.gameState = gameState;
        this.clock = new THREE.Clock();
        this.time = 0;

        // ---------- Renderer ----------
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, LOW_POWER ? 1.5 : 2));
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;

        // ---------- Scene ----------
        this.scene = new THREE.Scene();
        this.scene.background = this.createSkyTexture();
        this.scene.fog = new THREE.Fog(0xcfe8f5, 70, 160);

        this.camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 500);
        this.controls = new OrbitControls(this.camera, canvas);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.enablePan = false;
        this.controls.minDistance = 20;
        this.controls.maxDistance = 62;
        this.controls.minPolarAngle = 0.35;
        this.controls.maxPolarAngle = 1.15;
        this.controls.target.set(0, 0, 0);
        this.cameraSide = null;
        this.placeCamera(1);

        this.setupLights();

        // ---------- Groups ----------
        this.hexGroup = new THREE.Group();      // clickable tiles
        this.decorGroup = new THREE.Group();
        this.overlayGroup = new THREE.Group();  // rings, hints
        this.unitGroup = new THREE.Group();
        this.buildingGroup = new THREE.Group();
        this.fxGroup = new THREE.Group();
        this.scene.add(this.hexGroup, this.decorGroup, this.overlayGroup, this.unitGroup, this.buildingGroup, this.fxGroup);

        // ---------- State ----------
        this.tiles = new Map();      // hexId -> { mesh, topMat, terrain, height, targetHeight, decor, ownerRing, hint, lift }
        this.units = new Map();      // unitKey -> entry
        this.buildings = new Map();  // hexId -> entry
        this.effects = [];           // running animations / particles
        this.seenVersion = -1;
        this.pendingImpact = null;   // { hexId, delay } for the current attack

        this.createWorld();
        this.initGrid();

        window.addEventListener('resize', () => this.onWindowResize(), false);
    }

    // =======================================================================
    // World
    // =======================================================================

    createSkyTexture() {
        const c = document.createElement('canvas');
        c.width = 2; c.height = 256;
        const g = c.getContext('2d');
        const grad = g.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0, '#5aa9e6');
        grad.addColorStop(0.55, '#a9d8f2');
        grad.addColorStop(1, '#e8f4f8');
        g.fillStyle = grad;
        g.fillRect(0, 0, 2, 256);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
    }

    setupLights() {
        const hemi = new THREE.HemisphereLight(0xe3f4ff, 0x6b5a3a, 1.1);
        this.scene.add(hemi);

        const sun = new THREE.DirectionalLight(0xfff0d4, 2.2);
        sun.position.set(18, 32, 10);
        sun.castShadow = true;
        sun.shadow.mapSize.set(LOW_POWER ? 1024 : 2048, LOW_POWER ? 1024 : 2048);
        const s = sun.shadow.camera;
        s.left = -22; s.right = 22; s.top = 22; s.bottom = -22; s.near = 1; s.far = 90;
        sun.shadow.bias = -0.0004;
        sun.shadow.normalBias = 0.03;
        sun.shadow.radius = 4;
        this.scene.add(sun);
        this.sun = sun;
    }

    createWorld() {
        // Island under the board
        const islandTop = new THREE.Mesh(
            new THREE.CylinderGeometry(14.2, 13.4, 1.2, 6),
            [mat(0x8a6f45), mat(0x6f9a4a), mat(0x8a6f45)]
        );
        islandTop.rotation.y = 0;
        islandTop.position.y = TILE_BASE_Y - 0.6;
        islandTop.receiveShadow = true;

        const cliff = new THREE.Mesh(new THREE.CylinderGeometry(13.4, 11.5, 3.2, 6), mat(0x7a5f3b));
        cliff.rotation.y = 0;
        cliff.position.y = TILE_BASE_Y - 2.8;

        const beach = new THREE.Mesh(new THREE.CylinderGeometry(16.5, 17.5, 0.6, 6), mat(0xe2cf96));
        beach.rotation.y = 0;
        beach.position.y = -3.6;
        beach.receiveShadow = true;
        this.scene.add(islandTop, cliff, beach);

        // A few rocks on the beach
        const rnd = seeded('beach');
        for (let i = 0; i < 9; i++) {
            const a = rnd() * Math.PI * 2;
            const r = 14.8 + rnd() * 1.5;
            const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.4 + rnd() * 0.5, 0), mat(0x8c8a84));
            rock.position.set(Math.cos(a) * r, -3.2, Math.sin(a) * r);
            rock.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
            rock.castShadow = true;
            this.scene.add(rock);
        }

        // Animated low-poly sea
        const seaSeg = LOW_POWER ? 36 : 70;
        const seaGeo = new THREE.PlaneGeometry(260, 260, seaSeg, seaSeg);
        seaGeo.rotateX(-Math.PI / 2);
        this.sea = new THREE.Mesh(seaGeo, new THREE.MeshStandardMaterial({
            color: 0x2f8fc7, roughness: 0.35, metalness: 0.1, flatShading: true, transparent: true, opacity: 0.92
        }));
        this.sea.position.y = -3.75;
        this.sea.receiveShadow = true;
        this.seaBase = Float32Array.from(seaGeo.attributes.position.array);
        this.scene.add(this.sea);

        // Drifting clouds around the island
        this.clouds = [];
        const crnd = seeded('clouds');
        const cloudCount = LOW_POWER ? 4 : 7;
        for (let i = 0; i < cloudCount; i++) {
            const cloud = new THREE.Group();
            const n = 3 + Math.floor(crnd() * 3);
            for (let j = 0; j < n; j++) {
                const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4 + crnd() * 1.2, 0),
                    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true, transparent: true, opacity: 0.92 }));
                puff.position.set(j * 1.6 - n * 0.8, crnd() * 0.6, crnd() * 1.2);
                puff.scale.y = 0.65;
                cloud.add(puff);
            }
            const a = (i / cloudCount) * Math.PI * 2 + crnd();
            const r = 34 + crnd() * 16;
            cloud.userData = { angle: a, radius: r, speed: 0.01 + crnd() * 0.012, y: 12 + crnd() * 6 };
            this.clouds.push(cloud);
            this.scene.add(cloud);
        }
    }

    // =======================================================================
    // Board
    // =======================================================================

    hexTo3D(q, r) {
        const x = HEX_SIZE * (3 / 2 * q);
        const z = HEX_SIZE * (Math.sqrt(3) / 2 * q + Math.sqrt(3) * r);
        return { x, y: z };
    }

    initGrid() {
        // Height-1 tile with its base at y=0, scaled per terrain.
        const tileGeo = new THREE.CylinderGeometry(TILE_RADIUS, TILE_RADIUS + 0.06, 1, 6);
        tileGeo.translate(0, 0.5, 0);
        const ringGeo = new THREE.RingGeometry(1.5, 1.78, 6);
        ringGeo.rotateX(-Math.PI / 2);
        ringGeo.rotateY(Math.PI / 6); // align ring corners with the tile corners
        const hintGeo = new THREE.CircleGeometry(1.42, 6);
        hintGeo.rotateX(-Math.PI / 2);
        hintGeo.rotateY(Math.PI / 6);
        const hintEdgeGeo = new THREE.RingGeometry(1.3, 1.48, 6);
        hintEdgeGeo.rotateX(-Math.PI / 2);
        hintEdgeGeo.rotateY(Math.PI / 6);

        this.gameState.grid.forEach((hex, id) => {
            const { x, y } = this.hexTo3D(hex.q, hex.r);
            const topMat = mat(TOP_COLOR.EMPTY);
            const sideMat = mat(SIDE_COLOR.EMPTY);
            const mesh = new THREE.Mesh(tileGeo, [sideMat, topMat, sideMat]);
            mesh.position.set(x, TILE_BASE_Y, y);
            mesh.scale.y = TOP_HEIGHT.EMPTY - TILE_BASE_Y;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData = { hex, hexId: id };
            this.hexGroup.add(mesh);

            const ownerRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
            ownerRing.visible = false;
            this.overlayGroup.add(ownerRing);

            // Hint = translucent filled hexagon + bright border
            const hint = new THREE.Mesh(hintGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false }));
            const edge = new THREE.Mesh(hintEdgeGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false }));
            edge.position.y = 0.005;
            hint.add(edge);
            hint.userData.edge = edge;
            hint.visible = false;
            hint.renderOrder = 5;
            this.overlayGroup.add(hint);

            this.tiles.set(id, {
                hex, mesh, topMat, sideMat, x, z: y,
                terrain: null, height: TOP_HEIGHT.EMPTY, targetHeight: TOP_HEIGHT.EMPTY,
                decor: null, ownerRing, hint, lift: 0
            });
        });

        // Bases: banner + glowing ring in the player's color
        for (const p of [1, 2]) {
            const s = this.gameState.startPositions[p];
            this.createBase(`${s.q},${s.r}`, p);
        }

        // Selection marker
        const selGeo = new THREE.TorusGeometry(1.45, 0.09, 6, 6);
        selGeo.rotateX(Math.PI / 2);
        selGeo.rotateY(Math.PI / 6);
        this.selectionRing = new THREE.Mesh(selGeo, new THREE.MeshBasicMaterial({ color: 0xffe066 }));
        this.selectionRing.visible = false;
        this.overlayGroup.add(this.selectionRing);

        // Hover marker
        const hovGeo = new THREE.RingGeometry(1.62, 1.85, 6);
        hovGeo.rotateX(-Math.PI / 2);
        hovGeo.rotateY(Math.PI / 6);
        this.hoverRing = new THREE.Mesh(hovGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
        this.hoverRing.visible = false;
        this.overlayGroup.add(this.hoverRing);
    }

    createBase(hexId, player) {
        const tile = this.tiles.get(hexId);
        const color = PLAYER_COLOR[player];
        const base = new THREE.Group();

        const ringGeo = new THREE.TorusGeometry(1.6, 0.12, 6, 6);
        ringGeo.rotateX(Math.PI / 2);
        ringGeo.rotateY(Math.PI / 6);
        const ring = new THREE.Mesh(ringGeo, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6 }));
        base.add(ring);

        // Banner on the outer edge of the base tile
        const away = player === 1 ? -1 : 1;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 3.4, 6), mat(0x5b3d1e));
        pole.position.set(1.15, 1.7, 0.6 * away);
        pole.castShadow = true;
        const flagGeo = new THREE.PlaneGeometry(1.3, 0.8, 6, 1);
        flagGeo.translate(0.65, 0, 0);
        const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, flatShading: true }));
        flag.position.set(1.15, 3.0, 0.6 * away);
        flag.castShadow = true;
        flag.userData.basePos = Float32Array.from(flagGeo.attributes.position.array);
        const top = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), mat(0xffd166, { metalness: 0.6, roughness: 0.3 }));
        top.position.set(1.15, 3.45, 0.6 * away);
        base.add(pole, flag, top);

        this.overlayGroup.add(base);
        tile.base = { group: base, ring, flag };
    }

    // ---------- Terrain decorations ----------

    buildDecor(id, terrain) {
        const g = new THREE.Group();
        const rnd = seeded(id + terrain);
        // Decorations sit in a ring around the center, leaving room for a unit.
        const spot = (i, n) => {
            const a = (i / n) * Math.PI * 2 + rnd() * 0.8;
            const r = 1.05 + rnd() * 0.3;
            return [Math.cos(a) * r, Math.sin(a) * r];
        };

        if (terrain === 'FOREST') {
            const n = 4;
            for (let i = 0; i < n; i++) {
                const [x, z] = spot(i, n);
                const s = 0.7 + rnd() * 0.45;
                const tree = new THREE.Group();
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.5, 5), mat(0x6b4423));
                trunk.position.y = 0.25;
                const leafCol = [0x2f6b2a, 0x3b7d32, 0x285e25][Math.floor(rnd() * 3)];
                const c1 = new THREE.Mesh(new THREE.ConeGeometry(0.55, 0.9, 6), mat(leafCol));
                c1.position.y = 0.85;
                const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.75, 6), mat(leafCol));
                c2.position.y = 1.35;
                tree.add(trunk, c1, c2);
                tree.position.set(x, 0, z);
                tree.scale.setScalar(s);
                tree.rotation.y = rnd() * Math.PI;
                tree.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
                tree.userData.sway = rnd() * Math.PI * 2;
                g.add(tree);
            }
        } else if (terrain === 'MOUNTAIN') {
            const [px, pz] = spot(0, 1);
            const peak = new THREE.Group();
            const rock = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.5, 5), mat(0x7d7a74));
            rock.position.y = 0.75;
            const snow = new THREE.Mesh(new THREE.ConeGeometry(0.33, 0.5, 5), mat(0xf4f6f8));
            snow.position.y = 1.27;
            peak.add(rock, snow);
            peak.position.set(px * 0.95, 0, pz * 0.95);
            peak.rotation.y = rnd() * Math.PI;
            g.add(peak);
            for (let i = 0; i < 3; i++) {
                const [x, z] = spot(i + 1, 4);
                const b = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + rnd() * 0.2, 0), mat(0x8f8b84));
                b.position.set(x, 0.15, z);
                b.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
                g.add(b);
            }
            g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        } else if (terrain === 'PLAIN') {
            const wheatMat = mat(0xe3c35a);
            for (let i = 0; i < 9; i++) {
                const [x, z] = spot(i, 9);
                const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.45 + rnd() * 0.2, 4), wheatMat);
                tuft.position.set(x, 0.22, z);
                tuft.rotation.z = (rnd() - 0.5) * 0.4;
                tuft.castShadow = true;
                tuft.userData.sway = rnd() * Math.PI * 2;
                g.add(tuft);
            }
            const flowerCols = [0xffffff, 0xff8fab, 0xfff176];
            for (let i = 0; i < 4; i++) {
                const [x, z] = spot(i, 4);
                const f = new THREE.Mesh(new THREE.SphereGeometry(0.07, 5, 4), mat(flowerCols[i % 3]));
                f.position.set(x * 0.8, 0.07, z * 0.8);
                g.add(f);
            }
        }
        return g;
    }

    // =======================================================================
    // Per-frame
    // =======================================================================

    /** Camera distance that fits the whole island for the current screen shape. */
    fitDistance() {
        const aspect = this.camera.aspect;
        const base = 42.5; // fits a landscape desktop window
        // Narrow (portrait) screens need to back off so the board fits across.
        return aspect < 1.3 ? base * Math.pow(1.3 / aspect, 0.5) : base;
    }

    applyFit(keepDirection) {
        const d = this.fitDistance();
        this.controls.minDistance = d * 0.45;
        this.controls.maxDistance = d * 1.5;
        if (keepDirection) {
            const dir = this.camera.position.clone().sub(this.controls.target).normalize();
            this.camera.position.copy(this.controls.target).addScaledVector(dir, d);
        }
        if (this.scene.fog) {   // no fog in mixed reality
            this.scene.fog.near = d * 1.6;
            this.scene.fog.far = d * 3.8;
        }
        return d;
    }

    placeCamera(side) {
        this.cameraSide = side;
        // Each player sees their own base at the bottom of the screen.
        const d = this.applyFit(false);
        const k = d / Math.SQRT2;
        this.camera.position.set(0, k, side === 2 ? k : -k);
        this.controls.target.set(0, 0, 0);
        this.controls.update();
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.applyFit(true);
    }

    draw(frame = null) {
        const dt = Math.min(this.clock.getDelta(), 0.1);
        this.time += dt;
        const inXR = this.renderer.xr.isPresenting;

        const lp = this.gameState.localPlayer;
        if (!inXR && lp && lp !== this.cameraSide) this.placeCamera(lp);

        if (this.gameState.version !== this.seenVersion) {
            // Don't replay an old attack when first loading / rejoining a game
            if (this.seenVersion >= 0) this.processLastAction();
            this.seenVersion = this.gameState.version;
        }

        this.updateWorld(dt);
        this.updateTiles(dt);
        this.updateUnits(dt);
        this.updateBuildings(dt);
        this.updateMines();
        this.updateOverlays();
        this.updateEffects(dt);
        this.pendingImpact = null; // only meaningful for the frame the state changed

        if (inXR) this.xrFrame?.(frame);
        else this.controls.update();
        this.renderer.render(this.scene, this.camera);
    }

    updateWorld(dt) {
        if (!this.sea.visible) return;   // hidden in mixed reality
        // Sea waves
        const pos = this.sea.geometry.attributes.position;
        const base = this.seaBase;
        const t = this.time;
        for (let i = 0; i < pos.count; i++) {
            const x = base[i * 3], z = base[i * 3 + 2];
            pos.array[i * 3 + 1] = Math.sin(x * 0.18 + t * 0.9) * 0.18 + Math.cos(z * 0.15 + t * 0.7) * 0.18;
        }
        pos.needsUpdate = true;

        for (const c of this.clouds) {
            const u = c.userData;
            u.angle += u.speed * dt;
            c.position.set(Math.cos(u.angle) * u.radius, u.y, Math.sin(u.angle) * u.radius);
        }
    }

    updateTiles(dt) {
        const hovered = this.gameState.hoveredHex;
        this.tiles.forEach((t, id) => {
            const hex = t.hex;
            const terrain = hex.terrain || 'EMPTY';

            if (terrain !== (t.terrain || 'EMPTY')) {
                const wasEmpty = !t.terrain;
                t.terrain = hex.terrain;
                t.targetHeight = TOP_HEIGHT[terrain];
                t.topMat.color.setHex(TOP_COLOR[terrain]);
                t.sideMat.color.setHex(SIDE_COLOR[terrain]);
                if (t.decor) this.decorGroup.remove(t.decor);
                t.decor = hex.terrain ? this.buildDecor(id, hex.terrain) : null;
                if (t.decor) {
                    t.decor.scale.setScalar(0.01);
                    this.decorGroup.add(t.decor);
                    this.animate(0.55, (k) => t.decor && t.decor.scale.setScalar(Math.max(0.01, easeOutBack(k))));
                }
                if (wasEmpty && hex.terrain) this.puff(t.x, t.targetHeight, t.z, 0xe8dcc0, 10);
            }

            // Smooth height + hover lift
            t.height = lerp(t.height, t.targetHeight, 1 - Math.pow(0.001, dt));
            t.lift = lerp(t.lift, hovered === hex ? 0.12 : 0, 1 - Math.pow(0.0005, dt));
            const top = t.height + t.lift;
            t.mesh.scale.y = top - TILE_BASE_Y;
            t.topMat.emissive.setHex(hovered === hex ? 0x2a2a2a : 0x000000);
            t.top = top;

            if (t.decor) {
                t.decor.position.set(t.x, top, t.z);
                // gentle sway of trees/wheat
                for (const c of t.decor.children) {
                    if (c.userData.sway !== undefined) c.rotation.z = Math.sin(this.time * 1.4 + c.userData.sway) * 0.05;
                }
            }

            // Ownership changed from one player to the other: capture animation
            if (t.owner && hex.owner && t.owner !== hex.owner) this.captureEffect(t, hex.owner, top);
            t.owner = hex.owner;

            t.ownerRing.visible = !!hex.owner;
            if (hex.owner) {
                if (!t.capturing) t.ownerRing.material.color.setHex(PLAYER_COLOR[hex.owner]);
                t.ownerRing.position.set(t.x, top + 0.02, t.z);
            }

            if (t.base) {
                t.base.group.position.set(t.x, top + 0.02, t.z);
                t.base.ring.material.emissiveIntensity = 0.45 + Math.sin(this.time * 2) * 0.2;
                // waving flag
                const f = t.base.flag.geometry.attributes.position;
                const b = t.base.flag.userData.basePos;
                for (let i = 0; i < f.count; i++) {
                    const x = b[i * 3];
                    f.array[i * 3 + 2] = b[i * 3 + 2] + Math.sin(x * 3 - this.time * 4) * 0.08 * x;
                }
                f.needsUpdate = true;
            }
        });
    }

    /** Flash the tile ring and plant a flag in the new owner's color. */
    captureEffect(t, owner, top) {
        t.capturing = true;
        const ring = t.ownerRing;
        const color = new THREE.Color(PLAYER_COLOR[owner]);
        const white = new THREE.Color(0xffffff);
        this.animate(0.9, (k) => {
            // white flash that settles into the new color, ring pulses
            ring.material.color.copy(white).lerp(color, Math.min(1, k * 1.6));
            ring.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.25);
        }, () => { ring.scale.setScalar(1); ring.material.color.copy(color); t.capturing = false; });

        const flag = new THREE.Group();
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 5), mat(0x5b3d1e));
        pole.position.y = 0.8;
        const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.04), mat(PLAYER_COLOR[owner]));
        cloth.position.set(0.37, 1.35, 0);
        flag.add(pole, cloth);
        flag.position.set(t.x + 0.9, top, t.z - 0.4);
        this.fxGroup.add(flag);
        this.animate(1.6, (k) => {
            const up = Math.min(1, k * 4);
            flag.scale.set(1, Math.max(0.01, easeOutBack(up)), 1);
            cloth.rotation.y = Math.sin(this.time * 8) * 0.2;
            if (k > 0.75) flag.scale.setScalar(Math.max(0.01, 1 - (k - 0.75) * 4));
        }, () => this.fxGroup.remove(flag));
        this.puff(t.x, top, t.z, PLAYER_COLOR[owner], 10);
        this.floatText('🚩', t.x, top + 1.8, t.z, '#ffffff');
        play('capture', { volume: 0.8 });
    }

    topOf(hexId) {
        const t = this.tiles.get(hexId);
        return t ? (t.top ?? t.height) : 0;
    }

    worldPos(hexId) {
        const t = this.tiles.get(hexId);
        return new THREE.Vector3(t.x, this.topOf(hexId), t.z);
    }

    // =======================================================================
    // Units
    // =======================================================================

    updateUnits(dt) {
        const seen = new Set();
        const gs = this.gameState;

        gs.grid.forEach((hex, id) => {
            const u = hex.unit;
            if (!u) return;
            const key = u.id !== undefined ? `u${u.id}` : `h${id}:${u.type}:${u.owner}`;
            seen.add(key);
            let e = this.units.get(key);

            if (!e) {
                e = this.createUnitEntry(u, id);
                this.units.set(key, e);
                // spawn: pop in with a dust puff
                e.root.scale.setScalar(0.01);
                this.animate(0.5, (k) => e.root.scale.setScalar(Math.max(0.01, easeOutBack(k))));
                const p = this.worldPos(id);
                this.puff(p.x, p.y, p.z, 0xffffff, 12);
            }

            // Moved?
            if (e.hexId !== id) {
                const from = this.worldPos(e.hexId);
                e.move = { from, toId: id, t: 0, dur: 0.18 + 0.2 * HexUtils.distance(gs.grid.get(e.hexId), hex) };
                const to = this.worldPos(id);
                e.facing = Math.atan2(to.x - from.x, to.z - from.z);
                e.hexId = id;
            }

            // Damage taken (hp went down) -> flash; number is shown on impact
            if (u.hp < e.hp) e.flashAt = this.time + (this.pendingImpact?.hexId === id ? this.pendingImpact.delay : 0);
            e.hp = u.hp;
            e.maxHp = u.maxHp || u.hp;
            e.data = u;
            e.status = gs.unitStatus ? gs.unitStatus(hex) : null;
        });

        // Units that disappeared: death animation (after the hit lands)
        for (const [key, e] of this.units) {
            if (seen.has(key) || e.dying) continue;
            e.dying = true;
            const delay = this.pendingImpact?.hexId === e.hexId ? this.pendingImpact.delay : 0;
            this.animate(0.7, (k) => {
                e.root.position.y = e.baseY - k * 0.8;
                e.root.rotation.z = k * 0.9;
                e.root.scale.setScalar(Math.max(0.01, 1 - k * 0.6));
            }, () => {
                this.unitGroup.remove(e.root);
                this.units.delete(key);
            }, delay, () => {
                const p = e.root.position;
                this.puff(p.x, p.y + 0.6, p.z, 0x777777, 16);
            });
        }

        // Per-frame pose
        for (const e of this.units.values()) {
            if (e.dying) continue;
            const targetTop = this.topOf(e.hexId);
            const tw = this.worldPos(e.hexId);
            if (e.move) {
                e.move.t += dt / e.move.dur;
                const k = Math.min(1, e.move.t);
                const ek = easeInOut(k);
                e.root.position.set(
                    lerp(e.move.from.x, tw.x, ek),
                    lerp(e.move.from.y, targetTop, ek) + Math.sin(k * Math.PI) * 0.9,
                    lerp(e.move.from.z, tw.z, ek)
                );
                if (k >= 1) e.move = null;
            } else {
                e.root.position.set(tw.x, targetTop, tw.z);
            }
            e.baseY = e.root.position.y;

            // Facing (smooth)
            let d = e.facing - e.model.rotation.y;
            d = Math.atan2(Math.sin(d), Math.cos(d));
            e.model.rotation.y += d * Math.min(1, dt * 8);

            // Idle breathing (floating units bob more) + attack lunge offset
            const floats = e.model.children[0]?.userData.floating;
            e.model.position.y = floats ? 0.15 + Math.sin(this.time * 2.6 + e.phase) * 0.12 : Math.sin(this.time * 2.2 + e.phase) * 0.05;
            e.model.position.x = e.lunge.x;
            e.model.position.z = e.lunge.z;

            // Hit flash
            const flashing = e.flashAt !== undefined && this.time >= e.flashAt && this.time < e.flashAt + 0.3;
            for (const m of e.flashMats) m.emissive.setHex(flashing ? 0xff2020 : 0x000000);

            // Readiness: glowing disc + status badge (only my units, on my turn)
            const u = e.data;
            const st = e.status;
            const canAct = st === 'attack' || st === 'ready';
            e.disc.material.emissiveIntensity = canAct ? 0.55 + Math.sin(this.time * 4) * 0.35 : 0.15;
            e.disc.material.color.setHex(st === 'done' || st === 'fresh' ? 0x777777 : PLAYER_COLOR[u.owner]);
            this.updateBadge(e, st);

            this.updateHpPips(e.pips, e.hp, e.maxHp);
            this.faceViewer(e.pips);
            e.pips.scale.setScalar(this.renderer.xr.isPresenting ? 1.7 : 1);   // the AR island is small
        }
    }

    /** Camera that is really looking: the headset's in mixed reality, the normal one otherwise. */
    viewCamera() {
        return this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    }

    /** Turn a flat object to face the viewer, whatever its parents' rotation (the AR island is rotated). */
    faceViewer(obj) {
        this._q1 ||= new THREE.Quaternion();
        this._q2 ||= new THREE.Quaternion();
        this.viewCamera().getWorldQuaternion(this._q1);
        if (obj.parent) {
            obj.parent.getWorldQuaternion(this._q2);
            this._q1.premultiply(this._q2.invert());
        }
        obj.quaternion.copy(this._q1);
    }

    createUnitEntry(u, hexId) {
        const root = new THREE.Group();
        const model = UNIT_MODELS[u.type] ? UNIT_MODELS[u.type](u.owner)
            : u.type === 'DWARF' ? this.createDwarfMesh(u.owner)
            : u.type === 'ELF' ? this.createElfMesh(u.owner)
            : this.createHumanMesh(u.owner);
        model.traverse(o => { if (o.isMesh) { o.castShadow = true; } });

        const discMat = new THREE.MeshStandardMaterial({ color: PLAYER_COLOR[u.owner], emissive: PLAYER_COLOR[u.owner], emissiveIntensity: 0.2, flatShading: true });
        const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.8, 0.12, 6), discMat);
        disc.position.y = 0.06;
        disc.receiveShadow = true;
        model.position.y = 0;
        const holder = new THREE.Group();
        holder.position.y = 0.12;
        holder.add(model);

        const pips = this.createHpPips(u.maxHp || u.hp, u.owner);
        pips.position.y = u.type === 'ENT' ? 2.75 : 2.35;

        root.add(disc, holder, pips);
        root.userData.hexId = hexId;
        root.traverse(o => { o.userData.unitRoot = root; });
        const p = this.worldPos(hexId);
        root.position.copy(p);
        this.unitGroup.add(root);

        const flashMats = [];
        model.traverse(o => { if (o.isMesh && o.material.emissive) flashMats.push(o.material); });

        return {
            root, model: holder, disc, pips, flashMats,
            hexId, hp: u.hp, maxHp: u.maxHp || u.hp, data: u,
            facing: u.owner === 1 ? 0 : Math.PI, // face the enemy side
            phase: Math.random() * Math.PI * 2,
            lunge: { x: 0, z: 0 }, baseY: p.y
        };
    }

    // ---------- Status badges ----------

    badgeTexture(status) {
        this.badgeCache ||= {};
        if (this.badgeCache[status]) return this.badgeCache[status];
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const g = c.getContext('2d');
        const colors = { attack: '#2fbf4f', ready: '#e0a92a', fresh: '#3d8fe0', done: '#6b6f78' };
        // disc with a white rim
        g.beginPath(); g.arc(64, 64, 56, 0, Math.PI * 2);
        g.fillStyle = colors[status]; g.fill();
        g.lineWidth = 8; g.strokeStyle = '#ffffff'; g.stroke();
        g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineCap = 'round'; g.lineJoin = 'round';
        if (status === 'attack') {            // crosshair
            g.lineWidth = 7;
            g.beginPath(); g.arc(64, 64, 26, 0, Math.PI * 2); g.stroke();
            for (const [x1, y1, x2, y2] of [[64, 22, 64, 44], [64, 84, 64, 106], [22, 64, 44, 64], [84, 64, 106, 64]]) {
                g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
            }
            g.beginPath(); g.arc(64, 64, 6, 0, Math.PI * 2); g.fill();
        } else if (status === 'ready') {       // play triangle
            g.beginPath(); g.moveTo(50, 38); g.lineTo(90, 64); g.lineTo(50, 90); g.closePath(); g.fill();
        } else if (status === 'fresh') {       // Zz
            g.font = 'bold 50px Inter, Arial, sans-serif';
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText('Zz', 64, 68);
        } else {                                // check mark
            g.lineWidth = 12;
            g.beginPath(); g.moveTo(38, 66); g.lineTo(56, 84); g.lineTo(92, 46); g.stroke();
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        this.badgeCache[status] = tex;
        return tex;
    }

    updateBadge(e, status) {
        if (!status) {
            if (e.badge) e.badge.visible = false;
            return;
        }
        if (!e.badge) {
            e.badge = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, toneMapped: false }));
            e.badge.renderOrder = 25;
            e.root.add(e.badge);
        }
        if (e.badgeStatus !== status) {
            e.badge.material.map = this.badgeTexture(status);
            e.badge.material.needsUpdate = true;
            e.badgeStatus = status;
        }
        e.badge.visible = true;
        const pulse = status === 'attack' ? 1 + Math.sin(this.time * 5) * 0.08 : 1;
        e.badge.scale.setScalar(0.62 * pulse);
        // Sit just left of the unit's HP bar (screen-left), so it clearly belongs to this unit
        this._right ||= new THREE.Vector3();
        this._q3 ||= new THREE.Quaternion();
        this._q4 ||= new THREE.Quaternion();
        this.viewCamera().getWorldQuaternion(this._q3);
        if (e.root?.parent) this._q3.premultiply(e.root.parent.getWorldQuaternion(this._q4).invert());
        this._right.set(1, 0, 0).applyQuaternion(this._q3);
        const half = (e.maxHp * 0.36 + (e.maxHp - 1) * 0.07) / 2 + 0.42;
        e.badge.position.set(-this._right.x * half, e.pips.position.y - this._right.y * half, -this._right.z * half);
        e.badge.material.opacity = status === 'done' ? 0.75 : 1;
    }

    createHpPips(maxHp, owner) {
        const g = new THREE.Group();
        const w = 0.36, gap = 0.07;
        const total = maxHp * w + (maxHp - 1) * gap;
        // Team-colored frame so it's clear whose bar it is
        const frame = new THREE.Mesh(new THREE.PlaneGeometry(total + 0.24, 0.34),
            new THREE.MeshBasicMaterial({ color: PLAYER_COLOR[owner] || 0xffffff, transparent: true, depthTest: false, toneMapped: false }));
        frame.renderOrder = 19;
        const bg = new THREE.Mesh(new THREE.PlaneGeometry(total + 0.12, 0.22),
            new THREE.MeshBasicMaterial({ color: 0x141414, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }));
        bg.position.z = 0.005;
        bg.renderOrder = 20;
        g.add(frame, bg);
        g.userData.pips = [];
        for (let i = 0; i < maxHp; i++) {
            const pip = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.14), new THREE.MeshBasicMaterial({ color: 0x5ee05e, depthTest: false, transparent: true, toneMapped: false }));
            pip.position.set(-total / 2 + w / 2 + i * (w + gap), 0, 0.01);
            pip.renderOrder = 21;
            g.add(pip);
            g.userData.pips.push(pip);
        }
        return g;
    }

    updateHpPips(g, hp, maxHp) {
        const ratio = hp / maxHp;
        const full = ratio > 0.6 ? 0x5ee05e : ratio > 0.34 ? 0xffc93c : 0xff4b4b;
        g.userData.pips.forEach((p, i) => p.material.color.setHex(i < hp ? full : 0x444444));
    }

    // =======================================================================
    // Buildings
    // =======================================================================

    updateBuildings() {
        const seen = new Set();
        this.gameState.grid.forEach((hex, id) => {
            const b = hex.building;
            if (!b) return;
            seen.add(id);
            const key = `${b.type}:${b.owner}`;
            let e = this.buildings.get(id);
            if (e && e.key !== key) {
                this.buildingGroup.remove(e.root);
                this.buildings.delete(id);
                e = null;
            }
            if (!e) {
                const root = new THREE.Group();
                const isFarm = b.type === 'FARM';
                const model = isFarm ? this.createFarmMesh(b.owner)
                    : b.type === 'WALL_STONE' ? this.createStoneWallMesh() : this.createWoodWallMesh();
                if (b.owner && !isFarm) model.add(this.createWallFlag(b.owner));
                model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
                const pips = isFarm ? new THREE.Group() : this.createHpPips(b.maxHp || b.hp, b.owner);
                pips.position.y = 2.6;
                root.add(model, pips);
                root.userData.hexId = id;
                root.traverse(o => { o.userData.unitRoot = root; });
                this.buildingGroup.add(root);
                e = { root, model, pips, key, hp: b.hp, maxHp: b.maxHp || b.hp };
                this.buildings.set(id, e);
                model.scale.set(1, 0.01, 1);
                this.animate(0.45, (k) => model.scale.set(1, Math.max(0.01, easeOutBack(k)), 1));
            }
            if (b.hp < e.hp) {
                const delay = this.pendingImpact?.hexId === id ? this.pendingImpact.delay : 0;
                this.animate(0.35, (k) => { e.model.position.x = Math.sin(k * 40) * 0.12 * (1 - k); }, null, delay);
            }
            e.hp = b.hp;
            const p = this.worldPos(id);
            e.root.position.copy(p);
            if (e.maxHp) this.updateHpPips(e.pips, e.hp, e.maxHp);
            this.faceViewer(e.pips);
        });

        for (const [id, e] of this.buildings) {
            if (seen.has(id) || e.dying) continue;
            e.dying = true;
            const delay = this.pendingImpact?.hexId === id ? this.pendingImpact.delay : 0;
            this.animate(0.5, (k) => e.model.scale.set(1 + k * 0.2, Math.max(0.01, 1 - k), 1 + k * 0.2), () => {
                this.buildingGroup.remove(e.root);
                this.buildings.delete(id);
            }, delay, () => {
                const p = e.root.position;
                this.puff(p.x, p.y + 0.5, p.z, 0x9b8b70, 18);
            });
        }
    }

    /** Own hidden mines (the server never sends the rival's). */
    updateMines() {
        this.mines ||= new Map();
        const seen = new Set();
        this.gameState.grid.forEach((hex, id) => {
            if (!hex.mine) return;
            seen.add(id);
            let m = this.mines.get(id);
            if (!m) {
                m = createMineMesh(hex.mine.owner);
                this.fxGroup.add(m);
                this.mines.set(id, m);
            }
            const t = this.tiles.get(id);
            m.position.set(t.x + 0.75, this.topOf(id), t.z + 0.5);
            const light = m.getObjectByName('light');
            if (light) light.material.emissiveIntensity = 0.4 + (Math.sin(this.time * 5) + 1) * 0.4;
        });
        for (const [id, m] of this.mines) {
            if (seen.has(id)) continue;
            this.fxGroup.remove(m);
            this.mines.delete(id);
        }
    }

    // =======================================================================
    // Overlays: hover, selection, hints
    // =======================================================================

    // Golden ring + crown floating over the King of the Hill tile
    updateHillMarker() {
        const id = this.gameState.hill;
        if (!id || !this.tiles.has(id)) {
            if (this.hillMarker) this.hillMarker.visible = false;
            return;
        }
        if (!this.hillMarker) {
            const g = new THREE.Group();
            const ringGeo = new THREE.TorusGeometry(1.62, 0.1, 6, 6);
            ringGeo.rotateX(Math.PI / 2);
            ringGeo.rotateY(Math.PI / 6);
            const gold = new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xffb800, emissiveIntensity: 0.5, metalness: 0.6, roughness: 0.3, flatShading: true });
            g.add(new THREE.Mesh(ringGeo, gold));
            const crown = new THREE.Group();
            const band = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.28, 10, 1, true), gold);
            band.material.side = THREE.DoubleSide;
            crown.add(band);
            for (let i = 0; i < 5; i++) {
                const a = (i / 5) * Math.PI * 2;
                const spike = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.32, 4), gold);
                spike.position.set(Math.cos(a) * 0.42, 0.29, Math.sin(a) * 0.42);
                crown.add(spike);
            }
            crown.name = 'crown';
            g.add(crown);
            this.overlayGroup.add(g);
            this.hillMarker = g;
        }
        const t = this.tiles.get(id);
        this.hillMarker.visible = true;
        this.hillMarker.position.set(t.x, (t.top ?? t.height) + 0.05, t.z);
        const crown = this.hillMarker.getObjectByName('crown');
        const occupied = !!t.hex.unit;
        crown.position.y = (occupied ? 3.2 : 1.4) + Math.sin(this.time * 2) * 0.12;
        crown.rotation.y = this.time * 0.8;
    }

    updateOverlays() {
        const gs = this.gameState;
        this.updateHillMarker();
        const hints = gs.getHints ? gs.getHints() : null;
        this.syncAttackLabels(hints);
        const pulse = 0.35 + (Math.sin(this.time * 4) + 1) * 0.2;

        this.tiles.forEach((t, id) => {
            let kind = null;
            if (hints) {
                if (hints.attack.has(id)) kind = 'attack';
                else if (hints.ability?.has(id)) kind = 'ability';
                else if (hints.capture?.has(id)) kind = 'capture';
                else if (hints.move.has(id)) kind = 'move';
                else if (hints.deploy.has(id)) kind = 'deploy';
                else if (hints.build.has(id)) kind = 'build';
                else if (hints.place.has(id)) kind = 'place';
            }
            if (!kind && hints?.threat?.has(id)) kind = 'threat';
            // Tutorial: the tile the current lesson points at stands out (except attack/capture marks)
            if (gs.tutorialTargets?.has(id) && kind !== 'attack' && kind !== 'capture') kind = 'tutorial';
            t.hint.visible = !!kind;
            if (kind) {
                t.hint.material.color.setHex(HINT_COLOR[kind]);
                t.hint.userData.edge.material.color.setHex(HINT_COLOR[kind]);
                t.hint.material.opacity = kind === 'threat' ? 0.42
                    : kind === 'attack' || kind === 'capture' || kind === 'tutorial' ? pulse : pulse * 0.75;
                t.hint.position.set(t.x, (t.top ?? t.height) + 0.04, t.z);
                t.hint.scale.setScalar(kind === 'attack' || kind === 'tutorial' ? 1 + Math.sin(this.time * 6) * 0.06 : 1);
            }
        });

        const sel = gs.selectedHex;
        this.selectionRing.visible = !!sel;
        if (sel) {
            const id = `${sel.q},${sel.r}`;
            this.selectionRing.position.set(this.tiles.get(id).x, this.topOf(id) + 0.12, this.tiles.get(id).z);
            this.selectionRing.rotation.y = this.time * 1.5;
        }

        const hov = gs.hoveredHex;
        this.hoverRing.visible = !!hov;
        if (hov) {
            const id = `${hov.q},${hov.r}`;
            const t = this.tiles.get(id);
            this.hoverRing.position.set(t.x, this.topOf(id) + 0.03, t.z);
        }
    }

    // =======================================================================
    // Action effects (attack lunges, arrows, damage numbers)
    // =======================================================================

    processLastAction() {
        this.pendingImpact = null;
        const a = this.gameState.lastAction;
        if (!a) return;
        // A hidden mine went off
        if (a.mine && this.tiles.has(a.mine)) {
            const p = this.worldPos(a.mine);
            play('mine', { delay: 0.35 });
            this.animate(0.01, () => {}, () => {
                this.sparks(p.x, p.y + 0.3, p.z);
                this.puff(p.x, p.y + 0.4, p.z, 0x3a3a3a, 22);
                this.floatText('💣', p.x, p.y + 2.4, p.z, '#ffffff');
            }, 0.35);
        }
        if (a.action === 'ability') return this.abilityEffect(a);
        if (a.action === 'move') play('move', { volume: 0.7 });
        else if (a.action === 'placeUnit' || a.action === 'placeFreeUnit') play('recruit', { volume: 0.8 });
        else if (a.action === 'placeTerrain') play('terrain', { volume: 0.8 });
        else if (a.action === 'placeBuilding') play('build', { volume: 0.8 });
        if (a.action !== 'attack' || !this.tiles.has(a.from) || !this.tiles.has(a.to)) return;

        const attacker = [...this.units.values()].find(e => e.hexId === a.from && !e.dying);
        const from = this.worldPos(a.from);
        const to = this.worldPos(a.to);
        const dir = new THREE.Vector3(to.x - from.x, 0, to.z - from.z).normalize();
        const delay = a.ranged ? 0.55 : 0.22;
        this.pendingImpact = { hexId: a.to, delay };

        if (attacker) {
            attacker.facing = Math.atan2(dir.x, dir.z);
            if (a.ranged) {
                // small recoil
                this.animate(0.3, (k) => {
                    const s = Math.sin(k * Math.PI) * -0.15;
                    attacker.lunge.x = dir.x * s; attacker.lunge.z = dir.z * s;
                });
            } else {
                this.animate(0.45, (k) => {
                    const s = Math.sin(Math.min(1, k * 1.6) * Math.PI) * 0.9;
                    attacker.lunge.x = dir.x * s; attacker.lunge.z = dir.z * s;
                });
            }
        }

        if (a.ranged) this.shootArrow(from, to, delay);
        const kind = attacker?.data?.type;
        if (kind === 'GUNNER') play('gun');
        else if (kind === 'CATAPULT') play('siege');
        else if (kind === 'NECROMANCER') play('magic');
        else if (a.ranged) play('arrow');
        play('melee', { delay, volume: a.ranged ? 0.6 : 1 });
        if (a.killed) play('death', { delay: delay + 0.15 });
        if (a.raised) play('raise', { delay: delay + 0.7 });

        // Impact: sparks + floating damage number
        this.animate(0.01, () => {}, () => {
            this.sparks(to.x, to.y + 1.1, to.z);
            this.floatText(`-${a.damage}`, to.x, to.y + 2.2, to.z, a.target === 'building' ? '#ffb347' : '#ff4b4b');
        }, delay);
    }

    /** Heal, reshape, repair or dig: a small effect over the target tile. */
    abilityEffect(a) {
        const id = a.to || a.from;
        if (!this.tiles.has(id)) return;
        const p = this.worldPos(id);
        const fx = {
            heal: ['✚', '#7dff6a', 0x7dff6a],
            shape: ['🌿', '#ffffff', 0x9be37a],
            repair: ['🔧', '#ffd166', 0xffd166],
            mine: ['⛏️', '#ffffff', 0x8a7a60]
        }[a.kind] || ['✨', '#ffffff', 0xffffff];
        this.puff(p.x, p.y + 0.3, p.z, fx[2], 14);
        this.floatText(fx[0], p.x, p.y + 2.2, p.z, fx[1]);
        play(a.kind === 'heal' ? 'heal' : a.kind === 'mine' ? 'terrain' : 'build', { volume: 0.8 });
    }

    shootArrow(from, to, dur) {
        const arrow = new THREE.Group();
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 5), mat(0x6b4423));
        shaft.rotation.x = Math.PI / 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.22, 4), mat(0xcfd6dc, { metalness: 0.6 }));
        tip.rotation.x = Math.PI / 2;
        tip.position.z = 0.55;
        const fl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.18), mat(0xffffff));
        fl.position.z = -0.4;
        arrow.add(shaft, tip, fl);
        arrow.scale.setScalar(2);
        this.fxGroup.add(arrow);
        const a = from.clone().add(new THREE.Vector3(0, 1.6, 0));
        const b = to.clone().add(new THREE.Vector3(0, 1.1, 0));
        const prev = a.clone();
        this.animate(dur, (k) => {
            const p = a.clone().lerp(b, k);
            p.y += Math.sin(k * Math.PI) * 2.0;
            arrow.position.copy(p);
            if (k > 0) arrow.lookAt(p.clone().add(p.clone().sub(prev)));
            prev.copy(p);
            // fading trail
            const dot = new THREE.Mesh(new THREE.SphereGeometry(0.09, 5, 4),
                new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.8, toneMapped: false }));
            dot.position.copy(p);
            this.fxGroup.add(dot);
            this.animate(0.35, (q) => { dot.material.opacity = 0.8 * (1 - q); dot.scale.setScalar(1 - q * 0.7); }, () => this.fxGroup.remove(dot));
        }, () => this.fxGroup.remove(arrow));
    }

    /** Text sprite (canvas texture) for labels over the board. */
    makeLabel(text, color, width = 2) {
        const c = document.createElement('canvas');
        c.width = 192; c.height = 64;
        const g = c.getContext('2d');
        drawRichText(g, text, 96, 33, 40, color);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
        sprite.scale.set(width * 1.5, width / 2, 1);
        sprite.renderOrder = 31;
        sprite.userData.tex = tex;
        return sprite;
    }

    /** Damage preview over each target the selected unit can attack. */
    syncAttackLabels(hints) {
        if (hints === this._labelHints) {
            (this._labels || []).forEach((l, i) => { l.position.y = l.userData.baseY + Math.sin(this.time * 3 + i) * 0.08; });
            return;
        }
        this._labelHints = hints;
        (this._labels || []).forEach(l => { this.fxGroup.remove(l); l.userData.tex.dispose(); l.material.dispose(); });
        this._labels = [];
        if (!hints?.attackInfo) return;
        hints.attackInfo.forEach((text, id) => {
            const t = this.tiles.get(id);
            if (!t) return;
            const label = this.makeLabel(text, text.includes('💀') || text.includes('💥') ? '#ffd166' : '#ff6b6b');
            label.userData.baseY = this.topOf(id) + 3.1;
            label.position.set(t.x, label.userData.baseY, t.z);
            this.fxGroup.add(label);
            this._labels.push(label);
        });
    }

    /** Start of turn income: a ring and a floating "+1" over every tile that produced. */
    showIncome(sources) {
        const ICON = { wood: '🪵', stone: '🪨', pasture: '🌾' };
        const COLOR = { wood: 0x7bd36a, stone: 0xd8d2c4, pasture: 0xf1d36b };
        sources.forEach((src, i) => {
            const t = this.tiles.get(src.hex);
            if (!t) return;
            const delay = i * 0.12;
            const y = this.topOf(src.hex);
            this.animate(0.01, () => {}, () => {
                const ringGeo = new THREE.RingGeometry(0.6, 0.85, 6);
                ringGeo.rotateX(-Math.PI / 2);
                ringGeo.rotateY(Math.PI / 6);
                const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: COLOR[src.res], transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
                ring.position.set(t.x, y + 0.08, t.z);
                ring.renderOrder = 25;
                this.fxGroup.add(ring);
                this.animate(0.9, (k) => { ring.scale.setScalar(1 + k * 1.1); ring.material.opacity = 0.9 * (1 - k); },
                    () => { this.fxGroup.remove(ring); ringGeo.dispose(); ring.material.dispose(); });
                this.floatText(`+1${ICON[src.res]}`, t.x, y + (src.from === 'farm' ? 2.0 : 2.6), t.z, '#fff3b0');
            }, delay);
        });
    }

    floatText(text, x, y, z, color) {
        const c = document.createElement('canvas');
        c.width = 128; c.height = 64;
        const g = c.getContext('2d');
        drawRichText(g, text, 64, 32, 44, color, 'rgba(0,0,0,0.75)');
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
        sprite.scale.set(2, 1, 1);
        sprite.renderOrder = 30;
        sprite.position.set(x, y, z);
        this.fxGroup.add(sprite);
        this.animate(1.1, (k) => {
            sprite.position.y = y + k * 1.6;
            sprite.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
            const s = 1 + Math.sin(Math.min(1, k * 4) * Math.PI) * 0.35;
            sprite.scale.set(2 * s, s, 1);
        }, () => { this.fxGroup.remove(sprite); tex.dispose(); });
    }

    puff(x, y, z, color, count) {
        for (let i = 0; i < count; i++) {
            const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.12 + Math.random() * 0.12, 0),
                new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.85, flatShading: true }));
            const a = Math.random() * Math.PI * 2;
            const v = new THREE.Vector3(Math.cos(a) * (1 + Math.random()), 0.6 + Math.random() * 1.2, Math.sin(a) * (1 + Math.random()));
            m.position.set(x, y + 0.1, z);
            this.fxGroup.add(m);
            this.animate(0.6 + Math.random() * 0.3, (k, dt) => {
                m.position.addScaledVector(v, dt);
                v.y -= dt * 1.5;
                m.scale.setScalar(1 + k * 1.5);
                m.material.opacity = 0.85 * (1 - k);
            }, () => this.fxGroup.remove(m));
        }
    }

    sparks(x, y, z) {
        for (let i = 0; i < 14; i++) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08),
                new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffd166 : 0xff7b39, transparent: true }));
            const v = new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6);
            m.position.set(x, y, z);
            this.fxGroup.add(m);
            this.animate(0.5, (k, dt) => {
                m.position.addScaledVector(v, dt);
                v.y -= dt * 12;
                m.material.opacity = 1 - k;
            }, () => this.fxGroup.remove(m));
        }
    }

    /** Tiny tween runner: onUpdate(k 0..1, dt), optional onDone, delay, onStart. */
    animate(duration, onUpdate, onDone = null, delay = 0, onStart = null) {
        this.effects.push({ t: -delay, duration, onUpdate, onDone, onStart, started: false });
    }

    updateEffects(dt) {
        for (let i = this.effects.length - 1; i >= 0; i--) {
            const fx = this.effects[i];
            fx.t += dt;
            if (fx.t < 0) continue;
            if (!fx.started) { fx.started = true; fx.onStart?.(); }
            const k = Math.min(1, fx.t / fx.duration);
            fx.onUpdate(k, dt);
            if (k >= 1) {
                this.effects.splice(i, 1);
                fx.onDone?.();
            }
        }
    }

    // =======================================================================
    // Picking (used by InputHandler)
    // =======================================================================

    pickHex(raycaster) {
        const targets = [...this.hexGroup.children, ...this.unitGroup.children, ...this.buildingGroup.children];
        const hits = raycaster.intersectObjects(targets, true);
        for (const h of hits) {
            let id = h.object.userData.hexId;
            if (!id && h.object.userData.unitRoot) id = h.object.userData.unitRoot.userData.hexId;
            if (!id) continue;
            // unit roots track their current hex
            const unitEntry = [...this.units.values()].find(e => e.root === h.object.userData.unitRoot);
            if (unitEntry) id = unitEntry.hexId;
            const hex = this.gameState.grid.get(id);
            if (hex) return hex;
        }
        // Fallback: a ray can slip exactly between two triangles of a tile.
        // Intersect the board plane and convert the point to hex coordinates.
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.3);
        const p = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(plane, p)) {
            const q = p.x / (HEX_SIZE * 1.5);
            const r = (p.z / HEX_SIZE - (Math.sqrt(3) / 2) * q) / Math.sqrt(3);
            const h = HexUtils.hexRound(q, r);
            const hex = this.gameState.grid.get(`${h.q},${h.r}`);
            if (hex) return hex;
        }
        return null;
    }

    // =======================================================================
    // Models
    // =======================================================================

    createWallFlag(owner) {
        const g = new THREE.Group();
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 5), mat(0x5b3d1e));
        pole.position.set(1.25, 2.1, 0);
        const flag = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.42, 0.04), mat(PLAYER_COLOR[owner]));
        flag.position.set(1.58, 2.6, 0);
        g.add(pole, flag);
        return g;
    }

    createDwarfMesh(owner) {
        const g = new THREE.Group();
        const team = PLAYER_COLOR[owner];
        const skin = mat(0xf2c09b);
        const steel = mat(0x9aa3ab, { metalness: 0.55, roughness: 0.45 });

        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.95, 8), mat(team));
        body.position.y = 0.55;
        const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.6, 0.14, 8), mat(0x4a3220));
        belt.position.y = 0.45;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 6), skin);
        head.position.y = 1.25;
        const beard = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.65, 6), mat(0xb5652b));
        beard.position.set(0, 0.98, 0.2);
        beard.rotation.x = Math.PI;
        const helm = new THREE.Mesh(new THREE.SphereGeometry(0.37, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), steel);
        helm.position.y = 1.33;
        const hornGeo = new THREE.ConeGeometry(0.07, 0.35, 5);
        const hornL = new THREE.Mesh(hornGeo, mat(0xf3ead8));
        hornL.position.set(-0.38, 1.55, 0); hornL.rotation.z = 0.8;
        const hornR = hornL.clone(); hornR.position.x = 0.38; hornR.rotation.z = -0.8;
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.3, 5), mat(0x6b4423));
        handle.position.set(0.62, 0.9, 0.15);
        handle.rotation.z = -0.25;
        const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.07, 6, 1, false, 0, Math.PI), steel);
        blade.position.set(0.77, 1.45, 0.15);
        blade.rotation.set(Math.PI / 2, 0, -0.25);
        g.add(body, belt, head, beard, helm, hornL, hornR, handle, blade);
        return g;
    }

    createElfMesh(owner) {
        const g = new THREE.Group();
        const team = PLAYER_COLOR[owner];
        const skin = mat(0xffe3c4);

        const robe = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.48, 1.3, 7), mat(0x3e7d3a));
        robe.position.y = 0.65;
        const sash = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.33, 0.16, 7), mat(team));
        sash.position.y = 0.95;
        const cape = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.3, 7, 1, true), mat(team, { side: THREE.DoubleSide }));
        cape.position.set(0, 0.85, -0.08);
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 8, 6), skin);
        head.position.y = 1.55;
        const hair = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.75, 7), mat(0xf5e07a));
        hair.position.set(0, 1.45, -0.1);
        const earGeo = new THREE.ConeGeometry(0.05, 0.32, 4);
        const earL = new THREE.Mesh(earGeo, skin);
        earL.position.set(-0.27, 1.62, 0); earL.rotation.z = 1.1;
        const earR = earL.clone(); earR.position.x = 0.27; earR.rotation.z = -1.1;
        const bow = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.04, 4, 10, Math.PI), mat(0x8b5a2b));
        bow.position.set(0.42, 1.0, 0.2);
        bow.rotation.set(0, Math.PI / 2, Math.PI / 2);
        const string = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 1.1, 3), mat(0xeeeeee));
        string.position.set(0.42, 1.0, 0.2);
        const quiver = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.6, 6), mat(0x6b4423));
        quiver.position.set(-0.15, 1.15, -0.3);
        quiver.rotation.x = 0.4;
        g.add(robe, sash, cape, head, hair, earL, earR, bow, string, quiver);
        return g;
    }

    createHumanMesh(owner) {
        const g = new THREE.Group();
        const team = PLAYER_COLOR[owner];
        const steel = mat(0xb9c2ca, { metalness: 0.6, roughness: 0.35 });

        const legs = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.6, 0.3), mat(0x4a4a55));
        legs.position.y = 0.3;
        const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.7, 0.38), steel);
        torso.position.y = 0.95;
        const tabard = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.75, 0.05), mat(team));
        tabard.position.set(0, 0.85, 0.2);
        const cape = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.05, 0.06), mat(team));
        cape.position.set(0, 0.85, -0.23);
        cape.rotation.x = 0.12;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 8, 6), mat(0xf0c39c));
        head.position.y = 1.52;
        const helm = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.3, 0.32, 8), steel);
        helm.position.y = 1.62;
        const plume = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.4, 5), mat(team));
        plume.position.set(0, 1.95, -0.05);
        const sword = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 0.04), steel);
        sword.position.set(0.48, 1.05, 0.25);
        sword.rotation.x = 0.35;
        const guard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.08), mat(0xd4a017, { metalness: 0.6 }));
        guard.position.set(0.48, 0.55, 0.1);
        guard.rotation.x = 0.35;
        const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.08, 6), mat(team));
        shield.position.set(-0.42, 0.95, 0.12);
        shield.rotation.set(Math.PI / 2, 0, 0.2);
        const boss = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 4), steel);
        boss.position.set(-0.42, 0.95, 0.18);
        g.add(legs, torso, tabard, cape, head, helm, plume, sword, guard, shield, boss);
        return g;
    }

    createStoneWallMesh() {
        const g = new THREE.Group();
        const stone = mat(0xa49e94);
        const dark = mat(0x8a847a);
        const radius = 1.55, h = 1.3;
        for (let i = 0; i < 6; i++) {
            const a1 = (Math.PI / 3) * i, a2 = (Math.PI / 3) * (i + 1);
            const x1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
            const x2 = Math.cos(a2) * radius, z2 = Math.sin(a2) * radius;
            const len = Math.hypot(x2 - x1, z2 - z1);
            const seg = new THREE.Mesh(new THREE.BoxGeometry(len, h, 0.32), i % 2 ? stone : dark);
            seg.position.set((x1 + x2) / 2, h / 2, (z1 + z2) / 2);
            seg.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
            g.add(seg);
            // crenellations
            for (let c = 0; c < 2; c++) {
                const m = new THREE.Mesh(new THREE.BoxGeometry(len * 0.28, 0.3, 0.36), stone);
                const k = c === 0 ? 0.25 : 0.75;
                m.position.set(lerp(x1, x2, k), h + 0.15, lerp(z1, z2, k));
                m.rotation.y = seg.rotation.y;
                g.add(m);
            }
            const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, h + 0.35, 6), dark);
            tower.position.set(x1, (h + 0.35) / 2, z1);
            g.add(tower);
        }
        return g;
    }

    /** Small barn with a team-colored roof, set off-center so a unit can stand on the tile. */
    createFarmMesh(owner) {
        const g = new THREE.Group();
        const barn = new THREE.Group();
        const walls = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.6, 0.7), mat(0xc8a26a));
        walls.position.y = 0.3;
        const roof = new THREE.Mesh(new THREE.ConeGeometry(0.72, 0.5, 4), mat(PLAYER_COLOR[owner] ?? 0x8b3a2b));
        roof.position.y = 0.85;
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(1, 1, 0.8);
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.36, 0.04), mat(0x5b3d1e));
        door.position.set(0, 0.18, 0.36);
        const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.0, 8), mat(0xd9d2c3));
        silo.position.set(0.62, 0.5, -0.05);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat(PLAYER_COLOR[owner] ?? 0x8b3a2b));
        cap.position.set(0.62, 1.0, -0.05);
        barn.add(walls, roof, door, silo, cap);
        // Little crop rows beside it
        for (let i = 0; i < 3; i++) {
            const row = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.1), mat(0x7fb24a));
            row.position.set(-0.05, 0.04, 0.6 + i * 0.2);
            barn.add(row);
        }
        barn.scale.setScalar(1.35);
        barn.position.set(-0.85, 0, -0.7);
        barn.rotation.y = Math.PI / 6;
        g.add(barn);
        return g;
    }

    createWoodWallMesh() {
        const g = new THREE.Group();
        const wood = mat(0x8b5a2b);
        const woodDark = mat(0x6e4420);
        const radius = 1.55, n = 16;
        for (let i = 0; i < n; i++) {
            const a = (Math.PI * 2 / n) * i;
            const ph = 1.0 + (i % 3) * 0.12;
            const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, ph, 5), i % 2 ? wood : woodDark);
            pole.position.set(Math.cos(a) * radius, ph / 2, Math.sin(a) * radius);
            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.25, 5), woodDark);
            tip.position.set(Math.cos(a) * radius, ph + 0.12, Math.sin(a) * radius);
            g.add(pole, tip);
        }
        const band = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.05, 4, 16), mat(0x4a3220));
        band.rotation.x = Math.PI / 2;
        band.position.y = 0.55;
        g.add(band);
        return g;
    }
}
