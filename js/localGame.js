// Single player: runs the whole game in the browser (works offline).
// It mimics the server's socket API ('gameAction' in, 'state' / 'actionRejected'
// out) so the rest of the client doesn't know the difference.

import { GameEngine } from './engine.js';
import { AIPlayer, DIFFICULTIES } from './ai.js';

const HUMAN = 1;
const CPU = 2;

export class LocalGame {
    constructor({ playerName = 'You', difficulty = 'normal', mode = 'conquest', factions, stepDelay = 650 } = {}) {
        this.difficulty = DIFFICULTIES[difficulty] ? difficulty : 'normal';
        const cfg = DIFFICULTIES[this.difficulty];
        this.cpuName = `CPU ${cfg.icon} ${cfg.name}`;
        this.engine = new GameEngine({ [HUMAN]: playerName, [CPU]: this.cpuName }, { mode, factions });
        this.ai = new AIPlayer(CPU, this.difficulty);
        this.stepDelay = stepDelay;
        this.handlers = {};
        this.timer = null;
        this.cpuTurnKey = null;
        this.stopped = false;
        this.connected = true;
    }

    // ---- socket-like API ----
    on(event, fn) {
        (this.handlers[event] ||= []).push(fn);
    }

    emit(event, data) {
        if (event !== 'gameAction' || this.stopped) return;
        const res = this.engine.apply(HUMAN, data?.action, data?.payload);
        if (!res.ok) {
            this.fire('actionRejected', { error: res.error, state: this.engine.toJSON(HUMAN) });
            return;
        }
        this.broadcast(res.events);
        this.maybeRunCpu();
    }

    fire(event, data) {
        for (const fn of this.handlers[event] || []) fn(data);
    }

    broadcast(events = []) {
        this.fire('state', { state: this.engine.toJSON(HUMAN), events });
    }

    // ---- game flow ----
    start() {
        this.broadcast([`🎮 Single player vs ${this.cpuName}. Good luck!`]);
        this.maybeRunCpu();
    }

    stop() {
        this.stopped = true;
        clearTimeout(this.timer);
    }

    maybeRunCpu() {
        if (this.stopped || this.engine.winner !== null || this.engine.currentPlayer !== CPU) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.cpuStep(), this.stepDelay);
    }

    /** One CPU action at a time, with a pause, so the player sees each move. */
    cpuStep() {
        const e = this.engine;
        if (this.stopped || e.winner !== null || e.currentPlayer !== CPU) return;
        // Wait while a popup (dice roll, turn banner) is on screen so every CPU move is visible
        if (this.isBusy?.()) {
            this.timer = setTimeout(() => this.cpuStep(), 150);
            return;
        }

        // Hard: income bonus once at the start of each CPU turn
        const key = `${e.round}:${e.turnInRound}`;
        if (key !== this.cpuTurnKey) {
            this.cpuTurnKey = key;
            const bonus = DIFFICULTIES[this.difficulty].incomeBonus;
            if (bonus) e.players[CPU].resources[this.ai.bonusResource(e)] += bonus;
        }

        let a = this.ai.nextAction(e);
        let res = e.apply(CPU, a.action, a.payload);
        if (!res.ok) {
            this.ai.reject(a);
            // Never get stuck: end the turn if the AI keeps failing
            if (a.action === 'endTurn') return;
            this.timer = setTimeout(() => this.cpuStep(), 0);
            return;
        }
        this.broadcast(res.events);
        if (e.currentPlayer === CPU && e.winner === null) {
            // quick steps for bookkeeping, normal pace for visible moves
            const visible = ['move', 'attack', 'placeUnit', 'placeTerrain', 'placeFreeUnit', 'placeBuilding'].includes(a.action);
            this.timer = setTimeout(() => this.cpuStep(), visible ? this.stepDelay : 150);
        }
    }
}
