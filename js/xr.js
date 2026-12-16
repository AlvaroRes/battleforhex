import * as THREE from 'three';
import { richParts } from './icons.js';

/**
 * Mixed reality mode for Meta Quest (WebXR "immersive-ar" with passthrough).
 *
 * The whole island is shrunk to tabletop size and anchored on a real surface.
 * Point with a controller or hand and pull the trigger / pinch to play. A
 * floating panel mirrors the game's HTML interface (turn, resources, buttons),
 * so every action keeps going through the same code as the flat version.
 */

const PANEL_W = 1024, PANEL_H = 1200;           // canvas; only the used height is shown
const PANEL_SIZE = [0.5, 0.5 * PANEL_H / PANEL_W];
const START_SCALE = 0.017;        // the 35-unit beach becomes ~60 cm wide
const ISLAND_BOTTOM = 3.9;        // world units from y=0 down to the bottom of the beach

export class XRMode {
    constructor(renderer, gameState, hooks = {}) {
        this.r = renderer;            // our Renderer
        this.gs = gameState;
        this.hooks = hooks;           // { inGame(), toMenu(), rematch(), onEnd() }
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
        this.hooks.onEnd?.();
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
        rc.camera = this.gl.xr.getCamera();      // sprites (unit labels) need it to be hit-tested
        return rc;
    }

    onSelect(c) {
        try { this.select(c); } catch (e) { console.error('XR select', e); }
    }

    select(c) {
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
        this.panel.position.copy(this.anchor).addScaledVector(this.away, 18 * s + 0.08).add(new THREE.Vector3(0, 0.08, 0));
        this.panelBaseY = this.panel.position.y;
        this.panel.position.y += PANEL_SIZE[1] * (this.panel.scale.y || 1) / 2;
        const target = this.anchor.clone().addScaledVector(this.away, -1);
        this.panel.lookAt(target.x, this.panel.position.y - 0.15, target.z);
    }

    // ------------------------------------------------------------------ every frame
    onFrame(frame) {
        if (!this.session) return;
        // one bad frame must never stop the headset's render loop
        try { this.frameStep(frame); } catch (e) {
            if (!this._warned) { this._warned = true; console.error('XR frame', e); }
        }
    }

    frameStep(frame) {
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

    /** Short label for a button: menu cards carry a long description we leave out. */
    label(b) {
        const cost = b.querySelector('.unit-cost');
        if (cost) {   // recruit / build buttons: icon + name, then the price
            const c = b.cloneNode(true);
            c.querySelector('.unit-cost')?.remove();
            const price = [...cost.querySelectorAll('.cost-chip')].map(x => this.text(x)).join(' ');
            return `${this.text(c)}  ${price}`.trim();
        }
        const icon = b.querySelector('.mode-icon, .f-icon');
        const name = b.querySelector('b:not(.cost-chip), .f-name');
        if (name) return `${icon ? this.text(icon) + ' ' : ''}${this.text(name)}`.trim();
        return this.text(b) || b.title || '…';
    }

    visible(el) {
        return !!el && !el.classList.contains('hidden') && el.offsetParent !== null;
    }

    /** What the panel should show: mirrors the HTML interface. */
    collectMenu() {
        const $ = (id) => document.getElementById(id);
        const lines = [{ big: true, t: '⚔️ The Battle for Hex' }];
        const groups = [];
        const all = (sel) => [...document.querySelectorAll(sel)];
        if (this.visible($('solo-setup'))) {
            lines.push({ t: 'Play vs CPU: choose and press Start.', small: true });
            groups.push({ title: 'Difficulty', items: all('#solo-difficulty .mode-card') });
            groups.push({ title: 'Game type', items: all('#solo-modes .mode-card') });
            groups.push({ title: 'Your faction', items: all('#solo-my-faction .faction-btn') });
            groups.push({ title: 'CPU faction', items: all('#solo-cpu-faction .faction-btn') });
            groups.push({ items: [$('btn-solo-back'), { label: '▶ Start game', click: () => $('btn-solo-start').click(), primary: true }] });
        } else {
            lines.push({ t: 'Mixed reality edition. Pick your faction and play against the computer.', small: true });
            groups.push({ title: 'Your faction', items: all('#faction-picker .faction-btn') });
            groups.push({ items: [{ label: '🤖 Play vs CPU', click: () => document.querySelector('.btn-solo')?.click(), primary: true }] });
        }
        groups.push({ items: this.boardTools(false) });
        return { lines, groups };
    }

    boardTools(inGame) {
        return [
            ...(inGame && this.hooks.toMenu ? [{ label: '🏠 Menu', click: () => this.hooks.toMenu() }] : []),
            { label: '📍 Move', click: () => { this.placing = true; this.root.visible = false; } },
            { label: '⟲', click: () => { this.yaw += Math.PI / 6; this.layout(); } },
            { label: '−', click: () => this.zoom(1 / 1.15) },
            { label: '+', click: () => this.zoom(1.15) },
            { label: '✖ Exit', click: () => this.end() },
        ];
    }

    collect() {
        if (this.hooks.inGame && !this.hooks.inGame()) return this.collectMenu();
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
            groups.push([
                ...(this.hooks.rematch ? [{ label: '↻ Play again', click: () => this.hooks.rematch(), primary: true }] : []),
                ...(this.hooks.toMenu ? [{ label: '🏠 Menu', click: () => this.hooks.toMenu() }] : []),
                { label: '✖ Exit', click: () => this.end() },
            ]);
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
            lines.push({ t: 'Pick a free unit AND a starting bonus, then point at a tile of your territory.' });
            groups.push({ title: '1 · Free unit', items: [...free.querySelectorAll('.unit-options:not(.bonus-options) button')] });
            groups.push({ title: '2 · Starting bonus', items: [...free.querySelectorAll('.bonus-options button')] });
        }
        const terr = $('terrain-selector');
        if (this.visible(terr)) {
            lines.push({ t: 'Choose the terrain for this tile:' });
            groups.push([...terr.querySelectorAll('button')]);
        }
        if (this.gs.phase === 'FREE_UNIT' && this.gs.freeUnitType && this.gs.freeBonus && this.gs.isMyTurn?.()) {
            lines.push({ t: '3 · Point at a tile of your territory and pinch to place your unit.', big: false });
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
        groups.push(act);
        groups.push(this.boardTools(true));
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
            ? { lines: [{ big: true, t: 'Look at a table' }, { t: 'Point at a flat surface and pinch (or pull the trigger) to place the island.' }], groups: [[{ label: '✖ Exit', click: () => this.end() }]] }
            : this.collect();
        const norm = groups.map(g => (Array.isArray(g) ? { items: g } : g)).filter(g => g.items.length);
        const items = norm.map(g => g.items.filter(Boolean).map(b => (b instanceof HTMLElement
            ? { label: this.label(b), click: () => b.click(), disabled: b.disabled, on: b.classList.contains('selected') || b.classList.contains('active') || b.classList.contains('chosen') }
            : b)));
        const titles = norm.map(g => g.title || '');
        const key = JSON.stringify([lines, titles, items.map(g => g.map(b => [b.label, b.disabled, b.on]))]);
        if (key === this.lastPanelKey && !force && !this.iconsPending) return;
        this.lastPanelKey = key;
        this.iconsPending = false;

        const g = this.ctx;
        g.clearRect(0, 0, PANEL_W, PANEL_H);
        let y = 70;
        g.textBaseline = 'alphabetic';
        for (const l of lines) {
            g.fillStyle = l.dim ? '#aab3cf' : l.big ? '#ffd166' : '#eef1fb';
            const px = l.big ? 46 : l.small ? 26 : 31;
            g.font = `${l.big ? 700 : l.small ? 500 : 600} ${px}px system-ui, sans-serif`;
            y = wrap(g, l.t, 40, y, PANEL_W - 80, l.big ? 52 : l.small ? 32 : 38, px, this) + (l.big ? 14 : 8);
            if (y > PANEL_H * 0.55) break;
        }
        // buttons, one row per group, wrapping
        this.buttons = [];
        let by = y + 10;
        const rowsFrom = (grp, gi) => {
            if (titles[gi]) {
                g.font = '700 24px system-ui, sans-serif';
                g.fillStyle = '#c9b88f';
                g.fillText(titles[gi].toUpperCase(), 40, by + 22);
                by += 34;
            }
            g.font = '600 28px system-ui, sans-serif';
            let x = 40;
            for (const b of grp) {
                const w = Math.min(PANEL_W - 80, Math.max(90, richWidth(g, b.label, 28) + 40));
                if (x + w > PANEL_W - 40) { x = 40; by += 78; }
                this.buttons.push({ ...b, x, y: by, w, h: 64 });
                x += w + 14;
            }
            by += 78;
        };
        items.forEach(rowsFrom);
        for (const b of this.buttons) {
            g.fillStyle = b.disabled ? 'rgba(255,255,255,0.08)' : b.on ? '#ffd166' : b.primary ? '#2f9e5b' : 'rgba(255,255,255,0.18)';
            roundRect(g, b.x, b.y, b.w, b.h, 16); g.fill();
            g.fillStyle = b.disabled ? '#6d7591' : b.on ? '#1d2440' : '#ffffff';
            g.font = '600 28px system-ui, sans-serif';
            richText(g, b.label, b.x + b.w / 2, b.y + 43, 28, 'center', this);
        }
        // background behind everything, only as tall as the content
        const used = Math.min(PANEL_H, Math.max(by + 20, 360));
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = 'rgba(16, 24, 44, 0.92)';
        roundRect(g, 0, 0, PANEL_W, used, 36); g.fill();
        g.globalCompositeOperation = 'source-over';
        g.strokeStyle = 'rgba(255, 209, 102, 0.8)'; g.lineWidth = 4;
        roundRect(g, 2, 2, PANEL_W - 4, used - 4, 34); g.stroke();
        this.used = used;
        const k = used / PANEL_H;
        this.tex.repeat.set(1, k);
        this.tex.offset.set(0, 1 - k);
        this.panel.scale.y = k;
        this.panel.position.y = this.panelBaseY + PANEL_SIZE[1] * k / 2 || this.panel.position.y;
        this.tex.needsUpdate = true;
    }

    clickPanel(uv) {
        const x = uv.x * PANEL_W, y = (1 - uv.y) * (this.used || PANEL_H);
        const b = this.buttons.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
        if (b && !b.disabled) {
            try { b.click(); } catch (e) { console.error('XR panel', e); }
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

/** Width of text where game emoji are drawn as icon images. */
function richWidth(g, text, px) {
    return richParts(text).reduce((w, p) => w + (p.img ? px * 1.15 + 4 : g.measureText(p.t).width), 0);
}

/** Draws text with the game's icon images instead of emoji (the headset font lacks many). */
function richText(g, text, x, y, px, align, owner) {
    const parts = richParts(text);
    let cx = align === 'center' ? x - richWidth(g, text, px) / 2 : x;
    const size = px * 1.15;
    g.textAlign = 'left';
    for (const p of parts) {
        if (p.img) {
            if (p.img.complete && p.img.naturalWidth) g.drawImage(p.img, cx + 2, y - size * 0.8, size, size);
            else if (owner) owner.iconsPending = true;      // redraw once it loads
            cx += size + 4;
        } else {
            g.fillText(p.t, cx, y);
            cx += g.measureText(p.t).width;
        }
    }
}

function wrap(g, text, x, y, maxW, lh, px, owner) {
    const words = String(text || '').split(' ');
    let line = '';
    for (const w of words) {
        const t = line ? `${line} ${w}` : w;
        if (richWidth(g, t, px) > maxW && line) {
            richText(g, line, x, y, px, 'left', owner);
            line = w;
            y += lh;
        } else line = t;
    }
    if (line) { richText(g, line, x, y, px, 'left', owner); y += lh; }
    return y;
}
