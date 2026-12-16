/**
 * Terrain bake helpers: pure (no DOM), shared by the renderer's chunked terrain cache and the tests.
 *
 * - terrainRedrawSet: a changed tile alters its own transition masks and those of all 8 neighbours,
 *   so every one of them is re-composed.
 * - tileLayers: the {kind, mask, shade}[] overlay list composeTile takes, from the 8 neighbours' kinds.
 * - BakeQueue: chunks waiting for a full re-bake, drained nearest-first under a per-frame time budget.
 */

import { familyOf, kindRank, transitionLayers } from '../art/terrainPainter.js';

/** Neighbour offsets in transitionLayers order: N, NE, E, SE, S, SW, W, NW. */
const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

/**
 * The dirty tiles plus all 8 neighbours of each (clipped to the world).
 * @param {{getTile(x:number,y:number):object|null}} world
 * @param {Iterable<{x:number,y:number}>} dirtyTiles
 * @returns {Set<object>}
 */
export function terrainRedrawSet(world, dirtyTiles) {
    const out = new Set();
    for (const t of dirtyTiles) {
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                const n = world.getTile(t.x + dx, t.y + dy);
                if (n) out.add(n);
            }
        }
    }
    return out;
}

const nbrKinds = new Array(8);
const nbrFams = new Array(8);

/** Rim shade of a same-family blend (water depth, rock tone, season): a faint edge, no dark line. */
export const BLEND_SHADE = 0.94;

/** transitionLayers' mask rule for one predicate: orthogonal bits, diagonals only where both adjacent orthogonals miss. */
function maskWhere(pred) {
    let m = 0;
    for (let i = 0; i < 8; i += 2) if (pred(i)) m |= 1 << i;
    for (let i = 1; i < 8; i += 2) if (pred(i) && !pred(i - 1) && !pred((i + 1) & 7)) m |= 1 << i;
    return m;
}

/** Distinct neighbour kinds of a family (optionally above a rank), ascending kindRank. */
function kindsOf(family, minRank) {
    const ks = [];
    for (let i = 0; i < 8; i++) {
        const k = nbrKinds[i];
        if (k !== null && nbrFams[i] === family && kindRank(k) > minRank && !ks.includes(k)) ks.push(k);
    }
    return ks.sort((a, b) => kindRank(a) - kindRank(b));
}

/**
 * Overlay layers of a tile, in drawing order:
 * 1. same-family blends: each neighbour kind of the tile's own family with a higher kindRank
 *    (deep1 over deep0, summer grass over spring grass...), masked by its own bits, faint rim;
 * 2. cross-family transitions (transitionLayers over the 8 families): the family's lowest-rank
 *    neighbour kind through the family mask, then each higher-rank kind of that family through its
 *    own bits on top, so a season / depth boundary carries on through the overlay band.
 * @param {{getTile(x:number,y:number):object|null}} world
 * @param {{x:number,y:number}} tile
 * @param {(tile:object) => string} kindOf - terrain kind of a tile (season-aware)
 * @param {(i:number, nbr:object) => boolean} [ignore] - neighbour i (RING order) casts no overlay
 *   (e.g. a cliff face already draws that edge)
 * @returns {{kind:string, mask:number, shade?:number}[]}
 */
export function tileLayers(world, tile, kindOf, ignore = null) {
    for (let i = 0; i < 8; i++) {
        let n = world.getTile(tile.x + RING[i][0], tile.y + RING[i][1]);
        if (n && ignore && ignore(i, n)) n = null;
        nbrKinds[i] = n ? kindOf(n) : null;
        nbrFams[i] = n ? familyOf(nbrKinds[i]) : null;
    }
    const self = kindOf(tile);
    const selfFam = familyOf(self);
    const out = [];
    for (const k of kindsOf(selfFam, kindRank(self))) {
        out.push({ kind: k, mask: maskWhere((i) => nbrKinds[i] === k), shade: BLEND_SHADE });
    }
    for (const { family, mask } of transitionLayers(selfFam, nbrFams)) {
        const ks = kindsOf(family, -1);
        out.push({ kind: ks[0], mask });
        for (let j = 1; j < ks.length; j++) {
            const m = maskWhere((i) => nbrKinds[i] === ks[j]);
            if (m) out.push({ kind: ks[j], mask: m });
        }
    }
    return out;
}

/** Chunks waiting for a full bake; drained nearest-first within a per-frame budget. */
export class BakeQueue {
    /** @param {(chunkIndex:number) => number} [distanceOf] - priority (lower bakes first), read at drain time */
    constructor(distanceOf = () => 0) {
        this.distanceOf = distanceOf;
        this.pending = new Set();
    }

    get size() { return this.pending.size; }
    push(chunkIndex) { this.pending.add(chunkIndex); }
    has(chunkIndex) { return this.pending.has(chunkIndex); }
    delete(chunkIndex) { return this.pending.delete(chunkIndex); }
    clear() { this.pending.clear(); }

    /**
     * Bakes queued chunks, nearest first, until the queue is empty or `now() - start` reaches budgetMs.
     * @param {number} budgetMs
     * @param {() => number} now - clock in ms (performance.now in the browser, fake in tests)
     * @param {(chunkIndex:number) => void} bakeFn
     * @returns {number} chunks baked
     */
    drain(budgetMs, now, bakeFn) {
        if (this.pending.size === 0) return 0;
        const t0 = now();
        const order = [...this.pending].sort((a, b) => this.distanceOf(a) - this.distanceOf(b));
        let n = 0;
        for (const i of order) {
            if (now() - t0 >= budgetMs) break;
            this.pending.delete(i);
            bakeFn(i);
            n++;
        }
        return n;
    }
}
