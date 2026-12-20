/**
 * Procedural pixel-art VFX sprites: one atlas of particle frames (flame tongues, smoke puffs that grow
 * and dither-fade, fireballs, debris chunks, droplets, splash crowns, ripples, leaves, petals, snow,
 * glyph sparkles, soul wisps, doves) and ground decals (scorch marks, craters, splats, quake cracks,
 * claw prints, magic circles).
 *
 * Art direction follows js/art (32px art drawn at scale 0.5): one sprite pixel = 0.5 world units, light
 * from the top-left, 3-tone ramps, warm dark edges instead of black, and dithering (4x4 Bayer) instead
 * of soft alpha for fades, so effects stay crisp next to the sprites.
 *
 * Pure data first: every sprite is generated into RGBA buffers (Node-safe, unit tested); the atlas
 * canvas is only built when a canvas implementation exists (browser). Generation uses a fixed hash, so
 * the art is identical on every load.
 */

/** World units per sprite pixel (32px art at scale 0.5). */
export const PX = 0.5;

/** 4x4 Bayer matrix, values 0..15. */
export const BAYER4 = Object.freeze([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);
const bayer = (x, y) => (BAYER4[((y & 3) << 2) | (x & 3)] + 0.5) / 16;

/** Stable integer hash -> [0, 1). */
export function hash3(a, b, c) {
    let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1] (sprite generation only). */
function noise2(x, y, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash3(ix, iy, seed);
    const b = hash3(ix + 1, iy, seed);
    const c = hash3(ix, iy + 1, seed);
    const d = hash3(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function hexRgb(hex) {
    let h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h.slice(0, 6), 16);
    return Number.isNaN(n) ? [255, 255, 255] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Small RGBA image. */
export class Img {
    constructor(w, h) {
        this.w = w;
        this.h = h;
        this.data = new Uint8ClampedArray(w * h * 4);
    }

    /** Sets a pixel to a hex colour with alpha 0..1 (ignored outside the image). */
    set(x, y, hex, a = 1) {
        x |= 0;
        y |= 0;
        if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
        const [r, g, b] = typeof hex === 'string' ? hexRgb(hex) : hex;
        const o = (y * this.w + x) * 4;
        this.data[o] = r;
        this.data[o + 1] = g;
        this.data[o + 2] = b;
        this.data[o + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }

    alpha(x, y) {
        if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
        return this.data[(y * this.w + x) * 4 + 3];
    }

    /** Number of opaque-ish pixels (tests). */
    filled() {
        let n = 0;
        for (let i = 3; i < this.data.length; i += 4) if (this.data[i] > 0) n++;
        return n;
    }
}

export function makeCanvas(w, h) {
    try {
        if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
        if (typeof document !== 'undefined' && document.createElement) {
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            return c;
        }
    } catch {
        // no canvas implementation
    }
    return null;
}

/** Canvas holding one Img, or null headless. */
export function imgToCanvas(img) {
    const c = makeCanvas(img.w, img.h);
    if (!c) return null;
    try {
        const g = c.getContext('2d');
        if (!g || typeof g.createImageData !== 'function') return null;
        const id = g.createImageData(img.w, img.h);
        id.data.set(img.data);
        g.putImageData(id, 0, 0);
        return c;
    } catch {
        return null;
    }
}

// ------------------------------------------------------------------ palettes

export const FLAME_RAMP = ['#fff8d6', '#ffe066', '#ffb020', '#ff7a1a', '#e2421b', '#9c2419'];

/** Puff tones: [light, mid, dark, alpha]. */
export const PUFF_TONES = Object.freeze({
    charcoal: ['#76707a', '#4f4a55', '#302c35', 0.92],
    smoke: ['#b3afb4', '#8c8890', '#64606a', 0.86],
    steam: ['#ffffff', '#e8eff5', '#c5d0da', 0.8],
    dust: ['#dcc49a', '#a88a62', '#6e5640', 0.9],
    miasma: ['#c9a3e0', '#8e5ea8', '#55804a', 0.78],
    holy: ['#fffbe6', '#ffe8a3', '#e8bf5a', 0.72],
    acid: ['#e2f7b5', '#a3dd6a', '#5f9e3c', 0.76],
    frost: ['#ffffff', '#e1edf8', '#b9cde0', 0.82],
});
export const PUFF_TONE_IDS = Object.freeze(Object.keys(PUFF_TONES));
export const PUFF_SIZES = Object.freeze([4, 6, 8, 10, 12, 16, 20]);
export const PUFF_FADES = 4;

export const MATERIALS = Object.freeze({
    rock: ['#c2bbaf', '#8d867b', '#5a544c'],
    wood: ['#e0a96d', '#a86b3c', '#6a4123'],
    brick: ['#e8866a', '#b5523b', '#743022'],
    dirt: ['#b0916a', '#806748', '#55432e'],
    ice: ['#f4fcff', '#bfe3f2', '#84b6cf'],
    bone: ['#f8f5ea', '#d8d0bd', '#a0977f'],
    gold: ['#fff3b0', '#f2c94c', '#b0800d'],
    crystal: ['#e6fffb', '#72efdd', '#2a9d8f'],
    leaf: ['#c4f2a8', '#6ab04c', '#3b7529'],
    grain: ['#fff3b8', '#e9c46a', '#a88532'],
    metal: ['#e9ecef', '#adb5bd', '#5c636a'],
    sand: ['#f6e3b4', '#ddc08a', '#a88d5c'],
});
export const MATERIAL_IDS = Object.freeze(Object.keys(MATERIALS));

export const DROPS = Object.freeze({
    water: ['#effcff', '#86d6f2', '#3d93c7'],
    blood: ['#ff7a7a', '#c4162f', '#77101f'],
    acid: ['#f0ffc0', '#9be15d', '#4b8f2b'],
    ichor: ['#e6b8ff', '#8a3fd1', '#4b1a7a'],
    magma: ['#fff3b0', '#ff9f1c', '#c2410c'],
    bone: ['#ffffff', '#d9d4c7', '#9e978a'],
    mana: ['#e0fffb', '#72efdd', '#2a9d8f'],
    green: ['#d8ffb0', '#6fbf3a', '#356b1d'],
});
export const DROP_IDS = Object.freeze(Object.keys(DROPS));

export const LEAVES = Object.freeze({
    amber: ['#ffc46b', '#e8650c', '#9c3d0a'],
    red: ['#ff9a8a', '#d6336c', '#842a2a'],
    gold: ['#ffe680', '#e8b10a', '#9c7406'],
    green: ['#c4f2a8', '#5fa83f', '#356b22'],
    petal: ['#fff0f5', '#ffb3c6', '#e0789a'],
    white: ['#ffffff', '#f1f3f5', '#c9d1d9'],
});
export const LEAF_IDS = Object.freeze(Object.keys(LEAVES));

export const GLYPH_TINTS = Object.freeze({
    gold: ['#fffbe0', '#ffd166', '#e39b2d'],
    white: ['#ffffff', '#eaf4ff', '#a9c7e8'],
    cyan: ['#effffd', '#72efdd', '#279b8d'],
    pink: ['#fff0f5', '#ff8fab', '#d6336c'],
    green: ['#f0ffe6', '#7ddc6f', '#3b8c4a'],
    purple: ['#f6e6ff', '#b388eb', '#6a4c93'],
    red: ['#ffe3e3', '#ff595e', '#a4161a'],
    orange: ['#fff4dc', '#ff9f1c', '#c2410c'],
});
export const GLYPH_TINT_IDS = Object.freeze(Object.keys(GLYPH_TINTS));
export const GLYPH_SHAPES = Object.freeze(['star', 'heart', 'cross', 'rune', 'note', 'spark']);

export const SPLAT_TINTS = Object.freeze({
    blood: ['#d43a4a', '#9a1626', '#5e0d18'],
    ichor: ['#b073e0', '#6b2ba3', '#3e1563'],
    ember: ['#ffb347', '#e0560c', '#8a2c08'],
    mana: ['#a8fff3', '#3fc7b5', '#1d7268'],
    bone: ['#efeadc', '#bdb5a2', '#857c69'],
    acid: ['#c8f28a', '#78b83e', '#3f6e22'],
    soot: ['#5a524c', '#3a332e', '#201b17'],
});
export const SPLAT_IDS = Object.freeze(Object.keys(SPLAT_TINTS));

const shade3 = (ramp, n) => (n > 0.28 ? ramp[0] : n < -0.3 ? ramp[2] : ramp[1]);

// ------------------------------------------------------------------ painters (particles)

/** Flickering flame tongue; frame f of n. */
export function paintFlame(w, h, f, n, seed = 1) {
    const img = new Img(w, h);
    const ph = (f / n) * Math.PI * 2;
    const tip = 0.06 + 0.16 * (0.5 + 0.5 * Math.sin(ph * 2 + seed));
    for (let y = 0; y < h; y++) {
        const v = (y + 0.5) / h;
        if (v < tip) continue;
        const vv = (v - tip) / (1 - tip);
        const sway = 0.26 * Math.sin(ph + vv * 3.4 + seed) * Math.pow(1 - vv, 1.3);
        const r = vv < 0.72 ? 0.95 * Math.pow(vv / 0.72, 0.8) : 0.95 * Math.sqrt(Math.max(0, 1 - ((vv - 0.72) / 0.3) ** 2));
        for (let x = 0; x < w; x++) {
            const u = ((x + 0.5) / w) * 2 - 1;
            const jag = (noise2(x * 0.9 + f * 1.7, y * 0.6 - f * 2.1, seed) - 0.5) * 0.32;
            const d = Math.abs(u - sway) / Math.max(0.05, r + jag * (1 - vv));
            if (d > 1) continue;
            const heat = (1 - d) * 0.72 + vv * 0.5 - 0.12;
            const i = heat > 0.95 ? 0 : heat > 0.78 ? 1 : heat > 0.58 ? 2 : heat > 0.4 ? 3 : heat > 0.22 ? 4 : 5;
            img.set(x, y, FLAME_RAMP[i], i === 5 ? 0.85 : 1);
        }
    }
    // a loose lick above the tip on some frames
    if (f % 2 === 0) {
        const lx = Math.round(w * (0.5 + 0.22 * Math.sin(ph + seed)));
        const ly = Math.max(0, Math.round(h * tip) - 2);
        img.set(lx, ly, FLAME_RAMP[2]);
    }
    return img;
}

/** Round smoke / dust puff, lit from the top-left, dither-faded by `fade` (0..3). */
export function paintPuff(size, fade, ramp, alpha, seed = 3) {
    const img = new Img(size, size);
    const c = size / 2;
    const R = size / 2 - 0.2;
    const drop = fade * 0.24;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = x + 0.5 - c;
            const dy = y + 0.5 - c;
            const ang = Math.atan2(dy, dx);
            const rr = R * (1 + 0.1 * Math.sin(3 * ang + seed) + 0.07 * Math.sin(5 * ang + seed * 2.3)) - (size <= 4 ? 0 : 0.3);
            const d = Math.hypot(dx, dy);
            if (d > rr) continue;
            const t = bayer(x, y);
            const edge = d > rr - (size >= 10 ? 1.4 : 0.9);
            if (t < drop + (edge ? 0.45 : 0)) continue;
            const n = (-dx * 0.62 - dy * 0.78) / Math.max(1, R) + (noise2(x * 0.7, y * 0.7, seed) - 0.5) * 0.3;
            img.set(x, y, shade3(ramp, n), alpha);
        }
    }
    return img;
}

/** Expanding fireball that breaks up into smoke: frame f of n. */
export function paintFireball(size, f, n, seed = 7) {
    const img = new Img(size, size);
    const c = size / 2;
    const p = f / Math.max(1, n - 1); // 0 = fresh, 1 = breaking up
    const R = (size / 2 - 0.4) * (0.62 + 0.38 * Math.min(1, p * 2));
    const smoke = PUFF_TONES.charcoal;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = x + 0.5 - c;
            const dy = y + 0.5 - c;
            const d = Math.hypot(dx, dy);
            const nz = noise2(x * 0.45 + seed, y * 0.45 - f, seed) * 0.5 + noise2(x * 0.9, y * 0.9 + f * 2, seed + 1) * 0.5;
            const rr = R * (0.82 + nz * 0.36);
            if (d > rr) continue;
            const k = d / rr; // 0 core .. 1 edge
            // holes open as it ages
            if (p > 0.45 && nz < (p - 0.45) * 0.9 && k > 0.25) continue;
            const heat = (1 - k) * (1.15 - p * 0.95) + (nz - 0.5) * 0.3;
            if (heat < 0.12 + p * 0.1) {
                const nl = (-dx * 0.6 - dy * 0.8) / Math.max(1, R);
                if (bayer(x, y) < p * 0.6) continue;
                img.set(x, y, shade3(smoke, nl), smoke[3]);
                continue;
            }
            const i = heat > 0.9 ? 0 : heat > 0.72 ? 1 : heat > 0.52 ? 2 : heat > 0.36 ? 3 : heat > 0.24 ? 4 : 5;
            img.set(x, y, FLAME_RAMP[i]);
        }
    }
    return img;
}

const CHUNK_MASKS = [
    ['.##.', '####', '###.', '.#..'],
    ['..#.', '.###', '####', '.##.'],
    ['.#..', '###.', '####', '.##.'],
    ['.##.', '####', '.###', '..#.'],
];
const CHIP_MASKS = [
    ['##.', '###', '.#.'],
    ['.#.', '###', '.##'],
    ['.##', '###', '.#.'],
    ['.#.', '##.', '###'],
];

/** Debris chunk / chip (tumble frame f) with a light top-left edge and a dark bottom-right edge. */
export function paintChunk(mask, ramp) {
    const h = mask.length;
    const w = mask[0].length;
    const img = new Img(w, h);
    const at = (x, y) => y >= 0 && y < h && x >= 0 && x < w && mask[y][x] === '#';
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (!at(x, y)) continue;
            const lit = !at(x - 1, y) || !at(x, y - 1);
            const dark = !at(x + 1, y) || !at(x, y + 1);
            img.set(x, y, lit && !dark ? ramp[0] : dark && !lit ? ramp[2] : ramp[1]);
        }
    }
    return img;
}

/** Falling drop (3x4) or a tiny droplet (2x2). */
export function paintDrop(ramp, tiny = false) {
    if (tiny) {
        const img = new Img(2, 2);
        img.set(0, 0, ramp[0]);
        img.set(1, 0, ramp[1]);
        img.set(0, 1, ramp[1]);
        img.set(1, 1, ramp[2]);
        return img;
    }
    const rows = ['.l.', 'lmm', 'mmd', '.d.'];
    const img = new Img(3, 4);
    for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 3; x++) {
            const ch = rows[y][x];
            if (ch !== '.') img.set(x, y, ch === 'l' ? ramp[0] : ch === 'm' ? ramp[1] : ramp[2]);
        }
    }
    return img;
}

/** Splash crown, frame f of 5: droplets rise in an arc then fall. */
export function paintSplash(f, ramp) {
    const img = new Img(11, 7);
    const hgt = [1.5, 3.4, 4.6, 4.2, 2.6][f] ?? 2;
    const spread = 0.7 + f * 0.42;
    for (let i = -3; i <= 3; i++) {
        if (f >= 3 && (i === 0 || Math.abs(i) === 2)) continue;
        const x = Math.round(5 + i * spread);
        const y = Math.round(6 - hgt * (1 - (i / 3.6) ** 2));
        img.set(x, y, Math.abs(i) <= 1 ? ramp[0] : ramp[1]);
        if (f <= 1) img.set(x, y + 1, ramp[2]);
    }
    if (f <= 2) for (let x = 2; x <= 8; x++) img.set(x, 6, ramp[1], 0.7);
    return img;
}

/** 1px elliptical ripple ring (w x h). */
export function paintRipple(w, h, color, alpha = 0.9) {
    const img = new Img(w, h);
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const steps = Math.max(24, (w + h) * 3);
    for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = Math.round(cx + Math.cos(a) * cx);
        const y = Math.round(cy + Math.sin(a) * cy);
        img.set(x, y, color, Math.sin(a) > 0 ? alpha : alpha * 0.7);
    }
    return img;
}

const LEAF_MASKS = [
    ['l..', '.m.', '..d'],
    ['...', 'lmd', '...'],
    ['..l', '.m.', 'd..'],
    ['.l.', '.m.', '.d.'],
];
export function paintLeaf(f, ramp) {
    const rows = LEAF_MASKS[f];
    const img = new Img(3, 3);
    for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 3; x++) {
            const ch = rows[y][x];
            if (ch !== '.') img.set(x, y, ch === 'l' ? ramp[0] : ch === 'm' ? ramp[1] : ramp[2]);
        }
    }
    return img;
}

export function paintSnow(size) {
    const img = new Img(size, size);
    if (size === 1) img.set(0, 0, '#ffffff');
    else if (size === 2) {
        img.set(0, 0, '#ffffff');
        img.set(1, 1, '#ffffff');
        img.set(1, 0, '#dce9f5', 0.8);
        img.set(0, 1, '#dce9f5', 0.8);
    } else {
        img.set(1, 0, '#dce9f5');
        img.set(0, 1, '#dce9f5');
        img.set(2, 1, '#dce9f5');
        img.set(1, 2, '#dce9f5');
        img.set(1, 1, '#ffffff');
    }
    return img;
}

const GLYPH_ROWS = {
    heart: ['.#.#.', '#####', '#####', '.###.', '..#..'],
    cross: ['..#..', '..#..', '#####', '..#..', '..#..'],
    note: ['..##', '..#.', '..#.', '..#.', '###.', '##..'],
    runeA: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
    runeB: ['..#..', '.#.#.', '#.#.#', '.#.#.', '..#..'],
    runeC: ['###..', '#..#.', '#####', '.#..#', '..###'],
};

/**
 * Glyph sparkle frames in a tint. shape 'star' = 6-frame twinkle (dot, plus, star, big star, star, plus);
 * 'spark' = 4-frame burst star; others are static shapes with a 2-frame shimmer.
 */
export function paintGlyph(shape, f, ramp) {
    if (shape === 'star' || shape === 'spark') {
        const img = new Img(7, 7);
        const seq = shape === 'star' ? [0, 1, 2, 3, 2, 1] : [3, 2, 1, 0];
        const s = seq[f];
        const c = 3;
        if (s >= 1) for (let k = -1; k <= 1; k++) { img.set(c + k, c, ramp[1]); img.set(c, c + k, ramp[1]); }
        if (s >= 2) { img.set(c - 2, c, ramp[2]); img.set(c + 2, c, ramp[2]); img.set(c, c - 2, ramp[2]); img.set(c, c + 2, ramp[2]); }
        if (s >= 3) {
            img.set(c - 3, c, ramp[2], 0.8); img.set(c + 3, c, ramp[2], 0.8); img.set(c, c - 3, ramp[2], 0.8); img.set(c, c + 3, ramp[2], 0.8);
            img.set(c - 1, c - 1, ramp[1]); img.set(c + 1, c - 1, ramp[1]); img.set(c - 1, c + 1, ramp[1]); img.set(c + 1, c + 1, ramp[1]);
        }
        img.set(c, c, ramp[0]);
        return img;
    }
    const key = shape === 'rune' ? ['runeA', 'runeB', 'runeC'][f % 3] : shape;
    const rows = GLYPH_ROWS[key];
    const h = rows.length;
    const w = rows[0].length;
    const img = new Img(w, h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            if (rows[y][x] !== '#') continue;
            const lit = (x + y) <= (w + h) * 0.35;
            img.set(x, y, shape !== 'rune' && f % 2 === 1 && lit ? ramp[0] : lit ? ramp[1] : ramp[shape === 'rune' ? 1 : 2]);
        }
    }
    if (shape !== 'rune') img.set(Math.floor(w * 0.3), Math.floor(h * 0.3), ramp[0]);
    return img;
}

/** Soul wisp: a ghostly tongue rising, frame f of 4. */
export function paintWisp(f) {
    const img = new Img(5, 9);
    const ph = (f / 4) * Math.PI * 2;
    for (let y = 0; y < 9; y++) {
        const v = y / 8;
        const r = v < 0.45 ? 2.2 * Math.sin(Math.PI * Math.min(1, v / 0.9 + 0.5)) : 2.2 * (1 - (v - 0.45) / 0.6);
        const sway = Math.sin(ph + v * 4) * v * 1.1;
        for (let x = 0; x < 5; x++) {
            const d = Math.abs(x - 2 - sway);
            if (d > r) continue;
            const core = d < r * 0.4 && v < 0.5;
            img.set(x, y, core ? '#ffffff' : d < r * 0.75 ? '#c9f6ff' : '#6fd0e8', core ? 1 : d < r * 0.75 ? 0.9 : 0.6);
        }
    }
    return img;
}

export function paintDove(f) {
    const rows = f === 0
        ? ['w.....w', '.ww.ww.', '..www..', '...g...']
        : ['.......', 'ww...ww', '.wwwww.', '...g...'];
    const img = new Img(7, 4);
    for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 7; x++) {
            const ch = rows[y][x];
            if (ch === 'w') img.set(x, y, y === 0 ? '#ffffff' : '#eef2f6');
            else if (ch === 'g') img.set(x, y, '#adb5bd');
        }
    }
    return img;
}

/** Rocket for fireworks (3x5 frames: shaft + sparkling tail). */
export function paintRocket(f) {
    const img = new Img(3, 6);
    img.set(1, 0, '#fff8d6');
    img.set(1, 1, '#ffd166');
    img.set(1, 2, '#ff9f1c');
    img.set(f % 2 === 0 ? 0 : 2, 3, '#ffb020', 0.9);
    img.set(1, 4, '#ff7a1a', 0.7);
    img.set(f % 2 === 0 ? 2 : 0, 5, '#e2421b', 0.5);
    return img;
}

// ------------------------------------------------------------------ painters (decals)

/** Burn mark: dark core, dithered edge, blast rays; `embers` sprinkles glowing specks (fresh burns). */
export function paintScorch(size, variant, embers = false) {
    const img = new Img(size, size);
    const c = size / 2;
    const R = size / 2 - 0.5;
    const seed = 11 + variant * 17;
    const rays = 5 + variant * 2;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = x + 0.5 - c;
            const dy = y + 0.5 - c;
            const ang = Math.atan2(dy, dx);
            const ray = Math.pow(Math.max(0, Math.cos(rays * ang + seed)), 10) * 0.32;
            const nz = noise2(x * 0.35, y * 0.35, seed);
            const rr = R * (0.68 + nz * 0.32 + ray);
            const d = Math.hypot(dx, dy) / rr;
            if (d >= 1) continue;
            const t = bayer(x, y);
            if (d > 0.62 && t > (1 - d) * 2.4) continue;
            const h = hash3(x, y, seed);
            if (embers && h < 0.035 && d < 0.7) { img.set(x, y, h < 0.015 ? '#ffd166' : '#ff7b00', 1); continue; }
            if (h > 0.95) { img.set(x, y, '#6f665e', 0.75); continue; }
            if (d < 0.38) img.set(x, y, '#140f0c', 0.82);
            else if (d < 0.66) img.set(x, y, '#271c16', 0.66);
            else img.set(x, y, '#3a2b20', 0.5);
        }
    }
    return img;
}

/** Impact crater lit from the top-left; `molten` glows at the bottom. */
export function paintCrater(size, molten) {
    const img = new Img(size, size);
    const c = size / 2;
    const R = size / 2 - 0.5;
    const seed = molten ? 41 : 29;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = x + 0.5 - c;
            const dy = (y + 0.5 - c) * 1.18; // a little flattened (top-down 3/4 view)
            const nz = noise2(x * 0.3, y * 0.3, seed);
            const d = Math.hypot(dx, dy) / (R * (0.9 + nz * 0.14));
            if (d >= 1.12) continue;
            const nx = dx / R;
            const ny = dy / R;
            const h = hash3(x, y, seed);
            if (d < 0.6) {
                // bowl: the far (bottom-right) wall faces the top-left light
                const s = nx * 0.6 + ny * 0.8;
                if (molten && d < 0.34) {
                    const crack = noise2(x * 0.8, y * 0.8, seed + 5);
                    img.set(x, y, crack > 0.62 ? '#ffd166' : crack > 0.5 ? '#ff7b00' : '#3a1d12', 0.95);
                    continue;
                }
                img.set(x, y, d < 0.26 ? '#2b211b' : s > 0.18 ? '#7d6c58' : s < -0.18 ? '#1f1813' : '#42352b', 0.93);
            } else if (d < 0.82) {
                // rim crest: outer top-left catches light
                const s = -(nx * 0.6 + ny * 0.8);
                img.set(x, y, s > 0.15 ? '#ab9a80' : s < -0.15 ? '#5a4b3d' : '#7f6e5a', 0.88);
            } else {
                // ejecta speckles thin out with distance
                if (h < (1.12 - d) * 1.6) img.set(x, y, h < 0.12 ? '#8a7a66' : '#5a4b3d', 0.72);
            }
        }
    }
    return img;
}

/** Stylised splat: a lit blob plus satellite drops. */
export function paintSplat(size, variant, ramp) {
    const w = size;
    const h = Math.round(size * 0.7);
    const img = new Img(w, h);
    const seed = 53 + variant * 13;
    const cx = w * (0.42 + hash3(variant, 1, seed) * 0.16);
    const cy = h * 0.5;
    const R = size * 0.24;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const dx = x + 0.5 - cx;
            const dy = (y + 0.5 - cy) * 1.35;
            const nz = noise2(x * 0.6, y * 0.6, seed);
            const d = Math.hypot(dx, dy) / (R * (0.75 + nz * 0.5));
            if (d < 1) {
                const n = (-dx * 0.6 - dy * 0.8) / R;
                img.set(x, y, n > 0.45 ? ramp[0] : d > 0.75 ? ramp[2] : ramp[1], 0.9);
            }
        }
    }
    for (let k = 0; k < 6; k++) {
        const a = hash3(k, variant, seed) * Math.PI * 2;
        const r = R * (1.25 + hash3(k, 7, seed) * 1.1);
        const x = Math.round(cx + Math.cos(a) * r);
        const y = Math.round(cy + (Math.sin(a) * r) / 1.35);
        img.set(x, y, ramp[1], 0.9);
        if (k % 2 === 0) img.set(x + 1, y, ramp[2], 0.85);
    }
    return img;
}

/** Branching ground cracks from the centre (earthquake). */
export function paintCracks(size, variant) {
    const img = new Img(size, size);
    const seed = 71 + variant * 31;
    let s = seed;
    const rnd = () => hash3(s++, variant, seed);
    const walk = (x, y, ang, len, depth) => {
        for (let i = 0; i < len; i++) {
            ang += (rnd() - 0.5) * 0.9;
            x += Math.cos(ang);
            y += Math.sin(ang) * 0.85;
            const ix = Math.round(x);
            const iy = Math.round(y);
            img.set(ix, iy, '#150e0a', 0.9);
            // the trunk is a 2px chasm near the epicentre, thinning out
            if (depth === 0 && i < len * 0.55) img.set(ix, iy + 1, '#2b1d14', 0.9);
            if (img.alpha(ix + 1, iy + 2) === 0) img.set(ix + 1, iy + 2, '#d8c8a8', 0.55);
            if (depth < 2 && rnd() < 0.08) walk(x, y, ang + (rnd() < 0.5 ? -1 : 1) * (0.7 + rnd() * 0.6), Math.round(len * 0.45), depth + 1);
        }
    };
    const arms = 4 + (variant % 2);
    for (let k = 0; k < arms; k++) {
        const a = (k / arms) * Math.PI * 2 + rnd() * 0.8;
        walk(size / 2, size / 2, a, Math.round(size * (0.3 + rnd() * 0.18)), 0);
    }
    return img;
}

/** Three-toe claw print (giant creatures). */
export function paintClaw() {
    const rows = ['#...#', '#.#.#', '.###.', '.###.'];
    const img = new Img(5, 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) if (rows[y][x] === '#') img.set(x, y, '#3b2c20', 0.6);
    return img;
}

/** Magic circle: two rings and rune ticks (heal, blessing, era-up), size px. */
export function paintCircle(size, ramp) {
    const img = new Img(size, size);
    const c = (size - 1) / 2;
    const ring = (r, col, a) => {
        const n = Math.ceil(Math.PI * 2 * r * 1.5);
        for (let i = 0; i < n; i++) {
            const t = (i / n) * Math.PI * 2;
            img.set(Math.round(c + Math.cos(t) * r), Math.round(c + Math.sin(t) * r * 0.62), col, a);
        }
    };
    ring(c, ramp[1], 0.9);
    ring(c * 0.72, ramp[2], 0.75);
    for (let k = 0; k < 8; k++) {
        const t = (k / 8) * Math.PI * 2;
        const x = Math.round(c + Math.cos(t) * c * 0.86);
        const y = Math.round(c + Math.sin(t) * c * 0.86 * 0.62);
        img.set(x, y, ramp[0]);
        img.set(x + 1, y, ramp[1], 0.8);
    }
    return img;
}

// ------------------------------------------------------------------ atlas

/**
 * Builds every VFX sprite and packs them in one atlas. Returns
 * { frames: Int16Array [sx, sy, w, h] per frame id, seq: name -> { start, count, w, h }, canvas, width, height }.
 * canvas is null headless (frames and seq still exist).
 */
export function buildVfxAtlas() {
    const list = []; // { name, imgs }
    const add = (name, imgs) => list.push({ name, imgs: Array.isArray(imgs) ? imgs : [imgs] });
    const frames = (n, fn) => Array.from({ length: n }, (_, f) => fn(f));

    add('flameL', frames(6, (f) => paintFlame(8, 15, f, 6, 1)));
    add('flameM', frames(6, (f) => paintFlame(6, 11, f, 6, 2.4)));
    add('flameS', frames(6, (f) => paintFlame(4, 7, f, 6, 4.1)));
    for (const tone of PUFF_TONE_IDS) {
        const [l, m, d, a] = PUFF_TONES[tone];
        for (let si = 0; si < PUFF_SIZES.length; si++) {
            add(`puff:${tone}:${si}`, frames(PUFF_FADES, (f) => paintPuff(PUFF_SIZES[si], f, [l, m, d], a, 3 + si)));
        }
    }
    add('fireball16', frames(6, (f) => paintFireball(16, f, 6, 7)));
    add('fireball24', frames(6, (f) => paintFireball(24, f, 6, 9)));
    add('fireball32', frames(6, (f) => paintFireball(32, f, 6, 13)));
    add('fireball48', frames(6, (f) => paintFireball(48, f, 6, 17)));
    for (const m of MATERIAL_IDS) {
        add(`chunk:${m}`, CHUNK_MASKS.map((mask) => paintChunk(mask, MATERIALS[m])));
        add(`chip:${m}`, CHIP_MASKS.map((mask) => paintChunk(mask, MATERIALS[m])));
    }
    for (const d of DROP_IDS) {
        add(`drop:${d}`, paintDrop(DROPS[d]));
        add(`droplet:${d}`, paintDrop(DROPS[d], true));
    }
    add('splash:water', frames(5, (f) => paintSplash(f, DROPS.water)));
    add('splash:acid', frames(5, (f) => paintSplash(f, DROPS.acid)));
    add('splash:blood', frames(5, (f) => paintSplash(f, DROPS.blood)));
    add('ripple', [paintRipple(7, 3, '#e6f8ff'), paintRipple(11, 5, '#e6f8ff', 0.8), paintRipple(15, 7, '#e6f8ff', 0.65), paintRipple(21, 9, '#e6f8ff', 0.45)]);
    for (const l of LEAF_IDS) add(`leaf:${l}`, frames(4, (f) => paintLeaf(f, LEAVES[l])));
    add('snow', [paintSnow(1), paintSnow(2), paintSnow(3)]);
    for (const t of GLYPH_TINT_IDS) {
        const ramp = GLYPH_TINTS[t];
        add(`glyph:star:${t}`, frames(6, (f) => paintGlyph('star', f, ramp)));
        add(`glyph:spark:${t}`, frames(4, (f) => paintGlyph('spark', f, ramp)));
        add(`glyph:heart:${t}`, frames(2, (f) => paintGlyph('heart', f, ramp)));
        add(`glyph:cross:${t}`, frames(2, (f) => paintGlyph('cross', f, ramp)));
        add(`glyph:rune:${t}`, frames(3, (f) => paintGlyph('rune', f, ramp)));
        add(`glyph:note:${t}`, frames(2, (f) => paintGlyph('note', f, ramp)));
    }
    add('wisp', frames(4, paintWisp));
    add('dove', frames(2, paintDove));
    add('rocket', frames(2, paintRocket));
    // decals
    for (const s of [16, 24, 32, 48, 64]) add(`scorch${s}`, [paintScorch(s, 0), paintScorch(s, 1), paintScorch(s, 2, true)]);
    for (const s of [32, 48, 64, 96]) add(`crater${s}`, [paintCrater(s, false), paintCrater(s, true)]);
    for (const t of SPLAT_IDS) add(`splat:${t}`, [paintSplat(10, 0, SPLAT_TINTS[t]), paintSplat(14, 1, SPLAT_TINTS[t]), paintSplat(18, 2, SPLAT_TINTS[t])]);
    add('cracks', frames(4, (f) => paintCracks(112, f)));
    add('claw', paintClaw());
    add('circle:gold', paintCircle(40, GLYPH_TINTS.gold));
    add('circle:cyan', paintCircle(40, GLYPH_TINTS.cyan));
    add('circle:red', paintCircle(40, GLYPH_TINTS.red));

    // shelf packing (1px gutter so nearest sampling never bleeds)
    const W = 1024;
    let x = 0;
    let y = 0;
    let rowH = 0;
    let count = 0;
    for (const e of list) count += e.imgs.length;
    const fr = new Int16Array(count * 4);
    const seq = Object.create(null);
    let id = 0;
    const placed = [];
    for (const e of list) {
        seq[e.name] = { start: id, count: e.imgs.length, w: e.imgs[0].w, h: e.imgs[0].h };
        for (const img of e.imgs) {
            if (x + img.w + 1 > W) {
                x = 0;
                y += rowH + 1;
                rowH = 0;
            }
            fr[id * 4] = x;
            fr[id * 4 + 1] = y;
            fr[id * 4 + 2] = img.w;
            fr[id * 4 + 3] = img.h;
            placed.push([img, x, y]);
            x += img.w + 1;
            if (img.h > rowH) rowH = img.h;
            id++;
        }
    }
    const H = y + rowH + 1;
    let canvas = makeCanvas(W, H);
    if (canvas) {
        try {
            const g = canvas.getContext('2d');
            if (!g || typeof g.createImageData !== 'function') throw new Error('no 2d');
            const data = g.createImageData(W, H);
            for (const [img, px, py] of placed) {
                for (let r = 0; r < img.h; r++) {
                    data.data.set(img.data.subarray(r * img.w * 4, (r + 1) * img.w * 4), ((py + r) * W + px) * 4);
                }
            }
            g.putImageData(data, 0, 0);
        } catch {
            canvas = null;
        }
    }
    return { frames: fr, seq, canvas, width: W, height: H, count };
}

/** Banded radial light (pixel-art stepped falloff), white with alpha, size px. */
export function paintLight(size = 64, bands = 6) {
    const img = new Img(size, size);
    const c = size / 2;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const d = Math.hypot(x + 0.5 - c, y + 0.5 - c) / c;
            if (d >= 1) continue;
            const v = (1 - d) * (1 - d) * 0.6 + (1 - d) * 0.4;
            const b = Math.ceil(v * bands) / bands;
            img.set(x, y, '#ffffff', b);
        }
    }
    return img;
}

/** Soft dithered blob (fog banks / cloud shadows), w x h px, `lumps` sub-blobs, seeded. */
export function paintBlob(w, h, lumps, seed, color = '#ffffff') {
    const img = new Img(w, h);
    const blobs = [];
    for (let k = 0; k < lumps; k++) {
        blobs.push([
            w * (0.22 + 0.56 * hash3(k, 1, seed)),
            h * (0.35 + 0.3 * hash3(k, 2, seed)),
            Math.min(w, h * 1.6) * (0.22 + 0.16 * hash3(k, 3, seed)),
        ]);
    }
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let v = 0;
            for (const [bx, by, br] of blobs) {
                const d = Math.hypot((x - bx) / br, ((y - by) / br) * 1.5);
                if (d < 1) v = Math.max(v, 1 - d);
            }
            if (v <= 0) continue;
            v = Math.min(1, v * 1.6 + (noise2(x * 0.12, y * 0.12, seed) - 0.5) * 0.4);
            if (bayer(x, y) > v) continue;
            img.set(x, y, color, 1);
        }
    }
    return img;
}
