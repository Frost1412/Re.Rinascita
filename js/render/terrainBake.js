/**
 * Terrain bake helpers: pure (no DOM), shared by the renderer's chunked terrain cache and the tests.
 *
 * - terrainRedrawSet: a changed tile alters its own transition masks and those of all 8 neighbours,
 *   so every one of them is re-composed.
 * - tileLayers: the {kind, mask}[] overlay list composeTile takes, from the 8 neighbours' families.
 * - BakeQueue: chunks waiting for a full re-bake, drained nearest-first under a per-frame time budget.
 */

import { familyOf, transitionLayers } from '../art/terrainPainter.js';

/** Neighbour offsets in transitionLayers order: N, NE, E, SE, S, SW, W, NW. */
const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
/** Ring indices in the order a layer's kind is looked up: N, E, S, W, NE, SE, SW, NW. */
const KIND_ORDER = [0, 2, 4, 6, 1, 3, 5, 7];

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

/**
 * Transition overlays of a tile: transitionLayers over its 8 neighbours' families, each family
 * mapped to the kind of its first neighbour in N, E, S, W, NE, SE, SW, NW order.
 * @param {{getTile(x:number,y:number):object|null}} world
 * @param {{x:number,y:number}} tile
 * @param {(tile:object) => string} kindOf - terrain kind of a tile (season-aware)
 * @returns {{kind:string, mask:number}[]}
 */
export function tileLayers(world, tile, kindOf) {
    for (let i = 0; i < 8; i++) {
        const n = world.getTile(tile.x + RING[i][0], tile.y + RING[i][1]);
        nbrKinds[i] = n ? kindOf(n) : null;
        nbrFams[i] = n ? familyOf(nbrKinds[i]) : null;
    }
    const layers = transitionLayers(familyOf(kindOf(tile)), nbrFams);
    const out = new Array(layers.length);
    for (let l = 0; l < layers.length; l++) {
        const f = layers[l].family;
        let kind = null;
        for (const i of KIND_ORDER) if (nbrFams[i] === f) { kind = nbrKinds[i]; break; }
        out[l] = { kind, mask: layers[l].mask };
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
