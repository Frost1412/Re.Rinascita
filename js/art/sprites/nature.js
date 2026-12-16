/**
 * Nature props (trees, bushes, reeds, palms, cacti, rocks, lily pads...).
 *
 * 32px-per-tile art (scale 0.5), drawn with PixelGrid recipes (js/art/pixelKit.js) in the same house
 * style as the creatures: foliage as clustered round blobs lit from the top-left with a darker
 * underside, bark lines on trunks, brown ink outline, soft drop shadow toward the bottom-right.
 *
 * Anchor = the prop's (cx, cy) world point (tile centre-x + hash jitter, tile top + 10): in sprite px
 * the trunk base sits at y = 0..+2 and the tile spans x in [-16, 16).
 *
 * NATURE_SPRITES[name] is a recipe (variant) => sprite def. Trees, reeds, willows and palms split
 * into a ground layer (trunk / stems + shadow) and a canopy layer named 'sway', shifted by the wind
 * (-1/0/+1 sprite px) as separate cached frames. Seasonal variants (NATURE_VARIANTS) take their
 * colours from palettes.js (SEASON_FOLIAGE, CHERRY_BLOSSOM, MAPLE_LEAVES) as ramp mids.
 */

import { SEASON_FOLIAGE, CHERRY_BLOSSOM, MAPLE_LEAVES, mixHex } from '../palettes.js';
import { compileSprite } from '../spriteCompiler.js';
import { PixelGrid } from '../pixelKit.js';
import { ramp } from './creatures.js';

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const INK = '#2b1d14';
const GRID = 96;

/** Variant tables: index -> recipe options. Index 0 is the default. */
export const NATURE_VARIANTS = {
    log: SEASONS.map((s) => ({ season: s, moss: SEASON_FOLIAGE.log[s].G })),
    bush: SEASONS.map((s) => ({ season: s, leaf: SEASON_FOLIAGE.bush[s].M, hi: SEASON_FOLIAGE.bush[s].L, berries: s !== 'winter' })),
    cherry: CHERRY_BLOSSOM.map((p) => ({ blossom: p.P })),
    maple: MAPLE_LEAVES.map((p) => ({ leaf: p.M, hi: p.m })),
    shrub: [{ flowers: false }, { flowers: true }],
    lily: [{ lotus: false }, { lotus: true }],
};

/** Season name -> variant index for the seasonal sprites. */
export function seasonIndex(season) {
    const i = SEASONS.indexOf(season);
    return i < 0 ? 1 : i;
}

// --- drawing helpers ------------------------------------------------------------------------

/** Deterministic 0..1 hash of an integer pixel (speckles, frond lengths). */
function hash(x, y, seed) {
    let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 982451653)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Shadow-side ramp of one mid colour (the darker underside of a canopy). */
const deepRamp = (base) => ramp(mixHex(base, INK, 0.3), 0.18, 0.4);

/**
 * Builds a prop def: `ground(g)` draws the trunk / base (outlined, then the drop shadow),
 * `canopy(g)` (optional) is drawn on a cleared grid with the same palette as the 'sway' layer.
 */
function build(mats, ground, canopy = null, shadow = null) {
    const g = new PixelGrid(GRID);
    for (const [name, colours] of Object.entries(mats)) g.mat(name, colours);
    const layers = [];
    ground(g);
    g.outline();
    if (shadow) g.shadow(...shadow);
    const base = g.toDef(0.5).layers[0];
    if (base) layers.push(base);
    if (canopy) {
        g.cells.fill(0);
        canopy(g);
        g.outline();
        const top = g.toDef(0.5).layers[0];
        if (top) layers.push({ name: 'sway', ...top });
    }
    return { scale: 0.5, palette: { ...g.palette }, layers };
}

/** Clustered foliage: a dark underside mass, then lit clumps, then sparse highlight speckles. */
function foliage(g, under, clumps, { leaf = 'leaf', deep = 'deep', seed = 1, speckle = 0.16 } = {}) {
    for (const [x, y, rx, ry] of under) g.ellipse(x, y, rx, ry, deep);
    for (const [x, y, rx, ry] of clumps) g.ellipse(x, y, rx, ry, leaf);
    // leaf-cluster texture: light flecks on the upper-left of each clump, dark flecks low-right
    for (const [x, y, rx, ry] of clumps) {
        for (let py = Math.floor(y - ry); py <= y + ry; py++) {
            for (let px = Math.floor(x - rx); px <= x + rx; px++) {
                const nx = (px + 0.5 - x) / rx, ny = (py + 0.5 - y) / ry;
                const d = nx * nx + ny * ny;
                if (d > 0.7 || !g.get(px, py)) continue;
                const r = hash(px, py, seed);
                if (nx + ny < -0.35 && r < speckle * 2) g.dot(px, py, leaf, 0);
                else if (nx + ny > 0.45 && r < speckle) g.dot(px, py, leaf, 2);
            }
        }
    }
}

/** Tapered trunk with a slight root flare and bark lines. */
function trunk(g, top, wTop, wBase, mat = 'bark') {
    g.poly([[-wBase - 1.5, 1], [-wBase, -1], [-wTop, top], [wTop, top], [wBase, -1], [wBase + 1.5, 1]], mat);
    g.line(-1, -2, -1, top + 3, mat, 2);
    g.line(1, -4, 1, top + 5, mat, 0);
    g.dot(wBase - 1, -1, mat, 2);
}

// --- recipes ----------------------------------------------------------------------------------

const variantOf = (name, i) => NATURE_VARIANTS[name][i] || NATURE_VARIANTS[name][0];

/**
 * Broad round crown (oak, cherry, maple, willow dome): a dark mass, shaded bumps along the lower rim
 * (the darker underside), lit bumps along the upper rim (a scalloped silhouette), then lit inner clumps.
 */
function crown(g, cx, cy, rx, ry, seed, { leaf = 'leaf', deep = 'deep', bump = 5 } = {}) {
    g.ellipse(cx, cy + 1, rx - 1.5, ry - 1.5, deep);
    const rim = (deg, mat, r) => {
        const a = (deg * Math.PI) / 180;
        g.ellipse(cx + (rx - r) * Math.cos(a), cy + (ry - r * 0.85) * Math.sin(a), r, r * 0.85, mat);
    };
    for (const deg of [20, 58, 96, 134, 166]) rim(deg, deep, bump);
    for (const deg of [192, 236, 280, 322, 0]) rim(deg, leaf, bump * 1.15);
    const clumps = [[cx - 4, cy - 3, rx * 0.42, ry * 0.4], [cx + 4, cy - 1, rx * 0.36, ry * 0.36], [cx - 1, cy + 3, rx * 0.4, ry * 0.3], [cx - 2, cy - ry * 0.62, rx * 0.3, ry * 0.26]];
    foliage(g, [], clumps, { leaf, deep, seed });
}

export const NATURE_SPRITES = {
    log: (i) => {
        const o = variantOf('log', i);
        return build(
            { wood: ramp('#7a5638', 0.3, 0.42), grain: ['#e7c79b', '#c9a074', '#8a6440'], moss: ramp(o.moss, 0.3, 0.3) },
            (g) => {
                g.capsule(-9, -3, 9, -3, 3, 3, 'wood');
                g.line(-7, -3, 2, -3, 'wood', 2);
                g.line(-3, -1, 6, -1, 'wood', 2);
                g.ellipse(9.5, -3, 2, 3, 'grain');
                g.dot(9, -3, 'grain', 2);
                g.ellipse(-4, -5.6, 4, 1.4, 'moss');
                g.ellipse(3, -5.8, 2.5, 1.1, 'moss');
                g.dot(-7, -4, 'moss', 1);
            },
        );
    },

    bush: (i) => {
        const o = variantOf('bush', i);
        const winter = o.season === 'winter';
        return build(
            { leaf: ramp(o.leaf, 0.3, 0.42), deep: deepRamp(o.leaf), hi: o.hi, snow: ['#ffffff', '#eef5fa', '#c3d6e4'], berry: ['#ff8a95', '#e63946', '#9b1d2a'], twig: '#5c3d28' },
            (g) => {
                foliage(g, [[0, -4, 9.5, 4.5]], [[-5, -6, 5, 4.5], [5, -6, 5, 4.5], [0, -10, 6, 4.5], [0, -4, 7, 3.5]], { seed: 7 });
                if (winter) {
                    g.ellipse(-1, -13, 5, 1.8, 'snow');
                    g.ellipse(-6, -9.5, 3, 1.4, 'snow');
                    g.ellipse(5, -9.5, 3, 1.4, 'snow');
                    for (const [x0, x1, y1] of [[-3, -4, -17], [3, 5, -16]]) g.line(x0, -14, x1, y1, 'twig', 1);
                } else {
                    for (const [x, y] of [[-3, -12], [-7, -8], [2, -9], [-1, -6]]) g.dot(x, y, 'hi');
                }
                if (o.berries) {
                    for (const [x, y] of [[-5, -5], [3, -6], [6, -3], [-1, -9], [-7, -3]]) {
                        g.dot(x, y, 'berry', 1);
                        g.dot(x + 1, y, 'berry', 2);
                        g.dot(x, y - 1, 'berry', 0);
                    }
                }
            },
            null,
            [3, 0.5, 9, 2.2],
        );
    },

    cherry: (i) => {
        const P = variantOf('cherry', i).blossom;
        return build(
            { bark: ramp('#6b3f33', 0.28, 0.45), leaf: ramp(P, 0.45, 0.32), deep: ramp(mixHex(P, '#8a2846', 0.42), 0.2, 0.35), petal: '#fff0f5' },
            (g) => {
                trunk(g, -14, 1.6, 2.4);
                g.capsule(-1, -12, -6, -17, 1.4, 1, 'bark');
                g.capsule(1, -13, 6, -18, 1.4, 1, 'bark');
                for (const [x, y] of [[-8, 1], [9, 0]]) g.dot(x, y, 'leaf', 1);
            },
            (g) => {
                crown(g, 0, -26, 15, 13, 3);
                for (const [x, y] of [[-9, -27], [-4, -33], [5, -30], [-6, -21], [10, -24], [0, -37]]) g.dot(x, y, 'petal');
            },
            [3, 1, 12, 2.6],
        );
    },

    maple: (i) => {
        const o = variantOf('maple', i);
        return build(
            { bark: ramp('#5a3a24', 0.28, 0.45), leaf: [o.hi, o.leaf, mixHex(o.leaf, INK, 0.38)], deep: deepRamp(o.leaf), fall: o.leaf },
            (g) => {
                trunk(g, -13, 1.6, 2.6);
                g.capsule(0, -11, -5, -16, 1.3, 0.9, 'bark');
                g.capsule(1, -12, 6, -16, 1.3, 0.9, 'bark');
                for (const [x, y] of [[-8, 1], [6, 0], [10, 2], [-11, -1]]) g.dot(x, y, 'fall');
            },
            (g) => {
                crown(g, 0, -26, 14, 14, 5);
            },
            [3, 1, 12, 2.6],
        );
    },

    snowPine: () => conifer({ needle: '#2f6157', deep: '#1f4440', snow: true }),

    cypress: () => build(
        { bark: ramp('#5a3d28', 0.28, 0.45), leaf: ramp('#2f7a52', 0.3, 0.45), deep: deepRamp('#2a6a48') },
        (g) => {
            g.poly([[-2.5, 1], [-1.5, -6], [1.5, -6], [2.5, 1]], 'bark');
            g.line(0, 0, 0, -5, 'bark', 2);
        },
        (g) => {
            foliage(g,
                [[0, -10, 7.5, 6], [0, -20, 7.5, 9], [0, -31, 6, 9]],
                [[-2, -11, 5.5, 5], [2, -14, 5.5, 5], [-2, -20, 5.5, 5.5], [2, -24, 5, 5.5], [-1.5, -30, 4.5, 5.5], [1.5, -35, 4, 4.5], [0, -40, 2.6, 3.5]],
                { seed: 11, speckle: 0.2 });
        },
        [2.5, 1, 8, 2.2],
    ),

    pine: () => conifer({ needle: '#2e7d4f', deep: '#1d5139', snow: false }),

    oak: () => {
        return build(
            { bark: ramp('#6f4e37', 0.28, 0.45), leaf: ramp('#3f8f4e', 0.4, 0.42), deep: deepRamp('#2f7543') },
            (g) => {
                trunk(g, -13, 2, 3);
                g.capsule(-1, -11, -7, -16, 1.6, 1, 'bark');
                g.capsule(1, -12, 7, -16, 1.6, 1, 'bark');
            },
            (g) => crown(g, 0, -25, 15, 13.5, 2),
            [3, 1, 13, 2.8],
        );
    },

    reeds: () => {
        const stems = [[-5, -12, false], [-2, -16, true], [2, -14, true], [5, -11, false]];
        return build(
            { stem: ramp('#6fae4a', 0.3, 0.38), blade: ramp('#8cc45a', 0.3, 0.38), head: ramp('#8a5a2b', 0.3, 0.42) },
            (g) => {
                for (const [x] of stems) g.line(x, 0, x, -6, 'stem', x < 0 ? 0 : 1);
                g.line(-6, 0, -7, -3, 'blade', 1);
                g.line(6, 0, 7, -4, 'blade', 2);
            },
            (g) => {
                for (const [x, top, head] of stems) {
                    g.line(x, -7, x, top + 3, 'stem', x < 0 ? 0 : 1);
                    if (head) g.capsule(x, top + 3, x, top + 0.5, 1.3, 1.3, 'head');
                    else g.line(x, top + 3, x + (x < 0 ? -1 : 1), top, 'blade', 0);
                }
                g.line(0, -6, -1, -10, 'blade', 0);
            },
            [2, 0.5, 6, 1.6],
        );
    },

    willow: () => build(
        { bark: ramp('#6a4a32', 0.28, 0.45), leaf: ramp('#6fae4e', 0.34, 0.4), deep: deepRamp('#4f8a3c'), frond: ramp('#5f9e46', 0.36, 0.42) },
        (g) => {
            g.poly([[-4, 1], [-2.5, -2], [-2, -14], [2.5, -15], [2.5, -2], [4.5, 1]], 'bark');
            g.line(-1, -2, 0, -12, 'bark', 2);
            g.line(1, -4, 1, -11, 'bark', 0);
        },
        (g) => {
            // weeping strands: one per column, ragged hem, parted in the middle over the trunk
            for (let x = -14; x <= 14; x++) {
                const edge = Math.abs(x);
                if (edge < 4 && hash(x, 2, 17) < 0.6) continue;
                const len = edge < 4 ? 2 + Math.round(hash(x, 1, 17) * 3) : 7 + Math.round(hash(x, 0, 17) * 8) + (edge > 9 ? 2 : 0);
                const step = (x + 21) % 4 === 0 ? 0 : (x + 21) % 4 === 2 ? 2 : 1;
                g.line(x, -19, x, -19 + len, x % 2 ? 'frond' : 'deep', step);
            }
            crown(g, 0, -22, 14, 8, 13, { bump: 3.8 });
        },
        [3, 1, 12, 2.4],
    ),

    shrub: (i) => {
        const o = variantOf('shrub', i);
        return build(
            { leaf: ramp('#3f9e5e', 0.34, 0.42), deep: deepRamp('#2f7d48'), flower: ['#fff3b0', '#ffd166', '#e0a030'], eye: '#f28482' },
            (g) => {
                foliage(g, [[0, -3, 9.5, 3.5]], [[-6, -4, 4.5, 3.5], [6, -4, 4.5, 3.5], [0, -7, 5.5, 4], [-2, -3, 6, 3]], { seed: 19 });
                if (o.flowers) {
                    for (const [x, y] of [[-6, -6], [-1, -10], [4, -7], [7, -3], [-3, -3]]) {
                        g.dot(x, y, 'flower', 1);
                        g.dot(x - 1, y, 'flower', 0);
                        g.dot(x, y - 1, 'flower', 0);
                        g.dot(x + 1, y, 'flower', 2);
                        g.dot(x, y + 1, 'flower', 2);
                        g.dot(x, y, 'eye');
                    }
                }
            },
            null,
            [3, 0.5, 9, 2],
        );
    },

    ruinPillar: () => build(
        { stone: ramp('#b4b9be', 0.35, 0.42), dark: ramp('#7d848b', 0.25, 0.42), moss: ramp('#5aa06a', 0.32, 0.42) },
        (g) => {
            g.rect(-6, -3, 12, 4, 'stone');
            g.rect(-4, -19, 8, 16, 'stone');
            g.line(-2, -4, -2, -18, 'stone', 2);
            g.line(1, -4, 1, -18, 'stone', 2);
            // broken capital: left part intact, right part snapped off
            g.poly([[-6, -19], [-6, -22], [2, -22], [3, -21], [4, -23], [5, -19]], 'stone');
            g.poly([[-4, -22], [-3, -24], [0, -23], [1, -22]], 'stone');
            g.line(2, -13, 3, -9, 'dark', 2);
            g.line(3, -9, 2, -6, 'dark', 2);
            g.ellipse(-4, -9, 1.8, 3.5, 'moss');
            g.ellipse(-4, -1, 3, 1.4, 'moss');
            g.ellipse(-5, -20, 1.6, 1, 'moss');
            g.rect(6, -2, 3, 3, 'dark');
        },
        null,
        [4, 1, 9, 2.2],
    ),

    lily: (i) => {
        const o = variantOf('lily', i);
        return build(
            { pad: ramp('#4aa06a', 0.32, 0.45), petal: ['#ffe0e8', '#ff99ac', '#d9607a'], heart: '#fff3b0' },
            (g) => {
                g.ellipse(0, -2, 5.5, 2.6, 'pad');
                g.clear(1, -3); g.clear(2, -3); g.clear(2, -4); g.clear(3, -4); g.clear(4, -4);
                g.line(-3, -2, 0, -2, 'pad', 2);
                if (o.lotus) {
                    g.poly([[-3, -3], [-2, -6], [-1, -4], [0, -7], [1, -4], [2, -6], [3, -3]], 'petal');
                    g.dot(0, -4, 'heart');
                }
            },
        );
    },

    palm: () => {
        const crown0 = [3, -24];
        // [tip x, tip y, arch height]: two long drooping side fronds, two raised, a short top, a back frond
        const fronds = [[-15, -15, 5], [17, -14, 5], [-11, -29, 2], [14, -29, 2], [3, -33, 1], [-6, -18, 2]];
        return build(
            { bark: ramp('#a0703f', 0.3, 0.45), frond: ramp('#3f9a4f', 0.36, 0.42), deep: deepRamp('#2f7d40'), nut: ramp('#7a4a22', 0.3, 0.45) },
            (g) => {
                for (let k = 0; k < 7; k++) {
                    const t0 = k / 7, t1 = (k + 1) / 7;
                    const x0 = Math.sin(t0 * 2.2) * 4, x1 = Math.sin(t1 * 2.2) * 4;
                    g.capsule(x0, -t0 * 24, x1, -t1 * 24, 2.5 - t0 * 0.8, 2.5 - t1 * 0.8, 'bark');
                }
                for (let y = -3; y > -22; y -= 3) {
                    const x = Math.sin((-y / 24) * 2.2) * 4;
                    g.line(Math.round(x - 1), y, Math.round(x + 1), y + 1, 'bark', 2);
                }
            },
            (g) => {
                for (const [tx, ty, arch] of fronds) {
                    // quadratic arc crown -> raised control point -> drooping tip; serrated lower edge
                    const [cx, cy] = crown0;
                    const mx = (cx + tx) / 2, my = Math.min(cy, ty) - 3 - arch;
                    const mat = ty > cy ? 'deep' : 'frond';
                    let px = cx, py = cy;
                    for (let s = 1; s <= 10; s++) {
                        const t = s / 10;
                        const qx = (1 - t) * (1 - t) * cx + 2 * (1 - t) * t * mx + t * t * tx;
                        const qy = (1 - t) * (1 - t) * cy + 2 * (1 - t) * t * my + t * t * ty;
                        const r0 = 2.6 * (1 - (s - 1) / 11), r1 = 2.6 * (1 - s / 11);
                        g.capsule(px, py, qx, qy, r0, r1, mat);
                        if (s > 2 && s < 10 && s % 2 === 0) g.line(qx, qy, qx + (tx < cx ? 1 : -1), qy + r1 + 1.5, mat, 2);
                        px = qx; py = qy;
                    }
                }
                g.ellipse(1, -22, 1.7, 1.7, 'nut');
                g.ellipse(4.5, -21.5, 1.7, 1.7, 'nut');
            },
            [4, 1, 11, 2.4],
        );
    },

    cactus: () => build(
        { body: ramp('#4f9a58', 0.32, 0.45), flower: ['#ffd6e0', '#ff99ac', '#d9607a'] },
        (g) => {
            g.capsule(0, 0, 0, -18, 3.2, 3, 'body');
            g.capsule(-2, -8, -5.5, -8, 1.8, 1.8, 'body');
            g.capsule(-5.5, -8, -5.5, -14, 1.8, 1.6, 'body');
            g.capsule(2, -11, 5.5, -11, 1.7, 1.7, 'body');
            g.capsule(5.5, -11, 5.5, -16, 1.7, 1.5, 'body');
            g.line(-1, -1, -1, -18, 'body', 0);
            g.line(1, -1, 1, -17, 'body', 2);
            for (const [x, y] of [[-2, -5], [2, -9], [-2, -14], [2, -3], [-6, -12], [6, -14]]) g.dot(x, y, 'body', 0);
            g.dot(0, -21, 'flower', 1);
            g.dot(-1, -21, 'flower', 0);
            g.dot(1, -21, 'flower', 2);
        },
        null,
        [3, 1, 7, 1.8],
    ),

    iceSpire: () => build(
        { ice: ['#ffffff', '#a8e6f3', '#5aa9e6'], iceD: ['#90e0ef', '#5aa9e6', '#2f6fb8'] },
        (g) => {
            g.poly([[-7, 1], [-7, -7], [-5, -12], [-3, -6], [-3, 1]], 'iceD');
            g.poly([[3, 1], [4, -9], [7, -13], [8, -5], [7, 1]], 'iceD');
            g.poly([[-4, 1], [-4, -13], [0, -23], [4, -13], [4, 1]], 'ice');
            g.poly([[0, -23], [4, -13], [4, 1], [1, 1], [1, -12]], 'iceD', false);
            g.line(-2, -2, -2, -13, 'ice', 0);
            g.line(-1, -14, 0, -20, 'ice', 0);
        },
        null,
        [3, 1, 8, 2],
    ),

    peak: () => build(
        { rock: ramp('#9aa3ad', 0.32, 0.4), rockD: ramp('#5d666f', 0.25, 0.42), snow: ['#ffffff', '#eef4fa', '#bccbd8'] },
        (g) => {
            const outline = [[-15, 1], [-12, -9], [-7, -16], [-3, -27], [1, -28], [5, -20], [10, -13], [15, 1]];
            g.poly(outline, 'rock');
            g.poly([[1, -28], [5, -20], [10, -13], [15, 1], [3, 1], [1, -12], [-1, -20]], 'rockD', false);
            g.poly([[-7, -16], [-3, -27], [1, -28], [5, -20], [2, -19], [0, -22], [-2, -18], [-4, -20]], 'snow');
            g.line(-9, -6, -6, -2, 'rock', 2);
            g.line(-5, -11, -3, -7, 'rock', 2);
            g.line(7, -8, 9, -3, 'rockD', 2);
            g.line(-12, -1, -9, -3, 'rock', 0);
        },
        null,
        [4, 1, 14, 2.6],
    ),

    ashStump: () => build(
        { char: ['#6e6466', '#463d3e', '#262021'], ember: ['#ffd166', '#ff7b29', '#c0392b'] },
        (g) => {
            g.poly([[-4.5, 1], [-3.5, -5], [-2, -8], [-0.5, -6], [1, -8.5], [2.5, -5.5], [3.5, -6.5], [4.5, 1]], 'char');
            g.line(-1, -1, -1, -5, 'char', 2);
            g.line(2, 0, 2, -4, 'char', 0);
            g.dot(1, -6, 'ember', 1);
        },
        null,
        [2, 1, 6, 1.6],
    ),
};

/** Pine / snow pine: stacked tiers with a lit left flank and shaded right flank. */
function conifer({ needle, deep, snow }) {
    const tiers = [[-5, 13.5, 13], [-14, 11, 12], [-23, 8.5, 11], [-31, 6, 12]];
    return build(
        { bark: ramp('#5c3d28', 0.28, 0.45), leaf: ramp(needle, 0.32, 0.42), deep: ramp(deep, 0.2, 0.4), snow: ['#ffffff', '#eef5fa', '#b8cfe0'] },
        (g) => {
            g.poly([[-2.5, 1], [-2, -7], [2, -7], [2.5, 1]], 'bark');
            g.line(0, 0, 0, -6, 'bark', 2);
        },
        (g) => {
            for (const [by, w, h] of tiers) {
                const top = by - h;
                // sawtooth lower edge droops between the needle tips
                const pts = [[0, top]];
                for (let s = 4; s >= -4; s--) pts.push([(s / 4) * w, by - (s % 2 ? 1.5 : 0)]);
                g.poly(pts, 'leaf');
                g.poly([[0, top], [w, by], [w * 0.2, by], [w * 0.1, top + h * 0.45]], 'deep', false);
                g.line(-w + 2, by - 1, -1, top + 3, 'leaf', 0);
                if (snow) {
                    const sh = h * 0.42;
                    g.poly([[0, top - 0.5], [w * 0.5, top + sh], [w * 0.2, top + sh - 1.5], [0, top + sh + 1], [-w * 0.25, top + sh - 1], [-w * 0.55, top + sh]], 'snow');
                    g.poly([[-w + 1, by - 1], [-w * 0.6, by - 3], [-w * 0.35, by - 1]], 'snow');
                }
            }
        },
        [3, 1, 12, 2.6],
    );
}

export const NATURE_NAMES = Object.freeze(Object.keys(NATURE_SPRITES));
export const NATURE_ID = Object.freeze(Object.fromEntries(NATURE_NAMES.map((n, i) => [n, i])));

const defCache = new Map();

/** Sprite def of one prop variant (memoised: the recipes are pure). */
export function natureDef(name, variant = 0) {
    const recipe = NATURE_SPRITES[name];
    if (!recipe) return null;
    const key = `${name}|${variant}`;
    let def = defCache.get(key);
    if (!def) defCache.set(key, (def = recipe(variant)));
    return def;
}

/** Compiles one nature sprite variant (pure; used by the atlas build callbacks and tests). */
export function compileNature(name, variant = 0, sway = 0) {
    const def = natureDef(name, variant);
    if (!def) return null;
    return compileSprite(def, { offsets: { sway: [sway, 0] } });
}

/**
 * Fast per-frame lookup of atlas entries without building string keys: a flat array cache
 * indexed by (sprite, variant, sway, lod), dropped whenever the atlas evicts (generation change).
 */
export class NatureSpriteCache {
    constructor(atlas) {
        this.atlas = atlas;
        this.gen = -1;
        this.slots = [];
    }

    get(id, variant, sway, lod) {
        if (this.gen !== this.atlas.generation) {
            this.slots = [];
            this.gen = this.atlas.generation;
        }
        // slot packing assumes variant < 4 (largest NATURE_VARIANTS table) and sway in -1..1
        const slot = ((id * 4 + variant) * 3 + (sway + 1)) * 2 + (lod ? 1 : 0);
        let e = this.slots[slot];
        if (e === undefined) {
            const name = NATURE_NAMES[id];
            const key = `nature|${name}|${variant}|${sway}`;
            const build = () => compileNature(name, variant, sway);
            e = lod ? this.atlas.getLod(key, build) : this.atlas.get(key, build);
            // getLod/get may have evicted; re-check before caching into this generation
            if (this.gen !== this.atlas.generation) {
                this.slots = [];
                this.gen = this.atlas.generation;
            }
            this.slots[slot] = e;
        }
        return e;
    }
}
