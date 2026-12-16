/**
 * Terrain painter: 32px biome textures, autotile transition masks, shore foam, cliff faces and the
 * flat resource / ground decoration sprites. Pure data (no DOM): runs in Node and in the browser.
 *
 * Textures (paintTexture) are 32x32 opaque RGBA, one tile = 16 world px, so one texture pixel has the
 * same size as a character pixel (scale 0.5). Each kind has a 4-5 tone ramp around a mid colour (the
 * old flat 16px fill), low-frequency clustered value noise quantised into the ramp (no dithering),
 * then kind-specific detail. No ink outline on terrain.
 *
 * Seamless variants: every noise field is value noise periodic over 32 px whose lattice points on the
 * tile border lines are shared by all variants (and damped toward the mid tone), while the interior
 * lattice points are per variant; tone thresholds are pooled over all variants; Voronoi seeds of the
 * border cells are shared; variant-only details stay inside a margin; and the outer 1-px ring is
 * copied from the shared painting. So any variant sits next to any other variant without a seam, and
 * no 32-px frame shows inside a biome.
 *
 * Transitions: a tile is painted as its base texture plus one overlay per higher-priority neighbour
 * family (transitionLayers), each cut by an 8-bit neighbour mask (edgeMask): orthogonal bits are wavy
 * bands, diagonal bits are corner blobs. Every band end and every blob meets the tile edge at the
 * same depth EDGE_DEPTH, whatever the seed, so masks of neighbouring tiles join up. The compositor
 * adds a 1-px shade rim inside the overlay and, for land over water, a 2-px foam band on the water.
 *
 * Caches: paintTexture, edgeMask, the masked overlay (texture x mask x seed) and the foam ring are
 * memoised; returned arrays are shared, so callers must not mutate them (composeTile copies). A full
 * 120x120 world composes in ~60 ms cold, ~5 ms warm with a reused output buffer (Node).
 */

import { PixelGrid } from './pixelKit.js';
import { compileSprite, parseColor } from './spriteCompiler.js';
import { mixHex } from './palettes.js';
import { TileType } from '../config.js';

export const TEX = 32;
export const TEXTURE_VARIANTS = 4;
const NPX = TEX * TEX;

export const TERRAIN_KINDS = Object.freeze([
    'deep0', 'deep1', 'deep2', 'shallow0', 'shallow1', 'sand',
    'grass_spring', 'grass_summer', 'grass_autumn', 'grass_winter',
    'forest_spring', 'forest_summer', 'forest_autumn', 'forest_winter',
    'mountain0', 'mountain1', 'mountain2', 'snow', 'lava', 'ash',
]);
const KIND_INDEX = new Map(TERRAIN_KINDS.map((k, i) => [k, i]));

/** Overlay order: a family is drawn over every family with a lower number. */
export const BIOME_PRIORITY = Object.freeze({
    deep: 0, shallow: 1, sand: 2, ash: 3, grass: 4, forest: 5, snow: 6, mountain: 7, lava: 8,
});

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

/** Kind family: the kind without its numeric / season suffix (deep2 -> deep, grass_autumn -> grass). */
export function familyOf(kind) {
    const s = String(kind);
    const u = s.indexOf('_');
    return (u >= 0 ? s.slice(0, u) : s).replace(/\d+$/, '');
}

const SEASON_RANK = { spring: 0, summer: 1, autumn: 2, winter: 3 };

/**
 * Rank of a kind inside its family (deep0 < deep1 < deep2, shallow0 < shallow1, mountain0 < 1 < 2,
 * spring < summer < autumn < winter): at a same-family kind boundary the higher rank overlays the lower.
 */
export function kindRank(kind) {
    const s = String(kind);
    const u = s.indexOf('_');
    if (u >= 0) return SEASON_RANK[s.slice(u + 1)] ?? 0;
    const m = /\d+$/.exec(s);
    return m ? Number(m[0]) : 0;
}

const isWaterFamily = (f) => f === 'deep' || f === 'shallow';

/** Texture kind for a world tile (same elevation thresholds as the 16px renderer). */
export function kindForTile(tile, season = 'summer') {
    const sn = SEASONS.includes(season) ? season : 'summer';
    const e = tile.elevation;
    switch (tile.type) {
        case TileType.DEEP_WATER: return e < 0.15 ? 'deep0' : e < 0.22 ? 'deep1' : 'deep2';
        case TileType.SHALLOW_WATER: return e < 0.295 ? 'shallow0' : 'shallow1';
        case TileType.SAND: return 'sand';
        case TileType.GRASS: return `grass_${sn}`;
        case TileType.FOREST: return `forest_${sn}`;
        case TileType.MOUNTAIN: return e > 0.76 ? 'mountain2' : e > 0.72 ? 'mountain1' : 'mountain0';
        case TileType.SNOW: return 'snow';
        case TileType.LAVA: return 'lava';
        case TileType.ASH: return 'ash';
        default: return `grass_${sn}`;
    }
}

// --- noise ------------------------------------------------------------------------------------

/** Deterministic 0..1 hash of integers. */
function hash(x, y, s) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    h = Math.imul(h, 2246822519);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/**
 * Value noise, periodic over 32 px, on a lattice of cx x cy px cells (both divide 32), sampled at
 * integer pixel coordinates. Lattice points on the tile border lines (ix = 0 or iy = 0) come from the
 * shared seed and are damped toward 0.5 by `amp`; interior lattice points come from the variant seed.
 * So every variant agrees on its border pixels and the field flows smoothly into any neighbour.
 */
function vnoise(x, y, cx, cy, sSeed, vSeed, amp) {
    const px = TEX / cx, py = TEX / cy;
    const gx = x / cx, gy = y / cy;
    const ix = Math.floor(gx), iy = Math.floor(gy);
    let fx = gx - ix, fy = gy - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = ix % px, x1 = (x0 + 1) % px;
    const y0 = iy % py, y1 = (y0 + 1) % py;
    const L = (i, j) => (i === 0 || j === 0 ? 0.5 + (hash(i, j, sSeed) - 0.5) * amp : hash(i, j, vSeed));
    const a = L(x0, y0), b = L(x1, y0), c = L(x0, y1), d = L(x1, y1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Octaves: [cellX, cellY, weight][]. */
const OCT_CLUMP = [[8, 8, 0.68], [4, 4, 0.32]];
const OCT_SOFT = [[8, 8, 0.8], [4, 4, 0.2]];
const OCT_DRIFT = [[16, 8, 0.6], [8, 4, 0.4]];
/** Border damping of the shared lattice: 0 = border lines always mid, 1 = as random as the interior. */
const BORDER_AMP = 0.55;

// --- colours ----------------------------------------------------------------------------------

const hexNum = (h) => parseInt(h.slice(1, 7), 16);
const mix = (a, b, t) => hexNum(mixHex(a, b, t));
const COOL_DARK = '#14202e';
const WARM_LIGHT = '#fff3c4';

// --- painting context -------------------------------------------------------------------------

const thresholdCache = new Map();
const FAMILY_SEED = { deep: 101, shallow: 211, sand: 307, grass: 401, forest: 503, mountain: 601, snow: 701, lava: 809, ash: 907 };

class Canvas32 {
    constructor(family, variant) {
        this.family = family;
        this.variant = variant;
        this.shared = FAMILY_SEED[family] || 1;
        this.vseed = variant < 0 ? this.shared : this.shared + 1009 * (variant + 1);
        this.px = new Uint32Array(NPX); // 0xRRGGBB
    }

    /** Field in 0..1 (fbm of vnoise): shared on the border lattice, per variant inside. */
    field(oct, salt, amp = BORDER_AMP) {
        const out = new Float32Array(NPX);
        for (let y = 0; y < TEX; y++) {
            for (let x = 0; x < TEX; x++) {
                let v = 0;
                for (let o = 0; o < oct.length; o++) {
                    const k = salt * 131 + o * 7919;
                    v += oct[o][2] * vnoise(x, y, oct[o][0], oct[o][1], this.shared + k, this.vseed + k, amp);
                }
                out[y * TEX + x] = v;
            }
        }
        return out;
    }

    /**
     * Thresholds at quantiles qs of the field pooled over all variants: identical for every variant
     * (so shared border values quantise the same everywhere). Memoised per family / field.
     */
    thresholds(oct, salt, qs, amp = BORDER_AMP) {
        const key = `${this.family}|${salt}|${amp}|${oct.join()}|${qs.join()}`;
        let th = thresholdCache.get(key);
        if (th) return th;
        const all = new Float32Array(NPX * TEXTURE_VARIANTS);
        for (let v = 0; v < TEXTURE_VARIANTS; v++) all.set(new Canvas32(this.family, v).field(oct, salt, amp), v * NPX);
        all.sort();
        th = qs.map((q) => all[Math.min(all.length - 1, Math.floor(q * all.length))]);
        thresholdCache.set(key, th);
        return th;
    }

    /** field + quantise in one step. */
    tones(oct, salt, tones, qs, amp = BORDER_AMP) {
        const f = this.field(oct, salt, amp);
        this.quantise(f, tones, this.thresholds(oct, salt, qs, amp));
        return f;
    }

    /** Fills by quantising field f into tones (dark -> light) with thresholds th (tones.length - 1). */
    quantise(f, tones, th) {
        for (let i = 0; i < NPX; i++) {
            let k = 0;
            while (k < th.length && f[i] >= th[k]) k++;
            this.px[i] = tones[k];
        }
    }

    /** Pseudo-random 0..1 for variant-specific detail. */
    r(a, b, salt) {
        return hash(a, b, this.vseed * 31 + salt);
    }

    /** Detail anchor points: one candidate per cell (cell px), kept with probability p, clamped inside a margin. */
    scatter(cell, p, margin, salt) {
        const pts = [];
        const n = TEX / cell;
        for (let cy = 0; cy < n; cy++) {
            for (let cx = 0; cx < n; cx++) {
                if (this.r(cx, cy, salt) >= p) continue;
                const x = Math.round(cx * cell + this.r(cx, cy, salt + 1) * (cell - 1));
                const y = Math.round(cy * cell + this.r(cx, cy, salt + 2) * (cell - 1));
                const cl = (v) => Math.max(margin, Math.min(TEX - 1 - margin, v));
                pts.push([cl(x), cl(y), this.r(cx, cy, salt + 3)]);
            }
        }
        return pts;
    }

    set(x, y, c) {
        if (x < 1 || y < 1 || x > TEX - 2 || y > TEX - 2) return; // detail never touches the border ring
        this.px[y * TEX + x] = c;
    }

    get(x, y) {
        return this.px[(((y % TEX) + TEX) % TEX) * TEX + (((x % TEX) + TEX) % TEX)];
    }

    /**
     * Periodic Voronoi over cells of `cell` px (32 / cell per side): border-ring seeds are shared by all
     * variants, inner seeds are per variant. ys stretches y distances (ys > 1 = wide, flat facets).
     * jit: seed spread inside its cell (0.5 = middle half). warp: {wx, wy, amt} fields (0..1, from
     * field(): shared and damped on the border lattice) that displace the lookup point by up to
     * +-amt/2 px, so facet edges wander instead of running straight.
     */
    voronoi(cell, salt, ys = 1, { jit = 0.5, warp = null } = {}) {
        const P = TEX / cell;
        const sx = new Float32Array(P * P), sy = new Float32Array(P * P);
        for (let j = 0; j < P; j++) {
            for (let i = 0; i < P; i++) {
                const ring = i === 0 || j === 0 || i === P - 1 || j === P - 1;
                const s = (ring ? this.shared : this.vseed) * 13 + salt;
                sx[j * P + i] = i * cell + cell * (0.5 - jit / 2 + jit * hash(i, j, s));
                sy[j * P + i] = j * cell + cell * (0.5 - jit / 2 + jit * hash(i, j, s + 1));
            }
        }
        const id = new Int32Array(NPX), id2 = new Int32Array(NPX), f1 = new Float32Array(NPX), f2 = new Float32Array(NPX);
        const ox = new Float32Array(NPX), oy = new Float32Array(NPX);
        for (let y = 0; y < TEX; y++) {
            for (let x = 0; x < TEX; x++) {
                let px = x + 0.5, py = y + 0.5;
                if (warp) {
                    px += (warp.wx[y * TEX + x] - 0.5) * warp.amt;
                    py += (warp.wy[y * TEX + x] - 0.5) * warp.amt;
                }
                const ci = Math.floor(px / cell), cj = Math.floor(py / cell);
                let b1 = Infinity, b2 = Infinity, bid = 0, bid2 = 0, bx = 0, by = 0;
                for (let dj = -1; dj <= 1; dj++) {
                    for (let di = -1; di <= 1; di++) {
                        const ni = ci + di, nj = cj + dj;
                        const wi = (ni + P) % P, wj = (nj + P) % P;
                        const k = wj * P + wi;
                        const qx = sx[k] + (ni - wi) * cell, qy = sy[k] + (nj - wj) * cell;
                        const dx = px - qx, dy = (py - qy) * ys;
                        const d = Math.sqrt(dx * dx + dy * dy);
                        if (d < b1) { b2 = b1; bid2 = bid; b1 = d; bid = k; bx = dx; by = py - qy; } else if (d < b2) { b2 = d; bid2 = k; }
                    }
                }
                const i = y * TEX + x;
                id[i] = bid; id2[i] = bid2; f1[i] = b1; f2[i] = b2; ox[i] = bx; oy[i] = by;
            }
        }
        /** True when facet k is a border-ring cell (its seed is shared by every variant). */
        const ring = (k) => { const i = k % P, j = (k / P) | 0; return i === 0 || j === 0 || i === P - 1 || j === P - 1; };
        return { id, id2, f1, f2, ox, oy, P, ring };
    }
}

// --- kind specs -------------------------------------------------------------------------------

/** 5-tone ramp [deepest, dark, mid, light, highlight] around a mid colour. */
function ramp5(mid, dark, light, { d2 = 0.36, d1 = 0.17, l1 = 0.2, l2 = 0.42 } = {}) {
    return [mix(mid, dark, d2), mix(mid, dark, d1), hexNum(mid), mix(mid, light, l1), mix(mid, light, l2)];
}

const GRASS = {
    spring: { mid: '#58c27b', light: '#6ed488', dark: '#48ad6f', blade: '#80da95', tip: '#a2e8b0' },
    summer: { mid: '#54b365', light: '#68c46a', dark: '#449e60', blade: '#7acb72', tip: '#9bd988' },
    autumn: { mid: '#8aa145', light: '#9eb04d', dark: '#768c3e', blade: '#aeb658', tip: '#c8c66e' },
    winter: { mid: '#c4d9e6', light: '#d8e6ef', dark: '#adc6d6', blade: '#e0ebf2', tip: '#f2f7fb' },
};
const FOREST = {
    spring: { mid: '#317a53', light: '#3b8c60', moss: '#4f9e68', litter: ['#6a5a34', '#8fae4a', '#f2a0b8'] },
    summer: { mid: '#266846', light: '#2f7a52', moss: '#3d8f61', litter: ['#5e4a2c', '#7c8a3a', '#4a5a28'] },
    autumn: { mid: '#5c4a28', light: '#6e5c32', moss: '#7c6a34', litter: ['#d96b27', '#e9b44c', '#a42423'] },
    winter: { mid: '#688596', light: '#7c99aa', moss: '#9ab2c1', litter: ['#4e4034', '#8a9aa6', '#d4e2eb'] },
};
const WATER = {
    deep0: { mid: '#0f3057', wave: '#2a5c8c' },
    deep1: { mid: '#164478', wave: '#3170a8' },
    deep2: { mid: '#1f5a99', wave: '#4686c2' },
    shallow0: { mid: '#2694c9', wave: '#6cc8ec' },
    shallow1: { mid: '#3cb9ec', wave: '#8fdcf6' },
};
const MOUNTAIN = { mountain0: '#636c77', mountain1: '#737d88', mountain2: '#86909c' };

const PAINTERS = {
    deep: paintWater, shallow: paintWater, sand: paintSand, grass: paintGrass, forest: paintForest,
    mountain: paintMountain, snow: paintSnow, lava: paintLava, ash: paintAsh,
};

function paintWater(c, kind) {
    const spec = WATER[kind];
    const shallow = kind.startsWith('shallow');
    const tones = [mix(spec.mid, '#061626', 0.2), mix(spec.mid, '#061626', 0.09), hexNum(spec.mid), mix(spec.mid, spec.wave, 0.2)];
    c.tones(OCT_SOFT, 1, tones, [0.08, 0.3, 0.86]);
    // soft wave lines: shallow arcs, crest lighter in the middle
    const wave = hexNum(spec.wave);
    const crest = mix(spec.wave, '#ffffff', shallow ? 0.45 : 0.2);
    for (const [x, y, r] of c.scatter(8, shallow ? 0.5 : 0.38, 3, 11)) {
        const len = 3 + Math.floor(r * 3);
        c.set(x - 1, y - 1, wave);
        for (let k = 0; k < len; k++) c.set(x + k, y, k === len >> 1 && shallow ? crest : wave);
        c.set(x + len, y - 1, wave);
    }
}

function paintSand(c) {
    const tones = [0xd6ad54, 0xe3be5c, 0xeccb6e, 0xf2d985, 0xf7e4a3];
    c.tones(OCT_CLUMP, 1, tones, [0.05, 0.24, 0.76, 0.95]);
    // wind ripples: wavy slanted lines (periodic), only where a second field says "rippled"
    const g = c.field(OCT_SOFT, 2);
    const gate = c.thresholds(OCT_SOFT, 2, [0.5])[0];
    const warp = c.field([[16, 16, 1]], 3);
    const lineDark = 0xd8b058, lineLight = 0xfaeab6;
    for (let y = 2; y < TEX - 1; y++) {
        for (let x = 1; x < TEX - 1; x++) {
            const i = y * TEX + x;
            if (g[i] < gate) continue;
            const ph = (y + x / 4) / 8 + (warp[i] - 0.5) * 0.9; // a ripple every 8 px, slope -1/4, periodic
            const fr = ph - Math.floor(ph);
            if (fr < 0.125) {
                c.px[i] = lineDark;
                c.px[i - TEX] = lineLight;
            }
        }
    }
    // sparse grains
    for (const [x, y, r] of c.scatter(4, 0.1, 1, 21)) c.set(x, y, r < 0.6 ? 0xc79b45 : 0xfff2c4);
}

const TUFTS = [
    // [dx, dy, role] role 0 = shade at the root, 1 = blade, 2 = tip
    [[-1, 0, 0], [0, 0, 0], [1, 0, 0], [-1, -1, 1], [-2, -2, 2], [0, -1, 1], [0, -2, 1], [0, -3, 2], [1, -1, 1], [2, -2, 2]],
    [[-1, 0, 0], [0, 0, 0], [-1, -1, 1], [-1, -2, 2], [1, -1, 1], [1, -2, 1], [2, -3, 2]],
    [[0, 0, 0], [1, 0, 0], [0, -1, 1], [-1, -2, 2], [1, -1, 1], [1, -2, 2]],
];

function paintGrass(c, kind) {
    const s = GRASS[kind.slice(6)];
    const tones = [mix(s.dark, COOL_DARK, 0.12), hexNum(s.dark), hexNum(s.mid), hexNum(s.light), mix(s.light, WARM_LIGHT, 0.22)];
    c.tones(OCT_CLUMP, 1, tones, [0.05, 0.24, 0.76, 0.95]);
    const shade = mix(s.dark, COOL_DARK, 0.15);
    const blade = hexNum(s.blade), tip = hexNum(s.tip);
    for (const [x, y, r] of c.scatter(8, 0.5, 4, 31)) {
        const t = TUFTS[Math.floor(r * TUFTS.length)];
        const flip = (r * 7) % 1 > 0.5 ? -1 : 1;
        for (const [dx, dy, role] of t) c.set(x + dx * flip, y + dy, role === 0 ? shade : role === 1 ? blade : tip);
    }
}

function paintForest(c, kind) {
    const s = FOREST[kind.slice(7)];
    const tones = [mix(s.mid, COOL_DARK, 0.28), mix(s.mid, COOL_DARK, 0.13), hexNum(s.mid), hexNum(s.light)];
    c.tones(OCT_CLUMP, 1, tones, [0.07, 0.3, 0.8]);
    // moss clumps on the high ground of a second field
    const m = c.field(OCT_CLUMP, 2);
    const th = c.thresholds(OCT_CLUMP, 2, [0.85, 0.96]);
    const moss = hexNum(s.moss), mossHi = mix(s.moss, WARM_LIGHT, 0.2);
    for (let i = 0; i < NPX; i++) if (m[i] >= th[0]) c.px[i] = m[i] >= th[1] ? mossHi : moss;
    // leaf litter: 2-px leaves and short twigs
    const twig = mix(s.mid, '#4a2f1d', 0.6);
    for (const [x, y, r] of c.scatter(8, 0.45, 2, 41)) {
        if (r < 0.25) {
            c.set(x, y, twig); c.set(x + 1, y - 1, twig); c.set(x + 2, y - 1, twig);
        } else {
            const col = s.litter[Math.floor(r * 97) % s.litter.length];
            c.set(x, y, hexNum(col)); c.set(x + 1, y, hexNum(col));
            c.set(x + (r > 0.6 ? 1 : 0), y + 1, mix(col, COOL_DARK, 0.35));
        }
    }
}

/** Facet boundary test: pixel i lies on the edge of its Voronoi cell toward the right or below. */
function facetEdge(v, x, y) {
    const i = y * TEX + x;
    const a = v.id[i];
    const b = v.id[y * TEX + ((x + 1) % TEX)], d = v.id[((y + 1) % TEX) * TEX + x];
    return a !== d ? d : a !== b ? b : -1;
}

function paintMountain(c, kind) {
    const mid = MOUNTAIN[kind];
    const tones = ramp5(mid, '#1c2230', '#e8eef4', { d2: 0.36, d1: 0.18, l1: 0.15, l2: 0.3 });
    const crack = mix(mid, '#151a22', 0.5);
    // natural rock: well-spread seeds, domain-warped facets (wandering, uneven edges), no row stretch
    const warp = { wx: c.field(OCT_SOFT, 21), wy: c.field(OCT_SOFT, 22), amt: 7 };
    const v = c.voronoi(8, 5, 1, { jit: 0.85, warp });
    const f = c.field(OCT_CLUMP, 1);
    const [fd, fl] = c.thresholds(OCT_CLUMP, 1, [0.22, 0.84]);
    for (let i = 0; i < NPX; i++) {
        // facet tone (per-facet hash) + boulder shading: lit toward the top-left of each facet
        const h = hash(v.id[i], 0, v.ring(v.id[i]) ? c.shared : c.vseed);
        let t = h < 0.3 ? 1 : h < 0.86 ? 2 : 3;
        const lean = v.ox[i] + v.oy[i];
        if (lean < -4.5) t++;
        else if (lean > 4) t--;
        if (f[i] < fd) t--;
        else if (f[i] > fl) t++;
        c.px[i] = tones[Math.max(0, Math.min(4, t))];
    }
    // cracks on some facet boundaries: vertical-ish joints more often than horizontal ones (no brick
    // courses); a fused boundary leaves two facets reading as one bigger, uneven boulder
    const out = Uint32Array.from(c.px);
    for (let y = 0; y < TEX; y++) {
        for (let x = 0; x < TEX; x++) {
            const i = y * TEX + x, a = v.id[i];
            const r = v.id[y * TEX + ((x + 1) % TEX)], d = v.id[((y + 1) % TEX) * TEX + x];
            const other = r !== a ? r : d !== a ? d : -1;
            if (other < 0) continue;
            // shared border-ring facets repeat in every variant: crack them less so the repeat stays quiet
            const p = (r !== a ? 0.5 : 0.26) * (v.ring(a) && v.ring(other) ? 0.45 : 1);
            if (hash(Math.min(a, other), Math.max(a, other), c.shared + 77) >= p) continue;
            out[i] = crack;
        }
    }
    c.px.set(out);
}

function paintSnow(c) {
    const tones = [0xb4cfe3, 0xd0e2ee, 0xe6eff7, 0xf4f8fc, 0xffffff];
    const f = c.tones(OCT_DRIFT, 1, tones, [0.04, 0.2, 0.62, 0.9]);
    const th = c.thresholds(OCT_DRIFT, 1, [0.35])[0];
    // drift crests: where the field falls off southwards, a blue shadow under the lip
    for (let y = 1; y < TEX - 2; y++) {
        for (let x = 1; x < TEX - 1; x++) {
            const i = y * TEX + x;
            if (f[i] - f[i + TEX] > 0.03 && f[i] > th) c.px[i + TEX] = 0xc8dcea;
        }
    }
    for (const [x, y, r] of c.scatter(8, 0.5, 2, 51)) {
        if (r < 0.7) c.set(x, y, 0xffffff);
        else { c.set(x, y, 0x90c2e7); c.set(x + 1, y, 0xd8ecfa); }
    }
}

function paintLava(c) {
    const core = 0xffe066, hot = 0xffa31a, glow = 0xff7b00, rim = 0xc93806;
    const crust = [0x3e0c04, 0x541205, 0x6e1d0a, 0x8c2a0c];
    const v = c.voronoi(8, 9, 1);
    const f = c.field(OCT_SOFT, 1);
    const fm = c.thresholds(OCT_SOFT, 1, [0.5])[0];
    for (let i = 0; i < NPX; i++) {
        // about a third of the plate boundaries are fused (no crack): bigger, irregular plates
        const a = v.id[i], b = v.id2[i];
        const fused = hash(Math.min(a, b), Math.max(a, b), c.shared + 3) < 0.33;
        const e = fused ? 9 : v.f2[i] - v.f1[i];
        let col;
        if (e < 0.9) col = core;
        else if (e < 1.8) col = hot;
        else if (e < 2.6) col = glow;
        else if (e < 3.3) col = rim;
        else {
            const lean = v.ox[i] + v.oy[i];
            let t = f[i] > fm ? 2 : 1;
            if (lean < -2.5) t++;
            else if (lean > 2.5) t--;
            col = crust[Math.max(0, Math.min(3, t))];
        }
        c.px[i] = col;
    }
    for (const [x, y] of c.scatter(8, 0.3, 2, 61)) if (c.get(x, y) === crust[1] || c.get(x, y) === crust[2]) c.set(x, y, glow);
}

function paintAsh(c) {
    const tones = [0x2b2627, 0x332e2f, 0x3d3738, 0x4d4647, 0x5a5354];
    c.tones(OCT_CLUMP, 1, tones, [0.05, 0.28, 0.74, 0.94]);
    const v = c.voronoi(8, 13, 1.2);
    const crackC = 0x1c1718, ember = 0xc94a24, hotEmber = 0xf45b20;
    for (let y = 0; y < TEX; y++) {
        for (let x = 0; x < TEX; x++) {
            const a = v.id[y * TEX + x];
            const other = facetEdge(v, x, y);
            if (other < 0 || hash(Math.min(a, other), Math.max(a, other), c.shared + 5) < 0.55) continue;
            c.px[y * TEX + x] = crackC;
        }
    }
    for (const [x, y, r] of c.scatter(8, 0.45, 2, 71)) {
        if (r < 0.4) { c.set(x, y, hotEmber); c.set(x + 1, y, ember); } else c.set(x, y, 0x6b6566);
    }
}

// --- textures ---------------------------------------------------------------------------------

const texCache = new Map();
const sharedCache = new Map();

function paintRaw(kind, variant) {
    const fam = familyOf(kind);
    const c = new Canvas32(fam, variant);
    PAINTERS[fam](c, kind);
    return c.px;
}

/**
 * 32x32 opaque RGBA texture of a terrain kind (memoised; do not mutate the result).
 * @param {string} kind - one of TERRAIN_KINDS
 * @param {number} variant - 0..TEXTURE_VARIANTS-1 (wrapped)
 * @returns {Uint8ClampedArray}
 */
export function paintTexture(kind, variant = 0) {
    const ki = KIND_INDEX.get(kind);
    if (ki === undefined) throw new Error(`terrainPainter: unknown kind "${kind}"`);
    const v = ((variant | 0) % TEXTURE_VARIANTS + TEXTURE_VARIANTS) % TEXTURE_VARIANTS;
    const key = ki * TEXTURE_VARIANTS + v;
    let t = texCache.get(key);
    if (t) return t;
    let shared = sharedCache.get(ki);
    if (!shared) { shared = paintRaw(kind, -1); sharedCache.set(ki, shared); }
    const px = paintRaw(kind, v);
    t = new Uint8ClampedArray(NPX * 4);
    for (let i = 0; i < NPX; i++) {
        const x = i % TEX, y = (i / TEX) | 0;
        const c = x === 0 || y === 0 || x === TEX - 1 || y === TEX - 1 ? shared[i] : px[i];
        t[i * 4] = c >>> 16; t[i * 4 + 1] = (c >>> 8) & 255; t[i * 4 + 2] = c & 255; t[i * 4 + 3] = 255;
    }
    texCache.set(key, t);
    return t;
}

// --- transitions ------------------------------------------------------------------------------

const ORTHO = [0, 2, 4, 6]; // N E S W
/**
 * Overlay layers for a tile: one per neighbour family above selfFamily, ascending priority.
 * @param {string} selfFamily
 * @param {(string|null)[]} nbr - 8 neighbour families, order N, NE, E, SE, S, SW, W, NW
 * @returns {{family: string, mask: number}[]} mask bit i = nbr[i] holds the family; a diagonal bit
 *   is kept only when both adjacent orthogonals lack the family
 */
export function transitionLayers(selfFamily, nbr) {
    const self = BIOME_PRIORITY[selfFamily] ?? -1;
    const fams = [];
    for (let i = 0; i < 8; i++) {
        const f = nbr[i];
        if (f == null || !(f in BIOME_PRIORITY) || BIOME_PRIORITY[f] <= self || fams.includes(f)) continue;
        fams.push(f);
    }
    fams.sort((a, b) => BIOME_PRIORITY[a] - BIOME_PRIORITY[b]);
    const out = [];
    for (const f of fams) {
        let mask = 0;
        for (const i of ORTHO) if (nbr[i] === f) mask |= 1 << i;
        for (const i of [1, 3, 5, 7]) {
            if (nbr[i] !== f) continue;
            if (nbr[i - 1] === f || nbr[(i + 1) & 7] === f) continue;
            mask |= 1 << i;
        }
        if (mask) out.push({ family: f, mask });
    }
    return out;
}

/** Depth (px) at which every band end and corner blob crosses a tile edge: the seam contract. */
const EDGE_DEPTH = 8;
const FILLET = 5;
const maskCache = new Map();

/** Band depth along one side at position t (0..31): EDGE_DEPTH at both ends, 6..9 in between. */
function bandDepths(seed, side) {
    const d = new Int8Array(TEX);
    const p1 = hash(seed, side, 3) * Math.PI * 2, p2 = hash(seed, side, 4) * Math.PI * 2;
    const f1 = 1.2 + hash(seed, side, 5) * 1.3, f2 = 3 + hash(seed, side, 6) * 2; // waves along the side
    for (let t = 0; t < TEX; t++) {
        const u = t / (TEX - 1);
        const env = Math.min(1, 2.5 * Math.sin(Math.PI * u)); // 0 at both corners, full strength inside
        const n = 0.65 * Math.sin(Math.PI * 2 * f1 * u + p1) + 0.35 * Math.sin(Math.PI * 2 * f2 * u + p2);
        d[t] = EDGE_DEPTH + Math.max(-2, Math.min(1, Math.round(env * n * 2.4)));
    }
    d[0] = EDGE_DEPTH; d[TEX - 1] = EDGE_DEPTH;
    return d;
}

/**
 * Coverage mask of an overlay family over a tile: 0 or 255 per pixel (memoised by mask, seed & 3).
 * Orthogonal bits are wavy bands 6..9 px deep; diagonal bits are corner blobs (radius ~8 on the edges,
 * ~9.5 on the diagonal); orthogonal pairs get a rounded inner corner.
 * @param {number} mask - 8-bit neighbour mask (bit 0 = N, clockwise)
 * @param {number} seed - wobble seed (only seed & 3 matters)
 * @returns {Uint8Array} 32*32 coverage
 */
export function edgeMask(mask, seed = 0) {
    mask &= 255;
    const s = seed & 3;
    const key = mask * 4 + s;
    let m = maskCache.get(key);
    if (m) return m;
    m = new Uint8Array(NPX);
    const dN = bandDepths(s, 0), dE = bandDepths(s, 2), dS = bandDepths(s, 4), dW = bandDepths(s, 6);
    const has = (b) => (mask >> b) & 1;
    // outside-distance of pixel (x, y) to each band (>= 1 = outside), for the inner-corner fillets
    const uN = (x, y) => y - dN[x] + 1, uS = (x, y) => (TEX - 1 - y) - dS[x] + 1;
    const uW = (x, y) => x - dW[y] + 1, uE = (x, y) => (TEX - 1 - x) - dE[y] + 1;
    const fillet = (a, b) => a > 0 && b > 0 && a <= FILLET && b <= FILLET && (FILLET - a + 0.5) ** 2 + (FILLET - b + 0.5) ** 2 > FILLET * FILLET;
    const bulge = 1.2 + hash(s, 9, 1) * 0.6;
    const blob = (a, b) => {
        const ax = a + 0.5, by = b + 0.5;
        const th = Math.atan2(by, ax);
        const R = EDGE_DEPTH + bulge * Math.sin(2 * th);
        return ax * ax + by * by <= R * R + 0.25;
    };
    for (let y = 0; y < TEX; y++) {
        for (let x = 0; x < TEX; x++) {
            let on = (has(0) && uN(x, y) <= 0) || (has(4) && uS(x, y) <= 0) || (has(6) && uW(x, y) <= 0) || (has(2) && uE(x, y) <= 0);
            if (!on) {
                on = (has(1) && blob(TEX - 1 - x, y)) || (has(3) && blob(TEX - 1 - x, TEX - 1 - y))
                    || (has(5) && blob(x, TEX - 1 - y)) || (has(7) && blob(x, y))
                    || (has(0) && has(2) && fillet(uN(x, y), uE(x, y))) || (has(2) && has(4) && fillet(uS(x, y), uE(x, y)))
                    || (has(4) && has(6) && fillet(uS(x, y), uW(x, y))) || (has(6) && has(0) && fillet(uN(x, y), uW(x, y)));
            }
            if (on) m[y * TEX + x] = 255;
        }
    }
    maskCache.set(key, m);
    return m;
}

// --- compositing ------------------------------------------------------------------------------

/** Packs r, g, b into a Uint32 RGBA pixel in platform byte order. */
const PACK = (() => {
    const b = new Uint8ClampedArray(4);
    const u = new Uint32Array(b.buffer);
    return (r, g, bl) => { b[0] = r; b[1] = g; b[2] = bl; b[3] = 255; return u[0]; };
})();
const FOAM_OUTER = PACK(...parseColor('#f4fcff'));
const FOAM_INNER = PACK(...parseColor('#b8ecff'));

const overlayCache = new Map();
/** Default shade of an overlay's 1-px rim (overlay colour x RIM_SHADE). */
const RIM_SHADE = 0.8;
/** Masked overlay: covered pixel indices + their colours (rim pixels x shade; shade 1 = no rim). */
function maskedOverlay(kind, variant, mask, seed, shade = RIM_SHADE) {
    const ki = KIND_INDEX.get(kind);
    if (ki === undefined) throw new Error(`terrainPainter: unknown kind "${kind}"`);
    const v = ((variant | 0) % TEXTURE_VARIANTS + TEXTURE_VARIANTS) % TEXTURE_VARIANTS;
    const sh = Math.max(0, Math.min(100, Math.round(shade * 100)));
    const key = ((((ki * TEXTURE_VARIANTS + v) * 256 + (mask & 255)) * 4 + (seed & 3)) * 128) + sh;
    let o = overlayCache.get(key);
    if (o) return o;
    const m = edgeMask(mask, seed);
    const tex = paintTexture(kind, v);
    let n = 0;
    for (let i = 0; i < NPX; i++) if (m[i]) n++;
    const idx = new Uint16Array(n), col = new Uint32Array(n);
    const t32 = new Uint32Array(tex.buffer, tex.byteOffset, NPX);
    n = 0;
    for (let y = 0; y < TEX; y++) {
        for (let x = 0; x < TEX; x++) {
            const i = y * TEX + x;
            if (!m[i]) continue;
            // rim: a 4-neighbour inside the tile is uncovered (the tile edge itself is not a boundary)
            const rim = (x > 0 && !m[i - 1]) || (x < TEX - 1 && !m[i + 1]) || (y > 0 && !m[i - TEX]) || (y < TEX - 1 && !m[i + TEX]);
            idx[n] = i;
            col[n] = rim && sh < 100 ? PACK(tex[i * 4] * shade, tex[i * 4 + 1] * shade, tex[i * 4 + 2] * shade) : t32[i];
            n++;
        }
    }
    o = { idx, col };
    overlayCache.set(key, o);
    return o;
}

const foamCache = new Map();
/** Foam ring outside a mask: pixel indices and class (2 = outer #f4fcff, 1 = inner #b8ecff). */
function foamRing(mask, seed) {
    const key = (mask & 255) * 4 + (seed & 3);
    let r = foamCache.get(key);
    if (r) return r;
    const m = edgeMask(mask, seed);
    const dist = new Uint8Array(NPX); // 0 = covered / far, 1..3 = 4-neighbour distance to the mask
    const near = (i, x, y, test) => (x > 0 && test(i - 1)) || (x < TEX - 1 && test(i + 1)) || (y > 0 && test(i - TEX)) || (y < TEX - 1 && test(i + TEX));
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
        const i = y * TEX + x;
        if (!m[i] && near(i, x, y, (j) => m[j])) dist[i] = 1;
    }
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
        const i = y * TEX + x;
        if (!m[i] && !dist[i] && near(i, x, y, (j) => dist[j] === 1)) dist[i] = 2;
    }
    // broken froth: about a third of the third ring, in short dashes
    for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
        const i = y * TEX + x;
        if (!m[i] && !dist[i] && near(i, x, y, (j) => dist[j] === 2) && hash((x + y) >> 1, (x - y) >> 2, 41) < 0.35) dist[i] = 3;
    }
    const idx = [], cls = [];
    for (let i = 0; i < NPX; i++) if (dist[i]) { idx.push(i); cls.push(dist[i] === 1 ? 2 : 1); }
    r = { idx: Uint16Array.from(idx), cls: Uint8Array.from(cls) };
    foamCache.set(key, r);
    return r;
}

/** Farthest shore distance (texels) shoreDistance resolves; beyond it a pixel reads SHORE_FAR. */
export const SHORE_REACH = 8;
export const SHORE_FAR = 255;

/**
 * 4-neighbour distance (texels) from the land a water tile's overlays cover: the union of
 * edgeMask(mask, seed) over its land layers, exactly the pixels composeTile paints as land.
 * 0 = covered, 1..SHORE_REACH = water that far from the shoreline, SHORE_FAR = farther or no land.
 * Only the tile's own pixels count (the seam contract keeps coverage continuous across edges).
 * @param {number[]} masks - 8-bit neighbour masks of the tile's land layers
 * @param {number} seed - mask wobble seed (seed & 3)
 * @param {ArrayLike<number>} [extra] - more pixel indices that count as land (e.g. the shoreOverhang bank)
 * @returns {Uint8Array} 32*32 distances
 */
export function shoreDistance(masks, seed = 0, extra = null) {
    const d = new Uint8Array(NPX).fill(SHORE_FAR);
    for (const mask of masks) {
        const m = edgeMask(mask, seed);
        for (let i = 0; i < NPX; i++) if (m[i]) d[i] = 0;
    }
    if (extra) for (let n = 0; n < extra.length; n++) d[extra[n]] = 0;
    for (let k = 1; k <= SHORE_REACH; k++) {
        for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
            const i = y * TEX + x;
            if (d[i] !== SHORE_FAR) continue;
            const p = k - 1;
            if ((x > 0 && d[i - 1] === p) || (x < TEX - 1 && d[i + 1] === p) || (y > 0 && d[i - TEX] === p) || (y < TEX - 1 && d[i + TEX] === p)) d[i] = k;
        }
    }
    return d;
}

/** Texel depth of the earth bank under a south-facing shoreline (the land-over-water overhang). */
export const OVERHANG_DEPTH = 3;

/**
 * The land-over-water overhang of a water tile: water pixels whose nearest land pixel straight above
 * (inside the tile) is 1..OVERHANG_DEPTH texels up, i.e. a bank hanging under every south-facing stretch
 * of the organic shoreline (wavy band bottoms, blob undersides, inner-corner fillets) at least 2 texels
 * wide, so the 1-texel steps of a wavy east / west edge stay clean.
 * @param {{kind:string, mask:number}[]} landLayers - the tile's land overlays, in drawing order
 * @param {number} seed - mask wobble seed (seed & 3)
 * @returns {{idx: Uint16Array, k: Uint8Array, src: Uint8Array}} pixel, its depth below the land (1..3),
 *   and the index (into landLayers) of the layer drawn on top at the land pixel above it
 */
export function shoreOverhang(landLayers, seed = 0) {
    const top = new Int8Array(NPX).fill(-1); // topmost land layer per pixel
    for (let l = 0; l < landLayers.length; l++) {
        const m = edgeMask(landLayers[l].mask, seed);
        for (let i = 0; i < NPX; i++) if (m[i]) top[i] = l;
    }
    // south-facing edge: land with water below; lone 1-px steps of a wavy vertical edge don't count
    const edge = (j) => j >= 0 && j < NPX - TEX && top[j] >= 0 && top[j + TEX] < 0;
    // j (the nearest land above) is an edge pixel; keep it where the edge runs roughly sideways: most of
    // the 7 columns around it hold an edge pixel within one row (a wavy band bottom, a blob underside),
    // not on the steps of a wavy east / west edge
    const flat = (x, y) => {
        let cols = 0, hit = 0;
        for (let c = Math.max(0, x - 3); c <= Math.min(TEX - 1, x + 3); c++) {
            cols++;
            for (let r = Math.max(0, y - 1); r <= Math.min(TEX - 2, y + 1); r++) if (edge(r * TEX + c)) { hit++; break; }
        }
        return hit >= Math.ceil(cols * 0.7);
    };
    const idx = [], k = [], src = [];
    for (let i = 0; i < NPX; i++) {
        if (top[i] >= 0) continue;
        const x = i & (TEX - 1), y = i >> 5;
        for (let d = 1; d <= OVERHANG_DEPTH && d <= y; d++) {
            const j = i - d * TEX;
            if (top[j] < 0) continue;
            if (flat(x, y - d)) { idx.push(i); k.push(d); src.push(top[j]); }
            break;
        }
    }
    return { idx: Uint16Array.from(idx), k: Uint8Array.from(k), src: Uint8Array.from(src) };
}

const cover = new Uint8Array(NPX);
const foamBest = new Uint8Array(NPX);

/**
 * Composes a tile: base texture, then each overlay through its edge mask with a 1-px shade rim
 * (overlay colour x layer.shade, default 0.8; 1 = no rim); on a water base, land overlays get a 2-px
 * foam band on the water side.
 * @param {string} kind - base kind
 * @param {number} variant
 * @param {{kind: string, mask: number, shade?: number}[]} layers - in drawing order (see transitionLayers)
 * @param {number} seed - mask wobble seed (seed & 3)
 * @param {Uint8ClampedArray} [out] - optional 4096-byte output buffer to reuse (byteOffset % 4 === 0)
 * @returns {Uint8ClampedArray} 32*32 RGBA
 */
export function composeTile(kind, variant, layers, seed = 0, out = null) {
    const base = paintTexture(kind, variant);
    if (!out) out = new Uint8ClampedArray(NPX * 4);
    out.set(base);
    if (!layers || layers.length === 0) return out;
    const o32 = new Uint32Array(out.buffer, out.byteOffset, NPX);
    const water = isWaterFamily(familyOf(kind));
    let land = 0;
    for (let l = 0; l < layers.length; l++) {
        const L = layers[l];
        const ov = maskedOverlay(L.kind, variant, L.mask, seed, L.shade ?? RIM_SHADE);
        const { idx, col } = ov;
        for (let k = 0; k < idx.length; k++) o32[idx[k]] = col[k];
        if (water && !isWaterFamily(familyOf(L.kind))) {
            if (land === 0) { cover.fill(0); foamBest.fill(0); }
            land++;
            for (let k = 0; k < idx.length; k++) cover[idx[k]] = 1;
            const fr = foamRing(L.mask, seed);
            for (let k = 0; k < fr.idx.length; k++) if (fr.cls[k] > foamBest[fr.idx[k]]) foamBest[fr.idx[k]] = fr.cls[k];
        }
    }
    if (land) {
        for (let i = 0; i < NPX; i++) {
            const f = foamBest[i];
            if (f && !cover[i]) o32[i] = f === 2 ? FOAM_OUTER : FOAM_INNER;
        }
    }
    return out;
}

// --- relief -----------------------------------------------------------------------------------

const cliffCache = new Map();

/**
 * Stratified rock face hanging under a raised tile (mountain / snow above a lower south neighbour).
 * Opaque, 32 px wide and periodic in x (neighbouring faces join), lit from the top-left.
 * @param {string} kindOfSelf - the raised tile's kind (snow adds a snow cap with drips)
 * @param {number} heightPx - face height in texture px (8..10 recommended)
 * @returns {Uint8ClampedArray} 32*heightPx*4 RGBA
 */
export function cliffFace(kindOfSelf, heightPx = 9) {
    const h = Math.max(2, heightPx | 0);
    const key = `${kindOfSelf}|${h}`;
    let out = cliffCache.get(key);
    if (out) return out;
    const fam = familyOf(kindOfSelf);
    const rockMid = MOUNTAIN[kindOfSelf] || (fam === 'snow' ? '#737d88' : fam === 'mountain' ? '#636c77' : '#7a5a3c');
    // face ramp, darker than the plateau: [ledge light, face light, face mid, face dark, crack, foot]
    const R = [mix(rockMid, '#e8eef4', 0.22), mix(rockMid, '#1c2230', 0.12), mix(rockMid, '#1c2230', 0.28),
        mix(rockMid, '#1c2230', 0.44), mix(rockMid, '#151a22', 0.62), mix(rockMid, '#151a22', 0.78)];
    const px = new Uint32Array(TEX * h);
    // irregular rock columns (widths sum to 32, so faces join periodically): the face darkens downward,
    // each column has its own tone, cracks of varying length run down column edges (lit on their left),
    // and one ledge line wobbles across the face
    const WIDTHS = [6, 4, 7, 5, 6, 4];
    const ledgeY = (x) => Math.round(h * 0.45 + Math.sin((x / TEX) * Math.PI * 4 + 0.7) * 0.8);
    let x0 = 0;
    for (let k = 0; k < WIDTHS.length; k++) {
        const w = WIDTHS[k];
        const bias = hash(k, 2, 23) < 0.4 ? 1 : 0;
        const crackLen = 2 + Math.floor(hash(k, 3, 23) * (h - 2));
        for (let y = 1; y < h - 1; y++) {
            for (let x = x0; x < x0 + w; x++) {
                let t = Math.min(3, 1 + Math.floor(((y - 1) * 3) / Math.max(1, h - 2)) + bias);
                if (x === x0 && t > 1 && y < h - 2) t--;
                if (x === x0 + w - 1 && y <= crackLen) t = 4;
                const ly = ledgeY(x);
                if (y === ly && hash(k, 4, 23) < 0.75) t = 4;
                else if (y === ly + 1 && hash(k, 4, 23) < 0.75) t = 1;
                px[y * TEX + x] = R[t];
            }
        }
        x0 += w;
    }
    for (let x = 0; x < TEX; x++) {
        px[x] = hash(x, 0, 31) < 0.8 ? R[0] : R[1]; // sunlit lip
        px[(h - 1) * TEX + x] = R[5]; // contact shadow
    }
    if (fam === 'snow') {
        const snow = [0xffffff, 0xe6eff7, 0xb4cfe3];
        for (let x = 0; x < TEX; x++) {
            px[x] = snow[0];
            if (h > 2) px[TEX + x] = snow[1];
            const drip = Math.floor(hash(x >> 1, 0, 17) * 5);
            for (let y = 2; y < 2 + Math.max(0, drip - 2) && y < h - 1; y++) px[y * TEX + x] = snow[2];
        }
    }
    out = new Uint8ClampedArray(TEX * h * 4);
    for (let i = 0; i < px.length; i++) {
        const c = px[i];
        out[i * 4] = c >>> 16; out[i * 4 + 1] = (c >>> 8) & 255; out[i * 4 + 2] = c & 255; out[i * 4 + 3] = 255;
    }
    cliffCache.set(key, out);
    return out;
}

export const RELIEF = Object.freeze({ cliffFace });

// --- decorations ------------------------------------------------------------------------------

const INK = '#2b1d14';
const WILDFLOWER = ['#ffe066', '#fff8e1', '#ff99ac', '#a8dadc', '#f4a261'];
const tri = (mid, l = 0.35, d = 0.38) => [mixHex(mid, '#fff7e0', l), mid, mixHex(mid, INK, d)];

/**
 * Deco recipes draw in tile sprite px: (0, 0) = tile top-left, the tile spans [0, 32)^2; drawing
 * stays within [2, 30) so the ink outline and drop shadow stay inside the tile.
 */
const DECO = {
    res_gold: (g) => {
        g.mat('rock', tri('#6b5a44', 0.3, 0.4)).mat('gold', ['#ffe58a', '#e9b42c', '#9c6a12']).mat('glint', '#fff9db');
        g.ellipse(16, 21, 9, 5.5, 'rock').ellipse(10, 22, 4.5, 3.5, 'rock').ellipse(22, 22.5, 4, 3, 'rock');
        g.ellipse(13, 19, 3, 2.4, 'gold').ellipse(19.5, 20.5, 3.2, 2.5, 'gold').ellipse(15, 23.5, 2.2, 1.6, 'gold').ellipse(23, 22, 1.6, 1.3, 'gold');
        g.dot(12, 18, 'glint').dot(19, 19, 'glint');
        return [16.5, 25, 10, 3];
    },
    res_iron: (g) => {
        g.mat('rock', tri('#5a6573', 0.3, 0.42)).mat('ore', ['#e3e8ee', '#a9b3bd', '#6a7480']).mat('rust', ['#c8703a', '#a0522d', '#6b3218']);
        g.ellipse(16, 21, 9, 5.5, 'rock').ellipse(10.5, 22.5, 4.5, 3.2, 'rock').ellipse(22, 22, 4, 3.4, 'rock');
        g.poly([[11, 18], [15, 16], [17, 19], [14, 22], [11, 21]], 'ore').poly([[18, 20], [22, 18], [24, 21], [21, 24], [18, 23]], 'ore');
        g.dot(14, 22, 'rust', 1).dot(13, 23, 'rust', 2).dot(20, 24, 'rust', 1);
        return [16.5, 25, 10, 3];
    },
    res_crystal: (g) => {
        g.mat('rock', tri('#5c5f6e', 0.25, 0.4)).mat('xtal', ['#e0fbff', '#48bfe3', '#0a6c9e']).mat('glint', '#ffffff');
        g.ellipse(16, 24, 8, 3.5, 'rock');
        g.poly([[14, 9], [16, 5], [18, 9], [18, 23], [14, 23]], 'xtal');
        g.poly([[9, 15], [10, 12], [12, 14], [13, 23], [10, 23]], 'xtal');
        g.poly([[20, 14], [22, 11], [24, 13], [23, 23], [20, 23]], 'xtal');
        g.line(15, 8, 15, 16, 'glint').dot(10, 14, 'glint').dot(21, 13, 'glint');
        return [17, 26, 9, 2.5];
    },
    res_berry: (g) => {
        g.mat('leaf', ['#74c69d', '#2d6a4f', '#1b4332']).mat('berry', ['#ffccd5', '#e63946', '#8f0a17']);
        g.ellipse(12, 19, 6, 5, 'leaf').ellipse(20, 19, 6, 5, 'leaf').ellipse(16, 15, 6, 5, 'leaf').ellipse(16, 21, 8, 4, 'leaf');
        for (const [x, y] of [[11, 17], [16, 14], [20, 18], [14, 21], [19, 22]]) g.ellipse(x, y, 1.6, 1.6, 'berry');
        return [17, 25, 9, 2.5];
    },
    res_herb: (g) => {
        g.mat('leaf', ['#b7f5c8', '#52c47e', '#1f7a4d']).mat('bloom', ['#ffffff', '#e8d8ff', '#a78bd4']).mat('stem', ['#52c47e']);
        // a rosette of broad leaves (narrow at the root) and three flower stems
        for (const [x, y] of [[9, 21], [12, 17], [20, 17], [23, 21], [16, 20]]) g.capsule(16, 25, x, y, 0.8, 2.4, 'leaf');
        g.line(14, 21, 12, 12, 'stem').line(16, 21, 16, 10, 'stem').line(18, 21, 20, 13, 'stem');
        g.ellipse(12, 11.5, 1.6, 1.6, 'bloom').ellipse(16, 9.5, 1.8, 1.8, 'bloom').ellipse(20, 12.5, 1.6, 1.6, 'bloom');
        return [17, 26, 7, 2];
    },
    res_wheat: (g) => {
        g.mat('stalk', ['#d9b860', '#b08a36', '#7a5a1e']).mat('head', ['#ffe9a0', '#e9b42c', '#a8741a']).mat('leaf', ['#c9c46a', '#9a9a3e', '#6a6a26']);
        // a small sheaf: stalks fan out from a tied base, heads droop the way the stalk leans
        const stalks = [[8, 12, -3], [12, 9, -1], [16, 8, 0], [20, 9, 1], [24, 12, 3]];
        for (const [x, top, lean] of stalks) {
            g.line(16 + Math.sign(lean), 26, x, top + 3, 'stalk', 1);
            g.capsule(x, top + 3, x + lean * 0.5, top - 1, 1.5, 1.1, 'head');
        }
        g.capsule(12, 24, 9, 20, 1, 0.6, 'leaf').capsule(20, 24, 23, 20, 1, 0.6, 'leaf');
        g.rect(14, 21, 5, 2, 'stalk');
        return [17, 27, 7, 2];
    },
    res_fish: (g) => {
        g.mat('ring', ['#d8f6ff'], { glow: true, flat: true }).mat('fish', ['#a8eef9', '#48cae4', '#0b5d80']).mat('eye', INK);
        g.mat('fin', ['#7ad8ee', '#2aa3c8', '#0b5d80']);
        g.ellipse(16, 18, 9, 4, 'ring');
        g.cells.forEach((c, i) => { if (c) { const gx = i % g.W - g.cx, gy = ((i / g.W) | 0) - g.cy; if ((gx - 16) ** 2 / 64 + (gy - 18) ** 2 / 9 < 1) g.cells[i] = 0; } });
        g.ellipse(15, 18, 5, 2.4, 'fish');
        g.poly([[19, 18], [23, 15], [23, 21]], 'fin');
        g.dot(12, 17, 'eye');
        return null;
    },
    res_pearl: (g) => {
        g.mat('shell', ['#ffd6de', '#ff99ac', '#b5506c']).mat('inside', ['#fff0f3', '#ffc2d1', '#e08aa2']).mat('pearl', ['#ffffff', '#eef0f7', '#b9bdd0']);
        g.ellipse(16, 15, 7, 4, 'shell');
        g.ellipse(16, 21, 8, 4.5, 'shell').ellipse(16, 20, 6, 2.6, 'inside');
        g.ellipse(16, 19.5, 2.4, 2.4, 'pearl');
        return [17, 25, 8, 2];
    },
    res_kelp: (g) => {
        g.mat('kelp', ['#74c69d', '#2d9b72', '#1b4332']);
        for (const [x0, sway] of [[11, -2], [16, 2], [21, -1]]) {
            g.capsule(x0, 27, x0 + sway, 19, 1.6, 1.4, 'kelp').capsule(x0 + sway, 19, x0 - sway * 0.5, 10, 1.4, 1, 'kelp');
        }
        return null;
    },
    stone: (g) => {
        g.mat('stone', ['#d0d6dc', '#9aa3ad', '#5f6770']).mat('moss', ['#74c69d', '#40916c', '#2d6a4f']);
        g.ellipse(16, 20, 5.5, 3.8, 'stone').ellipse(13, 21.5, 3, 2.2, 'stone');
        g.dot(14, 17, 'moss', 1).dot(15, 17, 'moss', 0).dot(13, 18, 'moss', 2);
        return [17, 23, 6, 2];
    },
    toadstool: (g) => {
        g.mat('stem', ['#fffbf0', '#efe3c8', '#bfa982']).mat('cap', ['#ff7b7b', '#e63946', '#9d0208']).mat('spot', '#ffffff');
        g.rect(15, 18, 3, 5, 'stem');
        g.ellipse(16.5, 17, 5, 3.2, 'cap');
        g.dot(14, 16, 'spot').dot(18, 15, 'spot').dot(17, 18, 'spot');
        return [17.5, 23.5, 4, 1.5];
    },
    fern: (g) => {
        g.mat('fern', ['#95d5b2', '#40916c', '#1b4332']);
        // three arching fronds: tapering chains of leaflet blobs along a curve
        for (const [ex, ey, cx, cy] of [[6, 18, 8, 12], [17, 8, 15, 14], [26, 18, 24, 12]]) {
            for (let k = 0; k <= 9; k++) {
                const t = k / 9;
                const x = (1 - t) * (1 - t) * 16 + 2 * (1 - t) * t * cx + t * t * ex;
                const y = (1 - t) * (1 - t) * 25 + 2 * (1 - t) * t * cy + t * t * ey;
                const r = 2.3 * (1 - t * 0.65);
                g.ellipse(x, y, r, r * 0.85, 'fern');
            }
        }
        return [17, 26, 7, 2];
    },
    snowdrift: (g) => {
        g.mat('snow', ['#ffffff', '#e6eff7', '#9bb8cb']);
        g.ellipse(16, 21, 8, 3.5, 'snow').ellipse(12, 19.5, 4, 2.5, 'snow');
        return null;
    },
    leaves: (g) => {
        g.mat('a', ['#f4a261', '#d96b27', '#8c3b12']).mat('b', ['#ffd166', '#e9b44c', '#a07418']).mat('c', ['#e5604f', '#a42423', '#5c1010']);
        g.ellipse(11, 17, 2.2, 1.4, 'a').ellipse(19, 15, 2.2, 1.4, 'b').ellipse(15, 22, 2.2, 1.4, 'c').ellipse(22, 21, 1.8, 1.2, 'a');
        return null;
    },
    seashell: (g) => {
        g.mat('shell', ['#fff5db', '#f2d6b3', '#c49a6c']).mat('rib', ['#d9b48a', '#b88b5e', '#8a6440']);
        g.poly([[11, 20], [13, 15], [16, 14], [19, 15], [21, 20], [16, 22]], 'shell');
        g.line(16, 15, 16, 21, 'rib').line(13, 17, 15, 21, 'rib').line(19, 17, 17, 21, 'rib');
        return [17, 23, 5, 1.5];
    },
    starfish: (g) => {
        g.mat('star', ['#ffa8a8', '#ff6b6b', '#b8322b']);
        const pts = [];
        for (let k = 0; k < 10; k++) {
            const a = -Math.PI / 2 + (k * Math.PI) / 5;
            const r = k % 2 ? 2.4 : 6;
            pts.push([16 + Math.cos(a) * r, 19 + Math.sin(a) * r]);
        }
        g.poly(pts, 'star');
        g.dot(16, 19, 'star', 0);
        return null;
    },
    stilts: (g) => {
        g.mat('post', ['#6b4a30', '#4a2f1d', '#24150c']).mat('deck', ['#c8955f', '#8d5524', '#5a3418']).mat('plank', ['#a06a3a']);
        g.rect(3, 18, 3, 11, 'post').rect(26, 18, 3, 11, 'post').rect(15, 18, 3, 9, 'post');
        g.rect(1, 7, 30, 12, 'deck');
        for (const x of [7, 13, 19, 25]) g.line(x, 8, x, 17, 'deck', 2);
        g.line(2, 12, 29, 12, 'plank');
        return null;
    },
};
for (let i = 0; i < WILDFLOWER.length; i++) {
    DECO[`flower_${i}`] = (g) => {
        const c = WILDFLOWER[i];
        g.mat('leaf', ['#74c69d', '#2d8a55', '#1b4332']).mat('petal', [mixHex(c, '#ffffff', 0.45), c, mixHex(c, INK, 0.32)]).mat('eye', '#ffb703');
        g.ellipse(15, 21, 4, 2, 'leaf').ellipse(19, 22, 3, 1.6, 'leaf');
        const heads = i % 2 ? [[13, 17], [18, 16], [20, 20]] : [[14, 16], [19, 18]];
        for (const [x, y] of heads) {
            g.line(x, y + 1, x, y + 4, 'leaf', 2);
            g.ellipse(x + 0.5, y + 0.5, 2, 2, 'petal');
            g.dot(x, y, 'eye');
        }
        return null;
    };
}

/** Every decoration sprite name accepted by decoSprite. */
export const DECO_NAMES = Object.freeze(Object.keys(DECO));

const decoCache = new Map();

/**
 * Flat resource / ground decoration sprite (32px art, scale 0.5, ink-outlined, memoised).
 * Anchor convention: the anchor is the tile's top-left corner, so draw it at (tile.x * ts, tile.y * ts).
 * All content (outline and drop shadow included) lies inside [0, 32)^2 sprite px = the tile's own
 * 16x16 world box, so re-baking a neighbouring tile never clips it. Content is compact and roughly
 * centred: a caller may jitter it by any offset that keeps [-ax, -ax + w) x [-ay, -ay + h) in [0, 32).
 * @param {string} name - one of DECO_NAMES
 * @returns {{w:number,h:number,ax:number,ay:number,scale:number,data:Uint8ClampedArray}}
 */
export function decoSprite(name) {
    let s = decoCache.get(name);
    if (s) return s;
    const recipe = DECO[name];
    if (!recipe) throw new Error(`terrainPainter: unknown decoration "${name}"`);
    const g = new PixelGrid(128); // anchor at (64, 96): room for [0, 32)^2 around it
    const shadow = recipe(g);
    g.outline();
    if (shadow) g.shadow(...shadow);
    s = compileSprite(g.toDef(0.5));
    decoCache.set(name, s);
    return s;
}

/** Drops every memoised texture, mask, overlay and sprite (tests, hot reload). */
export function clearTerrainCaches() {
    texCache.clear();
    sharedCache.clear();
    thresholdCache.clear();
    maskCache.clear();
    overlayCache.clear();
    foamCache.clear();
    cliffCache.clear();
    decoCache.clear();
}
