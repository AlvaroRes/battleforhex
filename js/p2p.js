// Direct (peer to peer) connection between two copies of the game, with no game
// server: WebRTC data channel + a manual "handshake" by message.
//
//   1. The host creates an invite code (its connection offer) and sends it
//      to a friend, for example by WhatsApp.
//   2. The friend pastes it and gets a reply code (the answer) to send back.
//   3. The host pastes the reply and both games connect directly.
//
// Only public STUN servers are used, to discover each side's public address.
// No game data goes through them.

export const P2P_VERSION = 1;

const ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' }
];

const INVITE = 'HEXI';
const REPLY = 'HEXR';

// ---------- code encoding (JSON -> deflate -> base64url) ----------
const toB64 = (bytes) => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64 = (str) => {
    const b = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

async function pipe(bytes, stream) {
    const out = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(out).arrayBuffer());
}

// Drop SDP lines a data-channel-only connection doesn't need: shorter codes.
function slimSdp(sdp) {
    return sdp.split('\r\n').filter((l) =>
        l && !l.startsWith('a=extmap-allow-mixed') && !l.startsWith('a=msid-semantic')
    ).join('\r\n') + '\r\n';
}

export async function encodeCode(prefix, obj) {
    const json = new TextEncoder().encode(JSON.stringify(obj));
    const packed = typeof CompressionStream !== 'undefined'
        ? 'z' + toB64(await pipe(json, new CompressionStream('deflate-raw')))
        : 'j' + toB64(json);
    return `${prefix}.${packed}`;
}

export async function decodeCode(text, prefix) {
    const m = String(text || '').match(new RegExp(`${prefix}\\.([zj])([A-Za-z0-9_-]+)`));
    if (!m) return null;
    try {
        let bytes = fromB64(m[2]);
        if (m[1] === 'z') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return null;   // cut or mistyped code
    }
}

/** Finds an invite or reply code inside any pasted text (a whole WhatsApp message works). */
export function findCode(text) {
    const m = String(text || '').match(/HEX[IR]\.[zj][A-Za-z0-9_-]+/);
    return m ? m[0] : null;
}

export const isInvite = (code) => !!code && code.startsWith(INVITE + '.');
export const isReply = (code) => !!code && code.startsWith(REPLY + '.');

// ---------- connection ----------
/** Which kinds of address this side found: host (local network), srflx (public, via STUN), relay. */
export function candidateKinds(sdp) {
    const kinds = new Set();
    for (const m of String(sdp || '').matchAll(/ typ (host|srflx|prflx|relay)/g)) kinds.add(m[1]);
    return [...kinds].join(',');
}

/** Plain-language reason a direct connection failed, from both sides' candidates. */
export function explainFailure(mine, theirs) {
    const pub = (k) => String(k || '').includes('srflx');
    if (!pub(mine) && !pub(theirs)) return "Neither device could find its public address (internet blocked, or a firewall). It can only work with both on the same Wi-Fi.";
    if (!pub(mine)) return "Your device couldn't find its public address (firewall or VPN?). Try another network, or both on the same Wi-Fi.";
    if (!pub(theirs)) return "Your friend's device couldn't find its public address (firewall or VPN?). Ask them to try another network, or both on the same Wi-Fi.";
    return "Both devices reached the internet, but one of the networks blocks direct connections (common on mobile data and some routers). Try with both on Wi-Fi, ideally the same one.";
}

function waitForIce(pc, timeoutMs = 4000) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
        const done = () => { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
        const check = () => { if (pc.iceGatheringState === 'complete') done(); };
        const t = setTimeout(done, timeoutMs);   // use whatever was found by then
        pc.addEventListener('icegatheringstatechange', check);
    });
}

/**
 * One direct link to the other player. Messages are JSON objects.
 * Events: onOpen(), onMessage(msg), onClose(reason)
 */
export class PeerLink {
    constructor() {
        this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
        this.channel = null;
        this.closed = false;
        this.onOpen = () => {};
        this.onMessage = () => {};
        this.onClose = () => {};
        this.lastSeen = Date.now();
        this.pingTimer = null;
        this.dropTimer = null;

        this.pc.addEventListener('datachannel', (e) => this.attach(e.channel));
        this.pc.addEventListener('connectionstatechange', () => {
            const s = this.pc.connectionState;
            if (s === 'failed' || s === 'closed') this.close('connection ' + s);
            // 'disconnected' can recover by itself: give it a moment
            clearTimeout(this.dropTimer);
            if (s === 'disconnected') this.dropTimer = setTimeout(() => this.close('connection lost'), 10000);
        });
    }

    attach(channel) {
        this.channel = channel;
        channel.addEventListener('open', () => {
            this.lastSeen = Date.now();
            // keepalive: notice a dead link even if the browser doesn't tell us
            this.pingTimer = setInterval(() => {
                if (Date.now() - this.lastSeen > 25000) return this.close('no response');
                this.send({ type: 'ping' });
            }, 5000);
            this.onOpen();
        });
        channel.addEventListener('message', (e) => {
            this.lastSeen = Date.now();
            let msg;
            try { msg = JSON.parse(e.data); } catch { return; }
            if (msg.type === 'ping') return;
            this.onMessage(msg);
        });
        channel.addEventListener('close', () => this.close('channel closed'));
    }

    send(msg) {
        if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(msg));
    }

    get open() {
        return !this.closed && this.channel?.readyState === 'open';
    }

    /** Host: build the invite code. */
    async createInvite(info) {
        this.attach(this.pc.createDataChannel('hex', { ordered: true }));
        await this.pc.setLocalDescription(await this.pc.createOffer());
        await waitForIce(this.pc);
        this.myKinds = candidateKinds(this.pc.localDescription.sdp);
        return encodeCode(INVITE, { v: P2P_VERSION, ...info, sdp: slimSdp(this.pc.localDescription.sdp) });
    }

    /** Guest: read the invite and build the reply code. Returns { reply, info }. */
    async acceptInvite(code, info) {
        const invite = await decodeCode(code, INVITE);
        if (!invite?.sdp) throw new Error("That invite code is incomplete or wrong. Copy the whole message again.");
        if (invite.v !== P2P_VERSION) throw new Error('This invite comes from a different version of the game. Update both games.');
        this.theirKinds = candidateKinds(invite.sdp);
        await this.pc.setRemoteDescription({ type: 'offer', sdp: invite.sdp });
        await this.pc.setLocalDescription(await this.pc.createAnswer());
        await waitForIce(this.pc);
        this.myKinds = candidateKinds(this.pc.localDescription.sdp);
        const reply = await encodeCode(REPLY, { v: P2P_VERSION, ...info, sdp: slimSdp(this.pc.localDescription.sdp) });
        const { sdp, ...rest } = invite;
        return { reply, info: rest };
    }

    /** Host: read the friend's reply. Returns the friend's info. */
    async acceptReply(code) {
        const reply = await decodeCode(code, REPLY);
        if (!reply?.sdp) throw new Error("That reply code is incomplete or wrong. Copy the whole message again.");
        if (reply.v !== P2P_VERSION) throw new Error('Your friend has a different version of the game. Update both games.');
        this.theirKinds = candidateKinds(reply.sdp);
        await this.pc.setRemoteDescription({ type: 'answer', sdp: reply.sdp });
        const { sdp, ...rest } = reply;
        return rest;
    }

    /** Why it didn't connect, in plain words. */
    diagnose() {
        return explainFailure(this.myKinds, this.theirKinds) +
            ` [you: ${this.myKinds || 'none'} | friend: ${this.theirKinds || 'none'} | ${this.pc.iceConnectionState}]`;
    }

    close(reason = 'closed') {
        if (this.closed) return;
        this.closed = true;
        clearInterval(this.pingTimer);
        clearTimeout(this.dropTimer);
        try { this.channel?.close(); } catch { /* ignore */ }
        try { this.pc.close(); } catch { /* ignore */ }
        this.onClose(reason);
    }
}
