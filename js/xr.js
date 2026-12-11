import * as THREE from 'three';

/**
 * Mixed reality mode for Meta Quest (WebXR "immersive-ar" with passthrough).
 *
 * The whole island is shrunk to tabletop size and anchored on a real surface.
 * Point with a controller or hand and pull the trigger / pinch to play. A
 * floating panel mirrors the game's HTML interface (turn, resources, buttons),
 * so every action keeps going through the same code as the flat version.
 */

const PANEL_W = 1024, PANEL_H = 680;
const PANEL_SIZE = [0.5, 0.5 * PANEL_H / PANEL_W];
const START_SCALE = 0.017;        // the 35-unit beach becomes ~60 cm wide
const ISLAND_BOTTOM = 3.9;        // world units from y=0 down to the bottom of the beach

export class XRMode {
    constructor(renderer, gameState) {
        this.r = renderer;            // our Renderer
        this.gs = gameState;
        this.gl = renderer.renderer;  // THREE.WebGLRenderer
        this.session = null;
        this.buttons = [];
        this.lastPanelKey = '';
    }

    static async supported() {
        try { return !!navigator.xr && await navigator.xr.isSessionSupported('immersive-ar'); }
        catch { return false; }
    }

    // ------------------------------------------------------------------ session
    async start() {
        if (this.session) return;
        const session = await navigator.xr.requestSession('immersive-ar', {
            requiredFeatures: ['local-floor'],
            optionalFeatures: ['hit-test', 'hand-tracking'],
        });
        this.session = session;
        this.enterScene();
        this.gl.xr.enabled = true;
        this.gl.xr.setReferenceSpaceType('local-floor');
        await this.gl.xr.setSession(session);
        session.addEventListener('end', () => this.exitScene());

        // hit test from the head: where you look is where the board goes
        this.hitSource = null;
        if (session.enabledFeatures?.includes?.('hit-test') !== false && session.requestHitTestSource) {
            try {
                const viewer = await session.requestReferenceSpace('viewer');
                this.hitSource = await session.requestHitTestSource({ space: viewer });
            } catch { this.hitSource = null; }
        }
        this.setupControllers();
        this.placing = true;
        this.r.xrFrame = (frame) => this.onFrame(frame);
    }

    end() { this.session?.end(); }

    enterScene() {
        const scene = this.r.scene;
        // Everything in the scene goes into one group we can scale and move
        this.root = new THREE.Group();
        this.root.name = 'xr-root';
        this.moved = [...scene.children];
        for (const o of this.moved) this.root.add(o);
        scene.add(this.root);
        this.root.scale.setScalar(START_SCALE);
        this.root.visible = false;

        this.saved = {
            background: scene.background, fog: scene.fog, shadows: this.gl.shadowMap.enabled,
            sea: this.r.sea.visible, clouds: this.r.clouds?.map(c => c.visible),
            clear: this.gl.getClearAlpha(),
        };
        scene.background = null;
        scene.fog = null;
        this.gl.setClearColor(0x000000, 0);
        this.gl.shadowMap.enabled = false;
        this.r.sea.visible = false;
        this.r.clouds?.forEach(c => { c.visible = false; });
        this.r.controls.enabled = false;

        // aiming reticle while placing the board
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.14, 6).rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9 }));
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.3, 6).rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.12 }));
        this.reticle = new THREE.Group();
        this.reticle.add(ring, disc);
        this.reticle.visible = false;
        scene.add(this.reticle);

        // floating panel
        this.canvas = document.createElement('canvas');
        this.canvas.width = PANEL_W; this.canvas.height = PANEL_H;
        this.ctx = this.canvas.getContext('2d');
        this.tex = new THREE.CanvasTexture(this.canvas);
        this.tex.colorSpace = THREE.SRGBColorSpace;
        this.panel = new THREE.Mesh(new THREE.PlaneGeometry(...PANEL_SIZE),
            new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false }));
        this.panel.name = 'xr-panel';
        scene.add(this.panel);
        this.drawPanel(true);
        document.body.classList.add('xr-active');
    }

    exitScene() {
        const scene = this.r.scene;
        for (const o of this.moved) scene.add(o);
        scene.remove(this.root, this.reticle, this.panel);
        for (const c of this.controllers || []) scene.remove(c.grip, c.ray);
        scene.background = this.saved.background;
        scene.fog = this.saved.fog;
        this.gl.setClearColor(0x000000, this.saved.clear);
        this.gl.shadowMap.enabled = this.saved.shadows;
        this.r.sea.visible = this.saved.sea;
        this.r.clouds?.forEach((c, i) => { c.visible = this.saved.clouds[i]; });
        this.r.controls.enabled = true;
        this.gl.xr.enabled = false;
        this.r.xrFrame = null;
        this.hitSource?.cancel?.();
        this.session = null;
        this.gs.handleHexHover(null);
        document.body.classList.remove('xr-active');
        this.r.onWindowResize();
    }

    // ------------------------------------------------------------------ controllers & hands
    setupControllers() {
        this.controllers = [0, 1].map((i) => {
            const ray = this.gl.xr.getController(i);
            const grip = this.gl.xr.getControllerGrip(i);
            const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
            const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 }));
            line.scale.z = 0.6;
            ray.add(line);
            const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
            dot.visible = false;
            this.r.scene.add(dot);
            const c = { ray, grip, line, dot, active: false };
            ray.addEventListener('connected', (e) => { c.active = true; c.hand = !!e.data.hand; });
            ray.addEventListener('disconnected', () => { c.active = false; });
            ray.addEventListener('selectstart', () => { this.focus = c; });
            ray.addEventListener('select', () => this.onSelect(c));
            this.r.scene.add(ray, grip);
            return c;
        });
        this.focus = this.controllers[1];
    }

    aim(c) {
        const rc = new THREE.Raycaster();
        const m = c.ray.matrixWorld;
        rc.ray.origin.setFromMatrixPosition(m);
        rc.ray.direction.set(0, 0, -1).transformDirection(m);
        return rc;
    }

    onSelect(c) {
        if (this.placing) {
            this.placeBoard(c);
            return;
        }
        const rc = this.aim(c);
        const p = rc.intersectObject(this.panel, false)[0];
        if (p) { this.clickPanel(p.uv); return; }
        const hex = this.r.pickHex(rc);
        if (hex) this.gs.handleHexClick(hex);
    }

    // ------------------------------------------------------------------ placing the board
    placeBoard(c) {
        const cam = this.gl.xr.getCamera();
        const head = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
        let spot;
        if (this.reticle.visible) spot = this.reticle.position.clone();
        else {
            // no surface found: half a meter in front, at desk height
            const fwd = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld).setY(0).normalize();
            spot = head.clone().addScaledVector(fwd, 0.55);
            spot.y = Math.max(0.55, head.y - 0.45);
        }
        this.anchor = spot;
        this.root.visible = true;
        this.reticle.visible = false;
        this.placing = false;
        this.faceBoardTo(head);
        this.layout();
    }

    /** Turn the island so your own base is the side closest to you. */
    faceBoardTo(head) {
        const toYou = head.clone().sub(this.anchor).setY(0);
        if (toYou.lengthSq() < 1e-6) toYou.set(0, 0, 1);
        toYou.normalize();
        this.away = toYou.clone().negate();
        // player 1's base is at -z and player 2's at +z (local): turn that side towards you
        this.yaw = (this.gs.localPlayer || 1) === 2 ? Math.atan2(toYou.x, toYou.z) : Math.atan2(-toYou.x, -toYou.z);
    }

    layout() {
        const s = this.root.scale.x;
        this.root.position.copy(this.anchor).add(new THREE.Vector3(0, ISLAND_BOTTOM * s, 0));
        this.root.rotation.set(0, this.yaw, 0);
        // the panel floats behind the island, tilted towards you
        this.panel.position.copy(this.anchor).addScaledVector(this.away, 18 * s + 0.08).add(new THREE.Vector3(0, 0.28, 0));
        const target = this.anchor.clone().addScaledVector(this.away, -1);
        this.panel.lookAt(target.x, this.panel.position.y - 0.12, target.z);
    }

    // ------------------------------------------------------------------ every frame
    onFrame(frame) {
        if (!this.session) return;
        if (this.placing && this.hitSource && frame) {
            const ref = this.gl.xr.getReferenceSpace();
            const hits = frame.getHitTestResults(this.hitSource);
            if (hits.length) {
                const pose = hits[0].getPose(ref);
                if (pose) {
                    this.reticle.visible = true;
                    this.reticle.position.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
                }
            } else this.reticle.visible = false;
        }
        // pointing: hover over the panel or the board
        let hovered = null;
        for (const c of this.controllers) {
            if (!c.active) { c.dot.visible = false; continue; }
            const rc = this.aim(c);
            let dist = 0.6;
            let point = null;
            const p = this.placing ? null : rc.intersectObject(this.panel, false)[0];
            if (p) { dist = p.distance; point = p.point; }
            else if (!this.placing && this.root.visible) {
                const hits = rc.intersectObjects([...this.r.hexGroup.children, ...this.r.unitGroup.children], true);
                if (hits[0]) { dist = hits[0].distance; point = hits[0].point; }
                if (c === this.focus) hovered = this.r.pickHex(rc);
            }
            c.line.scale.z = dist;
            c.dot.visible = !!point;
            if (point) c.dot.position.copy(point);
        }
        if (!this.placing && hovered !== this.gs.hoveredHex) this.gs.handleHexHover(hovered);
        this.drawPanel();
    }

    // ------------------------------------------------------------------ panel
    /** Visible text of an element, with icon images turned back into emoji. */
    text(el) {
        if (!el) return '';
        const c = el.cloneNode(true);
        c.querySelectorAll('[data-e]').forEach(i => i.replaceWith(document.createTextNode(i.dataset.e)));
        return (c.innerText ?? c.textContent ?? '').replace(/\s+/g, ' ').trim();
    }

    visible(el) {
        return !!el && !el.classList.contains('hidden') && el.offsetParent !== null;
    }

    /** What the panel should show: mirrors the HTML interface. */
    collect() {
        const $ = (id) => document.getElementById(id);
        const lines = [];
        const groups = [];
        const lp = this.gs.localPlayer || this.gs.currentPlayer || 1;
        lines.push({ big: true, t: this.text($('turn-indicator')) });
        lines.push({ t: [this.text($('turn-counter')), this.text($('phase-indicator')), this.text($('mode-indicator'))].filter(Boolean).join('   ·   ') });
        const res = ['wood', 'stone', 'pasture'].map(k => `${{ wood: '🪵', stone: '🪨', pasture: '🌾' }[k]} ${this.text($(`p${lp}-${k}`))}`).join('    ');
        lines.push({ t: `Your resources:  ${res}` });

        const over = $('game-over-overlay');
        if (this.visible(over)) {
            lines.push({ big: true, t: this.text($('winner-announcement')) });
            groups.push([...over.querySelectorAll('button')]);
            return { lines, groups };
        }
        const dice = $('dice-popup');
        if (this.visible(dice)) {
            lines.push({ t: `🎲 ${this.text($('dice-result'))} ${this.text($('dice-note'))}` });
            groups.push([{ label: 'OK', click: () => dice.click() }]);
        }
        const banner = $('turn-banner');
        if (this.visible(banner)) lines.push({ t: this.text(banner) });
        const free = $('free-unit-selector');
        if (this.visible(free)) {
            lines.push({ t: 'Pick your free starting unit and bonus:' });
            groups.push([...free.querySelectorAll('.unit-options button')]);
            groups.push([...free.querySelectorAll('.bonus-options button')]);
        }
        const terr = $('terrain-selector');
        if (this.visible(terr)) {
            lines.push({ t: 'Choose the terrain for this tile:' });
            groups.push([...terr.querySelectorAll('button')]);
        }
        const ud = $('unit-details');
        if (this.visible(ud)) {
            lines.push({ t: `${this.text($('ud-name'))}   ❤️ ${this.text($('ud-hp'))}  ⚔️ ${this.text($('ud-atk'))}  🎯 ${this.text($('ud-rng'))}  🦶 ${this.text($('ud-mov'))}` });
            const st = this.text($('ud-status'));
            if (st) lines.push({ t: st, small: true });
        }
        const log = $('message-log');
        const last = log?.lastElementChild;
        if (last) lines.push({ t: this.text(last), small: true, dim: true });

        const build = [...document.querySelectorAll('#build-menu button')].filter(b => b.offsetParent !== null);
        if (build.length) groups.push(build);
        const act = [...document.querySelectorAll('#action-bar > button')].filter(b => b.offsetParent !== null && b.id !== 'btn-ar');
        groups.push([
            ...act,
            { label: '📍 Move', click: () => { this.placing = true; this.root.visible = false; } },
            { label: '⟲', click: () => { this.yaw += Math.PI / 6; this.layout(); } },
            { label: '−', click: () => this.zoom(1 / 1.15) },
            { label: '+', click: () => this.zoom(1.15) },
            { label: '✖ Exit AR', click: () => this.end() },
        ]);
        return { lines, groups };
    }

    zoom(f) {
        const s = THREE.MathUtils.clamp(this.root.scale.x * f, 0.008, 0.04);
        this.root.scale.setScalar(s);
        this.layout();
    }

    drawPanel(force = false) {
        const now = performance.now();
        if (!force && now - (this._lastDraw || 0) < 150) return;
        this._lastDraw = now;
        const { lines, groups } = this.placing
            ? { lines: [{ big: true, t: 'Look at a table' }, { t: 'Point at a flat surface and pinch (or pull the trigger) to place the island.' }], groups: [[{ label: '✖ Exit AR', click: () => this.end() }]] }
            : this.collect();
        const items = groups.map(g => g.map(b => (b instanceof HTMLElement
            ? { label: this.text(b) || b.title || '…', click: () => b.click(), disabled: b.disabled, on: b.classList.contains('selected') || b.classList.contains('active') }
            : b)));
        const key = JSON.stringify([lines, items.map(g => g.map(b => [b.label, b.disabled, b.on]))]);
        if (key === this.lastPanelKey && !force) return;
        this.lastPanelKey = key;

        const g = this.ctx;
        g.clearRect(0, 0, PANEL_W, PANEL_H);
        g.fillStyle = 'rgba(16, 24, 44, 0.9)';
        roundRect(g, 0, 0, PANEL_W, PANEL_H, 36); g.fill();
        g.strokeStyle = 'rgba(255, 209, 102, 0.8)'; g.lineWidth = 4; g.stroke();
        let y = 70;
        g.textBaseline = 'alphabetic';
        for (const l of lines) {
            g.fillStyle = l.dim ? '#aab3cf' : l.big ? '#ffd166' : '#eef1fb';
            g.font = `${l.big ? '700 46px' : l.small ? '500 26px' : '600 31px'} system-ui, sans-serif`;
            y = wrap(g, l.t, 40, y, PANEL_W - 80, l.big ? 52 : l.small ? 32 : 38) + (l.big ? 14 : 8);
            if (y > PANEL_H * 0.6) break;
        }
        // buttons, one row per group, wrapping
        this.buttons = [];
        let by = Math.max(y + 10, PANEL_H * 0.42);
        g.font = '600 28px system-ui, sans-serif';
        const rowsFrom = (grp) => {
            let x = 40;
            for (const b of grp) {
                const w = Math.min(PANEL_W - 80, Math.max(90, g.measureText(b.label).width + 40));
                if (x + w > PANEL_W - 40) { x = 40; by += 78; }
                this.buttons.push({ ...b, x, y: by, w, h: 64 });
                x += w + 14;
            }
            by += 78;
        };
        items.forEach(rowsFrom);
        for (const b of this.buttons) {
            g.fillStyle = b.disabled ? 'rgba(255,255,255,0.08)' : b.on ? '#ffd166' : 'rgba(255,255,255,0.18)';
            roundRect(g, b.x, b.y, b.w, b.h, 16); g.fill();
            g.fillStyle = b.disabled ? '#6d7591' : b.on ? '#1d2440' : '#ffffff';
            g.textAlign = 'center';
            g.fillText(b.label, b.x + b.w / 2, b.y + 43, b.w - 16);
            g.textAlign = 'left';
        }
        this.tex.needsUpdate = true;
    }

    clickPanel(uv) {
        const x = uv.x * PANEL_W, y = (1 - uv.y) * PANEL_H;
        const b = this.buttons.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
        if (b && !b.disabled) {
            b.click();
            this.drawPanel(true);
        }
    }
}

function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
}

function wrap(g, text, x, y, maxW, lh) {
    const words = String(text || '').split(' ');
    let line = '';
    for (const w of words) {
        const t = line ? `${line} ${w}` : w;
        if (g.measureText(t).width > maxW && line) {
            g.fillText(line, x, y);
            line = w;
            y += lh;
        } else line = t;
    }
    if (line) { g.fillText(line, x, y); y += lh; }
    return y;
}
