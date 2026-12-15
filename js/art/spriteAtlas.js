/**
 * Sprite atlas: compiled sprites packed lazily into a few large page canvases.
 *
 *   const e = atlas.get(key, () => compileSprite(def, opts));   // built once, then cached
 *   drawAtlasSprite(ctx, e, worldX, worldY);
 *
 * Entries: { canvas, sx, sy, w, h, ax, ay, scale }. A build function returning null/empty is
 * cached as `null` (nothing to draw). Keys come from spriteKey(kind, race, era, colour, frame, ...)
 * so the cache distinguishes every combination that actually appears in the world.
 *
 * Limits: pages are pageSize² (default 1024², 4 MB each), at most maxPages (default 8 → 32 MB).
 * When the last page is full the whole atlas is reset (generation++) and refilled lazily from
 * the sprites still in use — simple, bounded, and cheap because sprites rebuild in microseconds.
 * Sprites larger than a page get their own canvas (counted against the same entry limit).
 */

import { createCanvas, downsamplePixels } from './spriteCompiler.js';

const PAD = 1; // transparent gutter so nearest-neighbour sampling never bleeds into neighbours

export function spriteKey(kind, race = '', era = '', color = '', frame = 0, extra = '') {
    return `${kind}|${race}|${era}|${color}|${frame}|${extra}`;
}

export class SpriteAtlas {
    /**
     * @param {object} [o]
     * @param {number} [o.pageSize=1024]
     * @param {number} [o.maxPages=8]
     * @param {number} [o.maxEntries=20000]
     * @param {(w:number,h:number)=>any} [o.createCanvas] - injectable for tests
     */
    constructor({ pageSize = 1024, maxPages = 8, maxEntries = 20000, createCanvas: make = createCanvas } = {}) {
        this.pageSize = pageSize;
        this.maxPages = maxPages;
        this.maxEntries = maxEntries;
        this._make = make;
        this.entries = new Map();
        this.pages = [];
        this.generation = 0;
        this.builds = 0;
    }

    /** Cached entry for key, building (and packing) it on first use. */
    get(key, build) {
        const hit = this.entries.get(key);
        if (hit !== undefined) return hit;
        return this._insert(key, build());
    }

    /** Like get(), but returns the half-scale LOD version of the sprite. */
    getLod(key, build) {
        const k = key + '#lod';
        const hit = this.entries.get(k);
        if (hit !== undefined) return hit;
        const px = build();
        return this._insert(k, px && px.w && px.h ? downsamplePixels(px) : null);
    }

    has(key) {
        return this.entries.has(key);
    }

    clear() {
        this.entries.clear();
        this.pages = [];
        this.generation++;
    }

    stats() {
        return { entries: this.entries.size, pages: this.pages.length, generation: this.generation, builds: this.builds };
    }

    _insert(key, px) {
        this.builds++;
        if (!px || !px.w || !px.h) {
            this.entries.set(key, null);
            return null;
        }
        if (this.entries.size >= this.maxEntries) this.clear();
        const slot = this._alloc(px.w + PAD * 2, px.h + PAD * 2);
        let entry;
        if (slot) {
            this._put(slot.page, px, slot.x + PAD, slot.y + PAD);
            entry = { canvas: slot.page.canvas, sx: slot.x + PAD, sy: slot.y + PAD, w: px.w, h: px.h, ax: px.ax, ay: px.ay, scale: px.scale ?? 1 };
        } else {
            // Oversized sprite: its own canvas
            const page = { canvas: this._make(px.w, px.h), ctx: null };
            this._put(page, px, 0, 0);
            entry = { canvas: page.canvas, sx: 0, sy: 0, w: px.w, h: px.h, ax: px.ax, ay: px.ay, scale: px.scale ?? 1 };
        }
        this.entries.set(key, entry);
        return entry;
    }

    _put(page, px, x, y) {
        if (!page.ctx) page.ctx = page.canvas.getContext('2d');
        if (!page.ctx) return;
        if (typeof ImageData !== 'undefined') {
            page.ctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.w, px.h), x, y);
        } else if (page.ctx.putPixels) {
            page.ctx.putPixels(px, x, y); // test double hook
        }
    }

    /** Shelf packing. Returns { page, x, y } or null when the sprite is larger than a page. */
    _alloc(w, h) {
        const S = this.pageSize;
        if (w > S || h > S) return null;
        for (let attempt = 0; attempt < 2; attempt++) {
            const page = this.pages[this.pages.length - 1];
            if (page) {
                if (page.cx + w > S) {
                    page.cy += page.shelfH;
                    page.cx = 0;
                    page.shelfH = 0;
                }
                if (page.cy + h <= S) {
                    const at = { page, x: page.cx, y: page.cy };
                    page.cx += w;
                    page.shelfH = Math.max(page.shelfH, h);
                    return at;
                }
            }
            if (this.pages.length >= this.maxPages) {
                this.clear(); // eviction: drop everything, refill lazily
            }
            this.pages.push({ canvas: this._make(S, S), ctx: null, cx: 0, cy: 0, shelfH: 0 });
        }
        return null;
    }
}

/** Shared world atlas (pages are created lazily on first use, so importing is Node-safe). */
export const worldAtlas = new SpriteAtlas();

/** Draws an atlas entry so its anchor lands on (x, y) in world units. */
export function drawAtlasSprite(ctx, e, x, y) {
    const s = e.scale;
    if (s === 1) {
        ctx.drawImage(e.canvas, e.sx, e.sy, e.w, e.h, x - e.ax, y - e.ay, e.w, e.h);
    } else {
        ctx.drawImage(e.canvas, e.sx, e.sy, e.w, e.h, x - e.ax * s, y - e.ay * s, e.w * s, e.h * s);
    }
}
