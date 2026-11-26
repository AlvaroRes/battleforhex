// Direct game between two players, no game server.
// The host's copy of the game is the referee: it runs the rules engine, checks
// every action (its own and the guest's) and sends the result to both.
// Both classes mimic the server's socket API ('gameAction' in, 'state' /
// 'actionRejected' out) so the rest of the client doesn't know the difference.

import { GameEngine } from './engine.js';
import { PeerLink } from './p2p.js';

class Emitter {
    constructor() { this.handlers = {}; }
    on(event, fn) { (this.handlers[event] ||= []).push(fn); }
    fire(event, data) { for (const fn of this.handlers[event] || []) fn(data); }
}

/**
 * Host side. Events: 'state', 'actionRejected', 'peerJoined' ({ names, resumed }),
 * 'peerLost' (reason)
 */
export class HostGame extends Emitter {
    constructor({ name = 'Host', mode = 'conquest', faction = 'KINGDOMS' } = {}) {
        super();
        this.name = name;
        this.mode = mode;
        this.faction = faction;
        this.engine = null;
        this.link = null;
        this.names = { 1: name, 2: 'Guest' };
        this.stopped = false;
        this.connected = true;   // for GameState: our own moves always go through
    }

    /** New invite code. Also used to reconnect: the game keeps going where it was. */
    async createInvite() {
        const old = this.link;
        this.link = null;
        old?.close('replaced');
        const link = new PeerLink();
        this.link = link;
        link.onMessage = (msg) => this.onGuestMessage(msg);
        link.onClose = (reason) => {
            if (!link.channel || link.channel.readyState !== 'open') this.lastDiagnosis = link.diagnose();
            if (this.link === link && !this.stopped) this.fire('peerLost', reason);
        };
        return link.createInvite({ n: this.name, m: this.mode, f: this.faction, r: this.engine ? 1 : 0 });
    }

    async acceptReply(code) {
        const info = await this.link.acceptReply(code);
        if (info.n) this.names[2] = String(info.n).slice(0, 24);
        return info;
    }

    onGuestMessage(msg) {
        if (this.stopped) return;
        if (msg.type === 'hello') {
            if (msg.name) this.names[2] = String(msg.name).slice(0, 24);
            const resumed = !!this.engine;
            if (!this.engine) {
                this.engine = new GameEngine({ ...this.names }, { mode: this.mode, factions: { 1: this.faction, 2: msg.faction } });
            }
            this.engine.playerNames = { ...this.names };
            this.link.send({ type: 'start', players: this.names, mode: this.mode, resumed });
            this.fire('peerJoined', { names: this.names, resumed });
            this.broadcast(resumed ? ['🔄 Reconnected.'] : [`🎮 Direct game: ${this.names[1]} vs ${this.names[2]}. Good luck!`]);
        } else if (msg.type === 'action' && this.engine) {
            const res = this.engine.apply(2, msg.action, msg.payload);
            if (!res.ok) {
                this.link.send({ type: 'rejected', error: res.error, state: this.engine.toJSON(2) });
                return;
            }
            this.broadcast(res.events);
        } else if (msg.type === 'bye') {
            this.fire('peerLost', 'left');
        }
    }

    // ---- socket-like API for the host's own GameState ----
    emit(event, data) {
        if (event !== 'gameAction' || this.stopped || !this.engine) return;
        const res = this.engine.apply(1, data?.action, data?.payload);
        if (!res.ok) {
            this.fire('actionRejected', { error: res.error, state: this.engine.toJSON(1) });
            return;
        }
        this.broadcast(res.events);
    }

    broadcast(events = []) {
        // Each side gets its own view (hidden mines)
        this.fire('state', { state: this.engine.toJSON(1), events });
        this.link?.send({ type: 'state', state: this.engine.toJSON(2), events });
    }

    stop() {
        this.stopped = true;
        this.link?.send({ type: 'bye' });
        setTimeout(() => this.link?.close('left'), 200);
    }
}

/**
 * Guest side. Events: 'start' ({ players, mode, resumed }), 'state', 'actionRejected',
 * 'peerLost' (reason)
 */
export class GuestGame extends Emitter {
    constructor({ name = 'Guest', faction = 'KINGDOMS' } = {}) {
        super();
        this.name = name;
        this.faction = faction;
        this.link = null;
        this.stopped = false;
    }

    get connected() {
        return !!this.link?.open;
    }

    /** Reads the host's invite and returns { reply, info } (info.n = host name, info.m = mode). */
    async acceptInvite(code) {
        const old = this.link;
        this.link = null;
        old?.close('replaced');
        const link = new PeerLink();
        this.link = link;
        link.onOpen = () => link.send({ type: 'hello', name: this.name, faction: this.faction });
        link.onMessage = (msg) => {
            if (this.stopped) return;
            if (msg.type === 'start') this.fire('start', msg);
            else if (msg.type === 'state') this.fire('state', msg);
            else if (msg.type === 'rejected') this.fire('actionRejected', msg);
            else if (msg.type === 'bye') this.fire('peerLost', 'left');
        };
        link.onClose = (reason) => {
            if (!link.channel || link.channel.readyState !== 'open') this.lastDiagnosis = link.diagnose();
            if (this.link === link && !this.stopped) this.fire('peerLost', reason);
        };
        return link.acceptInvite(code, { n: this.name });
    }

    emit(event, data) {
        if (event !== 'gameAction' || this.stopped) return;
        this.link?.send({ type: 'action', action: data?.action, payload: data?.payload });
    }

    stop() {
        this.stopped = true;
        this.link?.send({ type: 'bye' });
        setTimeout(() => this.link?.close('left'), 200);
    }
}
