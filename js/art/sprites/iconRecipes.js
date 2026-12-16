/**
 * Hand-authored 32px icon recipes (pure; no DOM): every toolbar tool, tab, HUD control and
 * event-feed group that is not drawn from an in-game sprite.
 *
 * Each recipe paints on a 32x32 PixelGrid with plain canvas coordinates ((0,0) top-left) and is
 * wrapped so it always finishes with g.outline() (warm ink #2b1d14). js/art/sprites/icons.js
 * registers ICON_RECIPES, then trims, centres and bottom-aligns each result. Art direction matches
 * the 32px world sprites: light from the top-left, 3-step ramps, chunky readable silhouettes.
 * Terrain brushes are small 3D chunks of each biome in the PALETTE colours (js/config.js).
 */
import { PixelGrid } from '../pixelKit.js';
import { mixHex } from '../palettes.js';
import { ramp } from './creatures.js';
import { PALETTE as P } from '../../config.js';

const INK = '#2b1d14';

// --- helpers --------------------------------------------------------------------------------

/** Registers materials: { name: base | [light, mid, dark] | { c, glow } }. A base gets a ramp. */
function mk(g, spec) {
    for (const [name, v] of Object.entries(spec)) {
        if (typeof v === 'string') g.mat(name, ramp(v));
        else if (Array.isArray(v)) g.mat(name, v);
        else g.mat(name, typeof v.c === 'string' ? ramp(v.c) : v.c, { glow: !!v.glow });
    }
}

const dark = (c, t = 0.3) => mixHex(c, INK, t);

/** Deterministic 0..1 hash for scattered texture. */
function hash(x, y, s = 0) {
    let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Ring (annulus) r0..r1, round-shaded; keep(dx, dy) limits it to an arc. */
function ring(g, cx, cy, r0, r1, name, keep = () => true) {
    const mid = (r0 + r1) / 2;
    for (let y = Math.floor(cy - r1); y <= Math.ceil(cy + r1); y++) {
        for (let x = Math.floor(cx - r1); x <= Math.ceil(cx + r1); x++) {
            const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy) || 1e-9;
            if (d < r0 || d > r1 || !keep(dx, dy)) continue;
            const s = d > mid + 0.5 ? PixelGrid.step(dx / d, dy / d) : d < mid - 0.5 ? PixelGrid.step(-dx / d, -dy / d) : 1;
            g.dot(x, y, name, s);
        }
    }
}

/** Clears everything below row y (crops busts / blobs to a flat base). */
function cutBelow(g, y) {
    for (let yy = y + 1; yy < 32; yy++) for (let x = 0; x < 32; x++) g.clear(x, yy);
}

/** Three-tongued flame standing on (cx, by), radius s; mats = [outer, mid, core]. */
function flame(g, cx, by, s, mats) {
    const tongue = (r, name, base) => {
        g.ellipse(cx, base - r, r, r, name);
        g.poly([[cx - r, base - r], [cx - r * 0.8, base - r * 2.2], [cx - r * 0.3, base - r * 1.5], [cx + r * 0.05, base - r * 3.1],
            [cx + r * 0.45, base - r * 1.6], [cx + r * 0.85, base - r * 2.3], [cx + r, base - r]], name);
    };
    tongue(s, mats[0], by);
    tongue(s * 0.66, mats[1], by - 1);
    tongue(s * 0.36, mats[2], by - 1);
}

/** 5x5 twinkle: bright centre, mid arms, dark tips. */
function sparkle(g, x, y, name) {
    g.dot(x, y, name, 0);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.dot(x + dx, y + dy, name, 1).dot(x + 2 * dx, y + 2 * dy, name, 2);
}

/** Tapered slash (thin - thick - thin) from (x0, y0) to (x1, y1). */
function slash(g, x0, y0, x1, y1, r, name) {
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    g.capsule(x0, y0, mx, my, 0.6, r, name);
    g.capsule(mx, my, x1, y1, r, 0.6, name);
}

// --- terrain chunks ---------------------------------------------------------------------------

/** Fills a polygon with one ramp step (flat faces: left side = mid, right side = dark). */
function fill(g, pts, name, step) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
        for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
            let c = false;
            const px = x + 0.5, py = y + 0.5;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
                const [xi, yi] = pts[i];
                const [xj, yj] = pts[j];
                if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
            }
            if (c) g.dot(x, y, name, step);
        }
    }
}

/**
 * Isometric 3D chunk: a 2:1 top diamond of half-width hw from row ty, side faces h deep.
 * top uses its ramp (lit edges); side is one ramp: left face mid (lit), right face dark (shade).
 */
function block(g, { cx = 16, ty, hw = 14, h = 9, top, side }) {
    const c = { cx, ty, hw, hh: hw / 2, h };
    strata(g, c, 0, h, side);
    g.poly([[cx, ty], [cx + hw, ty + c.hh], [cx, ty + hw], [cx - hw, ty + c.hh]], top);
    return c;
}

/** Paints a horizontal stratum (depth d0..d1 below the top edge) across both side faces. */
function strata(g, c, d0, d1, side) {
    const { cx, ty, hw, hh } = c;
    fill(g, [[cx - hw, ty + hh + d0], [cx, ty + 2 * hh + d0], [cx, ty + 2 * hh + d1], [cx - hw, ty + hh + d1]], side, 1);
    fill(g, [[cx, ty + 2 * hh + d0], [cx + hw, ty + hh + d0], [cx + hw, ty + hh + d1], [cx, ty + 2 * hh + d1]], side, 2);
}

const inTop = (c, x, y, margin = 1.5) =>
    Math.abs(x + 0.5 - c.cx) / (c.hw - margin) + Math.abs(y + 0.5 - (c.ty + c.hh)) / (c.hh - margin / 2) < 1;
const inSide = (c, x, y, m = 1) => {
    const { cx, ty, hw, hh, h } = c;
    if (x < cx - hw + m || x >= cx + hw - m) return false;
    const topY = x < cx ? ty + hh + (x + 0.5 - (cx - hw)) * 0.5 : ty + 2 * hh - (x + 0.5 - cx) * 0.5;
    return y > topY + m && y < topY + h - m;
};

/** Scatters single-pixel texture on the top face (or the side faces) of a chunk. */
function speck(g, c, name, step, density, seed, side = false) {
    for (let y = c.ty; y <= c.ty + 2 * c.hh + c.h; y++) {
        for (let x = c.cx - c.hw; x < c.cx + c.hw; x++) {
            if (!(side ? inSide(c, x, y) : inTop(c, x, y))) continue;
            if (hash(x, y, seed) < density) g.dot(x, y, name, step);
        }
    }
}

const SOIL = ['#a8754a', '#8a5a36', '#6a4329'];

function grassChunk(g, opts) {
    mk(g, { gtop: [P.GRASS_LIGHT, P.grass, P.GRASS_ALT], gside: [P.GRASS_LIGHT, P.GRASS_ALT, dark(P.GRASS_ALT)], soil: SOIL, pebble: ['#b3a593', '#8d8173', '#6b6157'] });
    const c = block(g, { ...opts, top: 'gtop', side: 'soil' });
    strata(g, c, 0, 3, 'gside');
    speck(g, c, 'gtop', 0, 0.12, 1);
    speck(g, c, 'gtop', 2, 0.08, 2);
    speck(g, c, 'pebble', 1, 0.07, 3, true);
    return c;
}

function arrow(g, cx, y0, y1, up, name) {
    const hw = 7, head = 7;
    if (up) {
        g.poly([[cx - hw, y0 + head], [cx, y0], [cx + hw, y0 + head]], name);
        g.rect(cx - 3, y0 + head, 6, y1 - y0 - head, name);
    } else {
        g.rect(cx - 3, y0, 6, y1 - y0 - head, name);
        g.poly([[cx - hw, y1 - head], [cx + hw, y1 - head], [cx, y1]], name);
    }
}

// --- recipes ------------------------------------------------------------------------------------

const R = {};

// Terrain brushes ---------------------------------------------------------------------------------

R.raise = (g) => {
    mk(g, { arrow: '#f2c230' });
    grassChunk(g, { ty: 14, hw: 10, h: 5 });
    arrow(g, 16, 2, 14, true, 'arrow');
};

R.lower = (g) => {
    mk(g, { arrow: '#4cc9f0', pit: ['#3b2a20', '#24170f', '#140c08'] });
    const c = grassChunk(g, { ty: 14, hw: 10, h: 5 });
    g.ellipse(c.cx, c.ty + c.hh + 0.5, 5, 2.5, 'pit');
    arrow(g, 16, 1, 15, false, 'arrow');
};

R.deep_water = (g) => {
    mk(g, { wtop: ['#2f6e8f', P.deep_water, P.DEEP_WATER_ALT], wside: ['#2a5a73', '#1f4558', P.DEEP_WATER_ALT], surf: ['#3d7896', '#2a5a73', '#1d4256'],
        crest: ['#7fb9d6', '#4a8fb3', '#2f6e8f'], deep: ['#1a3443', '#142a36', '#0c1c25'] });
    const c = block(g, { ty: 4, h: 9, top: 'wtop', side: 'wside' });
    strata(g, c, 0, 2, 'surf');
    strata(g, c, 6, 9, 'deep');
    for (const [x, y] of [[8, 11], [15, 8], [19, 13], [11, 15], [21, 10]]) g.rect(x, y, 3, 1, 'crest').dot(x + 1, y - 1, 'crest', 0);
};

R.shallow_water = (g) => {
    mk(g, { wtop: [P.SHALLOW_WATER_FOAM, P.SHALLOW_WATER_ALT, P.shallow_water], wside: [P.SHALLOW_WATER_FOAM, P.SHALLOW_WATER_ALT, P.shallow_water],
        foam: ['#f2fbff', P.SHALLOW_WATER_FOAM, '#6fb0d6'], bed: [P.sand, P.SAND_ALT, P.SAND_SPECK] });
    const c = block(g, { ty: 4, h: 9, top: 'wtop', side: 'wside' });
    strata(g, c, 5, 9, 'bed');
    for (const [x, y] of [[7, 11], [14, 8], [19, 12], [12, 15], [22, 10]]) g.rect(x, y, 4, 1, 'foam', 0).dot(x + 1, y + 1, 'foam', 1);
};

R.sand = (g) => {
    mk(g, { stop: ['#f6dc95', P.sand, P.SAND_ALT], sside: [P.sand, P.SAND_ALT, P.SAND_SPECK], ripple: ['#fbe8b4', P.SAND_SPECK, '#b88f3e'], strat: ['#d9b75c', '#c9a44c', '#a8843a'] });
    const c = block(g, { ty: 4, h: 9, top: 'stop', side: 'sside' });
    strata(g, c, 4, 5, 'strat');
    for (const [x, y] of [[9, 10], [15, 13], [18, 8]]) g.line(x, y, x + 4, y - 1, 'ripple', 1);
    speck(g, c, 'ripple', 2, 0.07, 4);
    speck(g, c, 'ripple', 0, 0.06, 5);
    speck(g, c, 'strat', 2, 0.08, 6, true);
};

R.grass = (g) => {
    mk(g, { flower: ['#fff7c2', '#ffd166', '#d9a53a'] });
    grassChunk(g, { ty: 4, h: 10 });
    for (const [x, y] of [[10, 10], [19, 9], [15, 14]]) g.dot(x, y, 'flower', 1);
};

R.forest = (g) => {
    mk(g, { ftop: [P.GRASS_ALT, P.forest, P.FOREST_ALT], fside: [P.forest, P.FOREST_ALT, P.FOREST_CANOPY], soil: SOIL,
        pine: [P.GRASS_LIGHT, '#2f7d55', P.FOREST_CANOPY], trunk: ['#8a6448', P.FOREST_TRUNK, '#4d3526'] });
    const c = block(g, { ty: 11, hw: 12, h: 6, top: 'ftop', side: 'soil' });
    strata(g, c, 0, 2, 'fside');
    const pine = (x, by, s) => {
        g.rect(x - 1, by - 2, 2, 3, 'trunk');
        for (let i = 0; i < 3; i++) {
            const w = s - i * 1.4, y = by - 2 - i * (s * 0.55);
            g.poly([[x - w, y], [x, y - s * 0.9], [x + w, y]], 'pine');
        }
    };
    pine(11, 18, 5);
    pine(21, 16, 5.5);
    pine(16, 21, 4.5);
};

R.mountain = (g) => {
    mk(g, { stop: [P.MOUNTAIN_LIGHT, P.mountain, P.MOUNTAIN_DARK], sside: [P.MOUNTAIN_LIGHT, P.mountain, P.MOUNTAIN_DARK], peak: [P.MOUNTAIN_LIGHT, P.mountain, P.MOUNTAIN_DARK],
        snow: [P.SNOW_ICE_GLINT, P.snow, P.SNOW_ALT], crack: ['#6a7178', '#464c52', '#2f3338'] });
    const c = block(g, { ty: 12, h: 5, top: 'stop', side: 'sside' });
    g.poly([[4, 19], [11, 8], [17, 19]], 'peak');
    g.poly([[9, 21], [18, 2], [27, 20]], 'peak');
    g.poly([[14, 10], [18, 2], [22, 10], [20, 9], [18, 11], [16, 9]], 'snow');
    g.poly([[9, 12], [11, 8], [13, 12], [11, 11]], 'snow');
    g.line(20, 13, 22, 17, 'crack', 2);
    g.line(12, 15, 13, 18, 'crack', 2);
    speck(g, c, 'crack', 1, 0.1, 7, true);
};

R.snow = (g) => {
    mk(g, { stop: [P.SNOW_ICE_GLINT, P.snow, P.SNOW_ALT], snside: [P.snow, P.SNOW_ALT, '#b3cadb'], ice: ['#b8d4e6', '#8fb3c9', '#6b8aa0'], glint: ['#ffffff', '#cfe8ff', '#9cc3df'] });
    const c = block(g, { ty: 4, h: 9, top: 'stop', side: 'ice' });
    strata(g, c, 0, 4, 'snside');
    for (const x of [6, 11]) g.dot(x, c.ty + c.hh + (x - 2) / 2 + 4, 'snside', 1);
    for (const x of [21, 26]) g.dot(x, c.ty + 2 * c.hh - (x - 16) / 2 + 4, 'snside', 2);
    speck(g, c, 'glint', 2, 0.07, 8);
    for (const [x, y] of [[10, 9], [19, 12], [16, 7]]) g.dot(x, y, 'glint', 0).dot(x + 1, y, 'glint', 1);
};

R.lava = (g) => {
    mk(g, { ltop: [P.LAVA_CORE, P.LAVA_MID, P.lava], cside: ['#8a2f12', P.LAVA_CRUST, '#4a1307'], crust: ['#8a2f12', P.LAVA_CRUST, '#3e1006'],
        glow: [P.LAVA_CORE, P.LAVA_MID, P.lava] });
    const c = block(g, { ty: 4, h: 9, top: 'ltop', side: 'cside' });
    for (const [x, y, rx] of [[9, 10, 3], [20, 9, 2.5], [17, 15, 3], [13, 7, 1.5]]) g.ellipse(x, y, rx, rx * 0.5, 'crust');
    speck(g, c, 'ltop', 0, 0.1, 9);
    g.line(7, 15, 9, 19, 'glow', 1).line(9, 19, 8, 22, 'glow', 1);
    g.line(22, 18, 23, 21, 'glow', 0).line(24, 16, 25, 19, 'glow', 1);
    g.line(13, 19, 14, 24, 'glow', 2);
};

R.ash = (g) => {
    mk(g, { atop: [P.ASH_SPECK, P.ash, P.ASH_DARK], aside: [P.ash, P.ASH_DARK, '#242122'], ember: ['#ffb347', P.ASH_EMBER, '#7a2a14'], soot: [P.ASH_SPECK, P.ASH_DARK, '#1f1d1e'] });
    const c = block(g, { ty: 4, h: 9, top: 'atop', side: 'aside' });
    speck(g, c, 'soot', 1, 0.12, 10);
    speck(g, c, 'soot', 0, 0.06, 11);
    for (const [x, y] of [[10, 9], [19, 13], [15, 11], [21, 8]]) g.dot(x, y, 'ember', 1).dot(x, y - 1, 'ember', 0);
    speck(g, c, 'ember', 2, 0.05, 12, true);
    speck(g, c, 'soot', 0, 0.05, 13, true);
};

// Tabs ------------------------------------------------------------------------------------------------

R.tab_terrain = (g) => {
    mk(g, { far: ['#7c8792', '#5d6670', '#434a52'], rock: [P.MOUNTAIN_LIGHT, P.mountain, P.MOUNTAIN_DARK], snow: [P.SNOW_ICE_GLINT, P.snow, P.SNOW_ALT], grass: [P.GRASS_LIGHT, P.grass, P.GRASS_ALT] });
    g.poly([[2, 25], [10, 10], [18, 25]], 'far');
    g.poly([[8, 26], [19, 3], [30, 26]], 'rock');
    g.poly([[15, 11], [19, 3], [23, 11], [21, 10], [19, 12], [17, 10]], 'snow');
    g.poly([[8, 13], [10, 10], [12, 13], [10, 12]], 'snow');
    g.ellipse(16, 28, 14, 4, 'grass');
    cutBelow(g, 28);
};

R.tab_life = (g) => {
    mk(g, { skin: '#f2c894', hair: '#7a4a26', tunic: '#3a86ff', gold: '#f0c96c', eye: ['#2b1d14'] });
    g.ellipse(16, 30, 12, 9, 'tunic');
    g.rect(13, 21, 6, 3, 'gold');
    g.ellipse(16, 13, 7, 8, 'skin');
    g.ellipse(16, 8, 8, 5, 'hair');
    g.rect(8, 8, 3, 8, 'hair');
    g.rect(21, 8, 3, 8, 'hair');
    g.dot(13, 13, 'eye').dot(13, 14, 'eye').dot(19, 13, 'eye').dot(19, 14, 'eye');
    g.rect(14, 17, 4, 1, 'skin');
    g.dot(14, 17, 'skin', 2).dot(15, 17, 'skin', 2).dot(16, 17, 'skin', 2).dot(17, 17, 'skin', 2);
    cutBelow(g, 28);
};

R.tab_disasters = (g) => {
    mk(g, { rock: ['#7a5a48', '#4f3a2f', '#2f221b'], lava: [P.LAVA_CORE, P.LAVA_MID, P.lava], plume: { c: [P.FIRE_CORE, P.FIRE_MID, P.FIRE_OUTER] }, smoke: ['#8d8582', '#5f5856', '#3f3a39'] });
    g.ellipse(9, 6, 5, 4, 'smoke');
    g.ellipse(15, 4, 4, 3, 'smoke');
    g.poly([[2, 29], [11, 13], [21, 13], [30, 29]], 'rock');
    g.ellipse(16, 10, 5, 4, 'plume');
    g.rect(11, 12, 10, 2, 'lava');
    g.poly([[12, 13], [15, 13], [12, 21], [9, 24]], 'lava');
    g.poly([[18, 13], [20, 13], [23, 22], [21, 26], [20, 19]], 'lava');
    g.ellipse(24, 5, 2, 2, 'lava');
    g.ellipse(26, 10, 1.5, 1.5, 'lava');
};

R.tab_blessings = (g) => {
    mk(g, { gold: ['#fff2a8', '#f6c445', '#b8860b'], core: ['#ffffff', '#fff7cc', '#f6d77a'], spark: ['#e0fbff', '#7dd3fc', '#3b9cc4'] });
    g.poly([[16, 2], [19.5, 12.5], [30, 16], [19.5, 19.5], [16, 30], [12.5, 19.5], [2, 16], [12.5, 12.5]], 'gold');
    g.poly([[16, 8], [18, 14], [24, 16], [18, 18], [16, 24], [14, 18], [8, 16], [14, 14]], 'core');
    for (const [x, y] of [[6, 6], [25, 6], [6, 25], [25, 25]]) g.rect(x, y, 2, 2, 'spark');
};

R.tab_flora = (g) => {
    mk(g, { stem: ['#74c69d', '#40916c', '#1b4332'], petal: ['#fff3a3', '#facc15', '#c98a0b'], seed: ['#a0643a', '#6b3f22', '#40240f'] });
    g.capsule(16, 29, 16, 14, 1.5, 1.5, 'stem');
    g.ellipse(10, 23, 5, 2.5, 'stem');
    g.ellipse(22, 20, 5, 2.5, 'stem');
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        g.ellipse(16 + Math.cos(a) * 7, 10 + Math.sin(a) * 6.5, 3.5, 3.5, 'petal');
    }
    g.ellipse(16, 10, 4.5, 4.5, 'seed');
    g.dot(15, 9, 'seed', 0).dot(17, 11, 'seed', 2);
};

R.tab_realms = (g) => {
    mk(g, { stone: ['#d8d0c4', '#a89f92', '#6f675d'], roof: ['#6ea8ff', '#2f6fd6', '#1c3f80'], gate: ['#4b3423', '#2e1f14', '#1a110b'], flag: ['#ff8a8a', '#e63946', '#9b1d27'] });
    g.rect(15, 1, 1, 5, 'gate');
    g.poly([[16, 1], [22, 2.5], [16, 4]], 'flag');
    g.rect(4, 16, 24, 13, 'stone');
    g.rect(3, 9, 8, 20, 'stone');
    g.rect(21, 9, 8, 20, 'stone');
    g.rect(11, 6, 10, 10, 'stone');
    g.poly([[2, 10], [7, 2], [12, 10]], 'roof');
    g.poly([[20, 10], [25, 2], [30, 10]], 'roof');
    for (const x of [11, 15, 19]) g.rect(x, 5, 2, 2, 'stone');
    g.rect(13, 21, 6, 8, 'gate');
    g.ellipse(16, 21, 3, 3, 'gate');
    g.rect(6, 14, 2, 3, 'gate');
    g.rect(24, 14, 2, 3, 'gate');
};

R.tab_myths = (g) => {
    mk(g, { wing: ['#b23a3a', '#7f1d1d', '#4a0f0f'], head: ['#ff6b6b', '#dc2626', '#8f1515'], horn: ['#fff2a8', '#facc15', '#b8860b'], eye: ['#fffbe0', '#fef08a', '#e0b100'] });
    g.poly([[13, 15], [2, 6], [3, 13], [1, 20], [8, 19], [13, 22]], 'wing');
    g.poly([[19, 15], [30, 6], [29, 13], [31, 20], [24, 19], [19, 22]], 'wing');
    g.poly([[10, 12], [8, 3], [13, 9]], 'horn');
    g.poly([[22, 12], [24, 3], [19, 9]], 'horn');
    g.ellipse(16, 17, 7, 9, 'head');
    g.ellipse(16, 24, 4.5, 3.5, 'head');
    g.rect(12, 15, 3, 2, 'eye');
    g.rect(18, 15, 3, 2, 'eye');
    g.dot(14, 26, 'wing', 2).dot(18, 26, 'wing', 2);
};

// HUD -----------------------------------------------------------------------------------------------

R.save = (g) => {
    mk(g, { body: ['#5b95f0', '#2563eb', '#173f9e'], metal: ['#f1f5f9', '#cbd5e1', '#8492a6'], slot: ['#334155', '#1e293b', '#0f172a'], label: ['#ffffff', '#eef2f7', '#b7c2d0'], line: ['#9aa7b8'] });
    g.poly([[3, 3], [25, 3], [29, 7], [29, 29], [3, 29]], 'body');
    g.rect(9, 3, 14, 9, 'metal');
    g.rect(18, 5, 3, 5, 'slot');
    g.rect(7, 16, 18, 12, 'label');
    g.rect(10, 20, 12, 1, 'line');
    g.rect(10, 23, 12, 1, 'line');
};

R.load = (g) => {
    mk(g, { back: ['#e0a92e', '#b7791f', '#7a4f12'], paper: ['#ffffff', '#f1ead8', '#c9bc9c'], front: ['#fff0a8', '#facc15', '#c48f0c'], line: ['#b6a57c'] });
    g.rect(3, 5, 10, 4, 'back');
    g.rect(3, 8, 24, 20, 'back');
    g.rect(7, 10, 18, 9, 'paper');
    g.rect(10, 12, 11, 1, 'line');
    g.poly([[7, 15], [30, 15], [27, 28], [3, 28]], 'front');
};

function tray(g) {
    mk(g, { tray: ['#64748b', '#334155', '#1e293b'], lip: ['#f1f5f9', '#cbd5e1', '#94a3b8'] });
    g.rect(3, 21, 26, 8, 'tray');
    g.rect(6, 23, 20, 2, 'lip');
}

R.export = (g) => {
    mk(g, { arrow: ['#99f6e4', '#14b8a6', '#0f766e'] });
    tray(g);
    arrow(g, 16, 2, 22, true, 'arrow');
};

R.import = (g) => {
    mk(g, { arrow: ['#fef08a', '#facc15', '#b45309'] });
    tray(g);
    arrow(g, 16, 1, 23, false, 'arrow');
};

R.history = (g) => {
    mk(g, { page: ['#fff8e7', '#f1dfb8', '#c9a878'], text: ['#a0703d', '#8b5a2b', '#5c3a1b'], feather: ['#ffffff', '#e8eef5', '#a8b4c4'], nib: ['#4b3423', '#2e1f14', '#1a110b'] });
    g.rect(4, 4, 19, 25, 'page');
    g.poly([[18, 29], [23, 24], [23, 29]], 'text');
    for (const [y, w] of [[9, 13], [13, 13], [17, 10], [21, 12]]) g.rect(7, y, w, 2, 'text');
    g.capsule(28, 3, 19, 19, 3.2, 1, 'feather');
    g.line(19, 19, 17, 23, 'nib');
    g.line(20, 19, 18, 23, 'nib');
};

R.codex = (g) => {
    mk(g, { cover: ['#8a4b1c', '#5c2d0c', '#3a1a05'], page: ['#fffbeb', '#fef3c7', '#e7cf8f'], page2: ['#fef3c7', '#fde68a', '#d9b44a'], text: ['#c27a2a', '#b45309', '#7c3a06'], ribbon: ['#ff8a8a', '#dc2626', '#8f1515'] });
    g.poly([[2, 8], [16, 11], [30, 8], [30, 27], [16, 30], [2, 27]], 'cover');
    g.poly([[4, 7], [15, 9], [15, 26], [4, 24]], 'page');
    g.poly([[17, 9], [28, 7], [28, 24], [17, 26]], 'page2');
    for (const y of [12, 15, 18]) { g.line(6, y, 13, y + 1, 'text'); g.line(19, y + 1, 26, y, 'text'); }
    g.rect(22, 24, 2, 6, 'ribbon');
};

function mapFrame(g) {
    mk(g, { frame: ['#c89a5a', '#8b5a2b', '#5a3717'] });
    g.rect(3, 5, 26, 23, 'frame');
}

R.map_terrain = (g) => {
    mk(g, { sea: ['#7dd3fc', '#38bdf8', '#1d7fb8'], land: ['#86efac', '#4ade80', '#16a34a'], sand: ['#fde68a', '#facc15', '#ca8a04'], peak: ['#e2e8f0', '#94a3b8', '#64748b'] });
    mapFrame(g);
    g.rect(5, 7, 22, 19, 'sea');
    g.ellipse(12, 17, 6, 5, 'sand');
    g.ellipse(12, 17, 5, 4, 'land');
    g.ellipse(21, 12, 4, 3, 'sand');
    g.ellipse(21, 12, 3, 2, 'land');
    g.poly([[9, 18], [12, 12], [15, 18]], 'peak');
};

R.map_realms = (g) => {
    mk(g, { red: ['#ff9b9b', '#ef4444', '#a51c1c'], blue: ['#9cc4ff', '#3b82f6', '#1d4fb0'], gold: ['#fff1a3', '#facc15', '#b8860b'], border: ['#3a2618'] });
    mapFrame(g);
    g.rect(5, 7, 22, 19, 'gold');
    g.poly([[5, 7], [15, 7], [13, 15], [16, 26], [5, 26]], 'red');
    g.poly([[15, 7], [27, 7], [27, 16], [14, 15]], 'blue');
    g.line(15, 7, 13, 15, 'border').line(13, 15, 16, 25, 'border').line(14, 15, 26, 16, 'border');
};

R.map_seasons = (g) => {
    mk(g, { spring: ['#fbcfe8', '#f472b6', '#be3b83'], summer: ['#fef9c3', '#facc15', '#c48f0c'], autumn: ['#fdba74', '#f97316', '#b4500f'], winter: ['#e0f2fe', '#7dd3fc', '#3b8ec4'], hub: ['#fffbe0', '#fde68a', '#d9a53a'] });
    g.ellipse(16, 16, 13, 13, 'spring');
    g.recolor('spring', 'summer', (x, y) => x >= 16 && y < 16);
    g.recolor('spring', 'autumn', (x, y) => x < 16 && y >= 16);
    g.recolor('spring', 'winter', (x, y) => x >= 16 && y >= 16);
    g.ellipse(16, 16, 3, 3, 'hub');
};

R.laws = (g) => {
    mk(g, { gold: ['#fff1a3', '#e8b923', '#9a6b0a'], pan: ['#ffe28a', '#d4a017', '#8a5f08'], base: ['#8a6448', '#5c3d26', '#3a2414'] });
    g.rect(15, 6, 3, 19, 'gold');
    g.rect(4, 7, 25, 3, 'gold');
    g.ellipse(16.5, 5, 2.5, 2.5, 'gold');
    g.line(6, 10, 3, 18, 'gold', 2).line(6, 10, 9, 18, 'gold', 2);
    g.line(27, 10, 24, 18, 'gold', 2).line(27, 10, 30, 18, 'gold', 2);
    g.poly([[1, 18], [12, 18], [10, 22], [3, 22]], 'pan');
    g.poly([[21, 18], [32, 18], [30, 22], [23, 22]], 'pan');
    g.rect(9, 25, 15, 4, 'base');
};

function speaker(g, base) {
    mk(g, { spk: base, cone: base.map((c) => dark(c, 0.15)) });
    g.rect(3, 12, 7, 9, 'spk');
    g.poly([[9, 12], [17, 5], [17, 28], [9, 21]], 'cone');
}

R.sfx_on = (g) => {
    mk(g, { wave: ['#c4fff6', '#72efdd', '#2fb5a3'] });
    speaker(g, ['#ffffff', '#e9ecef', '#adb5bd']);
    ring(g, 17, 16.5, 4, 6.2, 'wave', (dx, dy) => dx > 1.5 && Math.abs(dy) < dx * 1.1);
    ring(g, 17, 16.5, 9, 11.4, 'wave', (dx, dy) => dx > 3 && Math.abs(dy) < dx * 1.1);
};

R.sfx_off = (g) => {
    mk(g, { x: ['#ff8a8a', '#e63946', '#9b1d27'] });
    speaker(g, ['#c3cad4', '#9aa5b4', '#68737f']);
    g.capsule(20, 11, 28, 21, 1.8, 1.8, 'x');
    g.capsule(28, 11, 20, 21, 1.8, 1.8, 'x');
};

function notes(g, head, stem) {
    g.rect(10, 7, 3, 17, stem);
    g.rect(25, 4, 3, 17, stem);
    g.poly([[10, 6], [28, 2], [28, 7], [10, 11]], stem);
    g.ellipse(8, 24, 5, 4, head);
    g.ellipse(23, 21, 5, 4, head);
}

R.bgm_on = (g) => {
    mk(g, { note: ['#fff1a3', '#f0c96c', '#b8862b'], stem: ['#ffe7a0', '#d9a948', '#93661c'], spark: ['#ffffff', '#fff7cc', '#f6d77a'] });
    notes(g, 'note', 'stem');
    sparkle(g, 18, 16, 'spark');
};

R.bgm_off = (g) => {
    mk(g, { note: ['#a3abb3', '#6c757d', '#495057'], stem: ['#8d959d', '#5c646b', '#3f454b'], bar: ['#ff8a8a', '#e63946', '#9b1d27'] });
    notes(g, 'note', 'stem');
    g.capsule(4, 5, 28, 27, 2, 2, 'bar');
};

R.pause = (g) => {
    mk(g, { bar: ['#ffffff', '#e9ecef', '#a5aeb8'], cap: ['#fff1a3', '#f0c96c', '#b8862b'], foot: ['#d9a948', '#a8782a', '#6e4c14'] });
    for (const x of [7, 18]) {
        g.rect(x, 4, 7, 24, 'bar');
        g.rect(x, 4, 7, 3, 'cap');
        g.rect(x, 25, 7, 3, 'foot');
    }
};

R.pop = (g) => {
    mk(g, { skin: '#f2c894', skin2: '#c98d5c', blue: '#3a86ff', green: '#2ec4b6', hair: '#6f4e37', hair2: '#2b2b2b' });
    g.ellipse(22, 27, 7, 8, 'green');
    g.ellipse(22, 11, 4.5, 4.5, 'skin2');
    g.ellipse(22, 8, 4.5, 2.5, 'hair2');
    g.ellipse(12, 30, 9, 9, 'blue');
    g.ellipse(12, 15, 5, 5, 'skin');
    g.ellipse(12, 12, 5, 3, 'hair');
    cutBelow(g, 28);
};

R.village = (g) => {
    mk(g, { wall: ['#f2d3a6', '#d4a373', '#9c7047'], roof: ['#ff7b7b', '#e63946', '#9b1d27'], door: ['#6f4e37', '#4b3423', '#2b1d12'], win: ['#fff7cc', '#ffd166', '#d99a2b'], stone: ['#a9a29a', '#7a736b', '#544e48'] });
    g.rect(21, 4, 4, 7, 'stone');
    g.rect(6, 14, 20, 15, 'wall');
    g.poly([[2, 16], [16, 3], [30, 16]], 'roof');
    g.rect(9, 19, 6, 10, 'door');
    g.rect(18, 19, 5, 5, 'win');
    g.dot(13, 24, 'win', 1);
};

R.fire_stat = (g) => {
    mk(g, { log: ['#a0703d', '#6f4e37', '#3f2a1c'], outer: { c: [P.FIRE_OUTER, '#c92a3a', '#8f1d27'] }, mid: { c: [P.FIRE_CORE, P.FIRE_MID, '#d46a00'] }, core: { c: ['#ffffff', P.FIRE_CORE, '#ffd166'] } });
    flame(g, 16, 25, 7, ['outer', 'mid', 'core']);
    g.capsule(5, 28, 27, 23, 2.2, 2.2, 'log');
    g.capsule(5, 23, 27, 28, 2.2, 2.2, 'log');
};

// Powers --------------------------------------------------------------------------------------------

R.fire = (g) => {
    mk(g, { outer: [P.FIRE_OUTER, '#c92a3a', '#8f1d27'], mid: [P.FIRE_CORE, P.FIRE_MID, '#d46a00'], core: ['#ffffff', P.FIRE_CORE, '#ffd166'], spark: ['#fff7cc', '#ffd166', '#ff9f1c'] });
    flame(g, 16, 29, 9.5, ['outer', 'mid', 'core']);
    g.rect(4, 6, 2, 2, 'spark');
    g.rect(27, 10, 2, 2, 'spark');
};

R.rain = (g) => {
    mk(g, { cloud: ['#ffffff', '#cbd5e1', '#8492a6'], belly: ['#b4bfcd', '#8f9cae', '#667386'], drop: ['#b8ecff', '#4cc9f0', '#1d7fb8'] });
    g.rect(6, 13, 20, 4, 'belly');
    g.ellipse(10, 11, 7, 5, 'cloud');
    g.ellipse(18, 8, 7, 6, 'cloud');
    g.ellipse(23, 12, 6, 4, 'cloud');
    for (const [x, y] of [[9, 20], [17, 22], [24, 19]]) {
        g.capsule(x, y, x, y + 4, 0.8, 2, 'drop');
    }
};

R.lightning = (g) => {
    mk(g, { cloud: ['#9aa3c4', '#6b7396', '#454b66'], bolt: ['#fffbe0', '#ffd166', '#e09a1a'], core: ['#ffffff', '#fffbe0', '#fff3b0'] });
    g.ellipse(9, 7, 6, 4, 'cloud');
    g.ellipse(17, 5, 7, 4.5, 'cloud');
    g.ellipse(24, 8, 5, 3.5, 'cloud');
    g.rect(5, 7, 22, 4, 'cloud');
    g.poly([[16, 9], [8, 20], [15, 20], [11, 30], [24, 15], [17, 15], [22, 9]], 'bolt');
    g.line(17, 11, 12, 18, 'core').line(19, 16, 14, 25, 'core');
};

R.meteor = (g) => {
    mk(g, { tail: [P.FIRE_OUTER, '#c92a3a', '#8f1d27'], tail2: [P.FIRE_CORE, P.FIRE_MID, '#d46a00'], rock: ['#a2674a', '#6e3b28', '#3e2016'], crater: ['#4a281a'] });
    g.capsule(13, 19, 27, 4, 7, 1.5, 'tail');
    g.capsule(13, 19, 23, 8, 5, 1, 'tail2');
    g.ellipse(11, 21, 7.5, 7.5, 'rock');
    g.ellipse(9, 22, 2, 1.5, 'crater');
    g.ellipse(14, 25, 1.5, 1, 'crater');
    g.dot(12, 17, 'crater');
};

R.earthquake = (g) => {
    mk(g, { rockL: ['#a6aeb7', '#737d88', '#4c545d'], rockR: ['#98a0a9', '#636c77', '#434a52'], grass: [P.GRASS_LIGHT, P.grass, P.GRASS_ALT], crack: ['#18120e'] });
    g.poly([[3, 13], [14, 13], [17, 18], [13, 23], [15, 29], [3, 29]], 'rockL');
    g.rect(3, 13, 12, 3, 'grass');
    g.poly([[18, 10], [29, 10], [29, 29], [18, 29], [16, 23], [19, 18]], 'rockR');
    g.rect(18, 10, 11, 3, 'grass');
    for (const [x, y, r] of [[10, 6, 1.6], [21, 4, 1.4], [15, 8, 1.2]]) g.ellipse(x, y, r, r, 'rockL');
    g.line(7, 20, 9, 24, 'crack').line(24, 16, 22, 21, 'crack');
};

R.tnt = (g) => {
    mk(g, { stick: ['#ff6b6b', '#d62828', '#8a1414'], band: ['#fffdf5', '#f1e6c8', '#bca878'], fuse: ['#8a6448', '#5c3d26', '#3a2414'], spark: { c: ['#ffffff', '#fff3b0', '#ffd166'], glow: true } });
    g.rect(5, 12, 8, 17, 'stick');
    g.rect(19, 12, 8, 17, 'stick');
    g.rect(12, 10, 8, 19, 'stick');
    g.rect(5, 18, 22, 4, 'band');
    g.capsule(16, 10, 20, 5, 1, 1, 'fuse');
    g.dot(21, 3, 'spark', 0).dot(22, 3, 'spark', 1).dot(20, 3, 'spark', 1).dot(21, 2, 'spark', 1).dot(21, 4, 'spark', 2).dot(23, 2, 'spark', 2).dot(19, 1, 'spark', 2);
};

R.acid = (g) => {
    mk(g, { glass: ['#f2fbff', '#cfe8ef', '#8fb3bf'], acid: ['#d8ff9e', '#80ed99', '#2f9e5a'], cork: ['#c89a5a', '#8b5a2b', '#5a3717'], bubble: ['#f4ffe0', '#b9f6a0', '#5fc76f'] });
    g.rect(12, 2, 8, 3, 'cork');
    g.rect(13, 5, 6, 7, 'glass');
    g.ellipse(16, 20, 10, 9, 'glass');
    g.ellipse(16, 22, 8.5, 6.5, 'acid');
    g.recolor('acid', 'glass', (x, y) => y < 18);
    g.rect(7, 18, 18, 1, 'acid', 0);
    g.ellipse(12, 22, 1.5, 1.5, 'bubble');
    g.ellipse(19, 25, 1, 1, 'bubble');
    g.dot(15, 9, 'bubble').dot(17, 13, 'bubble', 0);
};

R.plague = (g) => {
    mk(g, { germ: ['#c79bff', '#9b5de5', '#5e2b9a'], knob: ['#f08bd6', '#b5179e', '#6e0e60'], spot: ['#c6ffd2', '#80ed99', '#3a9e5a'] });
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.3;
        const x = 16 + Math.cos(a) * 11, y = 16 + Math.sin(a) * 11;
        g.capsule(16 + Math.cos(a) * 8, 16 + Math.sin(a) * 8, x, y, 1, 1, 'knob');
        g.ellipse(x, y, 2, 2, 'knob');
    }
    g.ellipse(16, 16, 9, 9, 'germ');
    g.ellipse(13, 13, 2.5, 2.5, 'spot');
    g.ellipse(19.5, 19, 2, 2, 'spot');
    g.ellipse(19, 12, 1, 1, 'spot');
};

R.heal = (g) => {
    mk(g, { heart: ['#ff9aa8', '#ef476f', '#9e1f45'], cross: ['#ffffff', '#f1fbff', '#b8dbe6'], spark: ['#ffffff', '#e0fbff', '#90e0ef'] });
    g.ellipse(10, 11, 7, 7, 'heart');
    g.ellipse(22, 11, 7, 7, 'heart');
    g.poly([[3.2, 13], [28.8, 13], [16, 28]], 'heart');
    g.rect(14, 8, 4, 12, 'cross');
    g.rect(10, 12, 12, 4, 'cross');
    sparkle(g, 26, 25, 'spark');
};

R.eraser = (g) => {
    mk(g, { pink: ['#ffd1d1', '#ffadad', '#d66f7d'], pinkS: ['#e88c97'], pinkD: ['#c06572'], sleeve: ['#bde0fe', '#5aa9e6', '#2f6fa8'], sleeveS: ['#3f86c2'], sleeveD: ['#2b5f8c'], crumb: ['#ffd1d1', '#e88c97', '#c06572'] });
    // top face, left (front) face, right face; the right half is a paper sleeve
    g.poly([[3, 17], [15, 9], [29, 15], [17, 23]], 'pink');
    g.poly([[3, 17], [17, 23], [17, 28], [3, 22]], 'pinkS', false);
    g.poly([[17, 23], [29, 15], [29, 20], [17, 28]], 'pinkD', false);
    g.recolor('pink', 'sleeve', (x, y) => x + (y - 17) * 1.2 > 13);
    g.recolor('pinkS', 'sleeveS', (x) => x >= 11);
    g.recolor('pinkD', 'sleeveD');
    g.rect(4, 26, 2, 2, 'crumb').rect(8, 28, 2, 1, 'crumb');
};

R.inspect = (g) => {
    mk(g, { rim: ['#ffe28a', '#d4a34a', '#8a5f1f'], glass: ['#e0fbff', '#90e0ef', '#4aa6c0'], handle: ['#b07a4a', '#8d5524', '#5a3313'], glint: ['#ffffff'] });
    g.capsule(19, 19, 27, 27, 3, 3, 'handle');
    g.ellipse(13, 13, 11, 11, 'rim');
    g.ellipse(13, 13, 8, 8, 'glass');
    g.ellipse(10, 10, 2.5, 2, 'glint');
};

// Resources -----------------------------------------------------------------------------------------

R['res:gold'] = (g) => {
    mk(g, { gold: ['#fff3b0', '#ffd166', '#c5963e'], spark: ['#ffffff', '#fffbe0', '#f6d77a'], ore: ['#9a8f84', '#6b6157', '#4a433c'] });
    g.ellipse(9, 23, 6.5, 5, 'gold');
    g.ellipse(22, 23, 6.5, 5, 'gold');
    g.ellipse(15, 15, 6, 5.5, 'gold');
    g.ellipse(4, 27, 2, 1.5, 'ore').ellipse(28, 27, 2, 1.5, 'ore');
    sparkle(g, 25, 8, 'spark');
};

R['res:iron'] = (g) => {
    mk(g, { top: ['#eef2f6', '#c3ccd6', '#8a96a3'], side: ['#a8b3bf', '#8a96a3', '#5f6b77'], stamp: ['#d5dce4', '#9aa6b2', '#6f7b87'], ore: ['#8d7f75', '#5e534b', '#3e3631'] });
    const ingot = (x, y) => {
        fill(g, [[x, y + 4], [x + 15, y + 4], [x + 15, y + 9], [x, y + 9]], 'side', 1);
        fill(g, [[x + 15, y + 4], [x + 22, y + 4], [x + 22, y + 9], [x + 15, y + 9]], 'side', 2);
        g.poly([[x + 3, y], [x + 19, y], [x + 22, y + 4], [x, y + 4]], 'top');
        g.rect(x + 7, y + 1, 7, 2, 'stamp');
    };
    ingot(2, 19);
    ingot(8, 9);
    g.ellipse(27, 25, 2.5, 2, 'ore');
    g.ellipse(4, 15, 2, 1.6, 'ore');
};

R['res:crystal'] = (g) => {
    mk(g, { c1: ['#e0fbff', '#48bfe3', '#1d6f8f'], c2: ['#c8f4ff', '#38a3c7', '#185a75'], rock: ['#8d8173', '#6b6157', '#4a433c'] });
    g.poly([[5, 26], [4, 16], [7, 12], [10, 16], [11, 26]], 'c2');
    g.poly([[21, 26], [22, 14], [26, 10], [28, 15], [27, 26]], 'c2');
    g.poly([[11, 27], [11, 8], [16, 2], [21, 8], [21, 27]], 'c1');
    g.rect(13, 8, 2, 14, 'c1', 0);
    g.ellipse(16, 28, 13, 3, 'rock');
    cutBelow(g, 29);
};

R['res:berry'] = (g) => {
    mk(g, { leaf: ['#5fbf7f', '#2d8a4e', '#1e5c35'], leaf2: ['#9be7a8', '#52b788', '#2d6a4f'], berry: ['#ff9b9b', '#e63946', '#8a1c25'] });
    g.ellipse(16, 18, 12, 9, 'leaf');
    g.ellipse(9, 14, 5, 5, 'leaf2');
    g.ellipse(22, 13, 6, 5, 'leaf2');
    cutBelow(g, 27);
    for (const [x, y] of [[9, 18], [16, 14], [22, 19], [14, 23], [20, 25]]) g.ellipse(x, y, 2.8, 2.8, 'berry');
};

R['res:herb'] = (g) => {
    mk(g, { stem: ['#52b788', '#2d6a4f', '#1b4332'], leaf: ['#b7f5c8', '#80ed99', '#3a9e5a'], flower: ['#ffffff', '#e8e0ff', '#b6a6e8'] });
    g.capsule(16, 29, 16, 7, 1.2, 1, 'stem');
    for (const [y, s] of [[22, 6], [15, 5], [9, 4]]) {
        g.ellipse(16 - s, y, s, 2.4, 'leaf');
        g.ellipse(16 + s, y - 1, s, 2.4, 'leaf');
    }
    g.ellipse(16, 4, 2.5, 2.5, 'flower');
};

R['res:wheat'] = (g) => {
    mk(g, { stalk: ['#e9d29a', '#c9a227', '#8a6a12'], grain: ['#fff3b0', '#ffd166', '#c5963e'], tie: ['#a0643a', '#7f5539', '#4f3220'] });
    for (const [x0, x1] of [[16, 16], [12, 7], [20, 25]]) {
        g.capsule(16, 29, x1, 11, 1, 1, 'stalk');
        for (let i = 0; i < 4; i++) g.ellipse(x1 + (x0 === x1 ? 0 : (x1 - 16) * 0.05 * i), 10 - i * 2.4, 2.2, 1.6, 'grain');
    }
    g.rect(12, 20, 8, 3, 'tie');
};

// Diplomacy & realm powers ---------------------------------------------------------------------------

R.peace = (g) => {
    mk(g, { dove: ['#ffffff', '#e9ecef', '#aab3bd'], beak: ['#ffd29a', '#f4a261', '#c0702a'], olive: ['#9be7a8', '#52b788', '#2d6a4f'], eye: ['#2b1d14'] });
    g.poly([[2, 15], [9, 17], [4, 22]], 'dove');
    g.ellipse(14, 19, 9, 5.5, 'dove');
    g.ellipse(23, 13, 4.5, 4.5, 'dove');
    g.poly([[9, 18], [12, 4], [20, 16]], 'dove');
    g.poly([[26, 12], [30, 14], [26, 15]], 'beak');
    g.dot(24, 12, 'eye');
    g.ellipse(26, 19, 2.5, 1.5, 'olive');
    g.ellipse(29, 22, 2, 1.3, 'olive');
};

R.event_peace = (g) => {
    mk(g, { stem: ['#a0703d', '#6f4e37', '#3f2a1c'], leaf: ['#b7e4c7', '#52d198', '#2a8a5f'], olive: ['#7a8f3a', '#4f6b1f', '#2f4212'] });
    g.capsule(4, 28, 27, 5, 1.6, 1.2, 'stem');
    for (const [x, y, s] of [[9, 23, 1], [13, 19, -1], [17, 15, 1], [21, 11, -1], [25, 7, 1]]) {
        g.ellipse(x + s * 3, y + s * 3, 4, 2.2, 'leaf');
    }
    g.ellipse(9, 19, 4, 2.2, 'leaf');
    g.ellipse(13, 23, 2, 2, 'olive');
    g.ellipse(22, 15, 2, 2, 'olive');
};

function sword(g, tipX, tipY, dir, blade = 'blade') {
    // dir +1: tip top-left, hilt bottom-right; -1: tip top-right, hilt bottom-left
    const hx = tipX + dir * 16, hy = tipY + 16;
    g.capsule(tipX, tipY, hx, hy, 1, 2, blade);
    g.capsule(hx - dir * 3, hy + 3, hx + dir * 3, hy - 3, 1.3, 1.3, 'guard');
    g.capsule(hx, hy, hx + dir * 4, hy + 4, 1.3, 1.3, 'grip');
    g.ellipse(hx + dir * 5, hy + 5, 1.8, 1.8, 'guard');
}

R.war = (g) => {
    mk(g, { blade: ['#ffffff', '#d7dde4', '#8a96a3'], guard: ['#fff1a3', '#f2c230', '#a8780a'], grip: ['#a0643a', '#6f4024', '#3f2412'] });
    sword(g, 4, 4, 1);
    sword(g, 28, 4, -1);
};

R.event_war = (g) => {
    mk(g, { blade: ['#ffffff', '#d7dde4', '#8a96a3'], guard: ['#fff1a3', '#f2c230', '#a8780a'], grip: ['#a0643a', '#6f4024', '#3f2412'], shield: ['#ff7b7b', '#d62828', '#8a1414'], rim: ['#fff1a3', '#e8b923', '#9a6b0a'] });
    g.ellipse(13, 17, 10.5, 10.5, 'rim');
    g.ellipse(13, 17, 8, 8, 'shield');
    g.ellipse(13, 17, 3, 3, 'rim');
    sword(g, 29, 2, -1);
};

R.inspire = (g) => {
    mk(g, { horn: ['#fff8e1', '#ecd9b0', '#b39868'], band: ['#fff1a3', '#e8b923', '#9a6b0a'], mouth: ['#4b3423'], spark: ['#ffffff', '#fff1a3', '#e8b923'] });
    g.capsule(4, 26, 11, 24, 1.5, 2.5, 'horn');
    g.capsule(11, 24, 18, 18, 2.5, 4, 'horn');
    g.capsule(18, 18, 22, 11, 4, 6, 'horn');
    g.rect(9, 22, 2, 5, 'band');
    g.capsule(15, 18, 18, 22, 1, 1, 'band');
    g.ellipse(23.5, 9.5, 4, 3, 'mouth');
    sparkle(g, 6, 8, 'spark');
    sparkle(g, 27, 20, 'spark');
};

R.crown = (g) => {
    mk(g, { gold: ['#fff1a3', '#f2c230', '#a8780a'], ruby: ['#ff9b9b', '#e63946', '#8a1c25'], sapph: ['#a8d8ff', '#3a86ff', '#1c4aa0'], emer: ['#b7f5c8', '#2ec47a', '#167a46'] });
    g.poly([[4, 25], [4, 10], [10, 17], [16, 7], [22, 17], [28, 10], [28, 25]], 'gold');
    g.rect(4, 21, 24, 7, 'gold');
    g.ellipse(4.5, 9, 2.2, 2.2, 'gold');
    g.ellipse(16, 6, 2.2, 2.2, 'gold');
    g.ellipse(27.5, 9, 2.2, 2.2, 'gold');
    g.ellipse(16, 24, 2.5, 2.2, 'ruby');
    g.ellipse(9, 24, 2, 2, 'sapph');
    g.ellipse(23, 24, 2, 2, 'emer');
};

R.nuke = (g) => {
    mk(g, { cap: ['#fff7cc', '#ffd166', '#e0892b'], stem: ['#ffd8a8', '#ff9f1c', '#c2560c'], base: ['#ff9b6b', '#d9480f', '#7a2a0a'], core: { c: ['#ffffff', '#fff3b0', '#ffd166'] } });
    g.ellipse(16, 25, 13, 4.5, 'base');
    cutBelow(g, 28);
    g.poly([[12, 13], [20, 13], [22, 25], [10, 25]], 'stem');
    g.ellipse(16, 17, 7, 2, 'cap');
    g.ellipse(16, 9, 13, 7.5, 'cap');
    g.ellipse(13, 7, 4, 2.5, 'core');
};

R.trophy = (g) => {
    mk(g, { gold: ['#fff1a3', '#ffd166', '#b8862b'], plinth: ['#8a6448', '#5c3d26', '#3a2414'], star: ['#ffffff', '#fff7cc', '#f0c96c'] });
    ring(g, 7, 9, 3, 5.5, 'gold', (dx) => dx < 1);
    ring(g, 25, 9, 3, 5.5, 'gold', (dx) => dx > -1);
    g.poly([[7, 3], [25, 3], [24, 11], [19, 17], [13, 17], [8, 11]], 'gold');
    g.rect(14, 17, 4, 5, 'gold');
    g.rect(9, 21, 14, 3, 'gold');
    g.rect(7, 24, 18, 5, 'plinth');
    g.poly([[16, 5], [17.5, 9], [21, 9], [18, 11.5], [19, 15], [16, 13], [13, 15], [14, 11.5], [11, 9], [14.5, 9]], 'star');
};

R.hand = (g) => {
    mk(g, { skin: ['#ffe3bd', '#f2cc8f', '#c98d5c'], cuff: ['#fff1a3', '#e8b923', '#9a6b0a'], aura: ['#ffffff', '#e0fbff', '#72efdd'] });
    g.capsule(9, 15, 9, 6, 2.3, 2.3, 'skin');
    g.capsule(13.5, 14, 13.5, 3, 2.4, 2.4, 'skin');
    g.capsule(18, 14, 18.5, 4, 2.4, 2.4, 'skin');
    g.capsule(22.5, 15, 23, 8, 2.2, 2.2, 'skin');
    g.capsule(9, 22, 4, 14, 2.4, 2.4, 'skin');
    g.ellipse(16, 20, 8, 7, 'skin');
    g.rect(10, 25, 13, 4, 'cuff');
    sparkle(g, 27, 3, 'aura');
};

R.target = (g) => {
    mk(g, { ring: ['#fff1a3', '#ffd166', '#b8862b'], tick: ['#ff9b9b', '#f25f6a', '#a8283a'], dot: ['#ffffff', '#ffe1e4', '#f25f6a'] });
    ring(g, 16, 16, 8, 11.5, 'ring');
    g.rect(15, 2, 3, 8, 'tick');
    g.rect(15, 23, 3, 8, 'tick');
    g.rect(2, 15, 8, 3, 'tick');
    g.rect(23, 15, 8, 3, 'tick');
    g.ellipse(16.5, 16.5, 2.5, 2.5, 'dot');
};

R.ufo = (g) => {
    mk(g, { beam: { c: ['rgba(214,255,249,0.8)', 'rgba(150,245,230,0.65)', 'rgba(90,215,200,0.55)'], glow: true }, dome: ['#e0fffa', '#72efdd', '#2fb5a3'], hull: ['#f1f3f5', '#adb5bd', '#5f6870'], light: ['#fff7cc', '#ffd166', '#e09a1a'] });
    g.poly([[11, 19], [21, 19], [27, 30], [5, 30]], 'beam');
    for (const y of [23, 27]) g.line(9, y, 23, y, 'beam', 0);
    g.ellipse(16, 11, 7, 6, 'dome');
    g.ellipse(16, 16, 14, 4.5, 'hull');
    for (const x of [8, 13, 19, 24]) g.rect(x, 16, 2, 2, 'light');
};

// Event groups ---------------------------------------------------------------------------------------

R.event_trade = (g) => {
    mk(g, { sack: ['#c48a55', '#8b5a2b', '#55331a'], tie: ['#fff1a3', '#e8b923', '#9a6b0a'], coin: ['#fff3b0', '#ffd166', '#c5963e'] });
    g.ellipse(16, 21, 10, 8, 'sack');
    g.poly([[10, 4], [22, 4], [19, 11], [13, 11]], 'sack');
    g.rect(11, 11, 10, 3, 'tie');
    g.ellipse(16, 21, 3.5, 3.5, 'coin');
    g.ellipse(5, 26, 3.5, 2.5, 'coin');
    g.ellipse(27, 27, 3.5, 2.5, 'coin');
};

R.event_birth = (g) => {
    mk(g, { wood: ['#d9a66c', '#a0703d', '#6b4523'], blanket: ['#cfe6ff', '#8ec5ff', '#4a8ad6'], skin: ['#ffe3bd', '#f2cc8f', '#c98d5c'], hood: ['#ffd1dc', '#f497b0', '#b85a78'] });
    ring(g, 16, 18, 11, 13, 'wood', (dx, dy) => dy > 6);
    g.poly([[4, 13], [28, 13], [26, 23], [6, 23]], 'wood');
    g.ellipse(17, 13, 9, 3, 'blanket');
    g.ellipse(8, 11, 5, 6, 'hood');
    g.ellipse(11, 12, 3.2, 3.2, 'skin');
    cutBelow(g, 29);
};

R.event_death = (g) => {
    mk(g, { bone: ['#ffffff', '#e9e4d8', '#a89f8c'], jaw: ['#f1ece0', '#d6ceb9', '#988e78'], socket: ['#3a2a20', '#24170f', '#140c08'] });
    g.rect(10, 20, 12, 8, 'jaw');
    g.ellipse(16, 13, 11, 10, 'bone');
    g.ellipse(11.5, 14, 3, 3.5, 'socket');
    g.ellipse(20.5, 14, 3, 3.5, 'socket');
    g.poly([[16, 18], [18, 21], [14, 21]], 'socket');
    for (const x of [12, 15, 18]) g.rect(x, 24, 1, 4, 'socket');
};

R.event_raid = (g) => {
    mk(g, { handle: ['#a0703d', '#6f4e37', '#3f2a1c'], wrap: ['#e9d29a', '#b89a5a', '#7a6232'], outer: [P.FIRE_OUTER, '#c92a3a', '#8f1d27'], mid: [P.FIRE_CORE, P.FIRE_MID, '#d46a00'], core: ['#ffffff', P.FIRE_CORE, '#ffd166'] });
    g.capsule(13, 29, 16, 19, 2.2, 2.8, 'handle');
    g.capsule(16, 20, 16.5, 16, 3.6, 3.8, 'wrap');
    flame(g, 16.5, 16, 4.8, ['outer', 'mid', 'core']);
};

R.event_naval = (g) => {
    mk(g, { hull: ['#c48a55', '#8b5a2b', '#55331a'], mast: ['#8a6448', '#5c3d26', '#3a2414'], sail: ['#ffffff', '#efe8d6', '#b8ab8c'], flag: ['#ff8a8a', '#e63946', '#9b1d27'], sea: ['#7dd3fc', '#3a86c8', '#1d4f80'] });
    g.rect(15, 2, 2, 20, 'mast');
    g.poly([[17, 2], [23, 3.5], [17, 5]], 'flag');
    g.poly([[7, 6], [24, 6], [26, 12], [23, 18], [8, 18], [10, 12]], 'sail');
    g.poly([[2, 19], [30, 19], [26, 26], [6, 26]], 'hull');
    g.rect(6, 21, 20, 1, 'mast');
    g.ellipse(16, 27.5, 14, 2, 'sea');
};

R.event_monster = (g) => {
    mk(g, { gash: ['#ff8a8a', '#d62828', '#8a1414'], core: ['#6e0e0e', '#4a0808', '#2a0404'], lip: ['#ffe1e1', '#ffb3b3', '#ff8a8a'] });
    for (const [x0, y0, x1, y1, r] of [[10, 3, 3, 27, 2.8], [18, 2, 11, 29, 3], [26, 3, 19, 28, 2.8]]) {
        slash(g, x0, y0, x1, y1, r, 'gash');
        slash(g, x0 + 0.6, y0 + 2, x1 + 0.6, y1 - 2, r * 0.4, 'core');
        g.line(x0 - 1, y0 + 5, x0 - 3, y0 + 11, 'lip', 1);
    }
};

R.event_relic = (g) => {
    mk(g, { gold: ['#fff1a3', '#f2c230', '#a8780a'], gem: ['#a8f0ff', '#2ec4d6', '#167a8a'], spark: ['#ffffff', '#fffbe0', '#f6d77a'] });
    g.poly([[7, 4], [25, 4], [23, 12], [16, 16], [9, 12]], 'gold');
    g.rect(14, 15, 4, 8, 'gold');
    g.ellipse(16, 18, 3, 1.5, 'gold');
    g.poly([[9, 28], [23, 28], [19, 22], [13, 22]], 'gold');
    g.poly([[16, 6], [19, 9], [16, 12], [13, 9]], 'gem');
    sparkle(g, 27, 4, 'spark');
};

R.event_tech = (g) => {
    mk(g, { paper: ['#fff8e7', '#f1dfb8', '#c9a878'], roll: ['#f6e7c4', '#d8bd8a', '#9a7d4d'], text: ['#5c8fd6', '#2f5fb0', '#1c3a70'], seal: ['#ff8a8a', '#d62828', '#8a1414'] });
    g.rect(7, 6, 18, 20, 'paper');
    g.capsule(5, 6, 27, 6, 3, 3, 'roll');
    g.capsule(5, 26, 27, 26, 3, 3, 'roll');
    for (const [y, w] of [[11, 12], [15, 12], [19, 8]]) g.rect(10, y, w, 2, 'text');
    g.ellipse(21, 20, 2.5, 2.5, 'seal');
};

R.event_festival = (g) => {
    mk(g, { paper: ['#ff8a8a', '#e63946', '#8f1d27'], glow: ['#fff7cc', '#ffd166', '#ff9f1c'], cap: ['#fff1a3', '#e8b923', '#9a6b0a'], cord: ['#5c3d26'] });
    g.rect(15, 1, 2, 4, 'cord');
    g.rect(11, 4, 10, 3, 'cap');
    g.ellipse(16, 15, 10, 9, 'paper');
    g.ellipse(15, 14, 4.5, 6, 'glow');
    for (const x of [9, 22]) g.line(x, 9, x, 21, 'paper', 2);
    g.rect(11, 23, 10, 3, 'cap');
    g.rect(15, 26, 2, 4, 'paper');
};

R.event_disaster = (g) => {
    mk(g, { ground: ['#b08a63', '#7f5f40', '#4f3823'], rim: ['#d4b08a', '#a07a52', '#6a4c30'], pit: ['#3a2418', '#24150c', '#120a05'], smoke: ['#c9c2bc', '#8d8582', '#5a5452'], ember: ['#fff3b0', '#ff9f1c', '#d9480f'] });
    g.ellipse(17, 11, 5, 4.5, 'smoke');
    g.ellipse(11, 7, 4, 3.5, 'smoke');
    g.ellipse(20, 4, 3, 2.5, 'smoke');
    g.ellipse(16, 23, 14, 6.5, 'ground');
    g.ellipse(16, 22, 10, 4.5, 'rim');
    g.ellipse(16, 22.5, 7, 3, 'pit');
    g.ellipse(16, 23.5, 3, 1, 'ember');
    g.rect(4, 15, 2, 2, 'ember').rect(26, 14, 2, 2, 'ember');
};

R.event_nature = (g) => {
    mk(g, { soil: ['#a0703d', '#6f4e37', '#3f2a1c'], stem: ['#74c69d', '#40916c', '#1b4332'], leaf: ['#d8f8c0', '#95d5b2', '#52b788'] });
    g.ellipse(16, 28, 11, 3.5, 'soil');
    cutBelow(g, 29);
    g.capsule(16, 27, 16, 11, 1.6, 1.2, 'stem');
    g.ellipse(10, 15, 6, 3.5, 'leaf');
    g.ellipse(22, 11, 6, 3.5, 'leaf');
    g.ellipse(16, 6, 3, 4.5, 'leaf');
};

R.event_diplomacy = (g) => {
    mk(g, { env: ['#fffdf5', '#f1e6c8', '#bca878'], flap: ['#f6edd2', '#dccba0', '#a8946a'], seal: ['#ff8a8a', '#d62828', '#8a1414'], ribbon: ['#fff1a3', '#e8b923', '#9a6b0a'] });
    g.rect(3, 8, 26, 18, 'env');
    g.line(3, 25, 13, 17, 'flap', 2).line(28, 25, 19, 17, 'flap', 2);
    g.poly([[3, 8], [29, 8], [16, 19]], 'flap');
    g.poly([[13, 21], [15, 21], [13, 27]], 'ribbon');
    g.poly([[17, 21], [19, 21], [19, 27]], 'ribbon');
    g.ellipse(16, 18, 4.5, 4.5, 'seal');
    g.ellipse(15, 17, 1.5, 1.5, 'seal');
};

/** id -> draw(g); each always finishes with the ink outline. */
export const ICON_RECIPES = Object.freeze(Object.fromEntries(
    Object.entries(R).map(([id, draw]) => [id, (g) => { draw(g); g.outline(); }]),
));
