/**
 * Village roads as paved ground tiles (Phase 6).
 *
 * Road tiles per village = the street network derived from the village layout (every building's
 * door is linked to the town hall's door by an L-shaped lane: down its door column, then along the
 * hall's front row) + the tiles the simulation already paved (tile.paved). Each road tile picks its
 * shape from its 4 neighbours (auto-connecting: straight, corner, T, cross, dead end) and its surface
 * from the village's era: packed dirt (tribal), cobblestone (classical), flagstone slabs (modern),
 * tinted by race (human sandstone, elf pale marble, dwarf slate, orc dark earth).
 *
 * Cost: the whole network of a village is rasterised once into its own small canvas (16 px per tile,
 * the terrain buffer's resolution) and redrawn with one drawImage per visible village per frame.
 * It is rebuilt only when the village's buildings / era / race change or a terrain tile inside it
 * is dirtied (paving, flood, fire...).
 *
 * roadTilePixels() is pure (Node-testable).
 */

import { buildingDoorTile, BuildingType } from '../building.js';
import { eraBand } from '../art/palettes.js';
import { parseColor } from '../art/spriteCompiler.js';

export const ROAD_PX = 16;

/** Surface colours: [edge/mortar, base, light, dark] per style and race. */
const ROAD_COLORS = {
    dirt: {
        human: ['#8a6f4c', '#b39566', '#c9ad7f', '#9c7f55'],
        elf: ['#7f7a52', '#a8a374', '#c2bd8c', '#928d61'],
        dwarf: ['#6d6a66', '#928d84', '#aaa59b', '#7d7870'],
        orc: ['#6b4a2e', '#8f6a45', '#a5805a', '#7a5838'],
    },
    cobble: {
        human: ['#7d6b55', '#c2ad8c', '#dcc8a6', '#a8936f'],
        elf: ['#9aa39a', '#e3e6dc', '#f7f8f1', '#c7cbbf'],
        dwarf: ['#4f5562', '#8b93a2', '#a9b0bd', '#727a89'],
        orc: ['#4d3524', '#7d5f45', '#977659', '#684c35'],
    },
    flag: {
        human: ['#7b7468', '#c9c1b2', '#e2dbcd', '#ada594'],
        elf: ['#8fa39c', '#e8efea', '#ffffff', '#cbd6d0'],
        dwarf: ['#474d57', '#9aa2ad', '#b8bfc8', '#7f8792'],
        orc: ['#3f4246', '#6e7378', '#8a8f94', '#5a5e63'],
    },
};

/** Road surface style for a village era band (or a tile.paved tier 1..3). */
export function roadStyle(eraOrTier) {
    if (eraOrTier === 'tribal' || eraOrTier === 1) return 'dirt';
    if (eraOrTier === 'modern' || eraOrTier === 3) return 'flag';
    return 'cobble';
}

function tileHash(x, y, s) {
    let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * RGBA pixels (16x16) of one road tile. mask: N=1, E=2, S=4, W=8 (connected neighbours).
 * (hx, hy) vary the stones per tile. Returns Uint8ClampedArray(16 * 16 * 4).
 */
export function roadTilePixels(style, race, mask, hx = 0, hy = 0) {
    const S = ROAD_PX;
    const pal = (ROAD_COLORS[style] || ROAD_COLORS.cobble)[race] || ROAD_COLORS[style]?.human || ROAD_COLORS.cobble.human;
    const [edge, base, light, dark] = pal.map((c) => parseColor(c));
    const lo = 3, hi = 13; // road body inside the tile; arms reach the connected edges
    const inside = (x, y) => {
        if (x < 0 || y < 0 || x >= S || y >= S) {
            if (y < 0) return (mask & 1) && x >= lo && x < hi;
            if (x >= S) return (mask & 2) && y >= lo && y < hi;
            if (y >= S) return (mask & 4) && x >= lo && x < hi;
            return (mask & 8) && y >= lo && y < hi;
        }
        if (x >= lo && x < hi && y >= lo && y < hi) return true;
        if ((mask & 1) && y < lo && x >= lo && x < hi) return true;
        if ((mask & 2) && x >= hi && y >= lo && y < hi) return true;
        if ((mask & 4) && y >= hi && x >= lo && x < hi) return true;
        if ((mask & 8) && x < lo && y >= lo && y < hi) return true;
        return false;
    };
    const out = new Uint8ClampedArray(S * S * 4);
    const put = (x, y, c, a = 255) => { const i = (y * S + x) * 4; out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = a; };
    for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
            if (!inside(x, y)) {
                // Soft contact shadow just outside the right / bottom curb
                if (inside(x - 1, y) || inside(x, y - 1)) put(x, y, edge, 70);
                continue;
            }
            const isEdge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
            let c = base;
            if (style === 'dirt') {
                const h = tileHash(x + hx * 16, y + hy * 16, 5);
                c = h > 0.86 ? light : h < 0.12 ? dark : base;
                if (isEdge) c = tileHash(x + hx * 16, y + hy * 16, 9) > 0.5 ? dark : edge;
            } else if (style === 'cobble') {
                // 4x3 stones in offset rows with mortar joints, lit top-left
                const row = Math.floor((y + 1) / 3);
                const off = (row % 2) * 2 + Math.floor(tileHash(row, hy, 3) * 2);
                const cx = (x + off) % 4, cy = (y + 1) % 3;
                if (cy === 0 || cx === 0) c = edge;
                else if (cy === 1 && cx === 1) c = light;
                else if (cx === 3 || cy === 2) c = tileHash(Math.floor((x + off) / 4) + hx * 7, row + hy * 7, 1) > 0.5 ? dark : base;
                if (isEdge) c = edge;
            } else {
                // 8x8 slabs (two per tile side), joints + a light bevel
                const sx = (x + (Math.floor(y / 8) % 2) * 4) % 8, sy = y % 8;
                if (sx === 0 || sy === 0) c = edge;
                else if (sx === 1 || sy === 1) c = light;
                else if (tileHash(Math.floor((x + (Math.floor(y / 8) % 2) * 4) / 8) + hx * 3, Math.floor(y / 8) + hy * 3, 2) > 0.7) c = dark;
                if (isEdge) c = edge;
            }
            put(x, y, c);
        }
    }
    return out;
}

// --- per-village road network (browser) ---------------------------------------------------

function blocked(tile) {
    return !tile || !tile.isLand() || tile.type === 'mountain' || tile.type === 'lava' || tile.buildingId != null;
}

/** What villageRoadTiles reads from a tile, as a small code (0 blocked, 1 open, 2 open + paved). */
function roadStateCode(tile) {
    if (blocked(tile)) return 0;
    return tile.paved > 0 ? 2 : 1;
}

/** Road tiles of a village: L-shaped door lanes to the town hall + sim-paved tiles nearby. */
export function villageRoadTiles(world, v) {
    const W = world.width;
    const set = new Set();
    const hall = v.buildings.find((b) => b.type === BuildingType.TOWN_HALL);
    const add = (x, y) => {
        const t = world.getTile(x, y);
        if (!blocked(t)) set.add(y * W + x);
    };
    if (hall) {
        const hd = buildingDoorTile(hall);
        const hx = hd.x, hy = hd.y + 1;
        add(hx, hy);
        for (const b of v.buildings) {
            if (b === hall) continue;
            const d = buildingDoorTile(b);
            const bx = d.x, by = d.y + 1;
            if (Math.abs(bx - hx) + Math.abs(by - hy) > 22) continue;
            // Down / up the door column to the hall's front row, then along it to the hall door
            const sy = by <= hy ? 1 : -1;
            for (let y = by; y !== hy; y += sy) add(bx, y);
            const sx = bx <= hx ? 1 : -1;
            for (let x = bx; x !== hx + sx; x += sx) add(x, hy);
        }
    }
    // Tiles the village already paved (planned boulevards) anywhere in its territory
    if (v.tiles) {
        for (const key of v.tiles) {
            const c = key.indexOf(',');
            const x = +key.slice(0, c), y = +key.slice(c + 1);
            const t = world.getTile(x, y);
            if (t && t.paved > 0 && !blocked(t)) set.add(y * W + x);
        }
    }
    return set;
}

/** Signature of everything a village's road canvas depends on (cheap; checked every frame). */
function villageSignature(v) {
    let s = v.buildings.length * 1000003 + v.centerX * 917 + v.centerY * 7919;
    for (let i = 0; i < v.buildings.length; i++) {
        const b = v.buildings[i];
        s = (Math.imul(s, 31) + b.x * 131 + b.y * 4099 + (b.legacy1x1 ? 7 : 0)) | 0;
    }
    return `${s}|${v.tiles?.size ?? 0}|${eraBand(v.techLevel)}|${v.race}`;
}

export class RoadLayer {
    constructor(world) {
        this.world = world;
        this.cache = new Map(); // village id -> { sig, canvas, x0, y0, stale, lastUsed }
        this.frame = 0;
        this.maxCanvases = 24;
    }

    /**
     * Marks the canvases covering a dirtied terrain tile as stale (called from the terrain sync).
     * Only a change the road network can see (walkable/blocked, paved) counts: crops, saplings and
     * seasons dirty tiles all the time, and rebuilding a town's road canvas for each cost ~1.6 ms.
     */
    markTile(x, y) {
        let code = -1;
        for (const c of this.cache.values()) {
            if (c.stale || x < c.zx0 - 1 || x > c.zx1 + 1 || y < c.zy0 - 1 || y > c.zy1 + 1) continue;
            if (!c.state) { c.stale = true; continue; }
            if (code < 0) code = roadStateCode(this.world.getTile(x, y));
            const idx = (y - c.zy0 + 1) * c.sw + (x - c.zx0 + 1);
            const was = c.state[idx];
            if (was === code) continue;
            // The sim paving an open tile of this town (the common case) is patched in place
            const W = this.world.width;
            const own = this.world.getTile(x, y)?.zoneOwner === c.vid;
            if (was === 1 && code === 2 && (c.tiles?.has(y * W + x) || (own && this._pave(c, x, y)))) {
                c.state[idx] = code;
                continue;
            }
            if (was === 1 && code === 2 && !own) { c.state[idx] = code; continue; } // not ours: no effect
            c.stale = true;
        }
    }

    /** Road-relevant state of every tile in a canvas's territory box (+1 border), for markTile. */
    _snapshotState(c) {
        const sw = c.zx1 - c.zx0 + 3, sh = c.zy1 - c.zy0 + 3;
        const state = new Uint8Array(sw * sh);
        for (let j = 0; j < sh; j++) {
            for (let i = 0; i < sw; i++) state[j * sw + i] = roadStateCode(this.world.getTile(c.zx0 - 1 + i, c.zy0 - 1 + j));
        }
        c.sw = sw;
        c.state = state;
        return c;
    }

    clear() {
        this.cache.clear();
    }

    _build(v, sig) {
        const world = this.world;
        const W = world.width;
        const tiles = villageRoadTiles(world, v);
        // Territory box (dirtied tiles inside it may change the network)
        let zx0 = v.centerX - 2, zy0 = v.centerY - 2, zx1 = v.centerX + 2, zy1 = v.centerY + 2;
        if (v.tiles) for (const key of v.tiles) {
            const c = key.indexOf(',');
            const x = +key.slice(0, c), y = +key.slice(c + 1);
            if (x < zx0) zx0 = x; if (x > zx1) zx1 = x; if (y < zy0) zy0 = y; if (y > zy1) zy1 = y;
        }
        const zone = { zx0, zy0, zx1, zy1 };
        if (!tiles.size) return { sig, canvas: null, tx0: 0, ty0: 0, tx1: -1, ty1: -1, ...zone, stale: false, lastUsed: this.frame };
        let tx0 = Infinity, ty0 = Infinity, tx1 = -Infinity, ty1 = -Infinity;
        for (const k of tiles) {
            const x = k % W, y = (k - x) / W;
            if (x < tx0) tx0 = x; if (x > tx1) tx1 = x; if (y < ty0) ty0 = y; if (y > ty1) ty1 = y;
        }
        const S = ROAD_PX;
        const cw = (tx1 - tx0 + 1) * S, ch = (ty1 - ty0 + 1) * S;
        const data = new Uint8ClampedArray(cw * ch * 4);
        const style = roadStyle(eraBand(v.techLevel));
        const race = v.race;
        const has = (x, y) => tiles.has(y * W + x);
        for (const k of tiles) {
            const x = k % W, y = (k - x) / W;
            const mask = (has(x, y - 1) ? 1 : 0) | (has(x + 1, y) ? 2 : 0) | (has(x, y + 1) ? 4 : 0) | (has(x - 1, y) ? 8 : 0);
            const px = roadTilePixels(style, race, mask, x, y);
            const ox = (x - tx0) * S, oy = (y - ty0) * S;
            for (let j = 0; j < S; j++) {
                for (let i = 0; i < S; i++) {
                    const s = (j * S + i) * 4;
                    const a = px[s + 3];
                    if (!a) continue;
                    const d = ((oy + j) * cw + ox + i) * 4;
                    if (a === 255 || !data[d + 3]) { data[d] = px[s]; data[d + 1] = px[s + 1]; data[d + 2] = px[s + 2]; data[d + 3] = a; }
                }
            }
        }
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext('2d').putImageData(new ImageData(data, cw, ch), 0, 0);
        return { sig, canvas, tx0, ty0, tx1, ty1, ...zone, stale: false, lastUsed: this.frame, tiles, style, race, vid: v.id };
    }

    /**
     * A tile inside a built canvas became paved: add it to the network and repaint it and its four
     * neighbours (their joins change) in place. Returns false when a full rebuild is needed.
     */
    _pave(c, x, y) {
        if (!c.canvas || !c.tiles || x < c.tx0 || x > c.tx1 || y < c.ty0 || y > c.ty1) return false;
        const W = this.world.width;
        c.tiles.add(y * W + x);
        const ctx = c.canvas.getContext('2d');
        if (!ctx || typeof ImageData === 'undefined') return false;
        const S = ROAD_PX;
        const has = (tx, ty) => c.tiles.has(ty * W + tx);
        for (const [tx, ty] of [[x, y], [x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]) {
            if (!has(tx, ty) || tx < c.tx0 || tx > c.tx1 || ty < c.ty0 || ty > c.ty1) continue;
            const mask = (has(tx, ty - 1) ? 1 : 0) | (has(tx + 1, ty) ? 2 : 0) | (has(tx, ty + 1) ? 4 : 0) | (has(tx - 1, ty) ? 8 : 0);
            const px = roadTilePixels(c.style, c.race, mask, tx, ty);
            ctx.putImageData(new ImageData(new Uint8ClampedArray(px), S, S), (tx - c.tx0) * S, (ty - c.ty0) * S);
        }
        return true;
    }

    /** Draws every visible village's road network (one drawImage each). */
    draw(ctx, villages, bounds, ts) {
        this.frame++;
        let budget = 3; // rebuilds per frame (first builds of visible villages always go through)
        for (let i = 0; i < villages.length; i++) {
            const v = villages[i];
            let c = this.cache.get(v.id);
            const near = c && c.canvas
                ? !((c.tx1 + 1) * ts < bounds.left || c.tx0 * ts > bounds.right || (c.ty1 + 1) * ts < bounds.top || c.ty0 * ts > bounds.bottom)
                : !((v.centerX + 24) * ts < bounds.left || (v.centerX - 24) * ts > bounds.right || (v.centerY + 24) * ts < bounds.top || (v.centerY - 24) * ts > bounds.bottom);
            if (!near) continue;
            const sig = villageSignature(v);
            if (!c || c.stale || c.sig !== sig) {
                if (!c || !c.canvas || budget-- > 0) {
                    c = this._snapshotState(this._build(v, sig));
                    this.cache.set(v.id, c);
                }
            }
            c.lastUsed = this.frame;
            if (c.canvas) ctx.drawImage(c.canvas, c.tx0 * ts, c.ty0 * ts, (c.tx1 - c.tx0 + 1) * ts, (c.ty1 - c.ty0 + 1) * ts);
        }
        // Drop canvases of villages that are gone or long unseen
        if (this.cache.size > this.maxCanvases || (this.frame & 255) === 0) {
            const alive = new Set(villages.map((v) => v.id));
            for (const [id, c] of this.cache) {
                if (!alive.has(id) || (this.cache.size > this.maxCanvases && this.frame - c.lastUsed > 120)) this.cache.delete(id);
            }
        }
    }
}

const tileCanvasCache = new Map();

/** Cached 16x16 canvas of a road tile (terrain-buffer paving, no per-tile variation). */
export function roadTileCanvas(style, race, mask) {
    const key = `${style}|${race}|${mask}`;
    let c = tileCanvasCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = ROAD_PX;
    c.height = ROAD_PX;
    c.getContext('2d').putImageData(new ImageData(roadTilePixels(style, race, mask, 0, 0), ROAD_PX, ROAD_PX), 0, 0);
    tileCanvasCache.set(key, c);
    return c;
}
