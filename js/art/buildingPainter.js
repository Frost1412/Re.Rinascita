/**
 * Building painter: a tiny palette-indexed raster for the procedural building generator
 * (js/art/sprites/buildings.js).
 *
 * Pixels are colour *slots* (Uint8), not colours. A slot is either a special (ink outline, drop
 * shadow, window) or one step of a material ramp [light, mid, dark]. The finished index buffer is
 * coloured by colorize() with a palette for (race, era, kingdom colour, day/night) — a real
 * palette swap: one geometry, any kingdom colour, day or night windows.
 *
 * Every pixel also carries a *tag* (ground plate, wall, roof, decoration) so the generator can derive
 * the construction stages and the ruin from the finished building (cut walls, drop the roof...).
 *
 * Art direction (spec "Định hướng mỹ thuật thống nhất"): light from the top-left (left / top edges
 * one step lighter, right / bottom edges one step darker), warm brown ink outline (never black),
 * soft drop shadow toward the bottom-right. Pure data: runs in Node (unit tests) and the browser.
 */

import { parseColor } from './spriteCompiler.js';
import { kingdomRamp, NIGHT_WINDOW, DAY_WINDOW, INK } from './palettes.js';

/** Special slots. */
export const SLOT = Object.freeze({ clear: 0, ink: 1, shadow: 2, win: 3 });

/** Material ramps (3 slots each: light, mid, dark). */
export const RAMP_NAMES = Object.freeze([
    'wall', 'wall2', 'roof', 'roof2', 'wood', 'stone', 'metal', 'leaf', 'yard', 'cloth', 'gold', 'glass',
    'water', 'crop', 'fire', 'smoke', 'teal', 'king', 'bone', 'hide', 'marble', 'char', 'grass', 'dark', 'glow',
]);

/** name -> [light, mid, dark] slot ids */
export const R = Object.freeze(Object.fromEntries(RAMP_NAMES.map((n, i) => [n, Object.freeze([4 + i * 3, 5 + i * 3, 6 + i * 3])])));

/** Emissive / translucent ramps: never outlined and never cause an outline. */
const GLOW_RAMPS = ['fire', 'smoke', 'glow'];
const GLOW = new Uint8Array(256);
GLOW[SLOT.shadow] = 1;
for (const n of GLOW_RAMPS) for (const s of R[n]) GLOW[s] = 1;
export function isGlowSlot(s) { return GLOW[s] === 1; }

/** Pixel tags (what a pixel belongs to; used by construction / ruin transforms). */
export const TAG = Object.freeze({ none: 0, ground: 1, wall: 2, roof: 3, deco: 4, fx: 5 });

export class Painter {
    constructor(W, H) {
        this.W = W;
        this.H = H;
        this.px = new Uint8Array(W * H);
        this.tag = new Uint8Array(W * H);
        this.t = TAG.wall;
        /** Rows above clipTop only accept ground-plate pixels (keeps structures within their height). */
        this.clipTop = 0;
    }

    /** Sets one pixel (ignored outside the canvas). */
    set(x, y, s) {
        x = Math.floor(x); y = Math.floor(y);
        if (x < 0 || y < 0 || x >= this.W || y >= this.H) return;
        if (y < this.clipTop && this.t !== TAG.ground) return;
        const i = y * this.W + x;
        this.px[i] = s;
        this.tag[i] = s ? this.t : 0;
    }

    get(x, y) {
        x = Math.floor(x); y = Math.floor(y);
        if (x < 0 || y < 0 || x >= this.W || y >= this.H) return 0;
        return this.px[y * this.W + x];
    }

    tagAt(x, y) {
        x = Math.floor(x); y = Math.floor(y);
        if (x < 0 || y < 0 || x >= this.W || y >= this.H) return 0;
        return this.tag[y * this.W + x];
    }

    /** Solid rectangle of one slot. */
    rect(x, y, w, h, s) {
        x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, s);
        return this;
    }

    /** Shaded box: mid fill, light left column (+ top row if `top`), dark right column (+ bottom row). */
    box(x, y, w, h, ramp, { top = true, bottom = true, left = true, right = true } = {}) {
        x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
        if (w <= 0 || h <= 0) return this;
        for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
                let s = ramp[1];
                if (left && i === 0 && w > 2) s = ramp[0];
                else if (top && j === 0 && h > 2) s = ramp[0];
                if (right && i === w - 1 && w > 2) s = ramp[2];
                else if (bottom && j === h - 1 && h > 2) s = ramp[2];
                this.set(x + i, y + j, s);
            }
        }
        return this;
    }

    hline(x0, x1, y, s) {
        if (x1 < x0) [x0, x1] = [x1, x0];
        for (let x = Math.round(x0); x <= Math.round(x1); x++) this.set(x, y, s);
        return this;
    }

    vline(x, y0, y1, s) {
        if (y1 < y0) [y0, y1] = [y1, y0];
        for (let y = Math.round(y0); y <= Math.round(y1); y++) this.set(x, y, s);
        return this;
    }

    /** 1px Bresenham line. */
    line(x0, y0, x1, y1, s) {
        x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
        const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
        let err = dx + dy;
        for (let n = 0; n < 1024; n++) {
            this.set(x0, y0, s);
            if (x0 === x1 && y0 === y1) break;
            const e2 = 2 * err;
            if (e2 >= dy) { err += dy; x0 += sx; }
            if (e2 <= dx) { err += dx; y0 += sy; }
        }
        return this;
    }

    /**
     * Filled polygon [[x, y], ...]. `ramp` = [l, m, d] (exposed top/left edges light, bottom/right
     * dark) or a single slot (flat).
     */
    poly(pts, ramp) {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        const inside = (px, py) => {
            let c = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [xi, yi] = pts[i];
                const [xj, yj] = pts[j];
                if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
            }
            return c;
        };
        const flat = typeof ramp === 'number';
        for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
            for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
                if (!inside(x + 0.5, y + 0.5)) continue;
                if (flat) { this.set(x, y, ramp); continue; }
                let s = ramp[1];
                if (!inside(x + 0.5, y - 0.5) || !inside(x - 0.5, y + 0.5)) s = ramp[0];
                else if (!inside(x + 0.5, y + 1.5) || !inside(x + 1.5, y + 0.5)) s = ramp[2];
                this.set(x, y, s);
            }
        }
        return this;
    }

    /** Round-shaded ellipse (light up-left). `upper` = only the half above cy (domes, mounds). */
    ellipse(cx, cy, rx, ry, ramp, upper = false) {
        if (rx <= 0 || ry <= 0) return this;
        const flat = typeof ramp === 'number';
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
            if (upper && y + 0.5 > cy) break;
            for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
                const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - cy) / ry;
                const d = nx * nx + ny * ny;
                if (d > 1) continue;
                if (flat) { this.set(x, y, ramp); continue; }
                const k = nx * 0.6 + ny * 0.8;
                this.set(x, y, d < 0.2 ? ramp[1] : k < -0.35 ? ramp[0] : k > 0.45 ? ramp[2] : ramp[1]);
            }
        }
        return this;
    }

    /** Recolours existing (non-empty) pixels in a rectangle with fn(x, y, slot) -> slot | 0 (keep). */
    texture(x, y, w, h, fn) {
        for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
                const X = x + i, Y = y + j;
                const s = this.get(X, Y);
                if (!s) continue;
                const n = fn(i, j, s);
                if (n) this.px[Y * this.W + X] = n;
            }
        }
        return this;
    }

    /** Clears every pixel for which pred(x, y, slot, tag) is true. */
    clearWhere(pred) {
        const { W, H, px, tag } = this;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const i = y * W + x;
                if (px[i] && pred(x, y, px[i], tag[i])) { px[i] = 0; tag[i] = 0; }
            }
        }
        return this;
    }

    /** Remaps slots with fn(slot, x, y, tag) -> slot for every non-empty pixel. */
    remap(fn) {
        const { W, H, px, tag } = this;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const i = y * W + x;
                if (px[i]) px[i] = fn(px[i], x, y, tag[i]) || px[i];
            }
        }
        return this;
    }

    /** Warm ink outline around the silhouette (4-neighbourhood); glow / shadow pixels are skipped. */
    outline() {
        const { W, H, px, tag } = this;
        const solid = (i) => px[i] && px[i] !== SLOT.ink && !GLOW[px[i]];
        const add = [];
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const i = y * W + x;
                if (px[i] && !GLOW[px[i]]) continue;
                if ((x > 0 && solid(i - 1)) || (x < W - 1 && solid(i + 1)) || (y > 0 && solid(i - W)) || (y < H - 1 && solid(i + W))) add.push(i);
            }
        }
        for (const i of add) { px[i] = SLOT.ink; tag[i] = tag[i] || TAG.deco; }
        return this;
    }

    /** Topmost non-empty row (or H when empty), optionally ignoring some tags. */
    topRow(ignoreTags = null) {
        const { W, H, px, tag } = this;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const i = y * W + x;
                if (px[i] && !(ignoreTags && ignoreTags.includes(tag[i]))) return y;
            }
        }
        return H;
    }
}

// --- palettes ----------------------------------------------------------------------------

const COMMON = {
    yard: ['#d2bf95', '#b39f74', '#7f6e4e'],
    cloth: ['#fbf4e4', '#e6d6b2', '#b39e74'],
    gold: ['#ffe8a3', '#f0c24f', '#b08a2a'],
    glass: ['#e3fbff', '#9fd8e8', '#5d9fb5'],
    water: ['#9ad1e8', '#4f9fd0', '#2a6a96'],
    crop: ['#f6dc7a', '#e0b94e', '#a5812c'],
    fire: ['#fff1a8', '#ffa62b', '#e4572e'],
    smoke: ['rgba(240,236,230,0.78)', 'rgba(206,200,194,0.68)', 'rgba(150,144,138,0.52)'],
    teal: ['#c4fff6', '#72efdd', '#2ec4b6'],
    bone: ['#f6efdc', '#dccfb1', '#a3936f'],
    hide: ['#dcb88e', '#b68c60', '#7d5a38'],
    marble: ['#ffffff', '#e9ecef', '#b4bac2'],
    char: ['#5d4d44', '#3b302a', '#221b17'],
    grass: ['#93d36c', '#62ae4b', '#3b7a35'],
    dark: ['#4d3c31', '#30251e', '#1d1612'],
    glow: ['#fff8d0', '#ffe066', '#f4a261'],
    metal: ['#e1e5ea', '#a9b2bc', '#68727e'],
};

/** Per race and era band: wall, wall2 (secondary: timber / brick / living wood), roof, roof2 (trim), wood, stone, metal, leaf. */
export const BUILDING_PALETTES = Object.freeze({
    human: {
        tribal: { wall: ['#c99b6b', '#a47148', '#6e4a2c'], wall2: ['#dcc093', '#b9976b', '#7c5f3e'], roof: ['#eed58e', '#cfae5c', '#8f7232'], roof2: ['#b8954e', '#8f7232', '#5e4a20'], wood: ['#a47148', '#7f5539', '#4a2f1d'], stone: ['#cbbfa9', '#9d917c', '#655b4c'], leaf: ['#7cc98e', '#4a9a5e', '#2b5e3a'] },
        classical: { wall: ['#f7e8d2', '#e8d2b4', '#b9a083'], wall2: ['#d98b6e', '#b4604a', '#7a3a2c'], roof: ['#e47a4c', '#c04f30', '#7f2c1a'], roof2: ['#8a5a3a', '#6a3f26', '#40251a'], wood: ['#9a6a44', '#744c30', '#45291a'], stone: ['#dfd5c2', '#b2a68f', '#766b59'], leaf: ['#7cc98e', '#4a9a5e', '#2b5e3a'] },
        modern: { wall: ['#f1ece2', '#d6cdbf', '#9e9384'], wall2: ['#cc7d64', '#a55a45', '#6e3a2c'], roof: ['#8193a8', '#59687d', '#353f4e'], roof2: ['#4a5566', '#353f4e', '#20262f'], wood: ['#8a5d3c', '#64412a', '#3a2618'], stone: ['#e8e3d8', '#c0b8aa', '#85796b'], leaf: ['#7cc98e', '#4a9a5e', '#2b5e3a'] },
    },
    elf: {
        tribal: { wall: ['#cbab76', '#a5844f', '#6e5530'], wall2: ['#dccb9e', '#b9a372', '#7f6c45'], roof: ['#9fe29e', '#5fb46c', '#327a45'], roof2: ['#4f8f3f', '#356b2c', '#1f4419'], wood: ['#b08d57', '#8a6a3e', '#5a4426'], stone: ['#f0f0e8', '#cfcfc4', '#9a9a8e'], leaf: ['#a8e6b8', '#5cbf82', '#2d7a50'] },
        classical: { wall: ['#fefdf7', '#ece8d6', '#bfb99f'], wall2: ['#c89e66', '#9c7442', '#654a28'], roof: ['#94e3b3', '#45b07e', '#22714f'], roof2: ['#e0cc72', '#b39a3c', '#7a6620'], wood: ['#b08d57', '#8a6a3e', '#5a4426'], stone: ['#ffffff', '#e3e5e0', '#adb1aa'], leaf: ['#a8e6b8', '#5cbf82', '#2d7a50'] },
        modern: { wall: ['#ffffff', '#eef1ef', '#b9c2bf'], wall2: ['#c89e66', '#9c7442', '#654a28'], roof: ['#abf0da', '#4cc9a4', '#23856a'], roof2: ['#e0cc72', '#b39a3c', '#7a6620'], wood: ['#b08d57', '#8a6a3e', '#5a4426'], stone: ['#ffffff', '#e8ece9', '#b0b8b4'], leaf: ['#a8e6b8', '#5cbf82', '#2d7a50'] },
    },
    dwarf: {
        tribal: { wall: ['#a7aab1', '#7a7f88', '#4c5058'], wall2: ['#8d6a4a', '#6f4e37', '#3b2416'], roof: ['#a08e6e', '#76664b', '#4a3f2d'], roof2: ['#7da35a', '#4f6e33', '#30461e'], wood: ['#8d6a4a', '#6f4e37', '#3b2416'], stone: ['#b4b8be', '#80858d', '#50545b'], leaf: ['#86c47f', '#4f8f4f', '#2e5a30'] },
        classical: { wall: ['#c6cdd8', '#939eb0', '#5f697b'], wall2: ['#7e879a', '#596274', '#383f4d'], roof: ['#7f83a2', '#555a78', '#30334a'], roof2: ['#f6c995', '#d08a4a', '#8a5226'], wood: ['#8d6a4a', '#6f4e37', '#3b2416'], stone: ['#cbd0d8', '#9aa1ab', '#646b75'], leaf: ['#86c47f', '#4f8f4f', '#2e5a30'] },
        modern: { wall: ['#bcc4cd', '#8c96a2', '#58616c'], wall2: ['#707a86', '#4c5560', '#2f353d'], roof: ['#8e98a4', '#646e7a', '#3c434c'], roof2: ['#f6c995', '#d08a4a', '#8a5226'], wood: ['#8d6a4a', '#6f4e37', '#3b2416'], stone: ['#cbd0d8', '#9aa1ab', '#646b75'], leaf: ['#86c47f', '#4f8f4f', '#2e5a30'] },
    },
    orc: {
        tribal: { wall: ['#9d6c47', '#74492c', '#45291a'], wall2: ['#cca57c', '#a47148', '#6b4426'], roof: ['#d2aa7e', '#a77c52', '#6b4a2c'], roof2: ['#5c3a21', '#3b2416', '#22140b'], wood: ['#8a5a36', '#62401f', '#3b2412'], stone: ['#9d948e', '#6b635e', '#3f3936'], leaf: ['#a7c957', '#6a994e', '#386641'] },
        classical: { wall: ['#8d5e3c', '#653f25', '#3d2414'], wall2: ['#cca57c', '#a47148', '#6b4426'], roof: ['#d44c50', '#a3262b', '#621417'], roof2: ['#3b2416', '#22140b', '#140b06'], wood: ['#8a5a36', '#62401f', '#3b2412'], stone: ['#9d948e', '#6b635e', '#3f3936'], leaf: ['#a7c957', '#6a994e', '#386641'] },
        modern: { wall: ['#80888f', '#596067', '#353a3f'], wall2: ['#8d5e3c', '#653f25', '#3d2414'], roof: ['#c37347', '#93492a', '#5a2a18'], roof2: ['#42474c', '#2a2e32', '#17191b'], wood: ['#8a5a36', '#62401f', '#3b2412'], stone: ['#9d948e', '#6b635e', '#3f3936'], leaf: ['#a7c957', '#6a994e', '#386641'] },
    },
});

/** Race metal (human iron, elf gold filigree, dwarf bronze, orc dark iron). */
const RACE_METAL = {
    human: ['#e1e5ea', '#a9b2bc', '#68727e'],
    elf: ['#fff3b0', '#ffd166', '#c9a227'],
    dwarf: ['#f6c995', '#d8924f', '#8f5528'],
    orc: ['#b9c0c6', '#7d868e', '#454b51'],
};

const paletteCache = new Map();

/**
 * Colour table (Uint8Array(256 * 4), RGBA per slot) for (race, era, kingdomColor, night).
 * Night only swaps the window slot (NIGHT_WINDOW, like the legacy winColor) — the glow layer.
 */
export function buildingPalette(race = 'human', era = 'classical', kingdomColor = null, night = false) {
    const key = `${race}|${era}|${kingdomColor ?? ''}|${night ? 1 : 0}`;
    let t = paletteCache.get(key);
    if (t) return t;
    const rp = BUILDING_PALETTES[race] || BUILDING_PALETTES.human;
    const ep = rp[era] || rp.classical;
    const k = kingdomRamp(kingdomColor || INK.gilt);
    const ramps = { ...COMMON, metal: RACE_METAL[race] || COMMON.metal, ...ep, king: [k.Q, k.K, k.k] };
    t = new Uint8Array(256 * 4);
    const put = (slot, colour) => { const c = parseColor(colour); t.set(c, slot * 4); };
    put(SLOT.ink, INK.outline);
    put(SLOT.shadow, 'rgba(43,29,20,0.30)');
    put(SLOT.win, night ? NIGHT_WINDOW : DAY_WINDOW);
    for (const name of RAMP_NAMES) {
        const ramp = ramps[name];
        if (!ramp) continue;
        for (let s = 0; s < 3; s++) put(R[name][s], ramp[s]);
    }
    if (paletteCache.size > 256) paletteCache.clear();
    paletteCache.set(key, t);
    return t;
}

/** Index buffer -> RGBA pixels with a palette from buildingPalette(). */
export function colorize(idx, W, H, table) {
    const out = new Uint8ClampedArray(W * H * 4);
    for (let i = 0, n = W * H; i < n; i++) {
        const s = idx[i];
        if (!s) continue;
        const o = i * 4, p = s * 4;
        out[o] = table[p]; out[o + 1] = table[p + 1]; out[o + 2] = table[p + 2]; out[o + 3] = table[p + 3];
    }
    return out;
}
