/**
 * Sound effects (generated with ElevenLabs, stored in /sounds as .mp3).
 * Uses Web Audio so several sounds can overlap with low latency.
 * Missing files are skipped silently, so the game never depends on them.
 */
const VOL_KEY = 'hex-sfx-volume';
const MUTE_KEY = 'hex-sfx-muted';

export const SOUNDS = {
    click: 'ui_click', dice: 'dice_roll', turn: 'turn_start', income: 'income',
    move: 'move', recruit: 'recruit', terrain: 'terrain', build: 'build',
    melee: 'melee_hit', arrow: 'arrow', gun: 'gunshot', siege: 'catapult', magic: 'dark_magic',
    death: 'death', capture: 'capture', heal: 'heal', mine: 'explosion', raise: 'raise',
    victory: 'victory', defeat: 'defeat'
};

const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

let ctx = null, master = null;
const buffers = new Map();
const lastPlayed = new Map();
let volume = Number(read(VOL_KEY) ?? 0.7);
let muted = read(MUTE_KEY) === '1';

function ensureCtx() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(ctx.destination);
    loadAll();
    return ctx;
}

function loadAll() {
    Object.values(SOUNDS).forEach(file => {
        if (buffers.has(file)) return;
        buffers.set(file, null);
        fetch(`sounds/${file}.mp3`)
            .then(r => (r.ok ? r.arrayBuffer() : Promise.reject()))
            .then(b => ctx.decodeAudioData(b))
            .then(buf => buffers.set(file, buf))
            .catch(() => {});
    });
}

/** Browsers only allow audio after a user gesture: unlock on the first one. */
export function initSfx() {
    const unlock = () => {
        ensureCtx()?.resume?.();
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    // Soft click on every button
    document.addEventListener('click', (e) => {
        if (e.target.closest('button, .faction-btn, .icon-pack')) play('click', { volume: 0.45 });
    }, true);
}

/** Play a sound by key. opts: volume (0..1), delay (seconds), rate (pitch). */
export function play(key, opts = {}) {
    const c = ensureCtx();
    if (!c || muted) return;
    const file = SOUNDS[key] || key;
    const buf = buffers.get(file);
    if (!buf) return;
    // The same sound twice within 60 ms is just noise
    const now = performance.now();
    if (now - (lastPlayed.get(file) || 0) < 60) return;
    lastPlayed.set(file, now);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (opts.rate ?? 1) * (0.96 + Math.random() * 0.08);
    const g = c.createGain();
    g.gain.value = opts.volume ?? 1;
    src.connect(g).connect(master);
    src.start(c.currentTime + (opts.delay || 0));
}

export function getVolume() { return volume; }
export function isMuted() { return muted; }

export function setVolume(v) {
    volume = Math.max(0, Math.min(1, v));
    store(VOL_KEY, String(volume));
    if (master && !muted) master.gain.value = volume;
}

export function setMuted(m) {
    muted = !!m;
    store(MUTE_KEY, muted ? '1' : '0');
    if (master) master.gain.value = muted ? 0 : volume;
}
