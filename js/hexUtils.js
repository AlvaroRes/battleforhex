import { CONSTANTS } from './constants.js';

export const HexUtils = {
    // Convert axial (q, r) to pixel (x, y)
    hexToPixel(q, r) {
        const size = CONSTANTS.HEX_SIZE;
        const x = size * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r);
        const y = size * (3 / 2 * r);
        return { x: x + CONSTANTS.CANVAS_WIDTH / 2, y: y + CONSTANTS.CANVAS_HEIGHT / 2 };
    },

    // Convert pixel (x, y) to axial (q, r) - rounded
    pixelToHex(x, y) {
        const size = CONSTANTS.HEX_SIZE;
        const px = x - CONSTANTS.CANVAS_WIDTH / 2;
        const py = y - CONSTANTS.CANVAS_HEIGHT / 2;

        const q = (Math.sqrt(3) / 3 * px - 1 / 3 * py) / size;
        const r = (2 / 3 * py) / size;

        return this.hexRound(q, r);
    },

    // Round floating point axial coords to nearest hex
    hexRound(q, r) {
        let s = -q - r;
        let rq = Math.round(q);
        let rr = Math.round(r);
        let rs = Math.round(s);

        const q_diff = Math.abs(rq - q);
        const r_diff = Math.abs(rr - r);
        const s_diff = Math.abs(rs - s);

        if (q_diff > r_diff && q_diff > s_diff) {
            rq = -rr - rs;
        } else if (r_diff > s_diff) {
            rr = -rq - rs;
        } else {
            rs = -rq - rr;
        }

        return { q: rq, r: rr };
    },

    // Get distance between two hexes
    distance(h1, h2) {
        return (Math.abs(h1.q - h2.q) + Math.abs(h1.q + h1.r - h2.q - h2.r) + Math.abs(h1.r - h2.r)) / 2;
    },

    // Get all neighbors of a hex
    getNeighbors(hex) {
        const directions = [
            { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 },
            { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 }
        ];
        return directions.map(d => ({ q: hex.q + d.q, r: hex.r + d.r }));
    },

    // Generate the grid map
    generateGrid(radius) {
        const map = new Map();
        for (let q = -radius; q <= radius; q++) {
            const r1 = Math.max(-radius, -q - radius);
            const r2 = Math.min(radius, -q + radius);
            for (let r = r1; r <= r2; r++) {
                const id = `${q},${r}`;
                map.set(id, {
                    q, r,
                    terrain: null, // 'MOUNTAIN', 'FOREST', 'PLAIN'
                    unit: null,    // { type, owner, hp }
                    building: null // { type, hp }
                });
            }
        }
        return map;
    }
};
