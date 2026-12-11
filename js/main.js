import { CONSTANTS } from './constants.js';
import { GameState } from './gameState.js';
import { Renderer } from './renderer.js';
import { InputHandler } from './input.js';
import { setupPwa } from './pwa.js';
import { LocalGame } from './localGame.js';
import { DIFFICULTIES } from './ai.js';
import { GAME_MODES } from './engine.js';
import { HostGame, GuestGame } from './p2pGame.js';
import { TutorialGame } from './tutorial.js';
import { startIconizer, setIconPack, getIconPack, iconSvg, ICON_PACKS } from './icons.js';
import { findCode, isInvite, isReply } from './p2p.js';
import { XRMode } from './xr.js';
import { initSfx, play, getVolume, setVolume, isMuted, setMuted } from './sfx.js';

setupPwa();

const canvas = document.getElementById('game-canvas');
canvas.width = CONSTANTS.CANVAS_WIDTH;
canvas.height = CONSTANTS.CANVAS_HEIGHT;

const gameState = new GameState();
const renderer = new Renderer(canvas, gameState);
gameState.renderer = renderer;
new InputHandler(canvas, gameState, renderer);

// Without a connection the Socket.io client script can't load: keep the app
// running (menus, island) and explain instead of crashing.
const online = typeof io !== 'undefined';
// Packaged app (Mac, Windows, Android): no server at all, only CPU and direct games.
const BUILD = document.querySelector('meta[name="hex-build"]')?.content;   // 'app' | 'web' | undefined (server)
const isApp = BUILD === 'app';
const socket = online ? io() : { on() {}, emit() {}, connected: false };
gameState.setSocket(socket);

let inGame = false;
let lastLobby = null;
let localGame = null;      // single player game, when active
let directGame = null;     // direct game with a friend (HostGame / GuestGame), when active
let tutorial = null;       // playable tutorial, when active (also stored in localGame)

// ---------- Storage ----------
// Game session (per tab): lets a reload or a dropped connection rejoin the same room.
const SESSION_KEY = 'hex-session';
// Player name (per device). No accounts: just a name shown to the rival.
const NAME_KEY = 'hex-direct-name';
const OLD_USER_KEY = 'hex-user';   // from the old login screen

const store = {
    get(storage, key) { try { return JSON.parse(storage.getItem(key)); } catch { return null; } },
    set(storage, key, v) { try { storage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ } },
    del(storage, key) { try { storage.removeItem(key); } catch { /* ignore */ } }
};
const loadSession = () => store.get(sessionStorage, SESSION_KEY);
const saveSession = (roomId, token) => store.set(sessionStorage, SESSION_KEY, { roomId, token });
const clearSession = () => store.del(sessionStorage, SESSION_KEY);

// Invite links look like https://host/?room=ABC123
const params = new URLSearchParams(location.search);
let pendingRoom = (params.get('room') || '').trim().toUpperCase() || null;
if (pendingRoom) history.replaceState(null, '', location.pathname);

// ---------- Elements ----------
const $ = (id) => document.getElementById(id);
const menu = $('multiplayer-menu');
const inputRoom = $('room-id-input');
const statusText = $('menu-status');
const banner = $('connection-banner');
const lobby = $('lobby');
const soloSetup = $('solo-setup');
const directSetup = $('direct-setup');

if (!online) {
    document.body.classList.add('no-server');
    $('menu-status').innerText = BUILD ? '' : "You're offline. Online rooms need a server, but you can play vs the CPU or directly with a friend.";
}

// ---------- Screens ----------
let previousScreen = 'menu';
function showScreen(name) {
    menu.classList.toggle('hidden', name !== 'menu');
    lobby.classList.toggle('hidden', name !== 'lobby');
    soloSetup.classList.toggle('hidden', name !== 'solo');
    directSetup.classList.toggle('hidden', name !== 'direct');
    if (name !== 'none') hideTutorial();
}

function showMenu(message = '') {
    inGame = false;
    showScreen('menu');
    if (message || online) statusText.innerText = message;
}

function enterGame() {
    inGame = true;
    showScreen('none');
}

let bannerTimer = null;
function showBanner(text, countdownSeconds) {
    clearInterval(bannerTimer);
    banner.classList.remove('hidden');
    if (!countdownSeconds) {
        banner.innerText = text;
        return;
    }
    let left = countdownSeconds;
    const tick = () => { banner.innerText = `${text} (${left}s)`; left = Math.max(0, left - 1); };
    tick();
    bannerTimer = setInterval(tick, 1000);
}
function hideBanner() {
    clearInterval(bannerTimer);
    banner.classList.add('hidden');
}

gameState.onGameOver = () => {
    clearSession();
    hideBanner();
};

// ---------- Player name ----------
const nameInput = $('player-name');
nameInput.value = store.get(localStorage, NAME_KEY) || store.get(localStorage, OLD_USER_KEY)?.name || '';
store.del(localStorage, OLD_USER_KEY);
function playerName() {
    return nameInput.value.trim().slice(0, 24) || 'Player';
}
function saveName(name) {
    if (name && name !== 'Player') store.set(localStorage, NAME_KEY, name);
}
nameInput.addEventListener('change', () => saveName(nameInput.value.trim().slice(0, 24)));

// ---------- Faction ----------
const FACTION_KEY = 'hex-faction';
const FACTIONS = CONSTANTS.FACTIONS;
let myFaction = FACTIONS[store.get(localStorage, FACTION_KEY)] ? store.get(localStorage, FACTION_KEY) : 'KINGDOMS';

/** Faction cards: the three characters' portraits, and a short card on hover. */
function renderFactionPicker(containerId, selected, onPick, extra = null) {
    const box = $(containerId);
    if (!box) return;
    box.innerHTML = '';
    const items = [...(extra ? [[extra.key, extra]] : []), ...Object.entries(FACTIONS)];
    for (const [key, f] of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'faction-btn' + (key === selected ? ' selected' : '');
        const faces = f.units
            ? f.units.map(u => `<img src="icons/units/${u.toLowerCase()}.webp" alt="" draggable="false">`).join('')
            : `<span class="f-icon">${f.icon}</span>`;
        b.innerHTML = `<span class="f-faces">${faces}</span><span class="f-name"></span>`;
        b.querySelector('.f-name').textContent = f.name;
        b.setAttribute('aria-label', `${f.name}. ${f.mechanic || ''}`);
        b.addEventListener('click', () => { hideFactionTip(); onPick(key); });
        b.addEventListener('mouseenter', () => showFactionTip(b, key, f));
        b.addEventListener('mouseleave', hideFactionTip);
        b.addEventListener('focus', () => showFactionTip(b, key, f));
        b.addEventListener('blur', hideFactionTip);
        box.appendChild(b);
    }
}

// Hover card: faction trick plus one line per character
const factionTip = document.createElement('div');
factionTip.id = 'faction-tip';
factionTip.className = 'hidden';
document.body.appendChild(factionTip);
function showFactionTip(anchor, key, f) {
    if (matchMedia('(hover: none)').matches) return; // touch: the info box below the picker does this
    const units = (f.units || []).map(k => {
        const u = CONSTANTS.UNITS[k];
        return `<div class="ft-unit"><img src="icons/units/${k.toLowerCase()}.webp" alt=""><div><b>${u.symbol} ${u.name}</b><small>${u.blurb || ''}</small></div></div>`;
    }).join('');
    factionTip.innerHTML = `<div class="ft-head">${f.icon} <b></b></div><p class="ft-mech"></p>${units}`;
    factionTip.querySelector('.ft-head b').textContent = f.name;
    factionTip.querySelector('.ft-mech').textContent = f.mechanic || '';
    factionTip.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    const tw = factionTip.offsetWidth, th = factionTip.offsetHeight;
    let x = r.right + 10, y = r.top + r.height / 2 - th / 2;
    if (x + tw > innerWidth - 8) x = r.left - tw - 10;          // no room on the right: left side
    if (x < 8) { x = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2)); y = r.bottom + 8; }
    y = Math.max(8, Math.min(innerHeight - th - 8, y));
    factionTip.style.left = `${x}px`;
    factionTip.style.top = `${y}px`;
}
function hideFactionTip() {
    factionTip.classList.add('hidden');
}

/** One line on the mechanic plus the three units with their cost. */
function factionInfoHtml(key) {
    const f = FACTIONS[key];
    if (!f) return '';
    const res = { wood: '🪵', stone: '🪨', pasture: '🌾' };
    const units = f.units.map(k => {
        const u = CONSTANTS.UNITS[k];
        const cost = Object.entries(u.cost).filter(([, n]) => n).map(([r, n]) => `${n}${res[r]}`).join(' ');
        return `<span class="f-unit" title="${u.blurb || ''}"><img src="icons/units/${k.toLowerCase()}.webp" alt=""><b>${u.name}</b> <small>${cost}</small></span>`;
    }).join('');
    return `<p class="f-mech">${f.icon} <b>${f.name}:</b> ${f.mechanic}</p><div class="f-units">${units}</div>`;
}

function setMyFaction(key) {
    if (!FACTIONS[key]) return;
    myFaction = key;
    store.set(localStorage, FACTION_KEY, key);
    renderMenuFaction();
}

function renderMenuFaction() {
    renderFactionPicker('faction-picker', myFaction, setMyFaction);
    $('faction-info').innerHTML = factionInfoHtml(myFaction);
}
renderMenuFaction();

// ---------- Menu ----------
function joinRoom(code) {
    if (!code) return;
    saveName(playerName());
    socket.emit('joinGame', { roomId: code, userData: { name: playerName(), faction: myFaction } });
    statusText.innerText = `Joining room ${code}...`;
}

$('btn-create-game').addEventListener('click', () => {
    saveName(playerName());
    socket.emit('createGame', { name: playerName(), faction: myFaction });
    statusText.innerText = 'Creating game...';
});

$('btn-join-game').addEventListener('click', () => joinRoom(inputRoom.value.trim().toUpperCase()));
inputRoom.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join-game').click(); });

// ---------- Lobby ----------
const inviteLink = (code) => `${location.origin}/?room=${code}`;

function renderLobby(data) {
    lastLobby = data;
    showScreen('lobby');
    const isHost = gameState.localPlayer === 1;
    $('lobby-code').innerText = data.roomId;

    // Players
    const list = $('lobby-players');
    list.innerHTML = '';
    for (const p of data.players) {
        const li = document.createElement('li');
        li.className = `lobby-player p${p.playerId}` + (p.connected ? '' : ' offline');
        const you = p.playerId === gameState.localPlayer ? ' <span class="tag">you</span>' : '';
        const host = p.host ? ' <span class="tag host">host</span>' : '';
        const off = p.connected ? '' : ' <span class="tag">reconnecting…</span>';
        const f = FACTIONS[p.faction];
        li.innerHTML = `<span class="dot"></span><span class="pname"></span>${you}${host}${off}<span class="tag faction"></span>`;
        li.querySelector('.pname').textContent = p.name;
        li.querySelector('.faction').textContent = f ? `${f.icon} ${f.name}` : '';
        list.appendChild(li);
    }
    if (data.players.length < 2) {
        const li = document.createElement('li');
        li.className = 'lobby-player waiting';
        li.innerHTML = '<span class="dot"></span>Waiting for players<span class="dots"></span>';
        list.appendChild(li);
    }

    // My faction (each player picks their own)
    const mine = data.players.find(p => p.playerId === gameState.localPlayer);
    renderFactionPicker('lobby-faction', mine?.faction || myFaction, (k) => {
        setMyFaction(k);
        socket.emit('setFaction', { faction: k });
    });

    // Game types (host picks, guest sees the choice)
    const modes = $('lobby-modes');
    modes.innerHTML = '';
    for (const m of data.modes) {
        const card = document.createElement('button');
        card.className = 'mode-card' + (m.id === data.mode ? ' selected' : '');
        card.disabled = !isHost;
        card.innerHTML = `<span class="mode-icon">${m.icon}</span><span class="mode-text"><b></b><small></small></span>`;
        card.querySelector('b').textContent = m.name;
        card.querySelector('small').textContent = m.description;
        if (isHost) card.addEventListener('click', () => socket.emit('setMode', { mode: m.id }));
        modes.appendChild(card);
    }

    // Start / status
    const start = $('btn-start-game');
    start.classList.toggle('hidden', !isHost);
    start.disabled = !data.canStart;
    let status;
    if (data.players.length < 2) status = isHost ? 'Share the code or the invite link with a friend.' : 'Waiting for players…';
    else if (!data.canStart) status = 'Waiting for everyone to reconnect…';
    else status = isHost ? 'Ready! Pick the game type and press Start.' : `Waiting for ${data.players[0].name} to start the game…`;
    $('lobby-status').innerText = status;
}

$('btn-start-game').addEventListener('click', () => socket.emit('startGame'));

$('btn-leave-lobby').addEventListener('click', () => {
    socket.emit('leaveGame');
    clearSession();
    lastLobby = null;
    showMenu();
});

$('btn-copy-invite').addEventListener('click', async () => {
    if (!lastLobby) return;
    const link = inviteLink(lastLobby.roomId);
    try {
        await navigator.clipboard.writeText(link);
        $('lobby-copied').innerText = 'Link copied! Paste it in WhatsApp or wherever.';
    } catch {
        $('lobby-copied').innerText = link; // no clipboard access: show it to copy by hand
    }
});

if (navigator.share) {
    $('btn-share-invite').classList.remove('hidden');
    $('btn-share-invite').addEventListener('click', () => {
        if (!lastLobby) return;
        navigator.share({
            title: 'The Battle for Hex',
            text: `Join my game! Room code: ${lastLobby.roomId}`,
            url: inviteLink(lastLobby.roomId)
        }).catch(() => { /* user cancelled */ });
    });
}

// ---------- Single player ----------
const solo = { difficulty: 'normal', mode: 'conquest', cpuFaction: 'RANDOM' };
const RANDOM_FACTION = { icon: '🎲', name: 'Random', mechanic: 'A surprise faction for the CPU' };

function renderChoices(containerId, items, selected, onPick) {
    const box = $(containerId);
    box.innerHTML = '';
    for (const [key, item] of Object.entries(items)) {
        const card = document.createElement('button');
        card.className = 'mode-card' + (key === selected ? ' selected' : '');
        card.innerHTML = `<span class="mode-icon">${item.icon}</span><span class="mode-text"><b></b><small></small></span>`;
        card.querySelector('b').textContent = item.name;
        card.querySelector('small').textContent = item.description;
        card.addEventListener('click', () => onPick(key));
        box.appendChild(card);
    }
}

function renderSoloSetup() {
    renderChoices('solo-difficulty', DIFFICULTIES, solo.difficulty, (k) => { solo.difficulty = k; renderSoloSetup(); });
    renderChoices('solo-modes', GAME_MODES, solo.mode, (k) => { solo.mode = k; renderSoloSetup(); });
    renderFactionPicker('solo-my-faction', myFaction, (k) => { setMyFaction(k); renderSoloSetup(); });
    renderFactionPicker('solo-cpu-faction', solo.cpuFaction, (k) => { solo.cpuFaction = k; renderSoloSetup(); },
        { key: 'RANDOM', ...RANDOM_FACTION });
    $('solo-faction-info').innerHTML = factionInfoHtml(myFaction) +
        (solo.cpuFaction !== 'RANDOM' ? factionInfoHtml(solo.cpuFaction).replace('class="f-mech">', 'class="f-mech">CPU: ') : '');
}

document.querySelectorAll('.btn-solo').forEach((b) => b.addEventListener('click', () => {
    renderSoloSetup();
    showScreen('solo');
}));

$('btn-solo-back').addEventListener('click', () => showScreen(previousScreen));

$('btn-solo-start').addEventListener('click', () => {
    hideTutorial();
    stopDirect();
    localGame?.stop();
    localGame = new LocalGame({
        playerName: (nameInput.value.trim() || 'You'),
        difficulty: solo.difficulty,
        mode: solo.mode,
        factions: {
            1: myFaction,
            2: solo.cpuFaction === 'RANDOM'
                ? Object.keys(FACTIONS)[Math.floor(Math.random() * Object.keys(FACTIONS).length)]
                : solo.cpuFaction
        }
    });
    // The local game speaks the same protocol as the server
    localGame.on('state', ({ state, events }) => gameState.applyState(state, events));
    localGame.on('actionRejected', ({ error, state }) => gameState.handleRejected(error, state));
    gameState.setSocket(localGame);
    gameState.version = -1;   // fresh game: accept its first state
    gameState.winner = null;
    gameState.setLocalPlayer(1);
    enterGame();
    localGame.isBusy = () => gameState.isBusy();
    localGame.start();
});

// ---------- Playable tutorial ----------

function hideTutorial() {
    if (!tutorial) return;
    const tutPanel = $('tutorial-panel');
    tutorial.stop();
    if (localGame === tutorial) localGame = null;
    tutorial = null;
    gameState.tutorialTargets = null;
    tutPanel.classList.add('hidden');
    document.body.classList.remove('tutorial');
}

function startTutorial() {
    stopDirect();
    localGame?.stop();
    const t = new TutorialGame({ name: playerName() });
    tutorial = t;
    localGame = t;   // same protocol as a CPU game
    t.on('state', ({ state, events }) => gameState.applyState(state, events));
    t.on('actionRejected', ({ error, state }) => gameState.handleRejected(error, state));
    t.on('step', ({ index, count, step }) => {
        $('tut-count').innerText = `Lesson ${index + 1} of ${count}`;
        $('tut-title').innerText = step.title;
        // The "👉 do this" line goes first, so it's visible even on small screens
        const [about, todo] = step.text.split('👉');
        $('tut-text').innerText = about.trim();
        $('tut-do').innerText = todo ? `👉 ${todo.trim()}` : '';
        $('tut-do').classList.toggle('hidden', !todo);
        $('tut-next').classList.toggle('hidden', !step.next || !!step.last);
        $('tut-play').classList.toggle('hidden', !step.last);
        $('tut-menu').classList.toggle('hidden', !step.last);
        gameState.tutorialTargets = t.targets();
        const tutPanel = $('tutorial-panel');
        tutPanel.classList.remove('hidden');
        // replay the slide-in animation
        tutPanel.style.animation = 'none'; void tutPanel.offsetWidth; tutPanel.style.animation = '';
    });
    gameState.setSocket(t);
    gameState.version = -1;
    gameState.winner = null;
    gameState.setLocalPlayer(1);
    gameState.setPlayerNames({ 1: playerName(), 2: 'Rival' });
    document.body.classList.add('tutorial');
    enterGame();
    t.start();
}

document.querySelectorAll('.btn-tutorial').forEach((b) => b.addEventListener('click', startTutorial));
$('tut-next').addEventListener('click', () => tutorial?.next());
$('tut-exit').addEventListener('click', () => { hideTutorial(); showMenuOrHome(); });
$('tut-menu').addEventListener('click', () => { hideTutorial(); showMenuOrHome(); });
$('tut-play').addEventListener('click', () => {
    hideTutorial();
    solo.difficulty = 'easy';
    renderSoloSetup();
    showScreen('solo');
});

// ---------- Direct game with a friend (no server) ----------
const direct = { mode: 'conquest', reconnecting: false, joined: false, connectTimer: null };

function directPanel(id) {
    for (const p of ['direct-start', 'direct-host', 'direct-join', 'direct-reply-here']) $(p).classList.toggle('hidden', p !== id);
}
function directStatus(text, error = false) {
    const el = $('direct-status');
    el.innerText = text;
    el.classList.toggle('error', error);
}
function directName() {
    const typed = $('direct-join-name').value.trim();
    if (typed) $('direct-name').value = typed;
    const name = $('direct-name').value.trim().slice(0, 24) || playerName();
    store.set(localStorage, NAME_KEY, name);
    nameInput.value = name;
    return name;
}

function stopDirect() {
    clearTimeout(direct.connectTimer);
    directGame?.stop();
    directGame = null;
    direct.reconnecting = false;
}

function openDirect() {
    stopDirect();
    $('direct-name').value = nameInput.value.trim() || store.get(localStorage, NAME_KEY) || '';
    const pick = (k) => { setMyFaction(k); renderFactionPicker('direct-faction', myFaction, pick); };
    renderFactionPicker('direct-faction', myFaction, pick);
    for (const id of ['direct-invite', 'direct-reply-in', 'direct-invite-in', 'direct-reply']) $(id).value = '';
    $('direct-host-mode').classList.remove('hidden');
    $('direct-host-wait').classList.add('hidden');
    $('direct-join-in').classList.remove('hidden');
    $('direct-join-reply').classList.add('hidden');
    directPanel('direct-start');
    directStatus('');
    $('direct-open-app')?.classList.add('hidden');
    $('direct-join-name').classList.add('hidden');
    showScreen('direct');
}

// Public web version: anyone can open an invite with nothing installed.
// When the game itself runs from a web address, links point back to it.
const PUBLIC_WEB = 'https://alvarores.github.io/battleforhex/';
const webBase = () => (/^https?:$/.test(location.protocol) && !/^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname)
    ? location.origin + location.pathname : PUBLIC_WEB);
const inviteMessage = (code, host) =>
    `⚔️ ${host} invites you to The Battle for Hex!\nTap the link to play, nothing to install:\n${webBase()}#join=${code}\n\nHave the game installed? Open it, go to Play with a friend → Join a game and paste this message.`;
const replyMessage = (code) =>
    `✅ I'm in! Tap to start our game of The Battle for Hex:\n${webBase()}#reply=${code}`;

// Both sides speak the same protocol as the server
function useDirectGame(game, localPlayer) {
    hideTutorial();
    directGame = game;
    localGame?.stop();
    localGame = null;
    game.on('state', ({ state, events }) => { if (directGame === game) gameState.applyState(state, events); });
    game.on('actionRejected', ({ error, state }) => { if (directGame === game) gameState.handleRejected(error, state); });
    game.on('peerLost', (reason) => { if (directGame === game) onPeerLost(reason); });
    gameState.setSocket(game);
    gameState.version = -1;
    gameState.winner = null;
    gameState.setLocalPlayer(localPlayer);
}

function directStarted(names, resumed) {
    clearTimeout(direct.connectTimer);
    direct.reconnecting = false;
    gameState.setPlayerNames(names);
    hideBanner();
    enterGame();
    if (resumed) gameState.log('🔄 Back in the game.');
}

function onPeerLost(reason) {
    clearTimeout(direct.connectTimer);
    if (!inGame && !direct.reconnecting) {
        const why = directGame?.lastDiagnosis || '';
        directStatus(`Couldn't connect. ${why || 'Create a new invite and try again.'}`, true);
        return;
    }
    if (gameState.winner !== null) return;   // game over: nothing to resume
    const other = gameState.playerNames?.[gameState.localPlayer === 1 ? 2 : 1] || 'Your friend';
    if (reason === 'left') {
        showBanner(`${other} left the game.`);
        return;
    }
    direct.reconnecting = true;
    inGame = false;
    showScreen('direct');
    if (directGame instanceof HostGame) {
        directPanel('direct-host');
        $('direct-host-mode').classList.add('hidden');
        $('direct-host-wait').classList.remove('hidden');
        $('direct-reply-in').value = '';
        $('direct-invite').value = '';
        directStatus(`Connection with ${other} lost. Preparing a new invite…`);
        directGame.createInvite().then((code) => {
            $('direct-invite').value = inviteMessage(code, directGame.name);
            directGame.waitingForReply = true;
            directStatus(`Connection with ${other} lost. Send this new invite: the game continues where it was.`);
        }).catch((e) => directStatus(e.message, true));
    } else {
        directPanel('direct-join');
        $('direct-join-in').classList.remove('hidden');
        $('direct-join-reply').classList.add('hidden');
        $('direct-invite-in').value = '';
        directStatus(`Connection with ${other} lost. Ask them for a new invite and paste it here: the game continues where it was.`);
    }
}

document.querySelectorAll('.btn-direct').forEach((b) => b.addEventListener('click', openDirect));

$('btn-direct-host').addEventListener('click', () => {
    directName();
    directPanel('direct-host');
    renderChoices('direct-modes', GAME_MODES, direct.mode, (k) => {
        direct.mode = k;
        $('btn-direct-host').click();
    });
    directStatus('');
});

$('btn-direct-invite').addEventListener('click', async () => {
    const name = directName();
    stopDirect();
    const game = new HostGame({ name, mode: direct.mode, faction: myFaction });
    useDirectGame(game, 1);
    game.on('peerJoined', ({ names, resumed }) => { if (directGame === game) directStarted(names, resumed); });
    directStatus('Preparing invite…');
    try {
        const code = await game.createInvite();
        $('direct-invite').value = inviteMessage(code, name);
        game.waitingForReply = true;
        $('direct-host-mode').classList.add('hidden');
        $('direct-host-wait').classList.remove('hidden');
        directStatus('Send the invite, then paste the reply here.');
    } catch (e) {
        directStatus(`Couldn't create the invite: ${e.message}`, true);
    }
});

async function hostConnect() {
    const code = findCode($('direct-reply-in').value);
    if (!(directGame instanceof HostGame)) return;
    if (!code) return directStatus('Paste the reply your friend sent you.', true);
    if (isInvite(code)) return directStatus("That's your own invite. Paste the reply your friend sends back.", true);
    try {
        await directGame.acceptReply(code);
        directGame.waitingForReply = false;
        directStatus('Connecting…');
        clearTimeout(direct.connectTimer);
        const link = directGame.link;
        direct.connectTimer = setTimeout(() => directStatus(`Couldn't connect. ${link.diagnose()}`, true), 20000);
    } catch (e) {
        directStatus(e.message.includes('reply') ? e.message : `That reply didn't work (${e.message}). Create a new invite and try again.`, true);
    }
}
$('btn-direct-connect').addEventListener('click', hostConnect);

$('btn-direct-join').addEventListener('click', () => {
    directName();
    directPanel('direct-join');
    directStatus('');
});

async function guestAccept() {
    const code = findCode($('direct-invite-in').value);
    if (!code) return directStatus('Paste the invite message your friend sent you.', true);
    if (isReply(code)) return directStatus("That's a reply code. It goes on the host's screen.", true);
    const resuming = direct.reconnecting && directGame instanceof GuestGame;
    let game = directGame;
    if (!resuming) {
        stopDirect();
        game = new GuestGame({ name: directName(), faction: myFaction });
        useDirectGame(game, 2);
        game.on('start', ({ players, resumed }) => { if (directGame === game) directStarted(players, resumed); });
    }
    directStatus('Preparing your reply…');
    try {
        const { reply, info } = await game.acceptInvite(code);
        $('direct-reply').value = replyMessage(reply);
        $('direct-join-in').classList.add('hidden');
        $('direct-join-reply').classList.remove('hidden');
        const mode = GAME_MODES[info.m]?.name;
        const hostFaction = FACTIONS[info.f] ? ` with the ${FACTIONS[info.f].icon} ${FACTIONS[info.f].name}` : '';
        directStatus(`Send this reply to ${info.n || 'the host'}${mode ? ` (${mode}${hostFaction})` : ''}. The game starts as soon as they paste it.`);
    } catch (e) {
        directStatus(e.message, true);
    }
}
$('btn-direct-accept').addEventListener('click', guestAccept);

$('btn-direct-back').addEventListener('click', () => {
    const leavingGame = direct.reconnecting;
    stopDirect();
    if (leavingGame) {
        gameState.winner = null;
        showMenuOrHome();
    } else {
        showScreen(previousScreen);
    }
});

function showMenuOrHome() {
    showMenu();
}

// Copy / Share / Paste buttons (native plugins in the Android app, web APIs elsewhere)
const plugins = () => window.Capacitor?.Plugins || {};
async function copyText(text) {
    if (plugins().Clipboard) return plugins().Clipboard.write({ string: text });
    return navigator.clipboard.writeText(text);
}
async function readText() {
    if (plugins().Clipboard) return (await plugins().Clipboard.read()).value;
    return navigator.clipboard.readText();
}
document.querySelectorAll('.btn-copy').forEach((b) => b.addEventListener('click', async () => {
    const box = $(b.dataset.target);
    try { await copyText(box.value); directStatus('Copied! Paste it in WhatsApp or wherever you chat.'); }
    catch { box.select(); directStatus('Select the text and copy it.'); }
}));
document.querySelectorAll('.btn-share').forEach((b) => {
    if (!plugins().Share && !navigator.share) b.classList.add('hidden');
    b.addEventListener('click', async () => {
        const text = $(b.dataset.target).value;
        try {
            if (plugins().Share) await plugins().Share.share({ title: 'The Battle for Hex', text });
            else await navigator.share({ title: 'The Battle for Hex', text });
        } catch { /* cancelled */ }
    });
});
document.querySelectorAll('.btn-whatsapp').forEach((b) => b.addEventListener('click', () => {
    const text = $(b.dataset.target).value;
    if (!text) return;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}));
document.querySelectorAll('.btn-paste').forEach((b) => b.addEventListener('click', async () => {
    const box = $(b.dataset.target);
    try {
        box.value = await readText();
        if (box.id === 'direct-invite-in') guestAccept();
        if (box.id === 'direct-reply-in') hostConnect();
    } catch {
        box.focus();
        directStatus('Long-press the box and choose Paste.');
    }
}));

// Links like battleforhex://join/HEXI... (opened from the apps) fill in the code
window.hexOpenLink = (url) => {
    const code = findCode(decodeURIComponent(url || ''));
    if (!code) return;
    if (isReply(code) && directGame instanceof HostGame) {
        showScreen('direct');
        directPanel('direct-host');
        $('direct-reply-in').value = code;
        hostConnect();
        return;
    }
    if (isInvite(code)) {
        if (!direct.reconnecting) openDirect();
        else showScreen('direct');
        directPanel('direct-join');
        $('direct-join-in').classList.remove('hidden');
        $('direct-join-reply').classList.add('hidden');
        $('direct-invite-in').value = code;
        guestAccept();
    }
};
plugins().App?.addListener?.('appUrlOpen', (e) => window.hexOpenLink(e.url));

// A reply link opens a new browser tab. If the tab that created the invite is
// still open, hand the reply over to it so the game starts there.
const hexChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('hex-direct') : null;
hexChannel?.addEventListener('message', ({ data }) => {
    if (data?.type !== 'reply' || !(directGame instanceof HostGame) || inGame) return;
    if (!directGame.waitingForReply) return;
    hexChannel.postMessage({ type: 'taken', code: data.code });
    window.hexOpenLink(data.code);
});

function offerAppLink(code, kind) {
    const a = $('direct-open-app');
    if (isApp || !a) return;
    a.href = `battleforhex://${kind}/${code}`;
    a.classList.remove('hidden');
}

async function openFromHash() {
    const code = findCode(decodeURIComponent(location.hash || ''));
    if (!code) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (isInvite(code)) {
        if (store.get(localStorage, NAME_KEY)) window.hexOpenLink(code);
        else {
            // First time here: ask for a name before answering the invite
            openDirect();
            directPanel('direct-join');
            $('direct-invite-in').value = code;
            const n = $('direct-join-name');
            n.classList.remove('hidden');
            n.focus();
            directStatus('Write your name and tap Continue.');
        }
        offerAppLink(code, 'join');
        return;
    }
    if (!isReply(code)) return;
    // Give the inviting tab a moment to claim it
    const taken = await new Promise((resolve) => {
        if (!hexChannel) return resolve(false);
        const t = setTimeout(() => resolve(false), 1200);
        hexChannel.addEventListener('message', function on({ data }) {
            if (data?.type === 'taken' && data.code === code) { clearTimeout(t); hexChannel.removeEventListener('message', on); resolve(true); }
        });
        hexChannel.postMessage({ type: 'reply', code });
    });
    openDirect();
    directPanel('direct-reply-here');
    $('direct-reply-code').value = code;
    if (taken) {
        $('direct-reply-here-text').innerText = 'Got it! Your game is starting in the tab where you created the invite. You can close this one.';
    } else {
        $('direct-reply-here-text').innerText = "This is your friend's reply. Open it where you created the invite: tap \"Open in the app\", or copy it and paste it in step 2 of that screen.";
        offerAppLink(code, 'reply');
    }
}
plugins().App?.getLaunchUrl?.().then((r) => r?.url && window.hexOpenLink(r.url)).catch(() => {});

$('btn-end-turn').addEventListener('click', () => gameState.endTurn());
$('btn-threats').addEventListener('click', () => gameState.toggleThreats());
window.addEventListener('keydown', (e) => {
    if (e.target.matches?.('input, textarea')) return;
    if (e.key === 't' || e.key === 'T') gameState.toggleThreats();
});
$('btn-skip-placement').addEventListener('click', () => gameState.skipPlacement());
// Pools panel: open by default; the player's choice is remembered
const POOLS_KEY = 'hex-pools-open';
document.body.classList.toggle('show-pools', store.get(localStorage, POOLS_KEY) !== false);
$('btn-pools-toggle').addEventListener('click', () => {
    const open = document.body.classList.toggle('show-pools');
    store.set(localStorage, POOLS_KEY, open);
});

// Touch devices: adjust the controls hint
if (window.matchMedia('(pointer: coarse)').matches) {
    const hint = $('controls-hint');
    if (hint) hint.innerText = 'Drag to rotate · Pinch to zoom · Tap to select';
}

// ---------- Socket events ----------
socket.on('connect', () => {
    const session = loadSession();
    if (session) socket.emit('rejoinGame', session);
});

socket.on('disconnect', () => {
    if (loadSession()) showBanner('Connection lost. Reconnecting...');
});

socket.on('gameCreated', (data) => {
    saveSession(data.roomId, data.token);
    gameState.setLocalPlayer(data.playerId);
    statusText.innerText = '';
});

socket.on('gameJoined', (data) => {
    saveSession(data.roomId, data.token);
    gameState.setLocalPlayer(data.playerId);
    statusText.innerText = '';
});

socket.on('lobby', (data) => {
    if (inGame) return;
    renderLobby(data);
});

socket.on('roomClosed', (msg) => {
    clearSession();
    lastLobby = null;
    if (!inGame) showMenu(msg);
});

socket.on('gameStart', (data) => {
    hideTutorial();
    stopDirect();
    localGame?.stop();
    localGame = null;
    gameState.setSocket(socket);
    gameState.setPlayerNames(data.players);
    lastLobby = null;
    enterGame();
});

socket.on('rejoined', (data) => {
    saveSession(data.roomId, data.token);
    gameState.setLocalPlayer(data.playerId);
    hideBanner();
    if (data.status === 'waiting' || data.status === 'lobby') {
        // the server sends the lobby right after this
        return;
    }
    gameState.setPlayerNames(data.players);
    enterGame();
    gameState.log('🔄 Reconnected to the game.');
});

socket.on('rejoinFailed', (msg) => {
    clearSession();
    hideBanner();
    if (inGame) showBanner(`${msg} Reload the page to start a new game.`);
    else showMenu(msg);
});

socket.on('state', ({ state, events }) => {
    if (localGame || directGame) return;
    gameState.applyState(state, events);
});

socket.on('actionRejected', ({ error, state }) => {
    if (localGame || directGame) return;
    gameState.handleRejected(error, state);
});

socket.on('opponentDisconnected', ({ name, graceSeconds }) => {
    showBanner(`${name} disconnected. Waiting for them to come back`, graceSeconds);
});

socket.on('opponentReconnected', () => {
    hideBanner();
    gameState.log('🔄 Opponent reconnected.');
});

socket.on('kicked', (msg) => {
    showBanner(msg);
});

socket.on('error', (msg) => {
    if (!lobby.classList.contains('hidden')) $('lobby-status').innerText = msg;
    else statusText.innerText = `Error: ${msg}`;
});

// ---------- Start ----------
showMenu();
openFromHash();
window.addEventListener('hashchange', openFromHash);
// Opened from an invite link: join straight away (with the remembered name, or "Player")
if (pendingRoom && online && !loadSession()) {
    inputRoom.value = pendingRoom;
    joinRoom(pendingRoom);
    pendingRoom = null;
}

// Render from the start so the island shows behind the menus. setAnimationLoop
// also drives the headset's frames in mixed reality.
renderer.renderer.setAnimationLoop((t, frame) => renderer.draw(frame));

// ---------- Mixed reality (Meta Quest) ----------
// The Quest app opens the game with ?app=ar and goes straight into mixed reality.
const AR_APP = new URLSearchParams(location.search).get('app') === 'ar';

function quitToMenu() {
    localGame?.stop();
    localGame = null;
    stopDirect();
    hideTutorial();
    gameState.winner = null;
    $('game-over-overlay').classList.add('hidden');
    showMenu();
}

const xr = new XRMode(renderer, gameState, {
    inGame: () => inGame,
    toMenu: quitToMenu,
    rematch: () => { quitToMenu(); $('btn-solo-start').click(); },
    onEnd: () => { if (AR_APP) $('ar-launch')?.classList.remove('hidden'); },
});
function enterAR() {
    $('ar-launch')?.classList.add('hidden');
    return xr.start().catch((e) => {
        gameState.log(`Could not start AR: ${e.message}`);
        if (AR_APP) $('ar-launch')?.classList.remove('hidden');
    });
}
XRMode.supported().then((ok) => {
    const b = $('btn-ar');
    if (ok && b) {
        b.classList.remove('hidden');
        b.addEventListener('click', enterAR);
    }
    if (AR_APP) {
        document.body.classList.add('ar-app');
        $('ar-launch-btn')?.addEventListener('click', enterAR);
        if (ok) enterAR();          // tapping the app icon counts as the user gesture
        else $('ar-launch')?.classList.remove('hidden');
    }
});

// Icons everywhere (swaps emoji for the chosen icon pack as the UI updates)
startIconizer(document.body);

// ---------- Options ----------
const PREVIEW = ['🪵', '🪨', '🌾', '🛡️', '🏹', '⚡', '🏰', '💀', '⚙️', '👁', '💣', '⏳'];
function renderIconPacks() {
    const box = $('icon-packs');
    box.innerHTML = '';
    for (const [key, p] of Object.entries(ICON_PACKS)) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'pack-card no-icons' + (key === getIconPack() ? ' selected' : '');
        const icons = PREVIEW.map(e => key === 'emoji' ? `<span class="pv-emoji">${e}</span>` : iconSvg(e, null, key)).join('');
        card.innerHTML = `<span class="pack-head"><b></b><small></small></span><span class="pack-preview">${icons}</span>`;
        card.querySelector('b').textContent = p.name;
        card.querySelector('small').textContent = p.description;
        card.addEventListener('click', () => { setIconPack(key); renderIconPacks(); });
        box.appendChild(card);
    }
}
function openOptions() {
    renderIconPacks();
    $('options-screen').classList.remove('hidden');
}
document.querySelectorAll('.btn-options').forEach(b => b.addEventListener('click', openOptions));
$('btn-options-close').addEventListener('click', () => $('options-screen').classList.add('hidden'));
$('options-screen').addEventListener('click', (e) => { if (e.target.id === 'options-screen') $('options-screen').classList.add('hidden'); });

// ---------- Sound options ----------
initSfx();
(() => {
    const on = document.getElementById('opt-sound');
    const vol = document.getElementById('opt-volume');
    if (!on || !vol) return;
    on.checked = !isMuted();
    vol.value = Math.round(getVolume() * 100);
    vol.disabled = !on.checked;
    on.onchange = () => { setMuted(!on.checked); vol.disabled = !on.checked; if (on.checked) play('turn'); };
    vol.oninput = () => setVolume(vol.value / 100);
    vol.onchange = () => play('melee');
    document.getElementById('btn-sound-test').onclick = () => play('victory');
})();
