/**
 * World pass: everything that stands up out of the ground (trees and props, buildings, vessels,
 * people and creatures) is collected into one list, sorted by its ground line (y-sort) and drawn
 * back to front, so a villager behind a house or a tree is covered by it and one in front is not.
 *
 * Items are pooled (no per-frame allocation once warm). Two kinds of item:
 *   - sprite items: an atlas entry drawn with drawImage (fast path, no callback);
 *   - callback items: (kind, ref, x, y, a) dispatched to a drawer registered with register(kind, fn),
 *     used for everything still drawn by the legacy fillRect code (race buildings, people...).
 *
 * Ties keep insertion order (collect nature, then buildings, vessels, entities — the legacy layer
 * order), so equal-depth items layer exactly as before.
 */

import { drawAtlasSprite } from '../art/spriteAtlas.js';

export const SPRITE_KIND = 0;

export class WorldPass {
    constructor() {
        this.pool = [];
        this.count = 0;
        this.order = [];
        this.drawers = [];
        this.kinds = new Map();
        this._cmp = (a, b) => a.sortY - b.sortY || a.seq - b.seq;
    }

    /** Registers a drawer for a callback kind; returns its numeric kind id. */
    register(name, fn) {
        let id = this.kinds.get(name);
        if (id === undefined) {
            id = this.drawers.length + 1;
            this.kinds.set(name, id);
        }
        this.drawers[id] = fn;
        return id;
    }

    begin() {
        this.count = 0;
    }

    _next(sortY) {
        let it = this.pool[this.count];
        if (!it) {
            it = { sortY: 0, seq: 0, kind: 0, entry: null, ref: null, x: 0, y: 0, a: null, alpha: 1 };
            this.pool[this.count] = it;
        }
        it.sortY = sortY;
        it.seq = this.count++;
        return it;
    }

    /** Queues an atlas sprite with its anchor at (x, y). */
    addSprite(entry, x, y, sortY, alpha = 1) {
        if (!entry) return;
        const it = this._next(sortY);
        it.kind = SPRITE_KIND;
        it.entry = entry;
        it.ref = null;
        it.a = null;
        it.x = x;
        it.y = y;
        it.alpha = alpha;
    }

    /** Queues a callback item; drawer(ctx, ref, x, y, a) is called in depth order. */
    add(kindId, sortY, ref, x = 0, y = 0, a = null) {
        const it = this._next(sortY);
        it.kind = kindId;
        it.entry = null;
        it.ref = ref;
        it.x = x;
        it.y = y;
        it.a = a;
        it.alpha = 1;
    }

    get size() {
        return this.count;
    }

    /** Sorts by bottom edge and draws everything queued since begin(). */
    flush(ctx) {
        const order = this.order;
        const n = this.count;
        order.length = n;
        for (let i = 0; i < n; i++) order[i] = this.pool[i];
        order.sort(this._cmp);
        for (let i = 0; i < n; i++) {
            const it = order[i];
            if (it.kind === SPRITE_KIND) {
                if (it.alpha !== 1) {
                    ctx.globalAlpha = it.alpha;
                    drawAtlasSprite(ctx, it.entry, it.x, it.y);
                    ctx.globalAlpha = 1;
                } else {
                    drawAtlasSprite(ctx, it.entry, it.x, it.y);
                }
            } else {
                this.drawers[it.kind](ctx, it.ref, it.x, it.y, it.a);
            }
            it.ref = null;
            it.entry = null;
            it.a = null;
        }
        order.length = 0;
        this.count = 0;
    }
}

/**
 * Depth key (world units) of a building / prop occupying a tile footprint: the centre line of the
 * footprint's front (bottom) row. Entities stand at tile centres, so a unit on that row draws in
 * front of the building (as before the pass existed) and anything further back is covered by it.
 * Single-tile buildings today use footprintH = 1; multi-tile footprints pass their height.
 */
export function footprintSortY(tileY, tileSize, footprintH = 1) {
    return (tileY + footprintH) * tileSize - tileSize * 0.5;
}
