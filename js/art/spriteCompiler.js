/**
 * Sprite compiler: palette-indexed string sprites -> RGBA pixel buffers -> canvases.
 *
 * Everything except toCanvas()/createCanvas() is pure data and runs in Node (unit tests).
 *
 * Sprite definition (js/art/sprites/*.js):
 *   {
 *     scale?: number,            // world units per sprite pixel: 1 = legacy 16px/tile, 0.5 = 32px/tile art
 *     palette?: { char: colour } // sprite-local colours (override the shared palette)
 *     layers: [{
 *       name?: string,           // offsets in compile options are keyed by name (e.g. 'sway')
 *       when?: string,           // optional layer: drawn only if options.flags[when] is truthy
 *       ox: number, oy: number,  // grid top-left relative to the anchor, in sprite pixels
 *       rows: string[],          // one char per pixel; '.' = transparent
 *     }],
 *   }
 * The anchor is the point that lands on the world position passed when drawing (feet for
 * characters, tile top-left / footprint origin for buildings, legacy (cx, cy) for nature props).
 *
 * Compiled sprite (PixelSprite): { w, h, ax, ay, scale, data: Uint8ClampedArray (RGBA) }.
 */

import { TRANSPARENT_CHAR } from './palettes.js';

// --- colours ------------------------------------------------------------------------------

const colorCache = new Map();

/** Parses '#rgb', '#rrggbb', '#rrggbbaa', 'rgb(...)', 'rgba(...)' or 'transparent' to [r,g,b,a] (0-255). */
export function parseColor(str) {
    if (str == null) return null;
    let c = colorCache.get(str);
    if (c) return c;
    const s = String(str).trim().toLowerCase();
    if (s === 'transparent') {
        c = [0, 0, 0, 0];
    } else if (s[0] === '#') {
        let h = s.slice(1);
        if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
        const n = (i) => parseInt(h.slice(i, i + 2), 16);
        c = [n(0), n(2), n(4), h.length >= 8 ? n(6) : 255];
    } else {
        const m = s.match(/^rgba?\(([^)]+)\)$/);
        if (!m) throw new Error(`spriteCompiler: unsupported colour "${str}"`);
        const p = m[1].split(',').map((x) => parseFloat(x));
        c = [p[0], p[1], p[2], p.length > 3 ? Math.round(Math.max(0, Math.min(1, p[3])) * 255) : 255];
    }
    if (c.some((v) => !Number.isFinite(v))) throw new Error(`spriteCompiler: bad colour "${str}"`);
    colorCache.set(str, c);
    return c;
}

// --- compile ------------------------------------------------------------------------------

/** Source-over blend of one RGBA pixel into data at byte index i. */
function blendInto(data, i, r, g, b, a) {
    if (a === 0) return;
    const da = data[i + 3];
    if (a === 255 || da === 0) {
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
        return;
    }
    const sa = a / 255;
    const dA = da / 255;
    const outA = sa + dA * (1 - sa);
    data[i] = Math.round((r * sa + data[i] * dA * (1 - sa)) / outA);
    data[i + 1] = Math.round((g * sa + data[i + 1] * dA * (1 - sa)) / outA);
    data[i + 2] = Math.round((b * sa + data[i + 2] * dA * (1 - sa)) / outA);
    data[i + 3] = Math.round(outA * 255);
}

/**
 * Compiles a sprite definition to RGBA pixels.
 * @param {object} def - sprite definition (see header)
 * @param {object} [opts]
 * @param {object} [opts.palette] - char -> colour overrides (kingdom / variant / season swaps); null = transparent
 * @param {object} [opts.base] - shared palette (resolvePalette(...)) used after def.palette
 * @param {object} [opts.flags] - enables optional layers: { berries: true }
 * @param {object} [opts.offsets] - per-layer-name pixel offsets: { sway: [1, 0] }
 * @param {boolean} [opts.flip] - mirror horizontally around the anchor
 * @returns {{w:number,h:number,ax:number,ay:number,scale:number,data:Uint8ClampedArray}}
 */
export function compileSprite(def, opts = {}) {
    const { palette = null, base = null, flags = null, offsets = null, flip = false } = opts;
    const layers = [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const L of def.layers) {
        if (L.when && !(flags && flags[L.when])) continue;
        const off = (L.name && offsets && offsets[L.name]) || null;
        const ox = (L.ox || 0) + (off ? off[0] : 0);
        const oy = (L.oy || 0) + (off ? off[1] : 0);
        const w = L.rows.reduce((m, r) => Math.max(m, r.length), 0);
        layers.push({ L, ox, oy });
        x0 = Math.min(x0, ox); y0 = Math.min(y0, oy);
        x1 = Math.max(x1, ox + w); y1 = Math.max(y1, oy + L.rows.length);
    }
    if (!layers.length || x1 <= x0 || y1 <= y0) {
        return { w: 0, h: 0, ax: 0, ay: 0, scale: def.scale ?? 1, data: new Uint8ClampedArray(0) };
    }
    const W = x1 - x0;
    const H = y1 - y0;
    const data = new Uint8ClampedArray(W * H * 4);
    const local = def.palette || null;
    const lookup = (ch) => {
        if (palette && ch in palette) return palette[ch];
        if (local && ch in local) return local[ch];
        if (base && ch in base) return base[ch];
        throw new Error(`spriteCompiler: palette has no colour for "${ch}"`);
    };
    for (const { L, ox, oy } of layers) {
        for (let ry = 0; ry < L.rows.length; ry++) {
            const row = L.rows[ry];
            const py = oy - y0 + ry;
            for (let rx = 0; rx < row.length; rx++) {
                const ch = row[rx];
                if (ch === TRANSPARENT_CHAR || ch === ' ') continue;
                const col = parseColor(lookup(ch));
                if (!col) continue;
                const px = ox - x0 + rx;
                blendInto(data, (py * W + px) * 4, col[0], col[1], col[2], col[3]);
            }
        }
    }
    const out = { w: W, h: H, ax: -x0, ay: -y0, scale: def.scale ?? 1, data };
    return flip ? flipPixels(out) : out;
}

/** Horizontal mirror around the anchor: a pixel covering [x, x+1) maps to [-x-1, -x). */
export function flipPixels(px) {
    const { w, h, data } = px;
    const out = new Uint8ClampedArray(data.length);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const s = (y * w + x) * 4;
            const d = (y * w + (w - 1 - x)) * 4;
            out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
        }
    }
    return { ...px, ax: w - px.ax, data: out };
}

/**
 * Half-scale level of detail: each 2x2 block becomes its premultiplied-alpha average (a box
 * filter — what the old fillRect drawing looked like when antialiased below 1x, without the
 * shimmer of nearest-neighbour minification). Odd edges average the pixels that exist (the
 * missing ones count as transparent). Scale doubles, so the LOD sprite covers the same world area.
 */
export function downsamplePixels(px) {
    const { w, h, data } = px;
    const W = Math.ceil(w / 2);
    const H = Math.ceil(h / 2);
    const out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            let r = 0, g = 0, b = 0, a = 0;
            for (let dy = 0; dy < 2; dy++) {
                for (let dx = 0; dx < 2; dx++) {
                    const sx = x * 2 + dx;
                    const sy = y * 2 + dy;
                    if (sx >= w || sy >= h) continue;
                    const i = (sy * w + sx) * 4;
                    const al = data[i + 3];
                    r += data[i] * al;
                    g += data[i + 1] * al;
                    b += data[i + 2] * al;
                    a += al;
                }
            }
            if (!a) continue;
            const d = (y * W + x) * 4;
            out[d] = Math.round(r / a);
            out[d + 1] = Math.round(g / a);
            out[d + 2] = Math.round(b / a);
            out[d + 3] = Math.round(a / 4);
        }
    }
    return { w: W, h: H, ax: px.ax / 2, ay: px.ay / 2, scale: (px.scale ?? 1) * 2, data: out };
}

/**
 * Stacks several sprite definitions into one (layer compositing for characters: body, outfit,
 * hair, held tool...). Later defs draw on top; their local palettes win on conflicting chars.
 */
export function stackSprites(...defs) {
    const parts = defs.filter(Boolean);
    const palette = {};
    const layers = [];
    for (const d of parts) {
        if (d.palette) Object.assign(palette, d.palette);
        layers.push(...d.layers);
    }
    return { scale: parts[0]?.scale ?? 1, palette, layers };
}

/**
 * Picks the definition for a facing from a direction set { s, n, e, w } (characters, creatures,
 * vessels). A missing 'w' falls back to a flipped 'e' and vice versa; a missing 'n' falls back
 * to 's'. Returns { def, flip }.
 */
export function pickDirection(set, dir = 's') {
    if (set[dir]) return { def: set[dir], flip: false };
    if (dir === 'w' && set.e) return { def: set.e, flip: true };
    if (dir === 'e' && set.w) return { def: set.w, flip: true };
    if (dir === 'n' && set.s) return { def: set.s, flip: false };
    const any = set.s || set.e || set.w || set.n;
    return { def: any, flip: false };
}

// --- canvas (browser only) ----------------------------------------------------------------

/** Creates a 2D-capable canvas (document canvas, else OffscreenCanvas). Throws outside a browser. */
export function createCanvas(w, h) {
    if (typeof document !== 'undefined' && document.createElement) {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    throw new Error('spriteCompiler: no canvas implementation available (browser only)');
}

/** Builds an ImageData for a PixelSprite (browser only). */
export function toImageData(px) {
    return new ImageData(new Uint8ClampedArray(px.data), px.w, px.h);
}

/** Standalone canvas for a PixelSprite (browser only; the atlas is preferred for world sprites). */
export function toCanvas(px) {
    const c = createCanvas(Math.max(1, px.w), Math.max(1, px.h));
    if (px.w && px.h) c.getContext('2d').putImageData(toImageData(px), 0, 0);
    return c;
}
