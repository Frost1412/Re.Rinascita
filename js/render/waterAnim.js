/**
 * Animated water / lava frame tables: pure (no DOM, no imports), precomputed at load so the renderer's
 * per-frame loop only indexes them (no allocation per tile per frame). All geometry is in world units
 * inside a 16x16 tile, on the 0.5-unit grid of the 32px art (one texel = 0.5 world units).
 */

const TILE = 16;
/** Glint stroke height (world units): one texel. */
export const GLINT_H = 0.5;
/** Glint animation frames: frame = floor(t * GLINT_FPS) % GLINT_FRAMES. */
const GLINT_FPS = 3;
const GLINT_FRAMES = 8;
/** Distinct per-tile glint patterns (a tile picks one by hash). */
const GLINT_PATTERNS = 32;
/** Frames a glint lives: it drifts 0.5 units per frame with the wave and swells then thins. */
const GLINT_LIFE = 3;

/** Integer hash -> [0, 1) (same mixing as SeededRandom.hash2D). */
function hash(x, y, s) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041);
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const half = (v) => Math.round(v * 2) / 2;

const NONE = Object.freeze([]);

/** GLINT_TABLE[pattern][frame] -> frozen {dx, dy, w}[] (0-2 glints). */
const GLINT_TABLE = (() => {
    const table = [];
    for (let p = 0; p < GLINT_PATTERNS; p++) {
        const r = hash(p, 0, 7);
        const n = r < 0.7 ? 0 : r < 0.95 ? 1 : 2;
        const glints = [];
        for (let g = 0; g < n; g++) {
            const len = half(1.5 + hash(p, g, 11) * 2); // 1.5..3.5
            const travel = (GLINT_LIFE - 1) * 0.5;
            const x0 = half(0.5 + hash(p, g, 13) * (TILE - 1 - travel - len));
            // two glints of a tile sit in different halves so they never overlap
            const y0 = n === 2 ? half((g ? 8.5 : 1) + hash(p, g, 17) * 6) : half(1 + hash(p, g, 17) * 13.5);
            const birth = Math.floor(hash(p, g, 19) * GLINT_FRAMES);
            glints.push({ len, x0, y0, birth });
        }
        const frames = [];
        for (let f = 0; f < GLINT_FRAMES; f++) {
            const out = [];
            for (const G of glints) {
                const age = (f - G.birth + GLINT_FRAMES) % GLINT_FRAMES;
                if (age >= GLINT_LIFE) continue;
                const w = age === 1 ? G.len : Math.max(0.5, half(G.len * 0.5));
                out.push(Object.freeze({ dx: G.x0 + age * 0.5, dy: G.y0, w }));
            }
            frames.push(out.length ? Object.freeze(out) : NONE);
        }
        table.push(frames);
    }
    return table;
})();

/**
 * Crest glints of a water tile at time t: 0-2 half-unit-high rects, tile-local world units.
 * Deterministic per (tile, frame), frame = floor(t*3) % 8; a glint drifts east with the wave over
 * its 3-frame life. Returns a shared frozen array: do not mutate.
 * @param {number} x - tile x
 * @param {number} y - tile y
 * @param {number} t - seconds
 * @returns {ReadonlyArray<{dx:number, dy:number, w:number}>}
 */
export function waterGlints(x, y, t) {
    const frame = Math.floor(t * GLINT_FPS) % GLINT_FRAMES;
    const p = Math.floor(hash(x, y, 3) * GLINT_PATTERNS);
    return GLINT_TABLE[p][(frame + GLINT_FRAMES) % GLINT_FRAMES];
}

// --- coarse glints (zoomed out) -----------------------------------------------------------------
// Below the renderer's water-detail zoom a half-unit glint is a sub-pixel smear, so zoomed-out water
// gets a cheap coarse cue instead: a sparse share of tiles lights one short crest stroke for a couple
// of frames, drifting east, sized by coarseStroke to at least one device pixel.

/** Coarse glint cycle (frames at GLINT_FPS): a tile lights for COARSE_LIFE frames of it (~8%). */
export const COARSE_GLINT_PERIOD = 24;
const COARSE_LIFE = 2;
/** Coarse stroke caps (world units): with the table's dx <= 8.5, dy <= 12.5 every stroke stays in its tile. */
const COARSE_MAX_W = 7;
const COARSE_MAX_H = 3;

/** COARSE_TABLE[pattern][age] -> frozen {dx, dy, w} (world units, tile-local). */
const COARSE_TABLE = (() => {
    const table = [];
    for (let p = 0; p < GLINT_PATTERNS; p++) {
        const x0 = half(0.5 + hash(p, 1, 31) * 7);
        const dy = half(1.5 + hash(p, 2, 31) * 11);
        const w = half(2 + hash(p, 3, 31) * 2);
        const ages = [];
        for (let a = 0; a < COARSE_LIFE; a++) ages.push(Object.freeze({ dx: x0 + a, dy, w }));
        table.push(ages);
    }
    return table;
})();

/**
 * Coarse crest glint of a water tile at time t (zoomed-out view), or null when the tile is dark this
 * frame. Deterministic per (tile, frame), repeating every COARSE_GLINT_PERIOD frames; returns a shared
 * frozen object: do not mutate. Draw it as a coarseStroke-sized rect, width max(g.w, stroke.w).
 * @param {number} x - tile x
 * @param {number} y - tile y
 * @param {number} t - seconds
 * @returns {{dx:number, dy:number, w:number}|null}
 */
export function coarseGlint(x, y, t) {
    const h = hash(x, y, 23) * COARSE_GLINT_PERIOD;
    const phase = Math.floor(h);
    const age = ((Math.floor(t * GLINT_FPS) - phase) % COARSE_GLINT_PERIOD + COARSE_GLINT_PERIOD) % COARSE_GLINT_PERIOD;
    if (age >= COARSE_LIFE) return null;
    return COARSE_TABLE[Math.floor((h - phase) * GLINT_PATTERNS)][age];
}

/**
 * Coarse glint stroke size (world units) at effective zoom zd (zoom x dpr): about 4.5 x 1.5 device px
 * (main's zoomed-out shimmer was ~4 x 2),
 * capped so a stroke never leaves its tile.
 * @param {number} zd
 * @returns {{w:number, h:number}}
 */
export function coarseStroke(zd) {
    const z = Math.max(zd, 1e-3);
    return { w: Math.min(COARSE_MAX_W, 4.5 / z), h: Math.min(COARSE_MAX_H, Math.max(GLINT_H, 1.5 / z)) };
}

/** Surf frames: offsets 0, 0.5 ... 2.5 world units out from the shoreline. */
export const SURF_FRAMES = 6;

/**
 * How far the breathing surf line sits out from the shoreline: 0..2.5 world units in 0.5 steps,
 * a slow swell travelling along the coast.
 * @param {number} x - tile x
 * @param {number} y - tile y
 * @param {number} t - seconds
 */
export function surfOffset(x, y, t) {
    return Math.round((Math.sin(t * 2.6 + x * 0.45 + y * 0.35) + 1) * 2.5) * 0.5;
}

/**
 * Texel indices of the 1-texel (0.5-unit) surf line at a given offset: the water pixels exactly
 * offset*2 + 1 texels from the land (see terrainPainter.shoreDistance). Never a land pixel, always
 * inside the 32x32 tile.
 * @param {Uint8Array} dist - shoreDistance(...) of the tile
 * @param {number} offset - surfOffset value (0..2.5)
 * @returns {Uint16Array}
 */
export function surfRing(dist, offset) {
    const want = Math.round(offset * 2) + 1;
    let n = 0;
    for (let i = 0; i < dist.length; i++) if (dist[i] === want) n++;
    const out = new Uint16Array(n);
    n = 0;
    for (let i = 0; i < dist.length; i++) if (dist[i] === want) out[n++] = i;
    return out;
}

/** Surf line alpha by frame (offset): brightest where it breaks on the shore, fading as it runs out. */
export const SURF_ALPHA = Object.freeze([0.75, 0.66, 0.56, 0.46, 0.36, 0.26]);

/**
 * Crust-crack pixels of composed lava: the molten core (#ffe066) and hot (#ffa31a) seams between
 * plates (terrainPainter paintLava), the pixels the renderer's crack pulse lights up. With `dist`
 * (terrainPainter.shoreDistance of the tile's lava coverage) only lava-covered pixels count, so the
 * pulse never lands on another overlay.
 * @param {Uint8ClampedArray} rgba - 32*32 RGBA (a lava texture, or a composed tile)
 * @param {Uint8Array|null} [dist] - 0 = covered by lava
 * @returns {{core: Uint16Array, hot: Uint16Array}}
 */
export function lavaCrackPixels(rgba, dist = null) {
    const core = [], hot = [];
    for (let i = 0; i < rgba.length >> 2; i++) {
        if (rgba[i * 4] !== 0xff || (dist && dist[i] !== 0)) continue;
        const g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
        if (g === 0xe0 && b === 0x66) core.push(i);
        else if (g === 0xa3 && b === 0x1a) hot.push(i);
    }
    return { core: Uint16Array.from(core), hot: Uint16Array.from(hot) };
}

/** Lava glow strength by distance (texels) from the lava coverage: full on lava, fading over 3 texels. */
export const LAVA_GLOW_FADE = Object.freeze([1, 0.5, 0.25, 0.1]);

/**
 * Per-pixel glow alpha (0..255) of a tile's lava coverage: LAVA_GLOW_FADE[dist], 0 beyond it. A tile's
 * glow stays inside its own box, so neighbouring lava tiles never add up.
 * @param {Uint8Array} dist - shoreDistance of the lava coverage (0 = lava)
 * @returns {Uint8Array}
 */
export function lavaGlowAlpha(dist) {
    const a = new Uint8Array(dist.length);
    for (let i = 0; i < dist.length; i++) if (dist[i] < LAVA_GLOW_FADE.length) a[i] = Math.round(LAVA_GLOW_FADE[dist[i]] * 255);
    return a;
}
