/**
 * Building sprites (Phase 6): a procedural generator for all 90 building types x 4 races.
 *
 *   sprite = race kit (walls, roof, door, windows, flag, ornaments)
 *          x class massing (footprint w x h -> sprite width w*32; height from the class table)
 *          x per-type signature (a recipe + an authored emblem / yard prop: anvil, sails, books...)
 *
 * 32px-per-tile art drawn at scale 0.5. A sprite is exactly footprint.w * 32 px wide; its bottom
 * row is the footprint's bottom edge; the structure rises at most `height` tiles above it (spec
 * "Công trình và tỉ lệ thực tế"), ground decals (fields, plazas, piers) fill the footprint.
 * Anchor = top-left of the footprint origin tile (ax = 0, ay = sprite.h - footprint.h * 32), so the
 * renderer draws at (b.x * ts, b.y * ts) and sorts by footprintSortY.
 *
 * Variants: era band (tribal / classical / modern: materials, storeys, teal only as an accent),
 * kingdom colour (palette swap of the 'king' ramp: flags, banners, shutters, trims), night windows
 * (palette swap of the window slot), animation frame (flags, sails, fire, smoke: 2 frames),
 * construction stages build0..build2 (foundation -> half walls -> roof frame, with scaffolding) and
 * ruin (broken charred walls and rubble over the same footprint). Legacy 1x1 buildings get a compact
 * one-tile version of their type.
 *
 * Pure data (Node + browser): buildingIndexed() returns the palette-indexed buffer (cached), and
 * compileBuildingSprite() the coloured PixelSprite { w, h, ax, ay, scale, data } for the atlas.
 */

import { Painter, R, SLOT, TAG, buildingPalette, colorize, isGlowSlot } from '../buildingPainter.js';
import { BUILDING_DEFS, BUILDING_FOOTPRINT_CLASS } from '../../building.js';

export const TILE_PX = 32;
const T = TILE_PX;

/** Visual height range in tiles per footprint class (spec table). */
export const CLASS_HEIGHT = Object.freeze({
    prop: [0.5, 1.5],
    tower: [2.5, 4],
    small: [1.5, 2],
    workshopWide: [2, 2.5],
    workshopDeep: [2, 2.5],
    farmland: [0.3, 1.5],
    public: [2.5, 3],
    centre: [3, 4],
    great4: [4, 6],
    great5: [4, 6],
    line: [1, 2],
    hightech3: [3, 5],
    hightech4: [3, 5],
    legacy: [1.25, 1.5],
});

export const BUILDING_STATES = Object.freeze(['complete', 'build0', 'build1', 'build2', 'ruin']);
export const ART_RACES = Object.freeze(['human', 'elf', 'dwarf', 'orc']);
export const ART_ERAS = Object.freeze(['tribal', 'classical', 'modern']);

/** Construction stage (0..2) from build progress (3 milestones). */
export function constructionStage(progress, buildWork) {
    const t = buildWork > 0 ? progress / buildWork : 0;
    return t < 1 / 3 ? 0 : t < 2 / 3 ? 1 : 2;
}

// --- helpers ------------------------------------------------------------------------------

function hash(a, b = 0, c = 0) {
    let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

function strHash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// --- authored emblems (7x7 shop signs) -----------------------------------------------------

const EMBLEM_CHARS = {
    o: SLOT.ink, k: R.dark[1],
    M: R.metal[0], m: R.metal[1], n: R.metal[2],
    G: R.gold[0], g: R.gold[1], j: R.gold[2],
    W: R.wood[0], w: R.wood[1], u: R.wood[2],
    C: R.cloth[0], c: R.cloth[1],
    Q: R.king[0], r: R.king[1], q: R.king[2],
    b: R.bone[0], B: R.bone[2],
    L: R.leaf[0], l: R.leaf[1], v: R.leaf[2],
    F: R.fire[0], f: R.fire[1],
    t: R.teal[1], T: R.teal[0],
    a: R.glass[0], s: R.stone[1], S: R.stone[0], y: R.crop[1], Y: R.crop[0],
    h: R.hide[1], x: R.water[1], p: R.marble[0],
};

export const EMBLEMS = Object.freeze({
    anvil: ['.......', 'MMMMMm.', '.mmmmmn', '..mmm..', '...m...', '..mmm..', '.nnnnn.'],
    gear: ['...m...', '.mMmmm.', '.mm.mm.', 'mM...mm', '.mm.mn.', '.mmmnn.', '...n...'],
    books: ['.......', 'r.Q.y..', 'r.Q.y.l', 'r.Q.y.l', 'r.Q.y.l', 'r.Q.y.l', 'uuuuuuu'],
    scroll: ['.CCCCC.', 'Cc...cC', '.c.oo.c', '.c....c', '.c.oo.c', 'Cc...cC', '.CCCCC.'],
    cross: ['..QQ...', '..rr...', 'QQrrrr.', 'rrrrrq.', '..rq...', '..rq...', '.......'],
    coin: ['..ggg..', '.gGGGg.', 'gGgjgGj', 'gGjgjGj', 'gGgjgGj', '.gjjjj.', '..jjj..'],
    mug: ['.CCC...', 'CCCC...', 'wWww.w.', 'wyyw..w', 'wyyw..w', 'wyyw.w.', '.uuu...'],
    bread: ['.......', '..YYY..', '.YyyyY.', 'YyYyYyy', 'yyyyyyj', '.jjjjj.', '.......'],
    potion: ['...u...', '...C...', '..aaa..', '.arrra.', '.rQrrq.', '.rrrqq.', '..qqq..'],
    fish: ['.......', '.....m.', '.MMMm.n', 'MoMmmmn', '.mmmn.n', '.....n.', '.......'],
    antler: ['u.u.u.u', 'w.w.w.w', '.ww.ww.', '..w.w..', '..bbb..', '..bBb..', '...B...'],
    hammer: ['.mmmm..', '.MMmm..', '...u...', '...w...', '...w...', '...w...', '...u...'],
    leaf: ['....lL.', '...lLL.', '..lLlv.', '.lLlv..', '.llv...', 'v.v....', '.......'],
    eye: ['.......', '..ooo..', '.oCCCo.', 'oCCtCCo', '.oCCCo.', '..ooo..', '.......'],
    star: ['...G...', '...g...', 'GggGggG', '.ggGgg.', '..g.g..', '.g...g.', '.......'],
    mask: ['.......', '.CCCCC.', 'CoCCoC.', 'CCCCCCc', '.CoooC.', '..CCc..', '.......'],
    swords: ['M.....M', '.m...m.', '..m.m..', '...m...', '..u.u..', '.u...u.', 'g.....g'],
    shield: ['.QQQQQ.', 'QrrGrrq', 'QrGGGrq', 'QrrGrrq', '.rrrrq.', '..rrq..', '...q...'],
    key: ['..ggg..', '.g...g.', '.g...g.', '..ggg..', '...g...', '...gg..', '...gj..'],
    wheat: ['.Y.Y.Y.', 'YyYyYy.', '.y.y.y.', '..yyy..', '...y...', '...y...', '..yjy..'],
    flask: ['..aaa..', '...a...', '...a...', '..ata..', '.atTta.', 'atttttt', '.ttttt.'],
    bolt: ['....GG.', '...GG..', '..GGg..', '.GGGGG.', '...gg..', '..gg...', '.gg....'],
    horse: ['..w....', '.wWw...', 'wWwwww.', '...wwww', '...w..w', '...w..w', '.......'],
    bell: ['...g...', '..GGg..', '..Ggg..', '.GGggg.', '.Ggggj.', 'jjjjjjj', '...j...'],
    hide: ['h.....h', '.hhhhh.', '.hhhhh.', 'hhhhhhh', '.hhhhh.', '.hhhhh.', 'h.....h'],
    pot: ['..sss..', '.s...s.', '.sSSss.', 'sSSssss', 'sSsssss', '.sssss.', '..sss..'],
    crest: ['.QQQQQ.', 'QrrrrrQ', 'QrGrGrq', 'QrrGrrq', '.rrrrq.', '..rrq..', '...q...'],
    music: ['...ooo.', '...o.o.', '...o.o.', '...o.o.', '.ooo.o.', 'oooooo.', '.oo....'],
    globe: ['..xxx..', '.xlxxx.', 'xllxlxx', 'xxlxllx', 'xxxxlxx', '.xxlxx.', '..xxx..'],
    tooth: ['b.....b', 'bb...bb', '.bb.bb.', '..bbb..', '.......', '.......', '.......'],
    hourglass: ['jjjjjjj', '.a...a.', '..aya..', '...y...', '..aya..', '.ayyya.', 'jjjjjjj'],
    flower: ['..r.r..', '.rQrQr.', '..rGr..', '.rQrQr.', '..rlr..', '...l...', '..lll..'],
    wave: ['.......', '..xx...', '.x..x.x', 'x....x.', '.......', 'xx.xx.x', '..x..x.'],
    sun: ['G..G..G', '.G.G.G.', '..ggg..', 'GGgGgGG', '..ggg..', '.G.G.G.', 'G..G..G'],
    ship: ['...w...', '...CC..', '...CCC.', '...w...', 'wwwwwww', '.uuuuu.', '.......'],
    pickaxe: ['.mmmmm.', 'm..w..m', '...w...', '...w...', '...w...', '...w...', '...u...'],
});

function drawEmblem(P, name, x, y) {
    const rows = EMBLEMS[name];
    if (!rows) return;
    for (let j = 0; j < rows.length; j++) {
        for (let i = 0; i < rows[j].length; i++) {
            const c = rows[j][i];
            if (c !== '.') P.set(x + i, y + j, EMBLEM_CHARS[c]);
        }
    }
}

/** Hanging shop sign: bracket + 9x9 board with a 7x7 emblem. (x, y) = top-left of the board. */
function sign(g, name, x, y) {
    const { P } = g;
    if (!name) return;
    const t = P.t;
    P.t = TAG.deco;
    P.hline(x + 1, x + 7, y - 2, R.wood[2]);
    P.set(x + 2, y - 1, R.wood[2]); P.set(x + 6, y - 1, R.wood[2]);
    P.box(x, y, 9, 9, R.cloth);
    drawEmblem(P, name, x + 1, y + 1);
    P.t = t;
}

// --- race kits ----------------------------------------------------------------------------

/** Wall height fraction (of wall + roof) per race and era. */
function wallFrac(g) {
    const { race, era } = g;
    if (race === 'dwarf') return 0.66;
    if (race === 'orc') return era === 'modern' ? 0.5 : 0.4;
    if (race === 'elf') return 0.48;
    return era === 'modern' ? 0.6 : 0.52;
}

/** Wall body with era / race texture. */
function kitWall(g, x, y, w, h) {
    const { P, race, era } = g;
    if (w <= 0 || h <= 0) return;
    if (race === 'human') {
        if (era === 'tribal') {
            P.box(x, y, w, h, R.wall);
            P.texture(x, y, w, h, (i, j) => (j % 4 === 3 ? R.wall[2] : j % 4 === 0 && i > 0 && i < w - 1 ? R.wall[0] : 0));
            P.texture(x, y, w, h, (i, j) => ((i === 0 || i === w - 1) && j % 4 === 1 ? R.wood[2] : 0));
        } else {
            const brick = Math.max(3, Math.round(h * (era === 'modern' ? 0.3 : 0.38)));
            P.box(x, y, w, h - brick, era === 'modern' ? R.wall : R.wall, { bottom: false });
            P.box(x, y + h - brick, w, brick, R.wall2, { top: false });
            P.texture(x, y + h - brick, w, brick, (i, j) => (j % 3 === 2 || (i + (Math.floor(j / 3) % 2) * 3) % 6 === 0 ? R.wall2[2] : 0));
            if (era === 'classical') {
                // Timber frame: posts, a beam above the brick, a brace per bay
                const top = y, bot = y + h - brick - 1;
                P.hline(x, x + w - 1, bot, R.wood[2]);
                for (let px = x; px < x + w; px += 12) {
                    P.vline(px, top, bot, R.wood[1]);
                    if (px + 12 < x + w && bot - top > 5) P.line(px + 1, bot - 1, px + 6, top + 1, R.wood[2]);
                }
                P.vline(x + w - 1, top, bot, R.wood[2]);
            } else {
                P.texture(x, y, w, h - brick, (i, j) => (j % 5 === 4 || (j % 10 < 5 ? i % 8 === 0 : i % 8 === 4) ? R.wall[2] : 0));
                P.hline(x, x + w - 1, y + h - brick - 1, R.stone[0]);
                P.vline(x, y, y + h - 1, R.wall2[1]); P.vline(x + w - 1, y, y + h - 1, R.wall2[2]);
            }
        }
    } else if (race === 'elf') {
        if (era === 'tribal') {
            P.box(x, y, w, h, R.wall);
            P.texture(x, y, w, h, (i, j) => (i % 3 === 2 ? R.wall[2] : (i + j) % 6 === 0 ? R.wall2[0] : 0));
        } else {
            P.box(x, y, w, h, R.wall);
            P.texture(x, y, w, h, (i, j) => (j % 6 === 5 && (i + j) % 9 > 2 ? R.wall[2] : 0));
            // Living-wood pillars curling at the top
            for (const px of [x, x + w - 3]) {
                P.box(px, y, 3, h, R.wall2, { top: false });
                P.set(px + (px === x ? 3 : -1), y + 1, R.wall2[1]);
                P.set(px + (px === x ? 4 : -2), y + 2, R.wall2[2]);
            }
            // Vines along the base
            for (let i = 0; i < w; i += 2) if (hash(i, g.seed, 3) > 0.45) P.set(x + i, y + h - 1 - Math.floor(hash(i, g.seed) * 3), R.leaf[hash(i, 7) > 0.5 ? 0 : 1]);
        }
    } else if (race === 'dwarf') {
        P.box(x, y, w, h, R.wall);
        const bw = era === 'tribal' ? 6 : 8;
        P.texture(x, y, w, h, (i, j) => {
            const row = Math.floor(j / 4);
            const off = (row % 2) * (bw >> 1) + (era === 'tribal' ? Math.floor(hash(row, g.seed) * 3) : 0);
            if (j % 4 === 3) return R.wall[2];
            if ((i + off) % bw === 0) return R.wall[2];
            if (j % 4 === 0 && (i + off) % bw === 1) return R.wall[0];
            return 0;
        });
        if (era !== 'tribal') {
            // Bronze bands with rivets
            const by = y + Math.floor(h * 0.35);
            P.hline(x, x + w - 1, by, R.metal[1]);
            if (era === 'modern') { P.hline(x, x + w - 1, by + 1, R.metal[2]); P.hline(x, x + w - 1, y + h - 3, R.wall2[1]); }
            for (let i = 2; i < w - 1; i += 6) P.set(x + i, by, R.metal[0]);
        }
    } else {
        // Orc: palisade logs (tribal / classical) or iron plates (modern)
        if (era === 'modern') {
            P.box(x, y, w, h, R.wall);
            P.texture(x, y, w, h, (i, j) => (i % 10 === 9 || j % 8 === 7 ? R.wall[2] : (i % 10 === 1 && j % 8 === 1) || (i % 10 === 7 && j % 8 === 1) ? R.metal[0] : hash(i >> 2, j >> 2, g.seed) > 0.86 ? R.roof[2] : 0));
        } else {
            P.rect(x, y, w, h, R.wall[1]);
            for (let i = 0; i < w; i++) {
                const k = i % 3;
                const s = k === 0 ? R.wall[0] : k === 2 ? R.wall[2] : R.wall[1];
                P.vline(x + i, y + (k === 1 ? 0 : 1) + (hash(Math.floor(i / 3), g.seed) > 0.5 ? 1 : 0), y + h - 1, s);
            }
            P.hline(x, x + w - 1, y + Math.floor(h * 0.4), R.wall2[2]); // lashing
            for (let i = 4; i < w - 4; i += 11) P.box(x + i, y + 2, 5, Math.max(3, Math.floor(h * 0.3)), R.wall2); // hide patches
        }
    }
}

/** Roof over [x0, x1] from yb (eave row) up to yt. */
function kitRoof(g, x0, x1, yb, yt, o = {}) {
    const { P, race, era } = g;
    const w = x1 - x0 + 1;
    const H = yb - yt + 1;
    if (H <= 1 || w <= 2) return;
    if (race === 'human') {
        if (era === 'modern' && !o.pitched) {
            // Mansard: steep slate sides, flat leads, parapet + dormers
            const steep = Math.max(3, Math.min(H - 1, Math.round(H * 0.75)));
            P.poly([[x0, yb + 1], [x1 + 1, yb + 1], [x1 - 2, yb - steep + 1], [x0 + 3, yb - steep + 1]], R.roof);
            P.texture(x0, yb - steep + 1, w, steep, (i, j) => (j % 3 === 2 ? R.roof[2] : 0));
            P.hline(x0 + 3, x1 - 2, yb - steep, R.roof2[0]);
            if (H > steep + 1) P.box(x0 + 4, yt, w - 8, H - steep, R.roof2);
            for (let dx = x0 + 6; dx + 6 < x1 - 3; dx += 14) {
                const dy = yb - steep + 2;
                P.box(dx, dy, 6, Math.min(6, steep - 1), R.wall);
                P.rect(dx + 2, dy + 2, 2, Math.min(3, steep - 3), SLOT.win);
            }
            P.hline(x0, x1, yb, R.roof2[2]);
            return;
        }
        // Hip roof: left hip face lit, front slope mid, right hip face shaded
        const inset = Math.max(2, Math.min(o.pitched ? Math.floor(w * 0.34) : 12, Math.floor(w * 0.24), Math.round(H * 0.75)));
        for (let y = yt; y <= yb; y++) {
            const t = (y - yt) / Math.max(1, H - 1);
            const l = Math.round(x0 + inset * (1 - t));
            const r = Math.round(x1 - inset * (1 - t));
            const hip = Math.max(1, Math.round(inset * (1 - t) * 0.9) + 1);
            for (let x = l; x <= r; x++) {
                let s = R.roof[1];
                if (x < l + hip) s = R.roof[0];
                else if (x > r - hip) s = R.roof[2];
                if (era === 'tribal') {
                    if (s === R.roof[1] && (x * 7 + (y >> 1)) % 5 === 0) s = R.roof[2];
                } else if ((yb - y) % 3 === 2 && s === R.roof[1]) s = R.roof[2];
                else if ((yb - y) % 3 === 0 && s === R.roof[1] && (x + ((yb - y) % 6 === 0 ? 2 : 0)) % 4 === 0) s = R.roof[2];
                P.set(x, y, s);
            }
        }
        P.hline(Math.round(x0 + inset), Math.round(x1 - inset), yt, era === 'tribal' ? R.roof2[0] : R.roof[0]);
        P.hline(x0, x1, yb, era === 'tribal' ? R.roof2[1] : R.roof2[2]);
        if (era === 'tribal') for (let x = x0; x <= x1; x += 2) P.set(x, yb + 1, R.roof2[1]); // ragged thatch fringe
        return;
    }
    if (race === 'elf') {
        // Curved leaf dome (one or several), leaf-scale texture, gold trim, spire curl
        const domes = o.domes || Math.max(1, Math.round(w / 64));
        const dw = w / domes;
        for (let d = 0; d < domes; d++) {
            const cx = x0 + dw * (d + 0.5);
            const rx = dw / 2 + (domes > 1 ? 1 : 0);
            const ry = d === Math.floor(domes / 2) || domes === 1 ? H : Math.max(3, Math.round(H * 0.72));
            P.ellipse(cx, yb + 1, rx, ry, R.roof, true);
        }
        P.texture(x0, yt, w, H, (i, j, s) => (s >= R.roof[0] && s <= R.roof[2] && (i + (j % 2) * 2) % 4 === 0 && j % 2 === 0 ? (s === R.roof[2] ? R.leaf[2] : R.roof[0]) : 0));
        P.hline(x0 + 1, x1 - 1, yb, R.roof2[1]);
        if (era !== 'tribal') {
            const cx = Math.round(x0 + w / 2);
            P.set(cx, yt, R.roof2[0]); P.set(cx, yt + 1, R.roof2[1]);
            if (era === 'modern') P.set(cx, yt, R.teal[1]);
        }
        return;
    }
    if (race === 'dwarf') {
        // Low heavy slab roof with a bronze-capped parapet; the hill behind does the rest
        const sh = Math.max(3, Math.min(H, 7));
        P.poly([[x0, yb + 1], [x1 + 1, yb + 1], [x1 - 1, yb - sh + 1], [x0 + 2, yb - sh + 1]], R.roof);
        P.texture(x0, yb - sh + 1, w, sh, (i, j) => (j % 3 === 2 ? R.roof[2] : 0));
        for (let x = x0 + 2; x < x1 - 1; x += 5) P.rect(x, yb - sh - 1, 3, 2, R.roof[1]);
        P.hline(x0, x1, yb, R.roof2[era === 'tribal' ? 1 : 1]);
        return;
    }
    // Orc: steep hide tent peaks with stitches, crossed poles and bone spikes
    const peaks = o.peaks || Math.max(1, Math.round(w / 34));
    const pw = w / peaks;
    for (let p = 0; p < peaks; p++) {
        const l = x0 + pw * p, r = l + pw;
        const cx = (l + r) / 2;
        const ph = p % 2 === 1 && peaks > 2 ? Math.round(H * 0.8) : H;
        const apex = yb - ph + 3;
        P.poly([[l - 1, yb + 1], [r + 1, yb + 1], [cx + 1, apex], [cx - 1, apex]], R.roof);
        for (let y = apex + 2; y <= yb; y += 4) {
            const t = (y - apex) / Math.max(1, yb - apex);
            P.set(cx - (cx - l) * t * 0.5, y, R.roof2[0]);
            P.set(cx + (r - cx) * t * 0.5, y, R.roof2[0]);
        }
        P.line(cx - 3, apex - 2, cx + 1, apex + 2, R.wood[1]);
        P.line(cx + 3, apex - 2, cx - 1, apex + 2, R.wood[2]);
        P.set(cx - 1, apex - 1, R.bone[0]);
        if (H > 10) { P.set(l + 1, yb - 1, R.bone[0]); P.set(l, yb - 2, R.bone[1]); }
    }
    P.hline(x0, x1, yb, R.roof2[1]);
}

/** Door centred at cx with its bottom on yb. */
function kitDoor(g, cx, yb, scale = 1) {
    const { P, race } = g;
    const t = P.t;
    P.t = TAG.wall;
    if (race === 'dwarf') {
        const w = Math.round(9 * scale), h = Math.round(10 * scale);
        const x = Math.round(cx - w / 2);
        P.box(x - 2, yb - h - 2, w + 4, h + 2, R.stone);
        P.rect(x, yb - h + 1, w, h, R.dark[1]);
        P.hline(x + 1, x + w - 2, yb - h, R.dark[1]);
        P.rect(x + 1, yb - h + 2, w - 2, h - 2, R.wood[1]);
        for (let y = yb - h + 3; y < yb; y += 3) P.hline(x + 1, x + w - 2, y, R.metal[1]);
        P.set(x + 1, yb - h - 2, R.stone[0]); P.set(x + w - 2, yb - h - 2, R.stone[2]);
        P.set(Math.round(cx), yb - h - 1, R.metal[0]); // keystone stud
    } else if (race === 'orc') {
        const w = Math.round(8 * scale), h = Math.round(9 * scale);
        const x = Math.round(cx - w / 2);
        P.poly([[x, yb + 1], [x + w, yb + 1], [x + w / 2 + 1, yb - h], [x + w / 2 - 1, yb - h]], R.dark[1]);
        P.line(x + w / 2 - 1, yb - h, x + 1, yb, R.hide[0]);
        P.line(x + w / 2 + 1, yb - h, x + w - 1, yb, R.hide[2]);
        P.set(x - 1, yb - h + 2, R.bone[0]); P.set(x + w, yb - h + 2, R.bone[0]); // tusks
        P.set(x - 1, yb - h + 3, R.bone[1]); P.set(x + w, yb - h + 3, R.bone[1]);
    } else if (race === 'elf') {
        const w = Math.round(7 * scale), h = Math.round(10 * scale);
        const x = Math.round(cx - w / 2);
        P.ellipse(cx, yb - h + w / 2, w / 2 + 1, w / 2 + 1, R.wall2, true);
        P.rect(x - 1, yb - h + Math.floor(w / 2), w + 2, h - Math.floor(w / 2) + 1, R.wall2[1]);
        P.ellipse(cx, yb - h + w / 2 + 1, w / 2 - 0.5, w / 2, R.wood, true);
        P.rect(x, yb - h + Math.floor(w / 2) + 1, w, h - Math.floor(w / 2), R.wood[1]);
        P.vline(Math.round(cx), yb - h + 2, yb, R.wood[2]);
        P.set(x + 1, yb - Math.floor(h / 2), R.king[1]); // ribbon
    } else {
        const w = Math.round(7 * scale), h = Math.round(10 * scale);
        const x = Math.round(cx - w / 2);
        P.box(x - 1, yb - h, w + 2, h + 1, g.era === 'tribal' ? R.wood : R.stone);
        P.rect(x, yb - h + 2, w, h - 1, R.wood[1]);
        P.hline(x + 1, x + w - 2, yb - h + 1, R.wood[1]);
        for (let i = 1; i < w; i += 2) P.vline(x + i, yb - h + 3, yb, R.wood[2]);
        P.set(x + w - 2, yb - Math.floor(h / 2), R.metal[0]); // handle
    }
    P.t = TAG.ground;
    P.hline(Math.round(cx - 4 * scale), Math.round(cx + 4 * scale), yb + 1, R.stone[1]); // step
    P.t = t;
}

/** Window with top-left at (x, y). */
function kitWindow(g, x, y, big = false) {
    const { P, race, era } = g;
    if (race === 'elf') {
        const r = big ? 3 : 2.5;
        P.ellipse(x + r, y + r, r + 1, r + 1, R.roof2[1]);
        P.ellipse(x + r, y + r, r, r, SLOT.win);
        P.set(x + Math.floor(r) - 1, y + Math.floor(r) - 1, R.glass[0]);
        return;
    }
    if (race === 'dwarf') {
        const h = big ? 7 : 5;
        P.rect(x, y + 1, 4, h, R.metal[1]);
        P.rect(x + 1, y, 2, 1, R.metal[1]);
        P.rect(x + 1, y + 1, 2, h - 1, SLOT.win);
        return;
    }
    if (race === 'orc') {
        P.rect(x, y, 5, 5, R.wood[2]);
        P.rect(x + 1, y + 1, 3, 3, SLOT.win);
        P.set(x + 2, y + 2, R.wood[1]);
        return;
    }
    const w = big ? 6 : 5, h = big ? 8 : 6;
    P.rect(x - 1, y, 1, h, R.king[1]); // shutters
    P.rect(x + w, y, 1, h, R.king[2]);
    P.rect(x, y, w, h, era === 'tribal' ? R.wood[2] : R.wood[1]);
    P.rect(x + 1, y + 1, w - 2, h - 2, SLOT.win);
    if (era !== 'tribal') { P.vline(x + Math.floor(w / 2), y + 1, y + h - 2, R.wood[1]); P.set(x + 1, y + 1, R.glass[1]); }
    P.hline(x - 1, x + w, y + h, R.stone[0]); // sill
}

/** Kingdom flag / banner on a pole standing on (x, yb), pole height ph. Frame waves the cloth. */
function kitFlag(g, x, yb, ph) {
    const { P, race, frame } = g;
    const t = P.t;
    P.t = TAG.deco;
    const top = yb - ph;
    P.vline(x, top, yb, race === 'dwarf' ? R.metal[2] : race === 'elf' ? R.roof2[1] : R.wood[2]);
    const f = frame & 1;
    if (race === 'elf') {
        for (let i = 0; i < 9; i++) { const y = top + 1 + Math.floor(i / 3) + (i % 4 === (f ? 1 : 3) ? 1 : 0); P.set(x + 1 + i, y, R.king[i < 3 ? 0 : 1]); P.set(x + 1 + i, y + 1, i < 6 ? R.king[1] : 0); }
        P.set(x, top - 1, R.gold[0]);
    } else if (race === 'dwarf') {
        P.hline(x - 3, x + 3, top + 1, R.metal[1]);
        P.box(x - 3, top + 2, 7, 7, R.king);
        P.set(x, top + 4, R.metal[0]); P.set(x - 1, top + 5, R.metal[0]); P.set(x + 1, top + 5, R.metal[0]);
        P.set(x - 3 + (f ? 0 : 6), top + 9, R.king[2]);
    } else if (race === 'orc') {
        for (let i = 0; i < 7; i++) {
            const len = 6 - (i % 3 === 1 ? 2 : 0) - (f && i > 4 ? 1 : 0);
            P.vline(x + 1 + i, top + 1 + (f && i % 2 ? 1 : 0), top + len, R.king[i < 2 ? 0 : i > 5 ? 2 : 1]);
        }
        P.set(x + 3, top + 3, R.bone[0]); P.set(x + 4, top + 3, R.bone[0]); P.set(x + 3, top + 4, R.bone[1]);
        P.set(x, top - 1, R.bone[0]);
    } else {
        for (let i = 0; i < 8; i++) {
            const dy = (f ? (i >> 1) % 2 : ((i + 2) >> 1) % 2);
            P.vline(x + 1 + i, top + 1 + dy, top + 5 + dy, R.king[i === 0 ? 0 : i === 7 ? 2 : 1]);
        }
        P.hline(x + 2, x + 6, top + 3 + (f ? 0 : 1), R.king[0]);
        P.set(x, top - 1, R.gold[1]);
    }
    P.t = t;
}

/** Small race ornament centred on (x, y). */
function kitOrnament(g, x, y) {
    const { P, race } = g;
    const t = P.t;
    P.t = TAG.deco;
    if (race === 'elf') {
        P.vline(x, y - 3, y - 2, R.roof2[1]);
        P.box(x - 1, y - 1, 3, 3, R.roof2);
        P.set(x, y, R.glow[1]);
    } else if (race === 'dwarf') {
        P.box(x - 2, y - 2, 5, 5, R.metal);
        P.set(x, y, R.king[1]); P.set(x - 1, y, R.king[1]); P.set(x, y - 1, R.king[0]);
    } else if (race === 'orc') {
        P.ellipse(x, y - 1, 2.5, 2, R.bone);
        P.set(x - 1, y - 1, R.dark[2]); P.set(x + 1, y - 1, R.dark[2]);
        P.hline(x - 1, x + 1, y + 1, R.bone[1]);
    } else {
        P.rect(x - 3, y, 7, 2, R.wood[1]);
        for (let i = -3; i <= 3; i += 2) P.set(x + i, y - 1, i % 4 === 1 ? R.king[0] : R.leaf[0]);
    }
    P.t = t;
}

/** Chimney (human / dwarf / orc smoke hole) with a 2-frame smoke puff. */
function chimney(g, x, yb, h) {
    const { P, race, frame } = g;
    const t = P.t;
    P.t = TAG.roof;
    if (race === 'orc') {
        P.rect(x, yb - 1, 4, 2, R.dark[1]);
    } else if (race !== 'elf') {
        P.box(x, yb - h, 5, h, race === 'dwarf' ? R.stone : R.wall2);
        P.hline(x - 1, x + 5, yb - h, race === 'dwarf' ? R.metal[1] : R.stone[1]);
        if (race === 'dwarf') P.set(x + 2, yb - h + 1, R.fire[1]);
    }
    P.t = TAG.fx;
    const sy = yb - h - 3;
    if (sy > 2) {
        P.ellipse(x + 2 + (frame ? 1 : 0), sy, 2.2, 1.8, R.smoke);
        if (sy > 6) P.ellipse(x + 4 + (frame ? 0 : 1), sy - 4, 1.6, 1.4, R.smoke);
    }
    P.t = t;
}

/** Race "backdrop": dwarves dig into a grassy hill behind the building. */
function kitBackdrop(g, x, w, wallTop, top) {
    const { P, race } = g;
    if (race !== 'dwarf') return;
    const t = P.t;
    P.t = TAG.roof;
    const cx = x + w / 2;
    const base = wallTop + 4;
    const ry = Math.max(4, base - top);
    P.ellipse(cx, base, w / 2 + 3, ry, R.stone, true);
    // Grass cap over the upper part of the mound
    P.texture(Math.floor(cx - w / 2 - 4), top, w + 8, ry + 1, (i, j, s) => (s >= R.stone[0] && s <= R.stone[2] && j < Math.max(3, ry * 0.35) + hash(i, g.seed, 5) * 2 ? (j < 1 ? R.grass[0] : j > ry * 0.3 ? R.grass[2] : R.grass[1]) : 0));
    P.t = t;
}

export const RACE_KITS = Object.freeze({ wallFrac, wall: kitWall, roof: kitRoof, door: kitDoor, window: kitWindow, flag: kitFlag, ornament: kitOrnament, chimney, backdrop: kitBackdrop });

// --- massing ------------------------------------------------------------------------------

/** Ground plate over a rectangle (yard dirt / paving / grass), with a darker rim. */
function plate(g, x, y, w, h, ramp = R.yard, rim = true) {
    const { P } = g;
    const t = P.t;
    P.t = TAG.ground;
    P.rect(x, y, w, h, ramp[1]);
    if (rim) {
        P.hline(x, x + w - 1, y, ramp[0]);
        P.vline(x, y, y + h - 1, ramp[0]);
        P.hline(x, x + w - 1, y + h - 1, ramp[2]);
        P.vline(x + w - 1, y, y + h - 1, ramp[2]);
    }
    for (let j = 1; j < h - 1; j += 3) for (let i = 1 + (j % 2); i < w - 1; i += 5) if (hash(i, j, g.seed) > 0.6) P.set(x + i, y + j, ramp[hash(j, i) > 0.5 ? 0 : 2]);
    P.t = t;
}

/** Paved plaza plate (race material) */
function paving(g, x, y, w, h) {
    const { P, race } = g;
    const ramp = race === 'elf' ? R.marble : race === 'dwarf' ? R.stone : race === 'orc' ? R.yard : R.stone;
    plate(g, x, y, w, h, ramp, true);
    const t = P.t;
    P.t = TAG.ground;
    P.texture(x + 1, y + 1, w - 2, h - 2, (i, j) => (race === 'orc' ? 0 : (j % 8 === 7 && i % 2 === 0) || ((i + (Math.floor(j / 8) % 2) * 5) % 10 === 0 && j % 2 === 0) ? ramp[2] : (j % 8 === 0 && i % 10 === 1) ? ramp[0] : 0));
    P.t = t;
}

/** Kingdom banner hanging on a wall: rod + 4x7 cloth. */
function wallBanner(g, x, y, len = 7) {
    const { P } = g;
    const t = P.t;
    P.t = TAG.deco;
    P.hline(x - 1, x + 4, y, R.wood[2]);
    P.box(x, y + 1, 4, len, R.king);
    P.set(x + 1, y + len + 1, R.king[2]); P.set(x + 2, y + len + 1, R.king[2]);
    if (g.era !== 'tribal') P.hline(x, x + 3, y + 2, R.gold[1]);
    P.t = t;
}

/**
 * One building mass standing on the ground line: (backdrop) + walls + windows + door + roof.
 * x, w: wall extent; top: highest roof row. Options: door (x centre), doorScale, wallFrac,
 * windows (false to skip), emblem (sign), chimney (x offset from left or null), banner, roof {}.
 */
function body(g, x, w, top, o = {}) {
    const { P } = g;
    const yb = (o.yb ?? g.by - 1);
    const total = yb - top + 1;
    const wallH = clamp(Math.round(total * (o.wallFrac ?? wallFrac(g))), 6, Math.max(6, total - 3));
    const wallTop = yb - wallH + 1;
    if (o.backdrop !== false) kitBackdrop(g, x, w, wallTop, top);
    P.t = TAG.ground;
    P.rect(x - 1, yb, w + 2, 1, R.stone[2]);
    P.t = TAG.wall;
    kitWall(g, x, wallTop, w, wallH - 1);
    P.texture(x, wallTop, w, 1, () => R.dark[0]); // eave shadow
    // Windows: one or two rows, skipping the door and the sign
    if (o.windows !== false && wallH >= 12) {
        const rows = wallH >= 30 ? 2 : 1;
        const big = !!o.bigWindows;
        for (let r = 0; r < rows; r++) {
            const wy = wallTop + 4 + r * 13;
            if (wy + 7 > yb - 2) break;
            for (let wx = x + 5; wx + 6 < x + w - 3; wx += o.winStep || 12) {
                if (o.door != null && Math.abs(wx + 3 - o.door) < 9 * (o.doorScale || 1) && r === rows - 1) continue;
                if (o.emblem && r === 0 && wx + 6 >= o.door + 6 && wx <= o.door + 16) continue;
                kitWindow(g, wx, wy, big);
            }
        }
    }
    if (o.door != null) kitDoor(g, o.door, yb - 1, o.doorScale || 1);
    if (o.emblem && o.door != null) sign(g, o.emblem, Math.min(x + w - 11, o.door + Math.round(6 * (o.doorScale || 1))), Math.max(wallTop + 3, yb - 16));
    if (o.banner !== false && w >= 20 && wallH >= 12) wallBanner(g, x + w - 7, wallTop + 2, Math.min(7, wallH - 6));
    P.t = TAG.roof;
    const ov = o.overhang ?? 2;
    kitRoof(g, x - ov, x + w - 1 + ov, wallTop - 1, top, o.roof || {});
    if (o.chimney != null && g.race !== 'elf') chimney(g, x + o.chimney, wallTop - 2, Math.min(8, Math.max(3, Math.round((wallTop - top) * 0.6))));
    const b = { x, w, yb, wallTop, top, wallH };
    g.bodies.push(b);
    return b;
}

// --- yard props (authored procedural micro-scenes) ----------------------------------------

/** Draws a yard prop with its bottom-left at (x, yb); returns its width. */
function prop(g, name, x, yb) {
    const { P, frame } = g;
    const t = P.t;
    P.t = TAG.deco;
    let w = 10;
    switch (name) {
        case 'logs':
            for (let i = 0; i < 3; i++) P.ellipse(x + 2.5 + i * 5, yb - 2, 2.6, 2.6, R.wood);
            for (let i = 0; i < 2; i++) P.ellipse(x + 5 + i * 5, yb - 6.5, 2.6, 2.6, R.wood);
            P.ellipse(x + 7.5, yb - 11, 2.6, 2.6, R.wood);
            for (const [cx, cy] of [[2, 2], [7, 2], [12, 2], [5, 7], [10, 7], [7, 11]]) P.set(x + cx, yb - cy, R.crop[0]);
            w = 15; break;
        case 'barrels':
            for (let i = 0; i < 2; i++) {
                P.box(x + i * 6, yb - 7, 5, 7, R.wood);
                P.hline(x + i * 6, x + i * 6 + 4, yb - 5, R.metal[2]);
                P.hline(x + i * 6, x + i * 6 + 4, yb - 2, R.metal[2]);
            }
            P.box(x + 3, yb - 13, 5, 6, R.wood); P.hline(x + 3, x + 7, yb - 11, R.metal[2]);
            w = 11; break;
        case 'crates':
            P.box(x, yb - 7, 7, 7, R.wood); P.line(x, yb - 7, x + 6, yb - 1, R.wood[2]);
            P.box(x + 7, yb - 6, 6, 6, R.wood); P.line(x + 7, yb - 1, x + 12, yb - 6, R.wood[2]);
            P.box(x + 3, yb - 13, 6, 6, R.wood); P.line(x + 3, yb - 13, x + 8, yb - 8, R.wood[2]);
            w = 13; break;
        case 'sacks':
            for (let i = 0; i < 3; i++) P.ellipse(x + 3 + i * 4.5, yb - 3, 2.8, 3, R.cloth);
            P.ellipse(x + 5.5, yb - 7, 2.8, 3, R.cloth); P.ellipse(x + 10, yb - 7, 2.8, 3, R.cloth);
            P.set(x + 5, yb - 10, R.crop[0]);
            w = 15; break;
        case 'anvil':
            P.box(x + 3, yb - 4, 5, 4, R.wood);
            P.rect(x, yb - 7, 11, 2, R.metal[1]); P.hline(x, x + 10, yb - 8, R.metal[0]); P.rect(x + 3, yb - 5, 5, 1, R.metal[2]);
            P.set(x - 1, yb - 7, R.metal[1]);
            P.vline(x + 9, yb - 12, yb - 9, R.wood[1]); P.rect(x + 8, yb - 13, 3, 2, R.metal[1]); // hammer
            w = 11; break;
        case 'hay':
            P.ellipse(x + 6, yb - 4, 6, 4.5, R.crop);
            P.texture(x, yb - 9, 12, 9, (i, j) => ((i + j) % 4 === 0 ? R.crop[2] : 0));
            w = 12; break;
        case 'cart':
            P.box(x, yb - 9, 13, 5, R.wood); P.line(x + 13, yb - 6, x + 17, yb - 3, R.wood[2]);
            P.ellipse(x + 3.5, yb - 3, 3, 3, R.wood); P.set(x + 3, yb - 3, R.metal[1]);
            P.ellipse(x + 10.5, yb - 3, 3, 3, R.wood); P.set(x + 10, yb - 3, R.metal[1]);
            P.ellipse(x + 6.5, yb - 11, 4.5, 2.4, R.crop);
            w = 18; break;
        case 'fishrack':
            P.vline(x, yb - 14, yb, R.wood[1]); P.vline(x + 13, yb - 14, yb, R.wood[2]);
            P.hline(x, x + 13, yb - 13, R.wood[0]);
            for (let i = 2; i < 13; i += 3) { P.vline(x + i, yb - 12, yb - 8, R.metal[1]); P.set(x + i, yb - 7, R.metal[2]); P.set(x + i + 1, yb - 11, R.metal[0]); }
            P.texture(x, yb - 4, 14, 4, () => 0);
            P.rect(x + 2, yb - 3, 10, 2, R.hide[2]); // net
            P.texture(x + 2, yb - 3, 10, 2, (i, j) => ((i + j) % 2 ? R.hide[0] : 0));
            w = 14; break;
        case 'hides':
            P.vline(x, yb - 15, yb, R.wood[1]); P.vline(x + 11, yb - 15, yb, R.wood[2]);
            P.hline(x, x + 11, yb - 14, R.wood[0]); P.hline(x, x + 11, yb - 3, R.wood[2]);
            P.poly([[x + 2, yb - 13], [x + 10, yb - 13], [x + 9, yb - 4], [x + 3, yb - 4]], R.hide);
            P.set(x + 6, yb - 9, R.hide[2]); P.set(x + 5, yb - 8, R.hide[2]);
            w = 12; break;
        case 'pots':
            P.ellipse(x + 3, yb - 3.5, 3, 3.5, R.wall2); P.rect(x + 2, yb - 8, 3, 1, R.wall2[2]);
            P.ellipse(x + 8.5, yb - 3, 2.6, 3, R.wall2); P.ellipse(x + 6, yb - 8, 2.4, 2.6, R.wall2);
            w = 12; break;
        case 'cannon':
            P.poly([[x, yb - 7], [x + 14, yb - 10], [x + 15, yb - 7], [x + 1, yb - 4]], R.metal);
            P.ellipse(x + 15, yb - 8.5, 1.5, 2, R.dark[1]);
            P.ellipse(x + 5, yb - 3, 3, 3, R.wood); P.set(x + 5, yb - 3, R.metal[1]);
            P.ellipse(x + 1, yb - 1, 1.6, 1.4, R.dark[1]); P.ellipse(x + 3, yb - 0.5, 1.6, 1.2, R.dark[1]);
            w = 17; break;
        case 'forge': {
            P.box(x, yb - 9, 13, 9, R.stone);
            P.rect(x + 2, yb - 7, 9, 4, R.dark[1]);
            P.t = TAG.fx;
            P.rect(x + 3, yb - 6 + frame, 7, 3 - frame, R.fire[1]);
            P.hline(x + 3 + frame, x + 8, yb - 6 + frame, R.fire[0]);
            P.set(x + 5 + frame * 2, yb - 9 - frame, R.fire[0]);
            P.t = TAG.deco;
            w = 13; break;
        }
        case 'kiln':
            P.ellipse(x + 7, yb, 7, 11, R.wall2, true);
            P.texture(x, yb - 11, 15, 11, (i, j) => (j % 3 === 2 && i % 2 ? R.wall2[2] : 0));
            P.ellipse(x + 7, yb, 3, 4, R.dark[1], true);
            P.t = TAG.fx; P.ellipse(x + 7, yb, 2, 2.5 + frame * 0.5, R.fire, true); P.t = TAG.deco;
            P.rect(x + 6, yb - 13, 3, 2, R.stone[1]);
            w = 15; break;
        case 'target':
            P.vline(x + 6, yb - 3, yb, R.wood[2]); P.line(x + 2, yb, x + 6, yb - 4, R.wood[1]);
            P.ellipse(x + 6, yb - 8, 5.5, 5.5, R.crop);
            P.ellipse(x + 6, yb - 8, 3.6, 3.6, R.king[1]);
            P.ellipse(x + 6, yb - 8, 2, 2, R.cloth[0]);
            P.set(x + 6, yb - 8, R.king[1]);
            w = 12; break;
        case 'trough':
            P.box(x, yb - 4, 12, 4, R.wood); P.hline(x + 1, x + 10, yb - 4, R.water[1]);
            w = 12; break;
        case 'lamp':
            P.vline(x + 1, yb - 14, yb, g.era === 'modern' ? R.metal[2] : R.wood[2]);
            P.hline(x + 1, x + 3, yb - 14, R.metal[1]);
            P.box(x + 2, yb - 13, 3, 4, R.metal); P.set(x + 3, yb - 12, R.glow[1]); P.set(x + 3, yb - 11, R.glow[1]);
            w = 5; break;
        case 'flowers':
            P.box(x, yb - 3, 14, 3, R.wood);
            for (let i = 1; i < 13; i += 2) { P.set(x + i, yb - 4, R.leaf[1]); P.set(x + i, yb - 5, i % 4 === 1 ? R.king[0] : R.gold[0]); }
            w = 14; break;
        case 'dummy':
            P.vline(x + 4, yb - 14, yb, R.wood[2]); P.hline(x, x + 8, yb - 11, R.wood[1]);
            P.ellipse(x + 4, yb - 9, 3, 4, R.crop); P.ellipse(x + 4, yb - 15, 2.2, 2.2, R.crop);
            P.set(x + 4, yb - 9, R.king[1]);
            w = 9; break;
        case 'rack':
            P.hline(x, x + 11, yb - 12, R.wood[1]); P.hline(x, x + 11, yb - 2, R.wood[2]);
            P.vline(x, yb - 12, yb, R.wood[1]); P.vline(x + 11, yb - 12, yb, R.wood[2]);
            for (let i = 2; i < 11; i += 3) { P.vline(x + i, yb - 15, yb - 3, R.metal[0]); P.set(x + i, yb - 6, R.wood[2]); }
            P.set(x + 2, yb - 16, R.metal[1]); P.ellipse(x + 8, yb - 15, 1.5, 1.5, R.metal);
            w = 12; break;
        case 'crane':
            P.vline(x + 2, yb - 26, yb, R.wood[1]); P.vline(x + 3, yb - 26, yb, R.wood[2]);
            P.line(x + 3, yb - 26, x + 18, yb - 22, R.wood[1]);
            P.line(x + 3, yb - 18, x + 10, yb - 24, R.wood[2]);
            P.vline(x + 16, yb - 22, yb - 10, R.cloth[2]);
            P.box(x + 13, yb - 10, 6, 5, R.wood);
            w = 19; break;
        case 'boat':
            P.poly([[x, yb - 5], [x + 16, yb - 5], [x + 13, yb], [x + 3, yb]], R.wood);
            P.hline(x + 1, x + 15, yb - 5, R.wood[0]);
            P.vline(x + 8, yb - 15, yb - 5, R.wood[2]);
            P.poly([[x + 9, yb - 14], [x + 14, yb - 7], [x + 9, yb - 7]], R.cloth);
            w = 17; break;
        case 'cart_rail':
            P.hline(x, x + 16, yb - 1, R.metal[1]); P.hline(x, x + 16, yb - 3, R.metal[2]);
            for (let i = 1; i < 16; i += 3) P.vline(x + i, yb - 3, yb, R.wood[2]);
            P.box(x + 3, yb - 9, 10, 5, R.metal); P.ellipse(x + 8, yb - 9, 4, 2, R.stone, true);
            P.set(x + 5, yb - 10, R.gold[1]);
            w = 17; break;
        case 'stones':
            P.box(x, yb - 5, 6, 5, R.stone); P.box(x + 6, yb - 4, 6, 4, R.stone); P.box(x + 3, yb - 9, 6, 4, R.stone);
            w = 12; break;
        case 'bench':
            P.hline(x, x + 11, yb - 4, R.wood[0]); P.hline(x, x + 11, yb - 3, R.wood[2]);
            P.vline(x + 1, yb - 2, yb, R.wood[2]); P.vline(x + 10, yb - 2, yb, R.wood[2]);
            P.box(x + 2, yb - 9, 5, 4, R.metal); P.set(x + 9, yb - 5, R.gold[1]); // tools on the bench
            w = 12; break;
        case 'press':
            P.box(x, yb - 12, 12, 12, R.wood); P.rect(x + 2, yb - 9, 8, 3, R.dark[1]);
            P.vline(x + 6, yb - 16, yb - 12, R.metal[1]); P.hline(x + 3, x + 9, yb - 16, R.metal[0]);
            P.rect(x + 2, yb - 5, 8, 2, R.cloth[0]);
            w = 12; break;
        case 'strongbox':
            P.box(x, yb - 7, 10, 7, R.wood); P.hline(x, x + 9, yb - 5, R.gold[1]); P.box(x + 4, yb - 6, 3, 3, R.gold);
            P.ellipse(x + 13, yb - 2, 2, 2, R.gold); P.ellipse(x + 15, yb - 2, 1.6, 1.6, R.gold);
            w = 16; break;
        case 'herbs':
            for (let r = 0; r < 2; r++) {
                P.box(x, yb - 4 - r * 6, 14, 3, R.yard);
                for (let i = 1; i < 14; i += 2) { P.set(x + i, yb - 5 - r * 6, R.leaf[(i + r) % 3 === 0 ? 0 : 1]); if (i % 4 === 1) P.set(x + i, yb - 6 - r * 6, r ? R.king[0] : R.cloth[0]); }
            }
            w = 14; break;
        case 'bread':
            P.ellipse(x + 7, yb, 7, 9, R.stone, true); P.ellipse(x + 7, yb, 3, 4, R.dark[1], true);
            P.t = TAG.fx; P.ellipse(x + 7, yb, 2, 2 + frame * 0.6, R.fire, true); P.t = TAG.deco;
            P.vline(x + 11, yb - 12, yb - 8, R.stone[2]);
            w = 15; break;
        case 'antlers':
            P.vline(x + 1, yb - 15, yb, R.wood[2]); P.vline(x + 12, yb - 15, yb, R.wood[2]); P.hline(x + 1, x + 12, yb - 12, R.wood[1]);
            P.vline(x + 5, yb - 11, yb - 4, R.wood[1]); P.ellipse(x + 5, yb - 6, 2, 3, R.hide); // hanging game
            P.vline(x + 9, yb - 11, yb - 6, R.wood[1]); P.ellipse(x + 9, yb - 7, 1.6, 2.2, R.cloth);
            w = 13; break;
        case 'scope':
            P.line(x + 2, yb, x + 6, yb - 7, R.wood[2]); P.line(x + 10, yb, x + 6, yb - 7, R.wood[1]);
            P.line(x + 1, yb - 7, x + 12, yb - 12, R.metal[1]); P.line(x + 1, yb - 8, x + 12, yb - 13, R.metal[0]);
            P.set(x + 12, yb - 12, R.glass[0]);
            w = 13; break;
        case 'cauldron':
            P.ellipse(x + 6, yb - 4, 6, 4, R.metal); P.hline(x + 2, x + 10, yb - 7, R.dark[1]);
            P.t = TAG.fx; P.hline(x + 3, x + 9, yb - 7, R.teal[1]); P.ellipse(x + 6 + frame, yb - 11, 1.6, 1.6, R.smoke); P.t = TAG.deco;
            P.ellipse(x + 3, yb, 1.5, 1, R.fire); P.ellipse(x + 8, yb, 1.5, 1, R.fire);
            w = 12; break;
        case 'skulls':
            P.vline(x + 3, yb - 16, yb, R.wood[2]);
            P.ellipse(x + 3, yb - 16, 2.6, 2.2, R.bone); P.set(x + 2, yb - 16, R.dark[2]); P.set(x + 4, yb - 16, R.dark[2]);
            P.vline(x + 9, yb - 11, yb, R.wood[1]);
            P.ellipse(x + 9, yb - 11, 2.4, 2, R.bone); P.set(x + 8, yb - 11, R.dark[2]); P.set(x + 10, yb - 11, R.dark[2]);
            w = 12; break;
        case 'gears':
            P.ellipse(x + 5, yb - 5, 5, 5, R.metal); P.ellipse(x + 5, yb - 5, 2, 2, R.dark[1]);
            for (const [dx, dy] of [[0, -6], [6, 0], [0, 6], [-6, 0]]) P.set(x + 5 + dx, yb - 5 + dy, R.metal[1]);
            P.ellipse(x + 12, yb - 3, 3, 3, R.gold); P.set(x + 12, yb - 3, R.dark[1]);
            w = 15; break;
        default:
            w = 0;
    }
    P.t = t;
    return w;
}

/** Fence around a rectangle (gate at gx..gx+gw on the bottom edge). */
function fence(g, x, y, w, h, gateX = null, gateW = 8) {
    const { P, race } = g;
    const t = P.t;
    P.t = TAG.deco;
    const post = race === 'dwarf' ? R.stone : race === 'orc' ? R.wood : R.wood;
    const rail = race === 'elf' ? R.leaf[1] : R.wood[0];
    for (let i = 0; i < w; i++) {
        const xx = x + i;
        const inGate = gateX != null && xx >= gateX && xx < gateX + gateW;
        if (!inGate) { P.set(xx, y + h - 3, rail); if (i % 4 === 0) P.vline(xx, y + h - 6, y + h - 1, post[race === 'orc' ? 2 : 1]); if (race === 'orc' && i % 4 === 0) P.set(xx, y + h - 7, R.bone[0]); }
        P.set(xx, y, rail);
        if (i % 4 === 0) P.vline(xx, y - 3, y, post[1]);
    }
    for (let j = 0; j < h; j++) {
        P.set(x, y + j, rail); P.set(x + w - 1, y + j, rail);
        if (j % 5 === 0) { P.vline(x, y + j - 3, y + j, post[0]); P.vline(x + w - 1, y + j - 3, y + j, post[2]); }
    }
    P.t = t;
}

// --- recipes ------------------------------------------------------------------------------

/** Small house (2x2) with a yard prop and a shop sign. */
function rHouse(g, p) {
    const { W } = g;
    const hasProp = !!p.prop;
    const bw = hasProp ? W - 23 : W - 8;
    body(g, 4, bw, g.top + (p.drop || 0), { door: g.doorX, emblem: p.noSign ? null : p.emblem, chimney: p.chimney ? bw - 10 : null, roof: p.roof });
    if (hasProp) prop(g, p.prop, W - 18, g.by - 2);
    if (p.ornament) kitOrnament(g, 8, g.by - 3);
}

/** Workshop (3x2): main hall + annex (open lean-to over a work prop) + chimneys. */
function rWorkshop(g, p) {
    const { P, W } = g;
    const mainW = p.mainW || 62;
    const b = body(g, 4, mainW, g.top + (p.drop || 0), { door: g.doorX, emblem: p.emblem, chimney: p.chimney ? 8 : null, roof: p.roof });
    const ax = 4 + mainW + 2;
    const aw = W - ax - 3;
    if (p.annex === 'shed' || p.annex === 'forge') {
        // Lean-to: posts + single-slope roof, open front showing the prop
        const roofY = b.wallTop + 4;
        P.t = TAG.wall;
        P.box(ax, roofY, aw, 3, R.wood);
        P.vline(ax + aw - 1, roofY, g.by - 2, R.wood[2]);
        P.rect(ax, roofY + 3, aw - 1, g.by - 2 - roofY - 3, R.dark[0]);
        P.t = TAG.roof;
        P.poly([[ax - 2, roofY + 1], [ax + aw + 1, roofY + 1], [ax + aw + 1, roofY - 3], [ax - 2, roofY - 7]], R.roof);
        prop(g, p.annex === 'forge' ? 'forge' : (p.prop || 'bench'), ax + 2, g.by - 2);
        if (p.annex === 'forge') { chimney(g, ax + aw - 7, roofY - 3, Math.max(6, roofY - 3 - g.top - 6)); prop(g, 'anvil', ax + aw - 13 > ax + 14 ? ax + 14 : ax + 3, g.by - 1); }
    } else if (p.annex === 'silo') {
        const sh = g.by - 1 - (g.top + 2);
        P.t = TAG.wall;
        P.box(ax + 1, g.top + 8, aw - 2, sh - 7, R.wall);
        P.texture(ax + 1, g.top + 8, aw - 2, sh - 7, (i, j) => (j % 6 === 5 ? R.wall[2] : 0));
        P.t = TAG.roof;
        P.ellipse(ax + aw / 2, g.top + 9, aw / 2, 8, R.roof, true);
        P.set(Math.round(ax + aw / 2), g.top + 1, R.king[1]);
        prop(g, 'sacks', ax + 4, g.by - 1);
    } else if (p.annex === 'stack') {
        // Industrial smokestack(s)
        const n = p.stacks || 1;
        for (let k = 0; k < n; k++) {
            const sx = ax + 3 + k * 10;
            P.t = TAG.roof;
            P.box(sx, g.top + 6, 7, g.by - 2 - g.top - 6, g.era === 'modern' ? R.metal : R.wall2);
            P.texture(sx, g.top + 6, 7, g.by - g.top - 8, (i, j) => (j % 8 === 0 ? R.stone[2] : 0));
            P.hline(sx - 1, sx + 7, g.top + 6, R.stone[1]);
            P.t = TAG.fx;
            P.ellipse(sx + 3 + g.frame, g.top + 3, 3, 2.2, R.smoke);
            if (g.era === 'modern') { P.t = TAG.deco; P.set(sx + 3, g.top + 8, R.teal[1]); }
        }
        if (p.prop) prop(g, p.prop, ax + aw - 16 > ax ? ax + aw - 16 : ax, g.by - 1);
    } else if (p.annex === 'wheel') {
        // Water / steam wheel
        P.t = TAG.deco;
        const cx = ax + aw / 2, cy = g.by - 14, r = Math.min(aw / 2 - 1, 13);
        P.ellipse(cx, cy, r, r, R.wood);
        P.ellipse(cx, cy, r - 3, r - 3, R.dark[1]);
        for (let a = 0; a < 8; a++) { const ang = a * Math.PI / 4 + (g.frame ? Math.PI / 8 : 0); P.line(cx, cy, cx + Math.cos(ang) * (r - 1), cy + Math.sin(ang) * (r - 1), R.wood[2]); }
        P.ellipse(cx, cy, 2, 2, R.metal);
        chimney(g, ax + 2, b.wallTop - 1, 10);
    } else {
        if (p.prop) prop(g, p.prop, ax + 2, g.by - 1);
        if (p.prop2) prop(g, p.prop2, ax + 14, g.by - 3);
    }
}

/** Public / centre hall (3x3+): wings or block, portico at the door, flags, sign, dome / tower. */
function rHall(g, p) {
    const { P, W, race, era } = g;
    const tower = p.tower ? Math.round((g.by - g.top) * 0.28) : 0;
    const mainTop = g.top + tower + (p.drop || 0);
    const form = p.form || 'block';
    let b;
    const doorScale = p.doorScale || 1.35;
    if (form === 'wings') {
        const cw = Math.round(W * 0.44);
        const cx0 = Math.round(g.doorX - cw / 2);
        const wingTop = mainTop + Math.round((g.by - mainTop) * 0.28);
        body(g, 4, cx0 - 2, wingTop, { roof: p.roof, banner: false });
        body(g, cx0 + cw + 2, W - cx0 - cw - 6, wingTop, { roof: p.roof, banner: false, backdrop: false });
        b = body(g, cx0, cw, mainTop, { door: g.doorX, doorScale, emblem: p.emblem, roof: p.roof, bigWindows: true, backdrop: false });
    } else {
        b = body(g, 4, W - 8, mainTop, { door: g.doorX, doorScale, emblem: p.emblem, roof: p.roof, bigWindows: p.bigWindows, chimney: p.chimney ? 10 : null, winStep: p.winStep });
    }
    // Portico / race gateway at the door
    if (p.portico !== false) portico(g, g.doorX, b, doorScale);
    // Flags on the eaves
    const eave = b.wallTop - 2;
    if (p.flags !== 0) {
        const ph = Math.min(14, eave - g.top - 1);
        if (ph >= 6) { kitFlag(g, 7, eave, ph); if ((p.flags || 2) > 1) kitFlag(g, W - 16, eave, ph); }
    }
    if (p.colonnade) colonnade(g, b);
    if (p.curtains) curtains(g, b);
    if (p.flagRow) for (let i = 0; i < p.flagRow; i++) kitFlag(g, 8 + Math.round(i * (W - 26) / Math.max(1, p.flagRow - 1)), g.by - 1, Math.min(28, g.by - 2 - g.top));
    if (p.roofEmblem) { P.t = TAG.deco; const ex = g.doorX - 7, ey = Math.round((b.top + b.wallTop) / 2) - 6; P.box(ex - 1, ey - 1, 16, 16, R.cloth); for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) { const c = EMBLEMS[p.roofEmblem][j][i]; if (c !== '.') P.rect(ex + i * 2, ey + j * 2, 2, 2, EMBLEM_CHARS[c]); } }
    if (p.dome) dome(g, g.doorX, b.wallTop - 2, p.dome, p.domeRamp);
    if (p.tower) centralTower(g, g.doorX, b.wallTop, p.towerTop || 'bell');
    if (p.props) for (const [name, side] of p.props) prop(g, name, side === 'l' ? 6 : W - 22, g.by - 1);
    if (p.ornaments) for (let i = 0; i < p.ornaments; i++) kitOrnament(g, 10 + i * 18, b.wallTop + 4);
    crownFlag(g, g.doorX + (p.tower ? 14 : 0));
    return b;
}

/** Kingdom flag standing on the highest point of column cx when the building falls short of its height. */
function crownFlag(g, cx) {
    const { P } = g;
    let y0 = P.H;
    for (let y = 0; y < P.H; y++) if (P.get(cx, y) && P.tagAt(cx, y) !== TAG.ground) { y0 = y; break; }
    if (y0 < P.H && y0 - g.top > 6) kitFlag(g, cx, y0, y0 - g.top - 1);
}

/** Columns across the whole facade on a stepped podium (temples, banks). */
function colonnade(g, b) {
    const { P, race } = g;
    const t = P.t;
    P.t = TAG.wall;
    const mat = race === 'elf' ? R.wall2 : race === 'orc' ? R.wood : race === 'dwarf' ? R.stone : R.marble;
    P.box(b.x - 2, g.by - 4, b.w + 4, 4, R.stone);
    P.hline(b.x - 2, b.x + b.w + 1, g.by - 3, R.stone[0]);
    const colTop = b.wallTop + 3;
    for (let x = b.x + 2; x < b.x + b.w - 3; x += 9) {
        if (Math.abs(x + 1 - g.doorX) < 8) continue;
        P.box(x, colTop, 4, g.by - 4 - colTop, mat);
        P.hline(x - 1, x + 4, colTop, mat[0]);
        if (race === 'orc') P.set(x + 1, colTop - 1, R.bone[0]);
    }
    P.box(b.x - 1, b.wallTop, b.w + 2, 3, mat);
    P.texture(b.x - 1, b.wallTop, b.w + 2, 3, (i) => (i % 6 === 0 ? R.gold[1] : 0));
    P.t = t;
}

/** Kingdom-coloured stage curtains swagged across the facade (theatres). */
function curtains(g, b) {
    const { P } = g;
    const t = P.t;
    P.t = TAG.deco;
    const y = b.wallTop + 1;
    for (let x = b.x + 1; x < b.x + b.w - 1; x++) {
        const k = (x - b.x) % 14;
        const drop = 3 + Math.round(Math.sin((k / 14) * Math.PI) * 3);
        P.vline(x, y, y + drop, R.king[k < 2 ? 0 : k > 11 ? 2 : 1]);
        if (k === 0) P.vline(x, y, y + 12, R.king[2]);
    }
    P.hline(b.x, b.x + b.w - 1, y, R.gold[1]);
    P.t = t;
}

/** Entrance feature in front of a hall. */
function portico(g, cx, b, scale) {
    const { P, race, era } = g;
    const t = P.t;
    P.t = TAG.wall;
    const yb = g.by - 2;
    const h = Math.min(b.wallH - 2, Math.round(22 * scale / 1.35));
    if (race === 'human') {
        if (era === 'tribal') { P.t = t; return; }
        const w = Math.round(26 * scale / 1.35);
        const x = Math.round(cx - w / 2);
        const mat = era === 'modern' ? R.marble : R.stone;
        for (let i = 0; i < 4; i++) {
            const px = x + 1 + Math.round(i * (w - 4) / 3);
            if (Math.abs(px + 1 - cx) < 5) continue;
            P.box(px, yb - h + 4, 3, h - 4, mat);
        }
        P.t = TAG.roof;
        P.poly([[x - 2, yb - h + 4], [x + w + 1, yb - h + 4], [cx, yb - h - 4]], mat);
        P.hline(x - 2, x + w + 1, yb - h + 4, mat[2]);
        P.set(Math.round(cx), yb - h - 1, R.king[1]);
        P.set(Math.round(cx), yb - h, R.gold[1]);
    } else if (race === 'elf') {
        const r = Math.round(10 * scale / 1.35);
        for (let a = 0; a <= 20; a++) {
            const ang = Math.PI * (a / 20);
            P.set(cx - Math.cos(ang) * r, yb - h + 6 - Math.sin(ang) * r * 0.9, R.wall2[a < 10 ? 0 : 2]);
            P.set(cx - Math.cos(ang) * (r + 1), yb - h + 6 - Math.sin(ang) * (r + 1) * 0.9, R.wall2[1]);
        }
        P.vline(cx - r, yb - h + 6, yb, R.wall2[0]); P.vline(cx - r - 1, yb - h + 6, yb, R.wall2[1]);
        P.vline(cx + r, yb - h + 6, yb, R.wall2[2]); P.vline(cx + r + 1, yb - h + 6, yb, R.wall2[1]);
        P.t = TAG.deco;
        for (let a = 0; a < 7; a++) P.set(cx - r + 3 * a, yb - h + 6 - (a % 2) - Math.round(Math.sin(Math.PI * a / 6) * r * 0.9), R.leaf[a % 2]);
        P.set(cx, yb - h - 4, R.glow[1]);
    } else if (race === 'dwarf') {
        const w = Math.round(22 * scale / 1.35);
        P.box(Math.round(cx - w / 2) - 2, yb - h, 4, h + 1, R.stone);
        P.box(Math.round(cx + w / 2) - 2, yb - h, 4, h + 1, R.stone);
        P.box(Math.round(cx - w / 2) - 3, yb - h - 3, w + 6, 4, R.stone);
        P.hline(Math.round(cx - w / 2) - 3, Math.round(cx + w / 2) + 2, yb - h - 3, R.metal[1]);
        P.box(Math.round(cx) - 2, yb - h - 3, 5, 4, R.metal);
        P.set(Math.round(cx), yb - h - 2, R.king[1]);
    } else {
        P.t = TAG.deco;
        const r = Math.round(9 * scale / 1.35);
        for (let a = 0; a <= 12; a++) {
            const ang = Math.PI * (a / 12);
            P.set(cx - Math.cos(ang) * r, yb - h + 8 - Math.sin(ang) * r, R.bone[a < 6 ? 0 : 1]);
            P.set(cx - Math.cos(ang) * (r + 1), yb - h + 8 - Math.sin(ang) * (r + 1), R.bone[2]);
        }
        P.vline(cx - r, yb - h + 8, yb, R.bone[1]); P.vline(cx + r, yb - h + 8, yb, R.bone[2]);
        P.ellipse(cx, yb - h - 1, 3, 2.5, R.bone);
        P.set(cx - 1, yb - h - 1, R.dark[2]); P.set(cx + 1, yb - h - 1, R.dark[2]);
        P.set(cx - 4, yb - h + 1, R.king[1]); P.set(cx + 4, yb - h + 1, R.king[1]);
    }
    P.t = t;
}

/** Dome over a roof: kind 'gold' | 'glass' | 'observatory' | 'leaf' | 'stone' | 'teal'. */
function dome(g, cx, base, kind = 'stone', rampOverride = null) {
    const { P } = g;
    const t = P.t;
    P.t = TAG.roof;
    const r = Math.min(20, Math.max(8, Math.round((base - g.top) * 0.9)));
    const ry = Math.max(4, Math.min(base - g.top - 1, r));
    const ramp = rampOverride || (kind === 'gold' ? R.gold : kind === 'glass' ? R.glass : kind === 'leaf' ? R.roof : kind === 'teal' ? R.teal : kind === 'observatory' ? R.metal : R.marble);
    P.box(Math.round(cx - r + 2), base - 3, r * 2 - 3, 4, R.stone);
    P.ellipse(cx, base - 2, r - 1, ry, ramp, true);
    if (kind === 'observatory') {
        P.rect(Math.round(cx) - 1, base - 2 - ry + 1, 3, ry - 1, R.dark[1]);
        P.t = TAG.deco;
        P.line(cx + 1, base - ry + 1, cx + 8, base - ry - 4, R.metal[0]);
        P.line(cx + 1, base - ry + 2, cx + 8, base - ry - 3, R.metal[2]);
    } else if (kind === 'glass') {
        P.texture(Math.round(cx - r), base - 2 - ry, r * 2, ry, (i, j) => (i % 4 === 0 || j % 4 === 0 ? R.metal[2] : 0));
    } else {
        P.texture(Math.round(cx - r), base - 2 - ry, r * 2, ry, (i, j, s) => (i % 5 === 2 && s !== ramp[0] ? ramp[2] : 0));
        P.t = TAG.deco;
        P.vline(Math.round(cx), base - 2 - ry - 3, base - 2 - ry, R.gold[1]);
        P.set(Math.round(cx), base - 2 - ry - 4, g.era === 'modern' ? R.teal[1] : R.king[1]);
    }
    P.t = t;
}

/** Central tower rising from the roof (town hall, university): shaft + top feature. */
function centralTower(g, cx, wallTop, top) {
    const { P, race } = g;
    const tw = race === 'dwarf' ? 22 : 16;
    const x = Math.round(cx - tw / 2);
    const capH = race === 'human' && g.era !== 'tribal' ? 12 : 9;
    const yTop = g.top + capH;
    P.t = TAG.wall;
    kitWall(g, x, yTop, tw, wallTop - yTop);
    if (top === 'clock') {
        P.ellipse(cx, yTop + 7, 5, 5, R.marble);
        P.line(cx, yTop + 7, cx, yTop + 4, SLOT.ink); P.line(cx, yTop + 7, cx + 2, yTop + 8, SLOT.ink);
        P.ellipse(cx, yTop + 7, 5.5, 5.5, R.gold[2]);
        P.ellipse(cx, yTop + 7, 4.6, 4.6, R.marble);
        P.set(cx, yTop + 4, SLOT.ink); P.set(cx, yTop + 5, SLOT.ink); P.set(cx, yTop + 6, SLOT.ink); P.set(cx + 1, yTop + 7, SLOT.ink); P.set(cx + 2, yTop + 8, SLOT.ink);
    } else {
        P.rect(x + 4, yTop + 3, tw - 8, 8, R.dark[1]);
        P.ellipse(cx, yTop + 8, 3, 3.5, R.gold, true);
        P.set(cx, yTop + 9, R.gold[2]);
    }
    P.t = TAG.roof;
    kitRoof(g, x - 2, x + tw + 1, yTop - 1, g.top, { peaks: 1, domes: 1, pitched: true });
    kitFlag(g, Math.round(cx), g.top + 9, Math.min(9, capH));
}

/** Tower (1x1): shaft + race cap + type top. */
function rTower(g, p) {
    const { P, race, era, frame } = g;
    const by = g.by - 1;
    const sw = race === 'dwarf' ? 20 : race === 'elf' ? 12 : 14;
    const x = Math.round(16 - sw / 2);
    const capH = p.capH || 18;
    const shaftTop = g.top + capH;
    P.t = TAG.ground;
    P.rect(x - 2, by, sw + 4, 1, R.stone[2]);
    P.t = TAG.wall;
    if (p.stripes) {
        P.box(x, shaftTop, sw, by - shaftTop, R.marble);
        P.texture(x, shaftTop, sw, by - shaftTop, (i, j) => (Math.floor(j / 8) % 2 ? (i === 0 ? R.king[0] : i === sw - 1 ? R.king[2] : R.king[1]) : 0));
    } else if (race === 'orc' && era !== 'modern') {
        // Stilt lookout: four poles with braces
        for (const px of [x, x + sw - 2]) P.box(px, shaftTop, 2, by - shaftTop + 1, R.wood);
        for (let y = shaftTop + 4; y < by - 3; y += 10) { P.line(x + 1, y, x + sw - 2, y + 8, R.wood[2]); P.line(x + sw - 2, y, x + 1, y + 8, R.wood[1]); }
    } else {
        kitWall(g, x, shaftTop, sw, by - shaftTop);
        if (race === 'elf') { P.line(x - 1, by, x + 3, shaftTop + 10, R.wall2[1]); P.line(x + sw, by, x + sw - 4, shaftTop + 14, R.wall2[2]); }
    }
    // Slit windows up the shaft
    if (!(race === 'orc' && era !== 'modern')) for (let y = shaftTop + 8; y < by - 10; y += 14) kitWindow(g, 16 - (race === 'elf' ? 3 : 2), y);
    kitDoor(g, 16, by - 1, 0.8);
    // Cap / top feature
    const cy = shaftTop; // top of the shaft
    const top = g.top;
    const ramp = race === 'orc' ? R.wood : race === 'elf' ? R.wall2 : R.stone;
    switch (p.top) {
        case 'lookout': {
            P.t = TAG.wall;
            P.box(5, cy - 4, 22, 5, ramp);
            for (let i = 5; i < 27; i += 4) P.box(i, cy - 7, 2, 3, ramp);
            P.t = TAG.roof;
            kitRoof(g, 6, 25, cy - 8, top, { peaks: 1, domes: 1, pitched: true });
            kitFlag(g, 24, cy - 6, Math.min(10, cy - 6 - top));
            break;
        }
        case 'turret': {
            P.t = TAG.wall;
            P.box(4, cy - 6, 24, 7, ramp);
            for (let i = 4; i < 28; i += 5) P.box(i, cy - 10, 3, 4, ramp);
            P.t = TAG.deco;
            if (era === 'modern') { P.box(10, cy - 14, 10, 6, R.metal); P.rect(19, cy - 12, 9, 2, R.metal[1]); P.set(14, cy - 12, R.teal[1]); }
            else { P.rect(11, cy - 13, 8, 3, R.wood[1]); P.line(10, cy - 15, 27, cy - 13, R.wood[0]); P.line(12, cy - 18, 12, cy - 11, R.wood[2]); P.hline(19, 28, cy - 13, R.metal[0]); }
            kitFlag(g, 6, cy - 9, Math.min(8, cy - 9 - top));
            break;
        }
        case 'beacon': {
            P.t = TAG.wall;
            P.box(7, cy - 5, 18, 5, R.stone);
            P.poly([[8, cy - 5], [24, cy - 5], [21, cy - 9], [11, cy - 9]], R.metal);
            P.t = TAG.fx;
            const fh = Math.min(14, cy - 9 - top);
            P.poly([[11, cy - 9], [21, cy - 9], [17 + frame, cy - 9 - fh], [15 + frame, cy - 9 - fh]], R.fire);
            P.ellipse(16, cy - 11, 3, 2, R.fire[0]);
            P.t = TAG.deco;
            P.set(7, cy - 6, R.king[1]); P.set(24, cy - 6, R.king[1]);
            break;
        }
        case 'bell': {
            P.t = TAG.wall;
            P.box(x - 2, cy - 14, sw + 4, 15, ramp);
            P.rect(x + 1, cy - 11, sw - 2, 9, R.dark[1]);
            P.ellipse(16, cy - 5, 3.5, 4, R.gold, true); P.hline(12, 20, cy - 5, R.gold[2]);
            P.set(16 + (frame ? 1 : -1), cy - 4, R.gold[0]);
            P.t = TAG.roof;
            kitRoof(g, x - 3, x + sw + 2, cy - 15, top, { peaks: 1, domes: 1, pitched: true });
            P.t = TAG.deco; P.set(16, cy - 12, R.king[1]);
            break;
        }
        case 'lamp': {
            P.t = TAG.wall;
            P.box(7, cy - 3, 18, 4, R.stone);
            P.box(10, cy - 12, 12, 9, R.metal);
            P.t = TAG.fx;
            P.rect(11, cy - 11, 10, 7, R.glow[1]);
            P.rect(12 + frame * 4, cy - 10, 4, 5, R.glow[0]);
            P.t = TAG.roof;
            P.poly([[8, cy - 12], [24, cy - 12], [17, Math.max(top, cy - 20)], [15, Math.max(top, cy - 20)]], R.king);
            break;
        }
        case 'clock': {
            P.t = TAG.wall;
            P.box(x - 2, cy - 14, sw + 4, 15, ramp);
            P.ellipse(16, cy - 7, 5, 5, R.gold[2]); P.ellipse(16, cy - 7, 4.2, 4.2, R.marble);
            P.vline(16, cy - 10, cy - 7, SLOT.ink); P.hline(16, 18, cy - 7, SLOT.ink);
            P.t = TAG.roof;
            P.poly([[x - 3, cy - 14], [x + sw + 2, cy - 14], [17, top + 1], [15, top + 1]], R.roof);
            P.t = TAG.deco; P.set(16, top, R.king[1]); P.set(16, top + 1, R.gold[1]);
            break;
        }
        case 'orb': {
            P.t = TAG.roof;
            P.poly([[x - 1, cy + 1], [x + sw, cy + 1], [17, top + 10], [15, top + 10]], race === 'human' ? R.roof : R.wall2);
            P.t = TAG.fx;
            P.ellipse(16, top + 5, 4 + frame * 0.5, 4 + frame * 0.5, R.glow);
            P.t = TAG.deco;
            P.ellipse(16, top + 5, 2, 2, R.teal);
            P.set(10, top + 9 - frame * 2, R.teal[0]); P.set(22, top + 7 + frame * 2, R.teal[0]);
            P.set(16, cy - 2, R.king[1]); P.set(15, cy - 1, R.king[1]); P.set(17, cy - 1, R.king[1]);
            break;
        }
        case 'gear': {
            P.t = TAG.roof;
            P.poly([[x - 1, cy + 1], [x + sw, cy + 1], [17, top + 4], [15, top + 4]], R.metal);
            P.t = TAG.deco;
            const gy = cy - 10;
            P.ellipse(16, gy, 8, 8, R.gold);
            P.ellipse(16, gy, 5, 5, R.dark[1]);
            for (let a = 0; a < 8; a++) { const ang = a * Math.PI / 4 + frame * Math.PI / 8; P.set(16 + Math.cos(ang) * 9, gy + Math.sin(ang) * 9, R.gold[1]); }
            P.rect(14, gy - 3, 5, 1, R.teal[1]); P.rect(15, gy - 2, 3, 4, R.teal[0]); P.rect(14, gy + 2, 5, 1, R.teal[1]);
            P.set(16, top + 3, R.king[1]);
            break;
        }
        default: {
            P.t = TAG.roof;
            kitRoof(g, x - 3, x + sw + 2, cy - 1, top, { peaks: 1, domes: 1, pitched: true });
        }
    }
}

/** Farmland (3x3): fenced plate + crop rows / features + a small shed. */
function rField(g, p) {
    const { P, W, race } = g;
    const fy = g.fy;
    plate(g, 2, fy + 2, W - 4, g.Hc - fy - 3, p.plate === 'grass' ? R.grass : R.yard, true);
    const x0 = 5, y0 = fy + 5, x1 = W - 6, y1 = g.by - 5;
    P.t = TAG.ground;
    if (p.crop === 'wheat' || p.crop === 'herbs') {
        for (let y = y0; y < y1; y += 4) {
            P.hline(x0, x1, y, R.yard[2]);
            for (let x = x0; x <= x1; x++) {
                const s = p.crop === 'wheat' ? R.crop[(x + y) % 5 === 0 ? 0 : 1] : R.leaf[(x + y) % 3 === 0 ? 0 : 1];
                P.set(x, y + 1, s); P.set(x, y + 2, hash(x, y, g.seed) > 0.3 ? s : R.yard[2]);
                if (p.crop === 'wheat' && x % 3 === 0) P.set(x, y, R.crop[0]);
            }
        }
    } else if (p.crop === 'grass') {
        P.texture(x0, y0, x1 - x0, y1 - y0, (i, j) => ((i * 3 + j * 7) % 11 === 0 ? R.grass[0] : 0));
    } else if (p.crop === 'flowers') {
        for (let y = y0 + 2; y < y1; y += 7) for (let x = x0 + 1; x < x1; x += 9) {
            P.box(x, y, 7, 4, R.leaf);
            for (let i = 0; i < 7; i += 2) P.set(x + i, y, [R.king[0], R.gold[0], R.cloth[0], R.king[1]][(x + y + i) % 4]);
        }
    }
    P.t = TAG.deco;
    if (p.crop === 'saplings') {
        for (let y = y0 + 6; y < y1; y += 9) for (let x = x0 + 3; x < x1 - 2; x += 9) {
            P.vline(x, y - 2, y, R.wood[1]);
            P.ellipse(x, y - 5, 3, 3.5, R.leaf);
        }
    }
    if (p.targets) for (let i = 0; i < 3; i++) prop(g, 'target', 18 + i * 22, fy + 26 + (i % 2) * 6);
    if (p.glasshouse) {
        const gx = 10, gw = W - 20, gb = g.by - 8;
        const gh = Math.min(g.by - g.top - 10, 36);
        P.t = TAG.wall;
        P.box(gx, gb - gh + 8, gw, gh - 8, R.glass);
        P.texture(gx, gb - gh + 8, gw, gh - 8, (i, j) => (i % 8 === 0 || j % 7 === 0 ? R.metal[2] : (i + j) % 9 === 0 ? R.glass[0] : 0));
        P.t = TAG.roof;
        P.poly([[gx - 1, gb - gh + 9], [gx + gw, gb - gh + 9], [gx + gw - 8, gb - gh], [gx + 7, gb - gh]], R.glass);
        P.texture(gx, gb - gh, gw, 9, (i, j, s) => (s >= R.glass[0] && s <= R.glass[2] && i % 8 === 0 ? R.metal[1] : 0));
        P.t = TAG.deco;
        for (let x = gx + 3; x < gx + gw - 3; x += 6) P.ellipse(x, gb - 4, 2.5, 3, R.leaf);
        P.set(gx + gw / 2, gb - gh - 1, R.king[1]);
        kitDoor(g, g.doorX, g.by - 2, 0.8);
    }
    if (p.fountain) {
        const cx = W / 2, cy = fy + (g.Hc - fy) / 2;
        P.ellipse(cx, cy, 12, 7, R.stone);
        P.ellipse(cx, cy, 9, 5, R.water);
        P.vline(cx, cy - 9, cy, R.stone[1]);
        P.t = TAG.fx; P.ellipse(cx, cy - 10, 2 + g.frame * 0.5, 2, R.glass); P.t = TAG.deco;
    }
    // Fence with a gate at the door, then the shed (keeps the structure inside its height)
    fence(g, 3, fy + 4, W - 6, g.by - fy - 5, g.doorX - 4, 9);
    if (p.shed) {
        // Small barn / potting shed in the front-right corner (keeps the field readable behind it)
        const sw = 26;
        body(g, W - sw - 4, sw, g.top, { windows: false, banner: true, door: W - sw / 2 - 4, doorScale: 0.7 });
    }
    if (p.scarecrow) {
        P.t = TAG.deco;
        const sx = 20, sy = g.by - 14;
        P.vline(sx, sy - 12, sy, R.wood[2]); P.hline(sx - 5, sx + 5, sy - 8, R.wood[1]);
        P.box(sx - 3, sy - 9, 7, 6, R.king); P.ellipse(sx, sy - 12, 2.5, 2.5, R.crop); P.hline(sx - 3, sx + 3, sy - 14, R.crop[2]);
    }
    if (p.prop) prop(g, p.prop, W - 22, g.by - 6);
    // Kingdom marker on the gate posts
    P.t = TAG.deco;
    P.set(g.doorX - 5, g.by - 9, R.king[1]); P.set(g.doorX + 5, g.by - 9, R.king[1]);
    P.set(g.doorX - 5, g.by - 10, R.king[0]); P.set(g.doorX + 5, g.by - 10, R.king[0]);
}

// --- special recipes ----------------------------------------------------------------------

function rCampfire(g) {
    const { P, frame } = g;
    const by = g.by - 1;
    P.t = TAG.ground;
    P.ellipse(16, by - 4, 11, 4, R.yard[2]);
    P.t = TAG.deco;
    for (let a = 0; a < 10; a++) { const ang = (a / 10) * Math.PI * 2; P.ellipse(16 + Math.cos(ang) * 9, by - 4 + Math.sin(ang) * 3.5, 1.8, 1.4, R.stone); }
    P.line(10, by - 2, 22, by - 6, R.wood[1]); P.line(10, by - 6, 22, by - 2, R.wood[2]);
    P.box(2, by - 4, 6, 3, R.wood); P.box(24, by - 4, 6, 3, R.wood); // log seats
    P.t = TAG.fx;
    const fh = Math.min(14, by - g.top - 6);
    P.poly([[11, by - 4], [21, by - 4], [17 + frame, by - 4 - fh], [15 + frame, by - 4 - fh]], R.fire);
    P.poly([[13, by - 4], [19, by - 4], [16 - frame, by - 4 - Math.round(fh * 0.6)]], R.fire[0]);
    P.ellipse(19 - frame * 2, by - 6 - fh, 1.5, 1.2, R.smoke);
    P.t = TAG.deco;
    P.vline(28, by - 14, by - 4, R.wood[2]); P.rect(29, by - 14, 3, 3, R.king[1]);
}

function rWell(g) {
    const { P } = g;
    const by = g.by - 1;
    P.t = TAG.wall;
    P.box(7, by - 8, 18, 8, R.stone);
    P.texture(7, by - 8, 18, 8, (i, j) => (j % 4 === 3 || (i + (j > 3 ? 3 : 0)) % 6 === 0 ? R.stone[2] : 0));
    P.ellipse(16, by - 8, 9, 3, R.stone);
    P.ellipse(16, by - 8, 6.5, 2, R.water);
    P.vline(8, by - 22, by - 9, R.wood[1]); P.vline(23, by - 22, by - 9, R.wood[2]);
    P.hline(8, 23, by - 19, R.wood[0]);
    P.vline(16, by - 18, by - 12, R.cloth[2]); P.box(14, by - 12, 4, 3, R.king);
    P.t = TAG.roof;
    kitRoof(g, 5, 26, by - 22, g.top, { peaks: 1, domes: 1, pitched: true });
}

function rTotem(g) {
    const { P, race } = g;
    const by = g.by - 1;
    const top = g.top;
    P.t = TAG.ground; P.ellipse(16, by - 1, 8, 2, R.stone[2]);
    P.t = TAG.wall;
    if (race === 'dwarf') {
        P.box(10, top + 6, 12, by - top - 6, R.stone);
        P.ellipse(16, top + 14, 4, 4, R.stone); P.rect(13, top + 13, 2, 1, SLOT.ink); P.rect(18, top + 13, 2, 1, SLOT.ink);
        P.rect(12, top + 18, 8, 6, R.roof2[1]); // braided bronze beard
        P.box(9, top + 3, 14, 4, R.metal); P.set(16, top + 4, R.king[1]);
        P.hline(10, 21, by - 6, R.king[1]);
    } else if (race === 'elf') {
        P.poly([[12, by], [20, by], [18, top + 8], [14, top + 8]], R.marble);
        P.vline(15, top + 12, by - 2, R.leaf[1]); P.set(16, top + 18, R.leaf[0]); P.set(14, top + 24, R.leaf[0]);
        P.t = TAG.deco; P.ellipse(16, top + 6, 5, 5, R.leaf); P.set(16, top + 6, R.glow[1]); P.set(18, by - 6, R.king[1]); P.set(13, by - 9, R.king[1]);
    } else {
        P.box(12, top + 4, 8, by - top - 4, R.wood);
        for (let y = top + 6; y < by - 6; y += 10) {
            P.rect(13, y + 2, 2, 2, race === 'orc' ? R.fire[1] : SLOT.ink); P.rect(17, y + 2, 2, 2, race === 'orc' ? R.fire[1] : SLOT.ink);
            P.hline(13, 18, y + 6, R.wood[2]);
            P.hline(12, 19, y + 8, R.king[1]);
        }
        P.t = TAG.deco;
        if (race === 'orc') { P.ellipse(16, top + 3, 4, 3, R.bone); P.set(14, top + 3, R.dark[2]); P.set(18, top + 3, R.dark[2]); P.line(9, top + 1, 12, top + 4, R.bone[1]); P.line(23, top + 1, 20, top + 4, R.bone[1]); }
        else { P.line(6, top + 8, 12, top + 10, R.wood[1]); P.line(26, top + 8, 20, top + 10, R.wood[2]); P.poly([[11, top + 5], [21, top + 5], [16, top]], R.king); }
    }
}

/** Auto-joining wall segment. mask: E=1, W=2, N=4, S=8, 16 = carries a banner. */
function rWall(g, p) {
    const { P, race, era, mask = 0 } = g;
    const by = g.by - 1;
    const top = g.top + 3;
    const l = mask & 2 ? 0 : 7;
    const r = mask & 1 ? 31 : 24;
    const w = r - l + 1;
    P.t = TAG.wall;
    if (p.prism) {
        P.box(l, top + 4, w, by - top - 4, R.glass);
        P.texture(l, top + 4, w, by - top - 4, (i, j) => ((i + j) % 7 === 0 ? R.glass[0] : (i - j + 64) % 9 === 0 ? R.teal[1] : 0));
        P.hline(l, r, top + 4, R.metal[0]); P.hline(l, r, by - 2, R.metal[2]);
        P.box(11, top, 10, by - top, R.metal); P.set(16, top + 2, R.teal[1]); P.set(16, top + 3, R.king[1]);
        return;
    }
    kitWall(g, l, top + 4, w, by - top - 4);
    P.hline(l, r, top + 4, race === 'orc' ? R.wall[0] : R.stone[0]); // walkway
    // Crenellations / caps
    if (race === 'orc' && era !== 'modern') {
        for (let x = l; x <= r; x += 3) P.poly([[x, top + 5], [x + 3, top + 5], [x + 1.5, top]], R.wall);
    } else if (race === 'elf') {
        for (let x = l + 1; x <= r - 2; x += 6) P.ellipse(x + 2, top + 4, 2.5, 3, R.wall, true);
        P.t = TAG.deco; for (let x = l; x <= r; x += 3) P.set(x, top + 6 + (x % 2), R.leaf[x % 6 === 0 ? 0 : 1]);
    } else {
        for (let x = l; x <= r - 2; x += 5) P.box(x, top, 3, 4, race === 'dwarf' ? R.wall : R.stone);
    }
    P.t = TAG.deco;
    if (mask & 16) wallBanner(g, 14, top + 7, 9);
    else { P.set(16, top + 5, R.king[1]); P.set(17, top + 5, R.king[1]); }
    if (!(mask & 3)) { P.t = TAG.wall; P.box(l - 1, top - 2, w + 2, 3, race === 'orc' ? R.wood : R.stone); }
}

function rCistern(g) {
    const { P } = g;
    const by = g.by - 1;
    P.t = TAG.wall;
    P.box(3, by - 10, 26, 10, R.stone);
    P.texture(3, by - 10, 26, 10, (i, j) => (j === 4 || (j > 4 && i % 6 === 0) ? R.stone[2] : 0));
    P.rect(5, by - 9, 22, 3, R.water[1]); P.hline(5, 26, by - 9, R.water[0]);
    P.box(13, by - 17, 6, 8, R.stone); P.set(16, by - 13, R.dark[1]);
    P.t = TAG.fx; P.vline(16, by - 12, by - 9, R.glass[0]); P.t = TAG.deco;
    P.box(14, by - 19, 4, 2, R.king);
}

/** Bridge span: deck planks auto-orient with neighbouring spans (mask as for walls). */
function rBridge(g) {
    const { P, mask = 0 } = g;
    const by = g.by - 1;
    const vertical = (mask & 12) && !(mask & 3);
    P.t = TAG.ground;
    if (vertical) {
        P.box(7, 0, 18, by + 1, R.wood);
        P.texture(7, 0, 18, by + 1, (i, j) => (j % 4 === 3 ? R.wood[2] : 0));
        P.t = TAG.deco;
        P.vline(6, 0, by, R.wood[2]); P.vline(25, 0, by, R.wood[2]);
        for (let y = 2; y < by; y += 10) { P.box(5, y, 3, 4, R.wood); P.box(24, y, 3, 4, R.wood); }
        P.rect(26, 3, 3, 3, R.king[1]);
    } else {
        P.box(0, by - 12, 32, 10, R.wood);
        P.texture(0, by - 12, 32, 10, (i) => (i % 4 === 3 ? R.wood[2] : 0));
        P.t = TAG.deco;
        P.hline(0, 31, by - 15, R.wood[0]); P.hline(0, 31, by - 2, R.wood[2]);
        for (let x = 1; x < 32; x += 10) { P.vline(x, by - 17, by - 12, R.wood[1]); P.vline(x, by - 1, by, R.wood[2]); }
        if (!(mask & 3) || (mask & 16)) { P.vline(30, by - 22, by - 15, R.wood[2]); P.rect(27, by - 22, 3, 3, R.king[1]); }
        else P.set(16, by - 15, R.king[1]);
    }
}

function rStoragePit(g) {
    const { P, W } = g;
    const by = g.by - 1;
    plate(g, 3, g.fy + 6, W - 6, g.Hc - g.fy - 7, R.yard, true);
    P.t = TAG.roof;
    P.ellipse(22, by - 2, 19, Math.min(22, by - g.top - 6), R.roof, true);
    P.texture(2, g.top, 40, by - g.top, (i, j, s) => (s >= R.roof[0] && s <= R.roof[2] && (i * 5 + j * 3) % 7 === 0 ? R.roof[2] : 0));
    P.t = TAG.wall;
    kitDoor(g, g.doorX, by - 1, 0.9);
    P.t = TAG.deco;
    prop(g, 'crates', 44, by);
    prop(g, 'pots', 44, by - 16 > g.top ? by - 14 : by);
    kitFlag(g, 36, by - 14, Math.min(10, by - 14 - g.top));
}

function rHerbGarden(g) {
    const { P, W } = g;
    const by = g.by - 1;
    plate(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3, R.yard, true);
    prop(g, 'herbs', 34, by - 2);
    prop(g, 'herbs', 34, by - 16);
    prop(g, 'cauldron', 46, g.fy + 18);
    body(g, 4, 26, g.top, { door: g.doorX, emblem: null, banner: false, windows: true });
    fence(g, 32, g.fy + 4, W - 34, by - g.fy - 3, null);
    sign(g, 'leaf', 20, by - 16);
    kitFlag(g, 58, g.fy + 8, 8);
}

function rCorral(g) {
    const { P, W } = g;
    const by = g.by - 1;
    plate(g, 26, g.fy + 4, W - 28, by - g.fy - 3, R.grass, true);
    fence(g, 27, g.fy + 6, W - 30, by - g.fy - 5, g.doorX - 4, 9);
    body(g, 3, 22, g.top, { door: 14, doorScale: 0.8, banner: false, windows: false });
    wallBanner(g, 4, g.by - 20, 6);
    P.t = TAG.deco;
    // Animals: sheep / pigs (race flavour: orc boars)
    const animal = (x, y, ramp) => { P.ellipse(x, y, 4.5, 3, ramp); P.ellipse(x + 4, y - 1, 2, 2, R.dark); P.vline(x - 2, y + 2, y + 3, R.dark[1]); P.vline(x + 2, y + 2, y + 3, R.dark[1]); };
    const fur = g.race === 'orc' ? R.hide : R.cloth;
    animal(44, g.fy + 26, fur); animal(66, g.fy + 34, fur); animal(54, by - 10, fur);
    prop(g, 'trough', 74, by - 4);
    prop(g, 'hay', 32, g.fy + 22);
}

function rStables(g) {
    const { P, W } = g;
    const by = g.by - 1;
    const b = body(g, 4, W - 8, g.top + 6, { door: g.doorX, doorScale: 1.2, emblem: null, windows: false, banner: false });
    P.t = TAG.wall;
    for (const sx of [10, 26, 62, 78]) {
        P.rect(sx, by - 13, 9, 12, R.dark[1]);
        P.box(sx, by - 7, 9, 6, R.wood);
        P.line(sx, by - 7, sx + 8, by - 2, R.wood[2]);
        if (sx === 26 || sx === 78) { P.ellipse(sx + 4, by - 11, 2.5, 2, R.hide); P.set(sx + 4, by - 13, R.hide[2]); }
    }
    sign(g, 'horse', 40, b.wallTop + 2);
    wallBanner(g, W - 12, b.wallTop + 2, 6);
    prop(g, 'hay', W - 14, by);
}

function rWindmill(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    plate(g, 2, g.fy + 2, W - 4, 30, R.yard, true);
    prop(g, 'sacks', 44, g.by - 1);
    const cx = 26;
    const capY = g.top + 26;
    P.t = TAG.wall;
    P.poly([[9, by], [44, by], [37, capY], [15, capY]], g.race === 'orc' ? R.wall : g.race === 'dwarf' ? R.wall : R.wall);
    P.texture(9, capY, 36, by - capY, (i, j, s) => (g.race === 'dwarf' ? (j % 4 === 3 ? R.wall[2] : 0) : g.race === 'orc' ? (i % 3 === 2 ? R.wall[2] : 0) : (j % 6 === 5 ? R.wall[2] : 0)));
    kitWindow(g, 24, capY + 8);
    kitDoor(g, g.doorX, by - 1, 0.9);
    wallBanner(g, 33, capY + 16, 6);
    P.t = TAG.roof;
    kitRoof(g, 13, 39, capY, capY - 10 > g.top ? capY - 10 : g.top + 2, { peaks: 1, domes: 1, pitched: true });
    // Sails (2 frames: + and x)
    P.t = TAG.deco;
    const hy = capY - 2;
    const L = Math.min(24, hy - g.top);
    for (let a = 0; a < 4; a++) {
        const ang = a * Math.PI / 2 + (frame ? Math.PI / 4 : 0) - Math.PI / 2 + 0.2;
        const ex = cx + Math.cos(ang) * L, ey = hy + Math.sin(ang) * L * 0.85;
        P.line(cx, hy, ex, ey, R.wood[2]);
        const nx = -Math.sin(ang), ny = Math.cos(ang);
        for (let k = 0.3; k <= 1; k += 0.08) {
            const px = cx + Math.cos(ang) * L * k, py = hy + Math.sin(ang) * L * 0.85 * k;
            for (let s = 1; s <= 4; s++) P.set(px + nx * s, py + ny * s * 0.85, R.cloth[s === 4 ? 2 : (k * 10) % 2 < 1 ? 0 : 1]);
        }
    }
    P.ellipse(cx, hy, 2.5, 2.5, R.metal);
    P.set(cx, hy, R.king[1]);
}

function rQuarry(g) {
    const { P, W } = g;
    const by = g.by - 1;
    plate(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3, R.yard, true);
    // Stepped stone terraces cut into a rock face at the back
    P.t = TAG.wall;
    P.poly([[2, by - 26], [W - 3, by - 34], [W - 3, g.top + 4], [W - 18, g.top], [10, g.top + 8], [2, g.top + 16]], R.stone);
    for (let k = 0; k < 4; k++) {
        const y = g.top + 12 + k * 9;
        if (y > by - 28) break;
        P.hline(4, W - 5, y, R.stone[2]); P.hline(4, W - 5, y + 1, R.stone[0]);
    }
    P.texture(2, g.top, W - 4, by - 26 - g.top, (i, j, s) => (hash(i >> 2, j >> 2, g.seed) > 0.85 && s === R.stone[1] ? R.stone[2] : 0));
    body(g, 4, 26, by - 24, { door: g.doorX, doorScale: 0.8, banner: false, windows: false });
    prop(g, 'stones', 34, by);
    prop(g, 'crane', 40, by - 8);
    P.t = TAG.deco; P.rect(34, by - 16, 3, 4, R.king[1]); P.vline(33, by - 18, by - 6, R.wood[2]);
}

function rDeepHouse(g, p) {
    const { W } = g;
    plate(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3, R.yard, true);
    body(g, 4, W - 8, g.top, { door: g.doorX, emblem: p.emblem, chimney: W - 20, bigWindows: true });
    prop(g, p.prop, W - 20, g.by - 1);
}

function rMarket(g) {
    const { P, W } = g;
    const by = g.by - 1;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    // Covered market hall at the back
    body(g, 8, W - 16, g.top, { yb: by - 30, door: null, emblem: null, roof: {}, banner: false });
    sign(g, 'coin', W / 2 - 4, by - 48);
    // Stalls with kingdom-striped awnings
    const goods = [R.crop, R.leaf, R.king, R.cloth, R.gold, R.water];
    for (let i = 0; i < 3; i++) {
        const sx = 6 + i * 30;
        if (Math.abs(sx + 11 - g.doorX) < 6) continue;
        P.t = TAG.wall;
        P.box(sx, by - 8, 22, 7, R.wood);
        for (let k = 0; k < 6; k++) P.ellipse(sx + 3 + k * 3.2, by - 9, 1.6, 1.4, goods[(i * 2 + k) % goods.length]);
        P.vline(sx, by - 20, by - 1, R.wood[2]); P.vline(sx + 21, by - 20, by - 1, R.wood[2]);
        P.t = TAG.roof;
        P.poly([[sx - 2, by - 14], [sx + 23, by - 14], [sx + 21, by - 22], [sx, by - 22]], R.cloth);
        P.texture(sx - 2, by - 22, 26, 9, (ii, jj, s) => (Math.floor(ii / 4) % 2 === 0 && s >= R.cloth[0] && s <= R.cloth[2] ? R.king[s - R.cloth[0]] : 0));
    }
    prop(g, 'barrels', 40, by);
    kitFlag(g, 6, by - 30, Math.min(14, by - 30 - g.top));
}

function rMine(g) {
    const { P, W } = g;
    const by = g.by - 1;
    P.t = TAG.wall;
    P.ellipse(W / 2, by - 4, W / 2 - 2, by - 4 - g.top, R.stone, true);
    P.texture(2, g.top, W - 4, by - g.top, (i, j, s) => (s >= R.stone[0] && s <= R.stone[2] ? (j < 8 + hash(i, g.seed) * 3 ? R.grass[j < 2 ? 0 : 1] : hash(i >> 2, j >> 2, g.seed) > 0.8 ? R.stone[2] : 0) : 0));
    P.rect(2, by - 4, W - 4, 5, R.stone[1]);
    // Timber-framed entrance
    const cx = g.doorX;
    P.rect(cx - 9, by - 22, 18, 22, R.dark[2]);
    P.box(cx - 11, by - 24, 3, 24, R.wood); P.box(cx + 8, by - 24, 3, 24, R.wood); P.box(cx - 12, by - 26, 24, 3, R.wood);
    P.set(cx, by - 25, R.king[1]); P.set(cx - 1, by - 25, R.king[1]); P.set(cx + 1, by - 25, R.king[1]);
    prop(g, 'lamp', cx + 13, by - 2);
    prop(g, 'cart_rail', cx - 8, by);
    prop(g, 'stones', 8, by);
    prop(g, 'crates', W - 18, by);
    kitFlag(g, W - 24, by - 26, Math.min(12, by - 26 - g.top));
    sign(g, 'pickaxe', cx - 26, by - 20);
}

function rDock(g, p) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    const kind = p.kind;
    // Plank pier along the front
    P.t = TAG.ground;
    plate(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3, R.yard, true);
    P.rect(0, by - 10, W, 11, R.water[1]);
    P.texture(0, by - 10, W, 11, (i, j) => ((i + j * 3) % 9 === 0 ? R.water[0] : 0));
    P.box(0, by - 14, W, 6, R.wood);
    P.texture(0, by - 14, W, 6, (i) => (i % 5 === 4 ? R.wood[2] : 0));
    for (let x = 3; x < W; x += 12) P.vline(x, by - 8, by - 2, R.wood[2]);
    if (kind === 'harbor') {
        body(g, 4, Math.round(W * 0.55), g.top + 8, { yb: by - 15, door: g.doorX < W * 0.55 ? g.doorX : 28, emblem: 'ship', chimney: 8 });
        prop(g, 'crane', W - 28, by - 15);
        prop(g, 'crates', W - 46, by - 15);
        prop(g, 'boat', 30, by - 1);
        kitFlag(g, W - 6, by - 15, Math.min(16, by - 15 - g.top));
    } else {
        const big = kind !== 'dockyard';
        const hx0 = kind === 'mythic' ? 10 : big ? 30 : 34, hx1 = W - (kind === 'mythic' ? 10 : 8);
        const keel = by - 16;
        const depth = kind === 'mythic' ? 34 : big ? 24 : 18;
        // Slipway + hull (ribs while building, planked when big)
        P.t = TAG.wall;
        P.poly([[hx0, keel - depth], [hx1, keel - depth - 4], [hx1 - 10, keel], [hx0 + 6, keel]], R.wood);
        if (!big) P.texture(hx0, keel - depth - 4, hx1 - hx0, depth + 4, (i, j, s) => (i % 5 !== 0 && j > 3 && s !== R.wood[0] ? R.dark[0] : 0));
        else P.texture(hx0, keel - depth - 4, hx1 - hx0, depth + 4, (i, j) => (j % 4 === 3 ? R.wood[2] : 0));
        if (kind === 'mythic') { P.hline(hx0 + 2, hx1 - 2, keel - depth + 2, R.gold[1]); P.hline(hx0 + 4, hx1 - 10, keel - 4, R.gold[2]); }
        if (big) {
            const masts = kind === 'mythic' ? 3 : 2;
            for (let m = 0; m < masts; m++) {
                const mx = Math.round(hx0 + (hx1 - hx0) * (m + 1) / (masts + 1));
                P.t = TAG.deco;
                P.vline(mx, g.top + 2, keel - depth, R.wood[2]);
                P.hline(mx - 6, mx + 6, g.top + 10, R.wood[1]);
                if (kind === 'mythic') { P.box(mx - 6, g.top + 11, 13, 12, R.king); P.set(mx, g.top + 16, R.gold[0]); }
            }
        }
        // Scaffold at the bow
        P.t = TAG.deco;
        for (let x = hx0 - 4; x <= hx0 + 8; x += 6) P.vline(x, keel - depth - 6, keel, R.wood[1]);
        P.hline(hx0 - 4, hx0 + 8, keel - depth + 2, R.wood[0]);
        if (kind !== 'mythic') body(g, 4, big ? 24 : 28, g.top + 6, { yb: by - 15, door: 16, doorScale: 0.8, emblem: null, windows: false, banner: true });
        prop(g, 'crane', kind === 'mythic' ? W - 26 : W - 22, by - 15);
        kitFlag(g, 2, by - 15, Math.min(14, by - 15 - g.top));
    }
}

function rVault(g) {
    const { P, W } = g;
    const by = g.by - 1;
    const b = body(g, 4, W - 8, g.top + 10, { door: null, windows: false, wallFrac: 0.8, banner: false, roof: {} });
    P.t = TAG.wall;
    const cx = g.doorX, cy = by - 14;
    P.ellipse(cx, cy, 13, 13, R.stone);
    P.ellipse(cx, cy, 11, 11, R.metal);
    P.ellipse(cx, cy, 4, 4, R.gold);
    for (let a = 0; a < 6; a++) { const ang = a * Math.PI / 3; P.line(cx + Math.cos(ang) * 5, cy + Math.sin(ang) * 5, cx + Math.cos(ang) * 9, cy + Math.sin(ang) * 9, R.metal[2]); }
    if (g.era === 'modern') P.set(cx + 7, cy - 7, R.teal[1]);
    wallBanner(g, 10, b.wallTop + 2, 9);
    wallBanner(g, W - 14, b.wallTop + 2, 9);
    kitFlag(g, W / 2, b.wallTop - 2, Math.min(12, b.wallTop - 2 - g.top));
    prop(g, 'strongbox', W - 26, by);
}

function rPlaza(g) {
    const { P, W } = g;
    const by = g.by - 1;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    body(g, 10, W - 20, g.top, { yb: by - 36, door: null, banner: false, emblem: null, bigWindows: true });
    sign(g, 'mask', 20, by - 52);
    statue(g, W / 2, by - 6, 26, R.stone);
    prop(g, 'bench', 8, by - 2);
    prop(g, 'lamp', 26, by - 2);
    prop(g, 'lamp', W - 30, by - 2);
    prop(g, 'pots', W - 18, by - 2);
    kitFlag(g, W - 12, by - 36, Math.min(14, by - 36 - g.top));
}

/** Race statue on a plinth: human knight, elf tree of life, dwarf hammer-bearer, orc skull idol. */
function statue(g, cx, yb, h, ramp) {
    const { P, race } = g;
    const t = P.t;
    cx = Math.round(cx);
    const k = Math.max(1, h / 30); // width scale with height
    P.t = TAG.wall;
    P.box(cx - Math.round(9 * k), yb - 5, Math.round(18 * k) + 1, 5, R.stone);
    P.box(cx - Math.round(7 * k), yb - 9, Math.round(14 * k) + 1, 4, R.stone);
    yb -= 9;
    h -= 9;
    const top = yb - h;
    if (race === 'elf') {
        P.poly([[cx - 3 * k, yb], [cx + 3 * k, yb], [cx + 1.5 * k, top + h * 0.45], [cx - 1.5 * k, top + h * 0.45]], ramp);
        P.line(cx, top + h * 0.5, cx - 7 * k, top + h * 0.32, ramp[1]);
        P.line(cx, top + h * 0.55, cx + 7 * k, top + h * 0.36, ramp[2]);
        P.ellipse(cx - 6 * k, top + h * 0.3, 6 * k, 5 * k, ramp);
        P.ellipse(cx + 6 * k, top + h * 0.3, 6 * k, 5 * k, ramp);
        P.ellipse(cx, top + h * 0.2, 7 * k, 6 * k, ramp);
    } else if (race === 'orc') {
        P.box(cx - 3 * k, top + 9 * k, 6 * k + 1, h - 9 * k, ramp);
        P.ellipse(cx, top + 6 * k, 6 * k, 5.5 * k, R.bone);
        P.rect(cx - 3 * k, top + 5 * k, 2 * k, 2 * k, R.dark[2]); P.rect(cx + 1 * k, top + 5 * k, 2 * k, 2 * k, R.dark[2]);
        P.line(cx - 9 * k, top, cx - 5 * k, top + 5 * k, R.bone[1]); P.line(cx + 9 * k, top, cx + 5 * k, top + 5 * k, R.bone[1]);
    } else {
        // Standing figure: legs, torso, head; sword (human) or hammer (dwarf)
        const legW = 7 * k;
        P.box(cx - legW / 2, top + h * 0.55, legW + 1, h * 0.45, ramp);
        P.vline(cx, top + h * 0.6, yb - 1, ramp[2]);
        P.poly([[cx - 6 * k, top + h * 0.56], [cx + 6 * k, top + h * 0.56], [cx + 5 * k, top + h * 0.2], [cx - 5 * k, top + h * 0.2]], ramp);
        P.ellipse(cx, top + h * 0.12, 3.4 * k, 3.4 * k, ramp);
        if (race === 'dwarf') { P.box(cx + 5 * k, top, 5 * k, 4 * k, ramp); P.vline(cx + 7 * k, top + 4 * k, top + h * 0.5, ramp[2]); P.rect(cx - 2 * k, top + h * 0.18, 4 * k, h * 0.2, ramp[0]); }
        else { P.vline(cx + 7 * k, top - 1, top + h * 0.55, ramp[0]); P.hline(cx + 5 * k, cx + 9 * k, top + h * 0.22, ramp[2]); P.line(cx + 5 * k, top + h * 0.3, cx + 6 * k, top + h * 0.22, ramp[1]); }
    }
    P.t = TAG.deco;
    P.hline(cx - Math.round(6 * k), cx + Math.round(6 * k), yb + 5, R.king[1]);
    P.t = t;
}

function rRailDepot(g) {
    const { P, W } = g;
    const by = g.by - 1;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    // Arched train shed
    P.t = TAG.wall;
    for (let x = 6; x < W - 4; x += 14) P.box(x, by - 40, 3, 26, R.metal);
    P.t = TAG.roof;
    P.ellipse(W / 2, by - 38, W / 2 - 3, Math.min(30, by - 38 - g.top), R.glass, true);
    P.texture(3, g.top, W - 6, by - 38 - g.top, (i, j, s) => (s >= R.glass[0] && s <= R.glass[2] && (i % 6 === 0 || j % 5 === 0) ? R.metal[2] : 0));
    P.hline(4, W - 5, by - 38, R.metal[1]);
    P.t = TAG.ground;
    for (const y of [by - 12, by - 4]) { P.hline(0, W - 1, y, R.metal[1]); P.hline(0, W - 1, y - 2, R.metal[2]); for (let x = 1; x < W; x += 4) P.vline(x, y - 2, y, R.wood[2]); }
    // Locomotive
    P.t = TAG.deco;
    P.box(16, by - 22, 30, 10, R.metal);
    P.box(38, by - 30, 10, 18, R.metal); P.rect(40, by - 28, 6, 5, SLOT.win);
    P.box(20, by - 28, 4, 6, R.dark);
    P.hline(16, 47, by - 16, R.king[1]);
    for (const wx of [20, 28, 36, 44]) { P.ellipse(wx, by - 11, 3, 3, R.dark); P.set(wx, by - 11, R.metal[0]); }
    P.t = TAG.fx; P.ellipse(22 + g.frame, by - 33, 3, 2, R.smoke); P.ellipse(19, by - 38, 2, 1.6, R.smoke);
    if (g.era === 'modern') { P.t = TAG.deco; P.set(17, by - 20, R.teal[1]); }
    kitFlag(g, W - 10, by - 38, Math.min(14, by - 38 - g.top));
}

function rSanctuary(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    // Pavilion: columns + dome at the back
    const px0 = 18, px1 = W - 18, pb = by - 26;
    P.t = TAG.wall;
    for (let x = px0; x <= px1; x += 15) P.box(x, pb - 24, 4, 24, g.race === 'elf' ? R.wall2 : R.marble);
    P.rect(px0 + 4, pb - 22, px1 - px0 - 4, 20, R.dark[0]);
    P.t = TAG.roof;
    P.box(px0 - 3, pb - 28, px1 - px0 + 10, 5, R.marble);
    P.ellipse(W / 2, pb - 28, (px1 - px0) / 2 + 2, Math.min(18, pb - 28 - g.top), g.race === 'elf' ? R.roof : R.marble, true);
    P.t = TAG.deco; P.set(W / 2, g.top + 1, R.king[1]); P.ellipse(W / 2, pb - 12, 2, 2, R.glow);
    // Healing pool
    P.t = TAG.ground;
    P.ellipse(W / 2, by - 11, 26, 8, R.stone);
    P.ellipse(W / 2, by - 11, 23, 6, R.water);
    P.t = TAG.fx;
    P.ellipse(W / 2 - 8 + frame * 4, by - 12, 3, 1.4, R.glow[0]);
    P.ellipse(W / 2 + 10 - frame * 4, by - 10, 2, 1, R.teal[0]);
    P.t = TAG.deco;
    prop(g, 'herbs', 4, by - 2);
    prop(g, 'herbs', W - 18, by - 2);
    sign(g, 'cross', px1 + 2, pb - 22);
}

function rAirship(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    body(g, 4, 40, g.top + 30, { door: g.doorX < 44 ? g.doorX : 24, emblem: null, banner: true });
    // Lattice mooring mast
    P.t = TAG.wall;
    const mx = W - 24;
    P.vline(mx - 4, g.top + 6, by, R.metal[1]); P.vline(mx + 4, g.top + 6, by, R.metal[2]);
    for (let y = g.top + 8; y < by; y += 6) { P.line(mx - 4, y, mx + 4, y + 6, R.metal[1]); P.hline(mx - 4, mx + 4, y, R.metal[2]); }
    P.box(mx - 6, g.top + 2, 13, 5, R.metal);
    // Airship balloon tethered to the mast
    P.t = TAG.deco;
    const bx = 38, byy = g.top + 14 + frame;
    P.ellipse(bx, byy, 26, 11, R.cloth);
    P.texture(bx - 26, byy - 11, 52, 22, (i, j, s) => (s >= R.cloth[0] && s <= R.cloth[2] && Math.floor(i / 6) % 2 === 0 ? R.king[s - R.cloth[0]] : 0));
    P.box(bx - 8, byy + 12, 16, 5, R.wood); P.rect(bx - 6, byy + 13, 3, 2, SLOT.win); P.rect(bx + 2, byy + 13, 3, 2, SLOT.win);
    P.line(bx - 6, byy + 10, bx - 6, byy + 12, R.wood[2]); P.line(bx + 6, byy + 10, bx + 6, byy + 12, R.wood[2]);
    P.line(bx + 26, byy, mx - 6, g.top + 4, R.cloth[2]);
    if (g.era === 'modern') P.set(bx + 24, byy, R.teal[1]);
}

function rKeep(g) {
    const { P, W, race } = g;
    const by = g.by - 1;
    const twW = 18;
    const bodyTop = g.top + 22;
    const b = body(g, 14, W - 28, bodyTop, { door: g.doorX, doorScale: 1.4, emblem: null, wallFrac: 0.82, roof: {} });
    // Crenellations along the keep roof line
    P.t = TAG.wall;
    for (let x = 14; x < W - 14; x += 6) P.box(x, b.wallTop - 4, 4, 4, race === 'orc' ? R.wood : R.stone);
    // Corner towers
    for (const tx of [2, W - twW - 2]) {
        P.t = TAG.wall;
        kitWall(g, tx, g.top + 14, twW, by - g.top - 13);
        for (let x = tx; x < tx + twW; x += 5) P.box(x, g.top + 10, 3, 4, race === 'orc' ? R.wood : R.stone);
        kitWindow(g, tx + 7, g.top + 22);
        kitWindow(g, tx + 7, g.top + 42);
        P.t = TAG.roof;
        kitRoof(g, tx - 1, tx + twW, g.top + 9, g.top, { peaks: 1, domes: 1, pitched: true });
    }
    kitFlag(g, W / 2, b.wallTop - 4, Math.min(16, b.wallTop - 4 - g.top));
    wallBanner(g, g.doorX - 16, b.wallTop + 4, 10);
    wallBanner(g, g.doorX + 12, b.wallTop + 4, 10);
}

function rCathedral(g) {
    const { P, W, race } = g;
    const by = g.by - 1;
    const spireW = 22;
    const b = body(g, 4 + spireW - 4, W - 2 * spireW, g.top + 40, { door: null, windows: false, wallFrac: 0.62, roof: {}, banner: false });
    // Twin spires
    for (const sx of [4, W - spireW - 4]) {
        P.t = TAG.wall;
        kitWall(g, sx, g.top + 34, spireW, by - g.top - 33);
        kitWindow(g, sx + 8, g.top + 44, true);
        kitWindow(g, sx + 8, g.top + 70, true);
        P.t = TAG.roof;
        if (race === 'elf') { P.ellipse(sx + spireW / 2, g.top + 34, spireW / 2 + 1, 32, R.roof, true); }
        else if (race === 'dwarf') { P.box(sx - 1, g.top + 26, spireW + 2, 9, R.stone); for (let x = sx; x < sx + spireW; x += 5) P.box(x, g.top + 22, 3, 4, R.stone); P.box(sx + 6, g.top + 6, 10, 16, R.metal); }
        else P.poly([[sx - 2, g.top + 35], [sx + spireW + 1, g.top + 35], [sx + spireW / 2 + 1, g.top], [sx + spireW / 2 - 1, g.top]], race === 'orc' ? R.roof : R.roof);
        P.t = TAG.deco; P.set(sx + spireW / 2, g.top, R.gold[0]); P.set(sx + spireW / 2, g.top + 1, R.king[1]);
    }
    // Rose window + great door
    P.t = TAG.wall;
    const cx = g.doorX;
    P.ellipse(cx, b.wallTop + 16, 11, 11, R.stone);
    P.ellipse(cx, b.wallTop + 16, 9, 9, R.glass);
    for (let a = 0; a < 8; a++) { const ang = a * Math.PI / 4; P.line(cx, b.wallTop + 16, cx + Math.cos(ang) * 9, b.wallTop + 16 + Math.sin(ang) * 9, R.king[a % 2 ? 1 : 2]); }
    P.ellipse(cx, b.wallTop + 16, 2.5, 2.5, R.gold);
    kitDoor(g, cx, by - 1, 1.8);
    for (let x = 28; x < W - 28; x += 14) if (Math.abs(x + 3 - cx) > 16) kitWindow(g, x, b.wallTop + 30, true);
    portico(g, cx, b, 1.8);
}

function rArena(g, p) {
    const { P, W, race } = g;
    const by = g.by - 1;
    const cx = W / 2;
    const mat = race === 'orc' ? R.wood : race === 'elf' ? R.marble : R.stone;
    const rx = W / 2 - 3;
    const H = by - g.top;
    if (p.full) {
        // Oval colosseum: back rim, arena floor, front arcaded wall
        P.t = TAG.wall;
        P.ellipse(cx, g.top + H * 0.42, rx, H * 0.42, mat);
        P.ellipse(cx, g.top + H * 0.46, rx - 10, H * 0.32, R.stone[2]);
        P.ellipse(cx, g.top + H * 0.5, rx - 16, H * 0.24, R.yard);
        for (let k = 1; k < 4; k++) P.ellipse(cx, g.top + H * 0.46, rx - 10 + k * 0, H * 0.32 - k * 3, R.stone[k % 2 ? 1 : 2], false);
        P.ellipse(cx, g.top + H * 0.52, rx - 18, H * 0.22, R.yard);
        const wallTop = g.top + Math.round(H * 0.5);
        P.box(3, wallTop, W - 6, by - wallTop, mat);
        for (let tier = 0; tier < 3; tier++) {
            const ty = wallTop + 5 + tier * 14;
            if (ty + 9 > by - 2) break;
            for (let x = 8; x < W - 10; x += 12) {
                P.ellipse(x + 3, ty + 3, 3, 3, R.dark[1], true);
                P.rect(x, ty + 3, 7, 6, R.dark[1]);
            }
            P.hline(3, W - 4, ty + 11, mat[2]);
        }
        P.hline(3, W - 4, wallTop, mat[0]);
        for (let x = 10; x < W - 10; x += 24) wallBanner(g, x, wallTop - 1, 8);
        kitDoor(g, g.doorX, by - 1, 1.6);
    } else {
        // Half-bowl amphitheatre opening toward the viewer: stepped tiers, arena floor, stage in front
        P.t = TAG.wall;
        const cb = by - 10, ry = H - 8;
        P.ellipse(cx, cb, rx, ry, mat, true);
        const arc = (ax, ay, slot) => { for (let a = Math.PI; a <= Math.PI * 2 + 0.001; a += 0.5 / Math.max(ax, ay)) P.set(cx + Math.cos(a) * ax, cb + Math.sin(a) * ay, slot); };
        for (let k = 1; k <= 6; k++) {
            const ax = rx - k * 7, ay = ry - k * 7;
            if (ax < 14 || ay < 10) break;
            arc(ax, ay, mat[2]);
            arc(ax - 1, ay - 1, mat[0]);
        }
        P.ellipse(cx, cb, rx * 0.42, ry * 0.36, R.yard, true);
        P.hline(3, W - 4, cb, mat[2]);
        for (let x = 12; x < W - 12; x += 20) wallBanner(g, x, cb - ry + Math.round(ry * (1 - Math.sqrt(Math.max(0, 1 - ((x + 2 - cx) / rx) ** 2)))) + 1, 6);
        P.t = TAG.ground;
        P.box(cx - 26, by - 14, 52, 13, R.wood);
        P.texture(cx - 26, by - 14, 52, 13, (i) => (i % 5 === 4 ? R.wood[2] : 0));
        P.t = TAG.deco;
        P.box(cx - 30, by - 30, 6, 30, mat); P.box(cx + 24, by - 30, 6, 30, mat);
        P.box(cx - 24, by - 30, 48, 4, R.king);
        P.texture(cx - 24, by - 30, 48, 4, (i) => (i % 6 === 0 ? R.gold[1] : 0));
        sign(g, 'mask', cx - 4, by - 26);
        kitFlag(g, 6, by - 22, Math.min(18, by - 22 - g.top));
        kitFlag(g, W - 15, by - 22, Math.min(18, by - 22 - g.top));
    }
}

function rMonument(g, p) {
    const { P, W, race, frame } = g;
    const by = g.by - 1;
    const cx = W / 2;
    const ramp = p.gold ? R.gold : race === 'elf' ? R.marble : R.stone;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    P.t = TAG.wall;
    // Stepped plinth
    for (let k = 0; k < 3; k++) P.box(cx - 30 + k * 7, by - 8 - k * 6, 60 - k * 14, 7, R.stone);
    const base = by - 26;
    const h = base - g.top;
    if (race === 'human' || race === 'dwarf') {
        if (p.gold || race === 'dwarf') statue(g, cx, base, h - 3, ramp);
        else {
            P.poly([[cx - 12, base], [cx + 12, base], [cx + 5, g.top + 10], [cx - 5, g.top + 10]], ramp);
            P.poly([[cx - 5, g.top + 10], [cx + 5, g.top + 10], [cx, g.top]], R.gold);
            for (let y = g.top + 18; y < base - 6; y += 12) drawEmblem(P, 'sun', cx - 3, y);
        }
    } else statue(g, cx, base, h - 3, ramp);
    if (p.gold) { P.t = TAG.fx; P.set(cx - 8 + frame * 3, g.top + 10, R.glow[0]); P.set(cx + 9 - frame * 3, g.top + 22, R.glow[0]); P.t = TAG.deco; }
    for (const x of [8, W - 12]) { prop(g, 'lamp', x, by - 2); }
    wallBanner(g, cx - 2, by - 22, 8);
    kitFlag(g, 18, by - 6, Math.min(26, by - 6 - g.top - 20));
    kitFlag(g, W - 26, by - 6, Math.min(26, by - 6 - g.top - 20));
}

function rPortal(g) {
    const { P, W, race, frame } = g;
    const by = g.by - 1;
    const cx = W / 2;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    P.t = TAG.wall;
    for (let k = 0; k < 3; k++) P.box(cx - 34 + k * 6, by - 6 - k * 5, 68 - k * 12, 6, R.stone);
    const ry = Math.round((by - 18 - g.top) / 2);
    const cy = g.top + ry + 1;
    const rx = Math.min(30, ry * 0.75);
    const mat = race === 'orc' ? R.bone : race === 'elf' ? R.marble : race === 'dwarf' ? R.metal : R.stone;
    P.ellipse(cx, cy, rx + 6, ry, mat);
    P.t = TAG.fx;
    for (let k = 0; k < 5; k++) P.ellipse(cx, cy, rx - k * 5, ry - 6 - k * 6, (k + frame) % 2 ? R.teal : R.glow);
    P.t = TAG.deco;
    for (let a = 0; a < 12; a++) { const ang = a * Math.PI / 6; P.set(cx + Math.cos(ang) * (rx + 3), cy + Math.sin(ang) * (ry - 3), a % 3 ? R.teal[1] : R.king[1]); }
    kitFlag(g, 6, by - 16, Math.min(20, by - 16 - g.top));
    kitFlag(g, W - 15, by - 16, Math.min(20, by - 16 - g.top));
}

function rFortress(g) {
    const { P, W, race } = g;
    const by = g.by - 1;
    P.t = TAG.ground;
    P.rect(0, by - 6, W, 7, R.water[1]);
    const wallTop = g.top + 40;
    P.t = TAG.wall;
    kitWall(g, 14, wallTop, W - 28, by - wallTop - 4);
    for (let x = 14; x < W - 14; x += 6) P.box(x, wallTop - 4, 4, 4, R.stone);
    for (let x = 22; x < W - 24; x += 18) { P.t = TAG.deco; prop(g, 'cannon', x, wallTop + 10); }
    for (const tx of [2, W - 26]) {
        P.t = TAG.wall;
        kitWall(g, tx, g.top + 16, 24, by - g.top - 20);
        for (let x = tx; x < tx + 24; x += 5) P.box(x, g.top + 11, 3, 5, R.stone);
        kitWindow(g, tx + 9, g.top + 26);
        P.t = TAG.deco; prop(g, 'cannon', tx + 4, g.top + 46);
        kitFlag(g, tx + 12, g.top + 11, 11);
    }
    kitDoor(g, g.doorX, by - 5, 1.7);
    wallBanner(g, g.doorX - 22, wallTop + 4, 12);
    wallBanner(g, g.doorX + 18, wallTop + 4, 12);
}

function rGate(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    P.t = TAG.ground;
    P.rect(0, by - 12, W, 13, R.water[1]);
    P.texture(0, by - 12, W, 13, (i, j) => ((i + j * 5) % 11 === 0 ? R.water[0] : 0));
    const tw = 30;
    for (const tx of [2, W - tw - 2]) {
        P.t = TAG.wall;
        kitWall(g, tx, g.top + 18, tw, by - g.top - 18);
        // Serpent head capital with glowing eyes
        P.t = TAG.roof;
        P.ellipse(tx + tw / 2, g.top + 14, tw / 2, 13, R.teal);
        P.poly([[tx + 2, g.top + 18], [tx + tw - 2, g.top + 18], [tx + tw / 2 + (tx < W / 2 ? 10 : -10), g.top + 30]], R.teal);
        P.t = TAG.fx;
        P.set(tx + tw / 2 - 4, g.top + 12, R.glow[frame ? 0 : 1]); P.set(tx + tw / 2 + 4, g.top + 12, R.glow[frame ? 0 : 1]);
        P.t = TAG.deco;
        for (let k = 0; k < 4; k++) P.set(tx + 4 + k * 7, g.top + 4 + (k % 2) * 2, R.bone[0]);
    }
    // Great arch + portcullis
    P.t = TAG.wall;
    const ax0 = tw + 2, ax1 = W - tw - 3;
    P.box(ax0, g.top + 30, ax1 - ax0 + 1, 14, R.stone);
    P.ellipse((ax0 + ax1) / 2, g.top + 44, (ax1 - ax0) / 2, 8, R.stone, true);
    P.t = TAG.deco;
    for (let x = ax0 + 3; x < ax1; x += 5) P.vline(x, g.top + 44, by - 14, R.metal[x % 10 < 5 ? 1 : 2]);
    for (let y = g.top + 48; y < by - 14; y += 7) P.hline(ax0 + 2, ax1 - 2, y, R.metal[2]);
    P.box((ax0 + ax1) / 2 - 6, g.top + 32, 13, 9, R.king);
    P.set((ax0 + ax1) / 2, g.top + 36, R.gold[1]);
}

function rWonder(g) {
    const { P, W, race, frame } = g;
    const by = g.by - 1;
    const cx = W / 2;
    const tiers = 5;
    const H = by - g.top - 22;
    const mat = race === 'elf' ? R.marble : race === 'orc' ? R.wall : race === 'dwarf' ? R.wall : R.stone;
    P.t = TAG.wall;
    for (let k = 0; k < tiers; k++) {
        const tw = W - 8 - k * 24;
        const th = Math.round(H / tiers);
        const y = by - (k + 1) * th;
        P.box(cx - tw / 2, y, tw, th + 1, mat);
        P.hline(cx - tw / 2, cx + tw / 2 - 1, y, R.gold[1]);
        for (let x = cx - tw / 2 + 4; x < cx + tw / 2 - 6; x += 10) if (th > 10) P.rect(x, y + 4, 3, th - 7, R.dark[1]);
    }
    // Central stair
    P.box(cx - 8, by - H, 16, H, R.stone);
    P.texture(cx - 8, by - H, 16, H, (i, j) => (j % 3 === 2 ? R.stone[2] : 0));
    // Crown: golden shrine with a glowing (era-accent) core
    P.t = TAG.roof;
    P.box(cx - 12, g.top + 12, 24, 12, R.gold);
    P.poly([[cx - 14, g.top + 13], [cx + 14, g.top + 13], [cx, g.top + 1]], R.gold);
    P.t = TAG.fx;
    P.ellipse(cx, g.top + 18, 4 + frame, 4, R.glow);
    P.set(cx, g.top + 18, R.teal[1]);
    P.t = TAG.deco;
    for (const x of [cx - 14, cx + 13]) P.box(x, g.top + 24, 2, 6, R.king);
    kitFlag(g, 8, by - Math.round(H / tiers), Math.min(20, by - Math.round(H / tiers) - g.top));
    kitFlag(g, W - 17, by - Math.round(H / tiers), Math.min(20, by - Math.round(H / tiers) - g.top));
}

function rSkyCitadel(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    const cx = W / 2;
    // Shadow on the ground + floating island
    P.t = TAG.ground;
    P.ellipse(cx + 6, by - 8, W / 2 - 12, 7, SLOT.shadow);
    P.ellipse(cx, by - 8, 10, 4, R.teal[2]);
    const isl = by - 40 - frame;
    P.t = TAG.wall;
    P.poly([[10, isl], [W - 10, isl], [cx + 18, isl + 26], [cx + 4, isl + 34], [cx - 10, isl + 28]], R.stone);
    P.ellipse(cx, isl, W / 2 - 10, 7, R.grass, true);
    P.rect(10, isl, W - 20, 2, R.grass[1]);
    P.t = TAG.fx;
    for (let k = 0; k < 4; k++) P.ellipse(cx - 30 + k * 20, isl + 12 + (k % 2) * 8, 2, 4, R.teal);
    // Citadel on top
    body(g, cx - 34, 68, g.top + 24, { yb: isl - 2, door: cx, doorScale: 1.2, emblem: null, banner: true });
    for (const tx of [cx - 50, cx + 38]) {
        P.t = TAG.wall;
        kitWall(g, tx, g.top + 14, 12, isl - g.top - 15);
        P.t = TAG.roof;
        P.poly([[tx - 2, g.top + 15], [tx + 13, g.top + 15], [tx + 6, g.top]], R.roof);
        P.t = TAG.fx; P.set(tx + 6, g.top + 22, R.glow[1]);
    }
    kitFlag(g, cx, g.top + 24, 20);
}

function rAqueduct(g) {
    const { P, W, race } = g;
    const by = g.by - 1;
    const mat = race === 'elf' ? R.marble : race === 'orc' ? R.wood : R.stone;
    const deck = g.top + 6;
    P.t = TAG.wall;
    P.box(0, deck, W, by - deck + 1, mat);
    const tiers = by - deck > 40 ? 2 : 1;
    const th = Math.floor((by - deck - 4) / tiers);
    for (let t = 0; t < tiers; t++) {
        const y0 = deck + 4 + t * th;
        const aw = t === tiers - 1 ? 12 : 8;
        for (let x = 4; x + aw < W; x += aw + 4) {
            P.ellipse(x + aw / 2, y0 + aw / 2, aw / 2, aw / 2, R.dark[1], true);
            P.rect(x, y0 + aw / 2, aw, th - aw / 2 - 1, R.dark[1]);
        }
    }
    P.t = TAG.roof;
    P.box(0, g.top, W, 6, mat);
    P.rect(1, g.top + 1, W - 2, 2, R.water[1]);
    P.hline(1, W - 2, g.top + 1, R.water[0]);
    P.t = TAG.deco;
    P.box(W / 2 - 2, deck + 1, 5, 4, R.king);
}

function rPier(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    P.t = TAG.ground;
    P.box(0, by - 14, W, 14, R.wood);
    P.texture(0, by - 14, W, 14, (i) => (i % 4 === 3 ? R.wood[2] : 0));
    P.t = TAG.deco;
    for (let x = 2; x < W; x += 16) { P.box(x, by - 18, 3, 5, R.wood); }
    prop(g, 'lamp', 14, by - 12);
    prop(g, 'lamp', W - 20, by - 12);
    prop(g, 'barrels', 40, by - 3);
    kitFlag(g, W / 2 + 14, by - 12, by - 13 - g.top);
}

function rPowerPlant(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    // Cooling tower (hyperboloid)
    P.t = TAG.wall;
    const tx = W - 30, tb = by - 2, tt = g.top + 8;
    P.poly([[tx - 18, tb], [tx + 18, tb], [tx + 10, (tb + tt) / 2], [tx + 13, tt], [tx - 13, tt], [tx - 10, (tb + tt) / 2]], R.marble);
    P.hline(tx - 13, tx + 13, tt + 3, R.king[1]);
    P.t = TAG.fx;
    P.ellipse(tx + frame, tt - 3, 10, 4, R.smoke);
    P.ellipse(tx - 4 + frame * 2, Math.max(g.top + 2, tt - 8), 6, 3, R.smoke);
    body(g, 4, 46, g.top + 34, { door: g.doorX < 46 ? g.doorX : 26, emblem: 'bolt', banner: true });
    P.t = TAG.deco;
    P.set(20, g.top + 40, R.teal[1]);
    for (let k = 0; k < 2; k++) { P.box(10 + k * 12, g.top + 16, 5, 20, R.metal); P.t = TAG.fx; P.ellipse(12 + k * 12 + frame, g.top + 12, 3, 2, R.smoke); P.t = TAG.deco; }
}

function rSolarSpire(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    const cx = g.doorX;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    // Tilted solar panel arrays
    for (const [x, y] of [[6, by - 18], [W - 32, by - 18], [6, by - 42], [W - 32, by - 42]]) {
        P.t = TAG.deco;
        P.poly([[x, y + 10], [x + 26, y + 10], [x + 22, y], [x + 4, y]], R.water);
        P.texture(x, y, 27, 11, (i, j, s) => (s >= R.water[0] && s <= R.water[2] && (i % 5 === 0 || j % 4 === 0) ? R.metal[0] : 0));
        P.vline(x + 13, y + 10, y + 14, R.metal[2]);
    }
    P.t = TAG.wall;
    P.poly([[cx - 9, by], [cx + 9, by], [cx + 2, g.top + 10], [cx - 2, g.top + 10]], R.marble);
    P.vline(cx - 3, g.top + 30, by - 4, R.king[1]);
    kitDoor(g, cx, by - 1, 0.8);
    P.t = TAG.fx;
    P.ellipse(cx, g.top + 6, 4 + frame, 5, R.glow);
    P.t = TAG.deco;
    P.set(cx, g.top + 6, R.teal[1]);
}

function rAetherForge(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    const b = body(g, 4, W - 8, g.top + 30, { door: g.doorX, doorScale: 1.3, emblem: 'anvil', chimney: 10 });
    // Floating aether crystal over the forge roof
    P.t = TAG.fx;
    const cy = g.top + 14 + frame;
    P.poly([[W / 2, cy - 12], [W / 2 + 7, cy], [W / 2, cy + 12], [W / 2 - 7, cy]], R.teal);
    P.ellipse(W / 2, cy, 12, 4, R.glow[0]);
    P.t = TAG.deco;
    P.poly([[W / 2, cy - 10], [W / 2 + 5, cy], [W / 2, cy + 10], [W / 2 - 5, cy]], R.teal);
    P.set(W / 2 - 1, cy - 4, R.teal[0]);
    prop(g, 'forge', 8, by);
    prop(g, 'anvil', W - 20, by);
}

function rQuantum(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    const cx = W / 2;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    P.t = TAG.wall;
    P.box(cx - 40, by - 14, 80, 12, R.metal);
    P.hline(cx - 40, cx + 39, by - 10, R.king[1]);
    const cy = g.top + (by - 14 - g.top) / 2 + 2;
    const r = Math.min(30, (by - 14 - g.top) / 2 - 2);
    // Frame arches
    for (const s of [-1, 1]) { P.box(cx + s * (r + 8) - 3, cy - 6, 6, by - 14 - cy + 6, R.metal); P.line(cx + s * (r + 8), cy - 6, cx + s * 6, g.top, R.metal[1]); }
    P.t = TAG.fx;
    P.ellipse(cx, cy, r, r, R.glow);
    P.t = TAG.deco;
    P.ellipse(cx, cy, r - 6, r - 6, R.teal);
    P.ellipse(cx, cy, r - 14, r - 14, R.glass);
    for (let a = 0; a < 12; a++) { const ang = a * Math.PI / 6 + frame * 0.26; P.set(cx + Math.cos(ang) * (r + 3), cy + Math.sin(ang) * (r + 3) * 0.4, R.teal[0]); }
    kitDoor(g, g.doorX, by - 1, 1.2);
}

function rShieldDome(g) {
    const { P, W, frame } = g;
    const by = g.by - 1;
    const cx = W / 2;
    paving(g, 2, g.fy + 2, W - 4, g.Hc - g.fy - 3);
    body(g, cx - 26, 52, by - 46, { door: g.doorX, emblem: 'shield', banner: true });
    // Emitters + translucent hex dome (sparse lattice so the town shows through)
    P.t = TAG.deco;
    for (const x of [6, W - 12]) { P.box(x, by - 16, 6, 16, R.metal); P.set(x + 2, by - 14, R.teal[0]); }
    const ry = by - 4 - g.top;
    const rx = W / 2 - 3;
    P.t = TAG.fx;
    for (let y = g.top; y < by - 4; y++) {
        for (let x = 3; x < W - 3; x++) {
            const nx = (x + 0.5 - cx) / rx, ny = (y + 0.5 - (by - 4)) / ry;
            const d = nx * nx + ny * ny;
            if (d > 1) continue;
            if (d > 0.9 || ((x + (Math.floor(y / 6) % 2) * 6) % 12 === 0 && y % 6 === frame * 3) || (y % 6 === 0 && x % 4 === 0)) P.set(x, y, d > 0.9 ? R.teal[1] : R.teal[0]);
        }
    }
}

/** Compact one-tile version (legacy 1x1 saves): a small house with the type's sign. */
function rCompact(g, emblem) {
    const { W } = g;
    body(g, 2, W - 4, g.top, { door: 16, emblem: null, windows: false, banner: false });
    sign(g, emblem || 'crest', 19, g.by - 20);
}

// --- type table ---------------------------------------------------------------------------

const H_ = (recipe, params = {}) => ({ recipe, params });

/**
 * type -> { recipe, params }. params.hb: height bias (-0.5..0.5) inside the class range;
 * params.emblem: authored 7x7 sign (also used by the legacy 1x1 version).
 */
export const BUILDING_ART = Object.freeze({
    // Props 1x1
    campfire: H_(rCampfire, { emblem: 'books', hb: -0.45 }),
    well: H_(rWell, { emblem: 'wave', hb: 0.1 }),
    totem: H_(rTotem, { emblem: 'sun', hb: 0.4 }),
    wall: H_(rWall, { emblem: 'shield', hb: 0.1 }),
    stone_cistern: H_(rCistern, { emblem: 'wave', hb: -0.5 }),
    bridge: H_(rBridge, { emblem: 'ship', hb: -0.4 }),
    prism_wall: H_(rWall, { prism: true, emblem: 'shield', hb: 0.2 }),
    // Towers 1x1
    watchtower: H_(rTower, { top: 'lookout', emblem: 'eye', hb: -0.1 }),
    turret: H_(rTower, { top: 'turret', emblem: 'swords', hb: -0.2, capH: 16 }),
    beacon: H_(rTower, { top: 'beacon', emblem: 'sun', hb: -0.2, capH: 20 }),
    belfry: H_(rTower, { top: 'bell', emblem: 'bell', hb: 0.1, capH: 26 }),
    lighthouse: H_(rTower, { top: 'lamp', emblem: 'ship', hb: 0.3, stripes: true, capH: 20 }),
    clock_tower: H_(rTower, { top: 'clock', emblem: 'hourglass', hb: 0.3, capH: 32 }),
    arcane_spire: H_(rTower, { top: 'orb', emblem: 'star', hb: 0.4, capH: 26 }),
    chrono_spire: H_(rTower, { top: 'gear', emblem: 'hourglass', hb: 0.5, capH: 26 }),
    // Small 2x2
    house: H_(rHouse, { chimney: true, ornament: true, noSign: true, emblem: 'crest' }),
    wood_hut: H_(rHouse, { prop: 'logs', emblem: 'hammer', hb: -0.2 }),
    hunter_post: H_(rHouse, { prop: 'antlers', emblem: 'antler', hb: -0.2 }),
    scout_post: H_(rHouse, { prop: 'scope', emblem: 'eye', hb: 0.2 }),
    fishing_hut: H_(rHouse, { prop: 'fishrack', emblem: 'fish', hb: -0.3 }),
    storage_pit: H_(rStoragePit, { emblem: 'crest', hb: -0.5 }),
    herb_garden: H_(rHerbGarden, { emblem: 'leaf', hb: -0.4 }),
    bakery: H_(rHouse, { prop: 'bread', emblem: 'bread', chimney: true }),
    tannery: H_(rHouse, { prop: 'hides', emblem: 'hide' }),
    kiln: H_(rHouse, { prop: 'kiln', emblem: 'pot', chimney: true }),
    apothecary: H_(rHouse, { prop: 'cauldron', emblem: 'potion', hb: 0.2 }),
    // Workshops 3x2
    workshop: H_(rWorkshop, { annex: 'shed', prop: 'bench', emblem: 'gear' }),
    smithy: H_(rWorkshop, { annex: 'forge', emblem: 'anvil', mainW: 56 }),
    granary: H_(rWorkshop, { annex: 'silo', emblem: 'wheat', hb: 0.3 }),
    corral: H_(rCorral, { emblem: 'horse', hb: -0.5 }),
    stables: H_(rStables, { emblem: 'horse', hb: -0.3 }),
    foundry: H_(rWorkshop, { annex: 'stack', stacks: 1, prop: 'crates', emblem: 'hammer', chimney: true, hb: 0.2 }),
    tavern: H_(rWorkshop, { annex: 'yard', prop: 'barrels', prop2: 'bench', emblem: 'mug', chimney: true, mainW: 66, hb: 0.3 }),
    mint: H_(rWorkshop, { annex: 'yard', prop: 'strongbox', emblem: 'coin', mainW: 64 }),
    steam_mill: H_(rWorkshop, { annex: 'wheel', emblem: 'wheat', mainW: 58, hb: 0.2 }),
    ironworks: H_(rWorkshop, { annex: 'stack', stacks: 2, emblem: 'gear', mainW: 60, hb: 0.5 }),
    cannon_foundry: H_(rWorkshop, { annex: 'yard', prop: 'cannon', emblem: 'swords', chimney: true, mainW: 60, hb: 0.3 }),
    // Workshops 2x3
    windmill: H_(rWindmill, { emblem: 'wheat', hb: 0.5 }),
    quarry: H_(rQuarry, { emblem: 'pickaxe', hb: -0.2 }),
    printing_press: H_(rDeepHouse, { prop: 'press', emblem: 'scroll', hb: 0.3 }),
    // Farmland 3x3
    farm: H_(rField, { crop: 'wheat', shed: true, scarecrow: true, emblem: 'wheat', hb: 0.2 }),
    nursery: H_(rField, { crop: 'saplings', shed: true, emblem: 'leaf', hb: 0.2 }),
    archery_range: H_(rField, { crop: 'grass', plate: 'grass', targets: true, prop: 'rack', emblem: 'swords', hb: -0.2 }),
    greenhouse: H_(rField, { crop: 'herbs', glasshouse: true, emblem: 'leaf', hb: 0.5 }),
    botanical_garden: H_(rField, { crop: 'flowers', plate: 'grass', fountain: true, prop: 'bench', emblem: 'flower', hb: -0.1 }),
    // Public 3x3
    market: H_(rMarket, { emblem: 'coin', hb: -0.2 }),
    barracks: H_(rHall, { emblem: 'swords', drop: 14, props: [['dummy', 'l'], ['rack', 'r']], flags: 2 }),
    temple: H_(rHall, { emblem: 'sun', colonnade: true, dome: 'gold', flags: 0, portico: true, hb: 0.3 }),
    library: H_(rHall, { emblem: 'books', bigWindows: true, winStep: 10, flags: 1 }),
    academy: H_(rHall, { emblem: 'scroll', dome: 'stone', bigWindows: true, flags: 1, props: [['bench', 'l']], hb: 0.2 }),
    guild_hall: H_(rHall, { form: 'wings', emblem: 'crest', roofEmblem: 'crest', props: [['crates', 'r']], flags: 2 }),
    hospital: H_(rHall, { form: 'wings', emblem: 'cross', roofEmblem: 'cross', flags: 1, props: [['herbs', 'r']], hb: -0.1 }),
    observatory: H_(rHall, { emblem: 'star', dome: 'observatory', drop: 8, flags: 1, hb: 0.4 }),
    harbor: H_(rDock, { kind: 'harbor', emblem: 'ship' }),
    dockyard: H_(rDock, { kind: 'dockyard', emblem: 'ship', hb: -0.3 }),
    shipyard: H_(rDock, { kind: 'shipyard', emblem: 'ship', hb: 0.2 }),
    mine: H_(rMine, { emblem: 'pickaxe', hb: -0.3 }),
    bank: H_(rHall, { emblem: 'coin', colonnade: true, props: [['strongbox', 'r']], flags: 2, hb: -0.2 }),
    treasury: H_(rHall, { form: 'wings', emblem: 'key', dome: 'gold', flags: 1, hb: 0.3 }),
    vault: H_(rVault, { emblem: 'key', hb: -0.5 }),
    embassy: H_(rHall, { form: 'wings', emblem: 'crest', flags: 0, flagRow: 5, ornaments: 0 }),
    artisan_plaza: H_(rPlaza, { emblem: 'mask', hb: -0.2 }),
    rail_depot: H_(rRailDepot, { emblem: 'gear' }),
    research_lab: H_(rHall, { emblem: 'flask', dome: 'glass', drop: 6, flags: 1, props: [['gears', 'l']] }),
    healing_sanctuary: H_(rSanctuary, { emblem: 'cross', hb: 0.2 }),
    airship_dock: H_(rAirship, { emblem: 'ship', hb: 0.5 }),
    // Centres 3x3
    town_hall: H_(rHall, { form: 'wings', tower: true, towerTop: 'clock', emblem: 'crest', flags: 2, hb: 0.2 }),
    keep: H_(rKeep, { emblem: 'shield', hb: 0.3 }),
    university: H_(rHall, { form: 'wings', tower: true, towerTop: 'bell', dome: null, emblem: 'books', flags: 2, hb: 0.4 }),
    // Great works 4x4 / 5x5
    cathedral: H_(rCathedral, { emblem: 'sun', hb: 0.4 }),
    amphitheater: H_(rArena, { full: false, emblem: 'mask', hb: -0.5 }),
    grand_theater: H_(rHall, { form: 'wings', emblem: 'mask', curtains: true, dome: 'stone', flags: 2, doorScale: 1.7, hb: -0.2 }),
    monument: H_(rMonument, { emblem: 'star', hb: 0 }),
    golden_monument: H_(rMonument, { gold: true, emblem: 'coin', hb: 0.3 }),
    portal: H_(rPortal, { emblem: 'star', hb: 0 }),
    astral_observatory: H_(rHall, { emblem: 'star', dome: 'observatory', drop: 20, flags: 2, hb: 0.2 }),
    sea_fortress: H_(rFortress, { emblem: 'shield', hb: -0.2 }),
    leviathan_gate: H_(rGate, { emblem: 'wave', hb: 0.2 }),
    wonder: H_(rWonder, { emblem: 'sun', hb: 0.5 }),
    grand_colosseum: H_(rArena, { full: true, emblem: 'swords', hb: -0.3 }),
    world_library: H_(rHall, { form: 'wings', tower: true, towerTop: 'bell', dome: 'gold', emblem: 'books', flags: 2, doorScale: 1.8, hb: 0.3 }),
    sky_citadel: H_(rSkyCitadel, { emblem: 'star', hb: 0.5 }),
    mythic_shipyard: H_(rDock, { kind: 'mythic', emblem: 'ship', hb: -0.2 }),
    // Line infrastructure 3x1
    aqueduct: H_(rAqueduct, { emblem: 'wave', hb: 0.3 }),
    grand_pier: H_(rPier, { emblem: 'ship', hb: -0.2 }),
    // High tech
    power_plant: H_(rPowerPlant, { emblem: 'bolt', hb: 0 }),
    solar_spire: H_(rSolarSpire, { emblem: 'sun', hb: 0.4 }),
    aether_forge: H_(rAetherForge, { emblem: 'anvil', hb: -0.2 }),
    quantum_core: H_(rQuantum, { emblem: 'globe', hb: 0 }),
    shield_dome: H_(rShieldDome, { emblem: 'shield', hb: 0 }),
});

/** Types without animated parts (no flags / fire / sails / smoke): one frame. */
const STATIC_TYPES = new Set(['wall', 'prism_wall', 'bridge', 'stone_cistern', 'aqueduct']);
/** Types that join their neighbours (auto-tiling mask E=1, W=2, N=4, S=8, 16 = banner). */
export const JOINING_TYPES = Object.freeze({ wall: ['wall', 'prism_wall', 'watchtower', 'turret'], prism_wall: ['wall', 'prism_wall', 'watchtower', 'turret'], bridge: ['bridge'] });

export function isAnimatedBuilding(type) {
    return !STATIC_TYPES.has(type);
}

/** Footprint class used by the art ('legacy' for 1x1 saves of multi-tile types). */
export function artClassOf(type, legacy = false) {
    const cls = BUILDING_FOOTPRINT_CLASS[type] || 'prop';
    if (legacy && cls !== 'prop' && cls !== 'tower') return 'legacy';
    return cls;
}

export function heightRange(type, legacy = false) {
    return CLASS_HEIGHT[artClassOf(type, legacy)];
}

/** Design height (px of 32px art) for a type in a race / era: class range, biased by type, era, race. */
export function designHeight(type, race = 'human', era = 'classical', legacy = false) {
    const [lo, hi] = heightRange(type, legacy);
    const hb = BUILDING_ART[type]?.params?.hb || 0;
    const eraAdj = era === 'tribal' ? -0.3 : era === 'modern' ? 0.3 : 0;
    const raceAdj = race === 'dwarf' ? -0.2 : race === 'elf' ? 0.1 : race === 'orc' ? 0.05 : 0;
    const t = clamp(0.5 + hb + eraAdj + raceAdj, 0, 1);
    return Math.round((lo + (hi - lo) * t) * T);
}

// --- states -------------------------------------------------------------------------------

function slotRamp(s) {
    return s >= 4 ? [Math.floor((s - 4) / 3), (s - 4) % 3] : [-1, 0];
}

/** Scaffolding: poles + planks over [x0, x1] from the ground up to yTop. */
function scaffold(g, x0, x1, yTop, density = 1) {
    const { P } = g;
    const by = g.by - 1;
    P.t = TAG.deco;
    const step = density > 1 ? 12 : 16;
    const xs = [];
    for (let x = x0; x <= x1; x += step) xs.push(Math.min(x, x1));
    if (xs[xs.length - 1] !== x1) xs.push(x1);
    for (const x of xs) P.vline(x, yTop, by, R.wood[1]);
    for (let y = by - 8; y >= yTop + 2; y -= 10) {
        P.hline(xs[0], xs[xs.length - 1], y, R.wood[0]);
        P.hline(xs[0], xs[xs.length - 1], y + 1, R.wood[2]);
    }
    for (let i = 0; i + 1 < xs.length; i += 2) P.line(xs[i], by - 2, xs[i + 1], Math.max(yTop, by - 2 - (xs[i + 1] - xs[i])), R.wood[2]);
}

/** Horizontal extent of the non-ground drawing (or the whole width). */
function structExtent(P) {
    let x0 = P.W, x1 = -1;
    for (let y = 0; y < P.H; y++) for (let x = 0; x < P.W; x++) {
        const i = y * P.W + x;
        if (P.px[i] && P.tag[i] !== TAG.ground) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    }
    return x1 < x0 ? [2, P.W - 3] : [x0, x1];
}

function applyState(g, state) {
    const { P } = g;
    if (state === 'complete') return;
    const top = P.topRow([TAG.ground]);
    const span = Math.max(4, g.by - top);
    const [ex0, ex1] = structExtent(P);
    const sx0 = Math.max(1, ex0 + 1), sx1 = Math.min(P.W - 2, ex1 - 1);
    if (state === 'build0') {
        P.clearWhere((x, y, s, t) => t !== TAG.ground && y < g.by - 2);
        P.clearWhere((x, y, s, t) => t === TAG.fx || t === TAG.deco);
        P.t = TAG.ground;
        const bodies = g.bodies.length ? g.bodies : [{ x: sx0, w: sx1 - sx0 + 1 }];
        for (const b of bodies) {
            P.box(b.x, g.by - 4, b.w, 4, R.stone);
            P.texture(b.x, g.by - 4, b.w, 4, (i) => (i % 6 === 5 ? R.stone[2] : 0));
        }
        scaffold(g, sx0, Math.min(sx1, sx0 + Math.max(16, Math.round((sx1 - sx0) * 0.5))), g.by - Math.min(span, 18), 1);
        prop(g, 'logs', Math.max(1, sx1 - 15), g.by - 1);
        return;
    }
    if (state === 'build1') {
        const cut = (x) => g.by - Math.round(span * 0.45) + (Math.floor(x / 3) % 2 ? 2 : 0);
        P.clearWhere((x, y, s, t) => t === TAG.roof || t === TAG.fx || t === TAG.deco);
        P.clearWhere((x, y, s, t) => t !== TAG.ground && y < cut(x));
        scaffold(g, sx0, sx1, g.by - Math.round(span * 0.45) - 6, 2);
        prop(g, 'stones', Math.max(1, sx1 - 11), g.by - 1);
        return;
    }
    if (state === 'build2') {
        // Roof frame: keep the roof's outline and rafters as bare timber
        const W = P.W;
        const topY = new Int16Array(W).fill(-1), botY = new Int16Array(W).fill(-1);
        for (let x = 0; x < W; x++) for (let y = 0; y < P.H; y++) {
            if (P.tag[y * W + x] === TAG.roof && P.px[y * W + x]) { if (topY[x] < 0) topY[x] = y; botY[x] = y; }
        }
        P.clearWhere((x, y, s, t) => t === TAG.roof || t === TAG.fx || t === TAG.deco);
        P.t = TAG.deco;
        for (let x = 0; x < W; x++) {
            if (topY[x] < 0) continue;
            P.set(x, topY[x], R.wood[1]);
            P.set(x, botY[x], R.wood[2]);
            if (x % 6 === 0) P.vline(x, topY[x], botY[x], R.wood[2]);
        }
        scaffold(g, sx0, Math.min(sx1, sx0 + 24), Math.max(top, g.by - span + 4), 1);
        return;
    }
    // Ruin: broken charred walls, no roof, rubble and burnt beams over the footprint
    const cut = (x) => g.by - Math.round(span * (0.22 + 0.3 * hash(Math.floor(x / 4), g.seed, 9)));
    P.clearWhere((x, y, s, t) => t === TAG.roof || t === TAG.fx || t === TAG.deco);
    P.clearWhere((x, y, s, t) => t !== TAG.ground && y < cut(x));
    P.remap((s, x, y, t) => {
        if (s === SLOT.win) return R.dark[2];
        const [ri, st] = slotRamp(s);
        if (ri < 0 || isGlowSlot(s)) return s;
        const h = hash(x >> 1, y >> 1, g.seed + 77);
        if (t !== TAG.ground && h < 0.4) return R.char[Math.min(2, st)];
        if (t === TAG.ground && h < 0.15) return R.char[1];
        return s - st + Math.min(2, st + 1);
    });
    P.t = TAG.deco;
    const n = Math.max(2, Math.round((sx1 - sx0) / 16));
    for (let k = 0; k < n; k++) {
        const rx = sx0 + ((k + 0.5) / n) * (sx1 - sx0) + (hash(k, g.seed, 3) - 0.5) * 8;
        P.ellipse(rx, g.by - 3, 5 + hash(k, g.seed) * 3, 3.5, k % 2 ? R.stone : R.char);
        P.line(rx - 6, g.by - 2, rx + 5, g.by - 9 - hash(k, 5) * 6, R.char[2]);
    }
}

// --- generator ----------------------------------------------------------------------------

const indexCache = new Map();
const INDEX_CACHE_MAX = 800;

/**
 * Palette-indexed building image (cached). opts: race, era, state, frame, legacy, mask.
 * Returns { W, H, ax, ay, idx: Uint8Array, height, cls }.
 */
export function buildingIndexed(type, opts = {}) {
    const art = BUILDING_ART[type];
    if (!art) return null;
    const race = ART_RACES.includes(opts.race) ? opts.race : 'human';
    const era = ART_ERAS.includes(opts.era) ? opts.era : 'classical';
    const state = BUILDING_STATES.includes(opts.state) ? opts.state : 'complete';
    const frame = isAnimatedBuilding(type) && state === 'complete' ? (opts.frame | 0) & 1 : 0;
    const legacy = !!opts.legacy;
    const mask = JOINING_TYPES[type] ? (opts.mask | 0) & 31 : 0;
    const key = `${type}|${race}|${era}|${state}|${frame}|${legacy ? 1 : 0}|${mask}`;
    let hit = indexCache.get(key);
    if (hit) return hit;
    const def = BUILDING_DEFS[type];
    const fp = legacy ? { w: 1, h: 1 } : def.footprint;
    const Hpx = designHeight(type, race, era, legacy);
    const W = fp.w * T;
    const Hc = Math.max(fp.h * T, Hpx);
    const P = new Painter(W, Hc);
    const door = legacy ? 0 : def.door.dx;
    const g = {
        P, W, Hc, w: fp.w, h: fp.h, by: Hc, fy: Hc - fp.h * T, top: Hc - Hpx, H: Hpx,
        race, era, type, frame, mask, seed: strHash(type) % 9973, doorX: door * T + 16, bodies: [],
    };
    if (legacy && artClassOf(type, true) === 'legacy') rCompact(g, art.params.emblem);
    else art.recipe(g, art.params);
    applyState(g, state);
    P.outline();
    // Soft drop shadow toward the bottom-right, on the ground inside the footprint only
    const { px } = P;
    const add = [];
    for (let y = Math.max(g.fy, 2); y < Hc; y++) {
        for (let x = 3; x < W; x++) {
            const i = y * W + x;
            if (px[i]) continue;
            const j = (y - 2) * W + (x - 3);
            if (px[j] && !isGlowSlot(px[j])) add.push(i);
        }
    }
    for (const i of add) { px[i] = SLOT.shadow; P.tag[i] = TAG.ground; }
    hit = { W, H: Hc, ax: 0, ay: Hc - fp.h * T, idx: px, height: Hpx, cls: artClassOf(type, legacy), tags: P.tag };
    if (indexCache.size >= INDEX_CACHE_MAX) indexCache.clear();
    indexCache.set(key, hit);
    return hit;
}

/**
 * Coloured building sprite for the atlas: { w, h, ax, ay, scale: 0.5, data }.
 * opts: race, era, color (kingdom), night, state, frame, legacy, mask.
 */
export function compileBuildingSprite(type, opts = {}) {
    const ix = buildingIndexed(type, opts);
    if (!ix) return null;
    const race = ART_RACES.includes(opts.race) ? opts.race : 'human';
    const era = ART_ERAS.includes(opts.era) ? opts.era : 'classical';
    const table = buildingPalette(race, era, opts.color ?? null, !!opts.night);
    return { w: ix.W, h: ix.H, ax: ix.ax, ay: ix.ay, scale: 0.5, data: colorize(ix.idx, ix.W, ix.H, table) };
}

export function clearBuildingCache() {
    indexCache.clear();
}
