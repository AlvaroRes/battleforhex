import { HexUtils } from './hexUtils.js';

export const Pathfinding = {
    // Check if a hex is connected to a player's start side
    isConnectedToStart(grid, hex, playerStartHex, player) {
        if (hex.q === playerStartHex.q && hex.r === playerStartHex.r) return true;

        const queue = [hex];
        const visited = new Set();
        visited.add(`${hex.q},${hex.r}`);

        while (queue.length > 0) {
            const current = queue.shift();

            if (current.q === playerStartHex.q && current.r === playerStartHex.r) return true;

            const neighbors = HexUtils.getNeighbors(current);
            for (const n of neighbors) {
                const nId = `${n.q},${n.r}`;
                if (grid.has(nId) && !visited.has(nId)) {
                    const neighborHex = grid.get(nId);
                    // Connectivity flows through existing terrain tiles
                    // OR if we are adjacent to the start hex (which is the anchor)
                    if (neighborHex.terrain || (neighborHex.q === playerStartHex.q && neighborHex.r === playerStartHex.r)) {
                        visited.add(nId);
                        queue.push(neighborHex);
                    }
                }
            }
        }
        return false;
    },

    // Get reachable hexes for a unit (Movement)
    getReachableHexes(grid, startHex, moveRange) {
        const reachable = [];
        const visited = new Set();
        visited.add(`${startHex.q},${startHex.r}`);

        const queue = [{ hex: startHex, dist: 0 }];

        while (queue.length > 0) {
            const { hex, dist } = queue.shift();

            if (dist < moveRange) {
                const neighbors = HexUtils.getNeighbors(hex);
                for (const n of neighbors) {
                    const nId = `${n.q},${n.r}`;
                    if (grid.has(nId) && !visited.has(nId)) {
                        const neighborHex = grid.get(nId);
                        // Can only move onto tiles with terrain and NO unit (buildings are okay)
                        if (neighborHex.terrain && !neighborHex.unit) {
                            visited.add(nId);
                            reachable.push(neighborHex);
                            queue.push({ hex: neighborHex, dist: dist + 1 });
                        }
                    }
                }
            }
        }
        return reachable;
    }
};
