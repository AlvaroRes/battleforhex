// Parchment icon set ("style C"): ink glyphs on an old-paper medallion.
// The game text keeps using emoji as identifiers (constants, events, tutorial);
// this module swaps every known emoji for its medallion when it reaches the
// screen, both in the DOM (MutationObserver) and on canvas labels.

// ---- Glyphs: 24x24, ink strokes (currentColor). `F` marks filled parts. ----
const G = {
    wood: '<path d="M5 8h13a3.5 4 0 010 8H5a3.5 4 0 010-8z"/><ellipse cx="18" cy="12" rx="2.2" ry="3.2"/><circle cx="18" cy="12" r=".8"/><path d="M6 11h7M8 14h6"/>',
    stone: '<path d="M4 17l2-8 6-4 7 3 2 8-6 3z"/><path d="M6 9l6 3 7-4M12 12l3 8"/>',
    wheat: '<path d="M12 21V6"/><path d="M12 9c-3-1-4-3-4-5 2 0 4 1 4 4M12 9c3-1 4-3 4-5-2 0-4 1-4 4M12 14c-3-1-4-3-4-5 2 0 4 1 4 4M12 14c3-1 4-3 4-5-2 0-4 1-4 4"/>',
    mountain: '<path d="M2 20l7-12 4 6 3-4 6 10z"/><path d="M7.3 11l1.7 2 1.5-1.5"/>',
    pine: '<path d="M12 2l5 7h-3l5 6h-4l4 5H5l4-5H5l5-6H7z"/><path d="M12 20v2"/>',
    tree: '<circle cx="12" cy="9" r="6"/><path d="M12 15v7M9 22h6M12 18l-3-2M12 17l3-2"/>',
    shield: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M12 7v10M8 11h8"/>',
    bow: '<path d="M7 3c8 3 11 10 7 18"/><path d="M7 3l7 18"/><path d="M4 12h14"/><path d="M15 9l3 3-3 3"/><path d="M4 12l-1.5-2M4 12l-1.5 2"/>',
    swords: '<path d="M4 4l11 11M4 4h4M4 4v4"/><path d="M20 4L9 15M20 4h-4M20 4v4"/><path d="M13 17l4 4M11 17l-4 4M7 13l-3 3M17 13l3 3"/>',
    dagger: '<path d="M18 3l-9 9 3 3 9-9V3z"/><path d="M7 11l6 6M9 15l-5 5"/>',
    bolt: '<path d="M13 2L5 14h6l-2 8 9-13h-6z"/>',
    castle: '<path d="M5 21V9h2V6h2v3h2V6h2v3h2V6h2v3h2v12z"/><path d="M10 21v-5a2 2 0 014 0v5"/>',
    axe: '<path d="M8 21L15 6"/><path d="M13 4c3 0 7 2 8 6l-5-1-2 3c-3-1-4-5-1-8z"/>',
    skull: '<path d="M6 11a6 6 0 1112 0v3l-2 1v3H8v-3l-2-1z"/><circle cx="9.5" cy="11" r="1.4" F/><circle cx="14.5" cy="11" r="1.4" F/><path d="M11 18v-2M13 18v-2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/><circle cx="12" cy="12" r="6.5"/>',
    anchor: '<path d="M12 4v16"/><circle cx="12" cy="5" r="1.6"/><path d="M8 8h8"/><path d="M5 14c0 4 3 6 7 6s7-2 7-6"/><path d="M5 14l-1.5 2M19 14l1.5 2"/>',
    ogre: '<path d="M5 10c0-4 3-7 7-7s7 3 7 7v4c0 4-3 7-7 7s-7-3-7-7z"/><path d="M8 9l3 1M16 9l-3 1"/><path d="M8.5 16l1-2M15.5 16l-1-2M9 17h6"/>',
    wolf: '<path d="M4 4l4 5h8l4-5-1 8c0 5-3 8-7 9-4-1-7-4-7-9z"/><path d="M9 12l1.5 1M15 12l-1.5 1"/><path d="M11 17h2l-1 1.5z" F/>',
    leaf: '<path d="M5 19C5 10 11 4 20 4c0 9-6 15-15 15z"/><path d="M5 19l9-9"/>',
    wings: '<path d="M12 8v12"/><circle cx="12" cy="6" r="2"/><path d="M11 11C7 6 3 7 3 11s4 5 8 3M13 11c4-5 8-4 8 0s-4 5-8 3"/>',
    wizard: '<path d="M12 2L7 15h10z"/><path d="M4 15h16"/><path d="M9 15c0 4 1.5 6 3 6s3-2 3-6"/><circle cx="12" cy="9" r=".8" F/>',
    bone: '<path d="M7 7l10 10"/><circle cx="5.5" cy="7" r="2"/><circle cx="7" cy="5.5" r="2"/><circle cx="18.5" cy="17" r="2"/><circle cx="17" cy="18.5" r="2"/>',
    ghost: '<path d="M6 21V10a6 6 0 0112 0v11l-2-2-2 2-2-2-2 2-2-2z"/><circle cx="9.5" cy="10" r="1.2" F/><circle cx="14.5" cy="10" r="1.2" F/>',
    wrench: '<path d="M15 3a5 5 0 00-4.5 7L3 17.5 6.5 21l7.5-7.5A5 5 0 0021 9l-3 3-3-1-1-3 3-3a5 5 0 00-2-2z"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" F/>',
    pick: '<path d="M4 20L14 10"/><path d="M5 6c5-3 11-3 15 0-3-1-6-1-9 1l2 2 1 1c2-3 2-6 1-9 3 4 3 10 0 15"/>',
    burst: '<path d="M12 2l2 6 6-3-3 6 6 2-6 2 3 6-6-3-2 6-2-6-6 3 3-6-6-2 6-2-3-6 6 3z"/>',
    sack: '<path d="M9 7h6l-1-3H10z"/><path d="M9 7C5 10 4 14 5 18c1 2 3 3 7 3s6-1 7-3c1-4 0-8-4-11"/><path d="M10 13h4M12 11v6"/>',
    bricks: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/>',
    palisade: '<path d="M5 21V6l1.5-3L8 6v15M10.5 21V5L12 2l1.5 3v16M16 21V6l1.5-3L19 6v15"/><path d="M4 10h16M4 16h16"/>',
    barn: '<path d="M3 11l9-7 9 7v10H3z"/><path d="M9 21v-6h6v6M9 15l6 6M15 15l-6 6"/><path d="M10 10h4"/>',
    crown: '<path d="M3 18L2 7l5 4 5-7 5 7 5-4-1 11z"/><path d="M3 21h18"/>',
    die: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="8.5" r="1.3" F/><circle cx="15.5" cy="15.5" r="1.3" F/><circle cx="12" cy="12" r="1.3" F/><circle cx="15.5" cy="8.5" r="1.3" F/><circle cx="8.5" cy="15.5" r="1.3" F/>',
    bomb: '<circle cx="10.5" cy="14" r="6.5"/><path d="M15 9.5l2-2"/><path d="M17 7.5c.5-2 2-3 3.5-3"/><path d="M20 2v1.5M22 4.5h-1.5M21.5 2.5l-1 1"/><path d="M8 12a3 3 0 012-2"/>',
    cross: '<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5z"/>',
    heart: '<path d="M12 20s-8-5-8-11a4.5 4.5 0 018-2.5A4.5 4.5 0 0120 9c0 6-8 11-8 11z"/>',
    boot: '<path d="M7 3h6v8l6 3c1.5.7 2 2 2 3v2H4v-3l3-2z"/><path d="M4 21h17M9 7h4"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="1" F/>',
    crate: '<rect x="3" y="5" width="18" height="15" rx="1"/><path d="M3 9h18M8 9v11M16 9v11M8 14h8"/>',
    zzz: '<path d="M4 7h5l-5 6h5M12 4h4l-4 5h4M14 13h6l-6 7h6"/>',
    check: '<path d="M4 12l5 5L20 6"/>',
    flag: '<path d="M5 21V3"/><path d="M5 4h12l-3 4 3 4H5"/>',
    stop: '<circle cx="12" cy="12" r="9"/><path d="M6 18L18 6"/>',
    book: '<path d="M12 6c-2-2-6-2-9-1v14c3-1 7-1 9 1 2-2 6-2 9-1V5c-3-1-7-1-9 1z"/><path d="M12 6v14"/>',
    robot: '<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 8V4M10 4h4"/><circle cx="9.5" cy="13" r="1.3" F/><circle cx="14.5" cy="13" r="1.3" F/><path d="M9 16.5h6M3 12v3M21 12v3"/>',
    hands: '<path d="M2 11l4-4 4 2 3-2 4 1 5 3-4 6-3 2-4-2-4-1z"/><path d="M10 9l-2 3c1 1 2 1 3 0l2-2M13 13l2 2M11 15l2 2"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    link: '<path d="M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1"/><path d="M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1"/>',
    share: '<path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7"/>',
    clip: '<rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M9 11h6M9 15h4"/>',
    inbox: '<path d="M12 3v11M8 10l4 4 4-4"/><path d="M3 14h5l1 3h6l1-3h5v6H3z"/>',
    letter: '<rect x="3" y="6" width="18" height="13" rx="1"/><path d="M3 7l9 7 9-7"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    trophy: '<path d="M7 4h10v5a5 5 0 01-10 0z"/><path d="M7 6H4c0 3 1 5 3 5M17 6h3c0 3-1 5-3 5M12 14v4M8 21h8M9 18h6"/>',
    coin: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="5.5"/><path d="M12 9v6"/>',
    drop: '<path d="M12 3s6 7 6 11a6 6 0 01-12 0c0-4 6-11 6-11z"/>',
    impact: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l3 3M15 15l3 3M6 18l3-3M15 9l3-3"/>',
    wind: '<path d="M3 9h11a3 3 0 10-3-3M3 15h15a3 3 0 11-3 3M3 12h7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    cycle: '<path d="M20 12a8 8 0 01-14 5M4 12a8 8 0 0114-5"/><path d="M18 3v4h-4M6 21v-4h4"/>',
    warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><circle cx="12" cy="18" r=".9" F/>',
    point: '<path d="M3 12h13M12 7l5 5-5 5"/><path d="M19 7v10"/>',
    chick: '<circle cx="12" cy="9" r="4"/><path d="M6 14c0 4 3 6 6 6s6-2 6-6c0-2-2-3-6-3s-6 1-6 3z"/><path d="M16 9l2 .5-2 .5"/><circle cx="12.5" cy="8" r=".8" F/>',
    dragon: '<path d="M4 20c2-6 5-9 9-9 2-3 5-5 8-5-1 2-2 3-3 4 2 1 3 3 3 5h-4l-2-2-3 3 1 4z"/><circle cx="16" cy="10" r=".8" F/><path d="M8 13L5 8l5 2"/>',
    sparkle: '<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>',
    hourglass: '<path d="M7 3h10M7 21h10"/><path d="M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>',
    pin: '<path d="M12 21s-6-6-6-11a6 6 0 0112 0c0 5-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>'
};

// Ink colors (darkened so they read on parchment)
const INK = {
    brown: '#6b4220', gray: '#4d5560', gold: '#7a5a10', green: '#24613a', red: '#8a2424', violet: '#4b3794',
    blue: '#25477a', navy: '#1f2b4a', olive: '#3f5e1c', purple: '#4a3b66', ochre: '#75501a', maroon: '#6e1f2b',
    teal: '#1f5e5a'
};

// Bright versions of the same colors, for the filled packs
const FILL = {
    brown: '#a86a35', gray: '#8d949e', gold: '#d4a22a', green: '#3f9a5b', red: '#c94a4a', violet: '#7b5fd6',
    blue: '#3d6fb8', navy: '#4a5a86', olive: '#5e8a2c', purple: '#6c5a8e', ochre: '#b07a24', maroon: '#9b2f3c',
    teal: '#2f8a8a'
};

// ---- Icon packs ----
export const ICON_PACKS = {
    emoji: { name: 'Emoji', description: 'The original emoji (they look different on each system)' },
    heraldic: { name: 'Heraldic', description: 'Colored shields with a gold rim' },
    flat: { name: 'Flat', description: 'Rounded colored tiles, very readable on phones' },
    parchment: { name: 'Parchment', description: 'Ink on an old-paper medallion' },
    gem: { name: 'Hex gem', description: 'Faceted hexagons, like the low-poly board' }
};
const PACK_KEY = 'hex-icon-pack';
let pack = 'parchment';
try { const p = localStorage.getItem(PACK_KEY); if (ICON_PACKS[p]) pack = p; } catch { /* storage blocked */ }
export const getIconPack = () => pack;

const shade = (hex, k) => {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.max(0, Math.min(255, Math.round(c * k)));
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

/** Frame + glyph placement for each pack. */
function frame(p, key, glyph) {
    const c = FILL[key] || FILL.navy;
    const g = (t, sw, color) => `<g transform="${t}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" style="color:${color}">${glyph}</g>`;
    if (p === 'heraldic') {
        return '<svg class="ic" viewBox="0 0 44 48" aria-hidden="true">' +
            `<path d="M22 2l18 6v13c0 13-8 21-18 25C12 42 4 34 4 21V8z" fill="${c}" stroke="#e8c25a" stroke-width="2.8"/>` +
            '<path d="M22 6l14 4.7V21c0 10.5-6.3 17-14 20.5" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="2"/>' +
            g('translate(6.4 7.4) scale(1.3)', 1.9, '#fff') + '</svg>';
    }
    if (p === 'flat') {
        return '<svg class="ic" viewBox="0 0 44 44" aria-hidden="true">' +
            `<rect x="2" y="2" width="40" height="40" rx="11" fill="${c}"/><rect x="2" y="2" width="40" height="20" rx="11" fill="rgba(255,255,255,.12)"/>` +
            g('translate(5.2 5.2) scale(1.4)', 1.8, '#fff') + '</svg>';
    }
    if (p === 'gem') {
        return '<svg class="ic" viewBox="0 0 46 48" aria-hidden="true">' +
            `<path d="M23 2l19 11v22L23 46 4 35V13z" fill="${shade(c, 0.75)}"/><path d="M23 2l19 11L23 24z" fill="${shade(c, 1.25)}"/>` +
            `<path d="M4 13L23 2v22z" fill="${shade(c, 1.05)}"/><path d="M4 35l19 11V24z" fill="${shade(c, 0.85)}"/><path d="M42 35L23 46V24z" fill="${shade(c, 0.65)}"/>` +
            `<path d="M23 2l19 11v22L23 46 4 35V13z" fill="none" stroke="${shade(c, 0.45)}" stroke-width="1.5"/>` +
            g('translate(6.2 7.2) scale(1.4)', 1.9, '#fff') + '</svg>';
    }
    return '<svg class="ic" viewBox="0 0 44 44" aria-hidden="true">' +
        '<circle cx="22" cy="22" r="20" fill="#efe2c2" stroke="#7a5a2e" stroke-width="2.4"/>' +
        g('translate(5.2 5.2) scale(1.4)', 1.85, INK[key] || INK.navy) + '</svg>';
}

// Emoji → [glyph, ink]
const MAP = {
    '🪵': ['wood', 'brown'], '🪨': ['stone', 'gray'], '🌾': ['wheat', 'gold'], '⛰': ['mountain', 'gray'],
    '🌲': ['pine', 'green'], '🌳': ['tree', 'green'], '🛡': ['shield', 'red'], '🏹': ['bow', 'green'],
    '⚔': ['swords', 'maroon'], '🗡': ['dagger', 'maroon'], '⚡': ['bolt', 'violet'], '🏰': ['castle', 'blue'],
    '🪓': ['axe', 'olive'], '💀': ['skull', 'purple'], '⚙': ['gear', 'ochre'], '🏴‍☠': ['anchor', 'maroon'],
    '👹': ['ogre', 'olive'], '🐺': ['wolf', 'gray'], '🌿': ['leaf', 'green'], '🧚': ['wings', 'teal'],
    '🧙': ['wizard', 'purple'], '🦴': ['bone', 'gray'], '👻': ['ghost', 'purple'], '🔧': ['wrench', 'ochre'],
    '🎯': ['target', 'red'], '⛏': ['pick', 'ochre'], '💥': ['burst', 'red'], '💰': ['sack', 'gold'],
    '🧱': ['bricks', 'red'], '🏠': ['barn', 'maroon'], '👑': ['crown', 'gold'], '🎲': ['die', 'navy'],
    '💣': ['bomb', 'navy'], '✚': ['cross', 'green'], '❤': ['heart', 'red'], '🦶': ['boot', 'brown'],
    '👁': ['eye', 'red'], '📦': ['crate', 'brown'], '💤': ['zzz', 'blue'], '✓': ['check', 'green'],
    '🚩': ['flag', 'red'], '⛔': ['stop', 'red'], '📖': ['book', 'navy'], '🤖': ['robot', 'navy'],
    '🤝': ['hands', 'brown'], '📲': ['phone', 'navy'], '🔗': ['link', 'navy'], '📤': ['share', 'navy'],
    '📋': ['clip', 'navy'], '📥': ['inbox', 'navy'], '📨': ['letter', 'navy'], '✕': ['close', 'navy'],
    '🏆': ['trophy', 'gold'], '🪙': ['coin', 'gold'], '🩸': ['drop', 'red'], '💢': ['impact', 'red'],
    '💨': ['wind', 'gray'], '➕': ['plus', 'green'], '🔄': ['cycle', 'navy'], '✅': ['check', 'green'],
    '⚠': ['warn', 'ochre'], '👉': ['point', 'navy'], '🐣': ['chick', 'gold'], '🐉': ['dragon', 'red'],
    '✨': ['sparkle', 'gold'], '⏳': ['hourglass', 'gold'], '🎮': ['die', 'navy'], '📍': ['pin', 'red']
};

const keys = Object.keys(MAP).sort((a, b) => b.length - a.length)
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\uFE0F?');
const EMOJI_RE = new RegExp(`(?:${keys.join('|')})`, 'gu');
const baseOf = (e) => e.replace(/️/g, '');

/** Icon SVG markup for an emoji (or glyph name) in a pack (default: the chosen one). */
export function iconSvg(nameOrEmoji, ink, p = pack) {
    const m = MAP[baseOf(nameOrEmoji)];
    const glyph = m ? m[0] : nameOrEmoji;
    const body = (G[glyph] || G.sparkle).replace(/ F\/>/g, ' fill="currentColor"/>');
    return frame(p === 'emoji' ? 'parchment' : p, ink || (m && m[1]) || 'navy', body);
}

/** Replace known emoji inside an element's text nodes with medallions. */
export function iconize(root) {
    if (!root || pack === 'emoji') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
            const p = n.parentElement;
            if (!p || p.closest('textarea, input, script, style, svg, .no-icons')) return NodeFilter.FILTER_REJECT;
            EMOJI_RE.lastIndex = 0;
            return EMOJI_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
        const frag = document.createDocumentFragment();
        let last = 0;
        const text = n.nodeValue;
        EMOJI_RE.lastIndex = 0;
        for (const m of text.matchAll(EMOJI_RE)) {
            if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
            const span = document.createElement('span');
            span.className = 'ic-wrap';
            span.dataset.e = m[0];
            span.innerHTML = iconSvg(m[0]);
            frag.appendChild(span);
            last = m.index + m[0].length;
        }
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        n.replaceWith(frag);
    }
}

/** Switch pack: redraw every icon already on the page. */
export function setIconPack(p) {
    if (!ICON_PACKS[p]) return;
    pack = p;
    try { localStorage.setItem(PACK_KEY, p); } catch { /* storage blocked */ }
    document.body.dataset.iconPack = p;
    document.querySelectorAll('.ic-wrap').forEach(w => {
        if (w.closest('.no-icons')) return;
        if (p === 'emoji') w.replaceWith(document.createTextNode(w.dataset.e));
        else w.innerHTML = iconSvg(w.dataset.e);
    });
    if (p !== 'emoji') iconize(document.body);
    if (typeof Image !== 'undefined' && p !== 'emoji') BOARD.forEach(imageFor);
}

/** Keep the whole page iconized as the UI changes. */
export function startIconizer(root = document.body) {
    document.body.dataset.iconPack = pack;
    iconize(root);
    let pending = false;
    const obs = new MutationObserver(() => {
        if (pending) return;
        pending = true;
        queueMicrotask(() => { pending = false; iconize(root); });
    });
    obs.observe(root, { childList: true, subtree: true, characterData: true });
    return obs;
}

// ---- Canvas: images of the medallions for 3D labels ----
const images = {};
const BOARD = ['🪵', '🪨', '🌾', '💀', '💥', '🧱', '💣', '🚩', '✚', '🌿', '🔧', '⛏', '✨'];
function imageFor(emoji) {
    const k = `${pack}:${baseOf(emoji)}`;
    if (!images[k]) {
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
            iconSvg(baseOf(emoji)).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88" '));
        images[k] = img;
    }
    return images[k];
}
// Preload the ones used on the board
if (typeof Image !== 'undefined' && pack !== 'emoji') BOARD.forEach(imageFor);

/**
 * Draw text with emoji replaced by medallions, centered at (cx, cy).
 * Outlined like the existing labels.
 */
/** Splits text into plain runs and icon images (for canvases that cannot rely on emoji fonts). */
export function richParts(text) {
    const parts = [];
    let last = 0;
    EMOJI_RE.lastIndex = 0;
    for (const m of pack === 'emoji' ? [] : String(text).matchAll(EMOJI_RE)) {
        if (m.index > last) parts.push({ t: text.slice(last, m.index) });
        parts.push({ img: imageFor(m[0]), e: m[0] });
        last = m.index + m[0].length;
    }
    if (last < String(text).length) parts.push({ t: String(text).slice(last) });
    return parts;
}

export function drawRichText(g, text, cx, cy, px, fill, outline = 'rgba(0,0,0,0.8)') {
    const parts = [];
    let last = 0;
    EMOJI_RE.lastIndex = 0;
    for (const m of pack === 'emoji' ? [] : text.matchAll(EMOJI_RE)) {
        if (m.index > last) parts.push({ t: text.slice(last, m.index) });
        parts.push({ img: imageFor(m[0]) });
        last = m.index + m[0].length;
    }
    if (last < text.length) parts.push({ t: text.slice(last) });
    g.font = `bold ${px}px Inter, Segoe UI, sans-serif`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    const size = px * 1.15;
    const widths = parts.map(p => (p.img ? size + 4 : g.measureText(p.t).width));
    let x = cx - widths.reduce((a, b) => a + b, 0) / 2;
    parts.forEach((p, i) => {
        if (p.img) {
            if (p.img.complete && p.img.naturalWidth) g.drawImage(p.img, x + 2, cy - size / 2, size, size);
        } else {
            g.lineWidth = Math.max(4, px / 5);
            g.strokeStyle = outline;
            g.strokeText(p.t, x, cy);
            g.fillStyle = fill;
            g.fillText(p.t, x, cy);
        }
        x += widths[i];
    });
}
