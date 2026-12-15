/**
 * Lightweight pathfinding for 200+ autonomous agents.
 * Uses fast direct-line heuristic steering when clear, and falls back to
 * a bounded simplified A* search with a strict node cap and short path TTL.
 */

import { TileType } from './config.js';

const DIRS = Object.freeze([
    { dx: 1, dy: 0, cost: 1 },
    { dx: -1, dy: 0, cost: 1 },
    { dx: 0, dy: 1, cost: 1 },
    { dx: 0, dy: -1, cost: 1 },
    { dx: 1, dy: 1, cost: 1.41 },
    { dx: -1, dy: 1, cost: 1.41 },
    { dx: 1, dy: -1, cost: 1.41 },
    { dx: -1, dy: -1, cost: 1.41 },
]);

/** Fast Euclidean distance between two points. */
export function dist(x1, y1, x2, y2) {
    return Math.hypot(x2 - x1, y2 - y1);
}

/** Fast Manhattan distance between grid coordinates. */
export function manhattan(x1, y1, x2, y2) {
    return Math.abs(x2 - x1) + Math.abs(y2 - y1);
}

/**
 * `canSail` movement mode for aquatic creatures (sharks, serpents, kraken): deep and shallow water
 * only, never land. It is truthy, so every "may cross deep water" check treats it like sailing.
 */
export const SWIM_ONLY = 'swim';

/**
 * Checks whether an entity can traverse a tile.
 * - Shallow water: anyone can wade/swim across short gaps.
 * - Deep ocean: requires a boat (canSail=true) or flight (fireImmune/dragon).
 * - Lava: impassable unless fire-immune.
 * - canSail === SWIM_ONLY: water tiles only.
 */
export function isTileWalkable(world, tx, ty, fireImmune = false, canSail = false) {
    const tile = world.getTile(tx, ty);
    if (!tile) return false;
    if (tile.blocked) return false; // building footprint (every tile but the door)
    if (canSail === SWIM_ONLY) return tile.isWater();
    if (tile.type === TileType.DEEP_WATER && !canSail) return false;
    if (tile.type === TileType.LAVA && !fireImmune) return false;
    return true;
}

/** Terrain-only walkability (ignores building footprints): used to let units already inside a footprint walk out. */
export function isTerrainWalkable(world, tx, ty, fireImmune = false, canSail = false) {
    const tile = world.getTile(tx, ty);
    if (!tile) return false;
    if (canSail === SWIM_ONLY) return tile.isWater();
    if (tile.type === TileType.DEEP_WATER && !canSail) return false;
    if (tile.type === TileType.LAVA && !fireImmune) return false;
    return true;
}

/** True if the tile is a blocked building-footprint tile. */
export function isBuildingBlocked(world, tx, ty) {
    return Boolean(world.getTile(tx, ty)?.blocked);
}

/**
 * A* cost of a burning tile for non-fireproof walkers: steep enough that a detour of up to ~40 tiles
 * is preferred (Entity._stepDirect also refuses to step into flames, so a route through fire only
 * stands when there is no way round within the node budget, and then waits for the fire to die).
 */
export const BURNING_TILE_COST = 40;

/**
 * Movement cost multiplier for natural pathing preferences.
 */

function tileCost(world, tx, ty, fireImmune, canSail, options = null) {
    const tile = world.getTile(tx, ty);
    if (!tile) return 999;
    if (canSail === SWIM_ONLY) return tile.isWater() ? 1.0 : 999;
    // Fire first: a burning road or bridge is still a fire (paved tiles used to mask it).
    if (tile.isBurning && !fireImmune) return BURNING_TILE_COST;
    // Danger map (god-power impact zones, see AISystem.addDanger): steep extra cost near the centre.
    let extra = 0;
    const zones = options?.dangerZones;
    if (zones && zones.length > 0 && !fireImmune) {
        for (let i = 0; i < zones.length; i++) {
            const z = zones[i];
            const d = Math.hypot(tx + 0.5 - z.x, ty + 0.5 - z.y);
            if (d < z.r) extra += 8 * (1 - d / z.r);
        }
    }
    return baseTileCost(tile, fireImmune, canSail, options) + extra;
}

function baseTileCost(tile, fireImmune, canSail, options) {
    if (tile.hasStilts) return 0.85; // Bridges & coastal piers allow smooth dry crossing!
    if (tile.paved >= 2) return 0.72; // Paved stone/brick boulevards speed up citizens!
    if (tile.paved === 1) return 0.85;
    if (options?.preferForest && tile.type === TileType.FOREST) return 0.55; // Elf Shadow Ambush forest routing!
    if (tile.type === TileType.DEEP_WATER) return canSail ? 2.2 : 999;
    if (tile.type === TileType.SHALLOW_WATER) return canSail ? 1.5 : 2.8;
    if (tile.type === TileType.MOUNTAIN) return 2.1;
    if (tile.type === TileType.SNOW) return 1.5;
    if (tile.type === TileType.LAVA) return fireImmune ? 1.0 : 999;
    return 1.0;
}

/** True if a non-fire-immune unit should not step onto this tile when it has a choice (burning). */
export function isTileOnFire(world, tx, ty) {
    return Boolean(world.getTile(tx, ty)?.isBurning);
}

/**
 * Simplified bounded A* pathfinder.
 * Returns an array of `{ x, y }` tile waypoints (excluding the starting tile),
 * or an empty array if unreachable within `maxNodes`.
 */
export function findPath(world, sx, sy, gx, gy, fireImmune = false, maxNodes = 72, canSail = false, options = null) {
    const startX = Math.floor(sx);
    const startY = Math.floor(sy);
    const goalX = Math.floor(gx);
    const goalY = Math.floor(gy);

    if (startX === goalX && startY === goalY) return [];
    if (!world.inBounds(goalX, goalY)) return [];

    // Fast path: short straight distance only when midpoint is also walkable (no clipping across narrow gaps)
    if (Math.abs(goalX - startX) <= 2 && Math.abs(goalY - startY) <= 2) {
        const midX = Math.floor((startX + goalX) * 0.5);
        const midY = Math.floor((startY + goalY) * 0.5);
        const fireFree = fireImmune || (!isTileOnFire(world, goalX, goalY) && !isTileOnFire(world, midX, midY)) || isTileOnFire(world, startX, startY);
        if (fireFree && isTileWalkable(world, goalX, goalY, fireImmune, canSail) && isTileWalkable(world, midX, midY, fireImmune, canSail)) {
            return [{ x: goalX + 0.5, y: goalY + 0.5 }];
        }
    }

    const w = world.width;
    const key = (x, y) => y * w + x;
    const startKey = key(startX, startY);
    const goalKey = key(goalX, goalY);

    const open = new OpenHeap();
    open.push({ x: startX, y: startY, k: startKey, g: 0, f: manhattan(startX, startY, goalX, goalY) });
    const gScore = new Map([[startKey, 0]]);
    const cameFrom = new Map();
    const closed = new Set();

    let bestNode = open.peek();
    let bestH = bestNode.f;
    let expanded = 0;

    while (open.length > 0 && expanded < maxNodes) {
        // Pop node with lowest f (ties: earliest pushed, same order the old linear scan used)
        const current = open.pop();

        if (current.k === goalKey) {
            return reconstructPath(cameFrom, current.k, w);
        }

        if (closed.has(current.k)) continue;
        closed.add(current.k);
        expanded++;

        const curH = manhattan(current.x, current.y, goalX, goalY);
        if (curH < bestH) {
            bestH = curH;
            bestNode = current;
        }

        // A unit standing inside a footprint (e.g. a site laid out under it) may walk out through it.
        const walk = isBuildingBlocked(world, current.x, current.y) ? isTerrainWalkable : isTileWalkable;
        for (let i = 0; i < DIRS.length; i++) {
            const dx = DIRS[i].dx;
            const dy = DIRS[i].dy;
            const nx = current.x + dx;
            const ny = current.y + dy;
            if (!walk(world, nx, ny, fireImmune, canSail)) continue;
            // Prevent diagonal corner-cutting across forbidden tiles (e.g. lava, deep ocean, building corners)
            if (dx !== 0 && dy !== 0) {
                if (
                    !walk(world, current.x + dx, current.y, fireImmune, canSail) ||
                    !walk(world, current.x, current.y + dy, fireImmune, canSail)
                ) continue;
            }

            const nk = key(nx, ny);
            if (closed.has(nk)) continue;

            const stepCost = DIRS[i].cost * tileCost(world, nx, ny, fireImmune, canSail, options);
            const tentativeG = current.g + stepCost;
            const prevG = gScore.get(nk);

            if (prevG === undefined || tentativeG < prevG) {
                gScore.set(nk, tentativeG);
                cameFrom.set(nk, current.k);
                const h = Math.hypot(goalX - nx, goalY - ny);
                open.push({ x: nx, y: ny, k: nk, g: tentativeG, f: tentativeG + h });
            }
        }
    }

    // If capped out, steer toward closest reachable node found
    if (bestNode && bestNode.k !== startKey) {
        return reconstructPath(cameFrom, bestNode.k, w);
    }
    return [];
}

/**
 * Binary min-heap on (f, insertion order). Breaking f ties by insertion order reproduces exactly the
 * node the previous linear-scan open list picked (first minimum in an array that kept push order).
 */
class OpenHeap {
    constructor() {
        this.items = [];
        this.seq = 0;
    }

    get length() {
        return this.items.length;
    }

    peek() {
        return this.items[0];
    }

    _less(a, b) {
        return a.f < b.f || (a.f === b.f && a.s < b.s);
    }

    push(node) {
        node.s = this.seq++;
        const a = this.items;
        a.push(node);
        let i = a.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (!this._less(a[i], a[p])) break;
            const t = a[i]; a[i] = a[p]; a[p] = t;
            i = p;
        }
    }

    pop() {
        const a = this.items;
        const top = a[0];
        const last = a.pop();
        if (a.length > 0) {
            a[0] = last;
            let i = 0;
            const n = a.length;
            for (;;) {
                const l = 2 * i + 1;
                const r = l + 1;
                let m = i;
                if (l < n && this._less(a[l], a[m])) m = l;
                if (r < n && this._less(a[r], a[m])) m = r;
                if (m === i) break;
                const t = a[i]; a[i] = a[m]; a[m] = t;
                i = m;
            }
        }
        return top;
    }
}

function reconstructPath(cameFrom, endKey, width) {
    const path = [];
    let cur = endKey;
    while (cameFrom.has(cur)) {
        const tx = cur % width;
        const ty = Math.floor(cur / width);
        path.push({ x: tx + 0.5, y: ty + 0.5 });
        cur = cameFrom.get(cur);
    }
    path.reverse();
    return path;
}
