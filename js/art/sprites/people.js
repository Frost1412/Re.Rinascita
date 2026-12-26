/**
 * People sprites (civilised races: human, elf, dwarf, orc) — procedural, layered, 32px art.
 *
 * Nothing here is a hand-drawn frame. A figure is painted from compact part definitions into a
 * character grid (palette chars, see palettes.js) in back-to-front order:
 *
 *   shadow · cape/quiver (back) · far arm · legs · torso (outfit by role/era, kingdom band) ·
 *   head (race face per facing) · hair (style × colour variant, grey for elders) · headgear ·
 *   near arm · held tool (rotated string part) · hand · carried item · race details
 *
 * then (optionally) rotated as a whole (falling / lying), given a brown-ink silhouette outline
 * (auto, never pure black) and trimmed. Small parts (tools, carried items, status icons) are
 * string sprites; tools are authored once pointing up and rotated to any swing angle.
 *
 * Coordinates: art pixels at scale 0.5 (32px per 16-unit tile); anchor = the entity position;
 * the feet's bottom row sits at FEET_Y (2 world units below the anchor, like the legacy sprite).
 * Facings: 's' (towards camera), 'n' (away), 'e' (right); 'w' is the compiler's flip of 'e'.
 *
 * Heights (outline included, adult): human 28px (0.9 tile), elf 32 (1.0), dwarf 22 (0.7),
 * orc 34 (1.05); children are ~0.67× (human child 19px = 0.6 tile); elders lose 1px and stoop.
 *
 * Pure (Node-safe): composePerson / compilePerson / compileStatusIcon produce sprite defs and
 * RGBA pixel buffers; the renderer caches them lazily in an atlas (js/render/characterSprites.js).
 */

import { INK, mixHex } from '../palettes.js';
import { compileSprite, flipPixels } from '../spriteCompiler.js';

export const PERSON_SCALE = 0.5;
/** Art row of the feet's bottom pixels, relative to the anchor. */
export const FEET_Y = 4;

/** Animation frame counts. */
export const ANIM_FRAMES = Object.freeze({
    idle: 2, walk: 4, work: 4, attack: 3, hurt: 1, death: 3, sleep: 1,
    // daily life (social.js): a word with a friend, a toast by the fire, a dance at the festival...
    talk: 4, listen: 2, wave: 2, cheer: 4, dance: 4, sit: 4, stretch: 2, eat: 2, mourn: 2, pray: 2,
});
export const WORK_KINDS = Object.freeze(['chop', 'dig', 'harvest', 'build', 'fish']);
export const ATTACK_KINDS = Object.freeze(['slash', 'stab', 'shoot']);
export const AGES = Object.freeze(['child', 'adult', 'elder']);
export const ROLES = Object.freeze(['worker', 'soldier', 'scout', 'leader']);
export const PERSON_RACES = Object.freeze(['human', 'elf', 'dwarf', 'orc']);
export const CARRY_ITEMS = Object.freeze(['wood', 'stone', 'ore', 'grain', 'fish', 'herb']);
export const STATUS_ICONS = Object.freeze(['sleep', 'hungry', 'hurt', 'flee']);

// --- body metrics ------------------------------------------------------------------------
// Content rows (outline excluded): 1 hair row + head + torso + legs.
// tw = torso width facing s/n (odd), sw = torso width in profile.
export const BODY_METRICS = Object.freeze({
    human: { head: 7, torso: 9, legs: 9, tw: 7, sw: 5 },
    elf: { head: 7, torso: 10, legs: 12, tw: 5, sw: 5, ears: true },
    dwarf: { head: 7, torso: 7, legs: 5, tw: 9, sw: 7, beard: true },
    orc: { head: 7, torso: 12, legs: 12, tw: 9, sw: 7, tusks: true },
});

/** Body metrics for race × age class. Unknown (future humanoid) races use the human body. */
export function bodyMetrics(race, age = 'adult') {
    const b = BODY_METRICS[race] || BODY_METRICS.human;
    if (age === 'child') {
        return {
            ...b,
            head: b.head - 1,
            torso: Math.max(4, Math.round(b.torso * 0.55)),
            legs: Math.max(3, Math.round(b.legs * 0.5)),
            tw: Math.max(5, b.tw - 2),
            sw: Math.max(3, b.sw - 2),
            child: true,
        };
    }
    if (age === 'elder') return { ...b, torso: b.torso - 1, elder: true };
    return b;
}

/** Figure height in art px including the outline (standing pose). */
export function figureHeight(race, age = 'adult') {
    const m = bodyMetrics(race, age);
    return 1 + m.head + m.torso + m.legs + 2;
}

// --- palettes ------------------------------------------------------------------------------

/** Sprite-local colours (chars not used by the shared palette). */
export const PERSON_LOCAL = Object.freeze({
    a: 'rgba(28, 16, 8, 0.34)', // contact shadow (not outlined)
    p: 'rgba(255, 248, 214, 0.9)', // slash / impact fx (not outlined)
    L: 'rgba(236, 240, 244, 0.85)', // fishing line, bow string (not outlined)
    Y: '#fbf6e9', // tusks, teeth, eye glint, paper
    A: '#ffe58a', B: '#d4a62a', D: '#8a6414', // gold (crown, trims, hilts)
    U: '#7d8f55', V: '#56683a', X: '#34421f', // scout cloak
    '1': '#f1d488', '2': '#c9a24a', // straw (hat, basket)
    '3': '#c0392b', // ruby / plume / red cross
    '7': '#b9d8e6', '8': '#5d8aa8', // fish
    '9': '#f2cf6b', '0': '#c99a2e', // grain
    l: '#ffe066', // miner lamp
    P: '#fbf3df', O: '#e9d8b4', I: '#b9a47c', // parchment robe (leader, scholar collar)
});

/** Non-solid chars: never outlined and never cause an outline. */
const NON_SOLID = new Set(['.', 'a', 'p', 'L']);

const ERA_BLADES = Object.freeze({
    tribal: { 4: '#ecc9a0', 5: '#b98552', 6: '#7a4f26' },
    classical: { 4: '#f4f6f8', 5: '#b2bcc6', 6: '#5f6b76' },
    modern: { 4: '#d6fff9', 5: '#72efdd', 6: '#1f9e92' },
});

const SKIN_TONES = Object.freeze({
    human: ['#f2cc8f', '#e8b98f', '#c68c5a', '#8d5a3b'],
    elf: ['#f7e1c4', '#fbeedd', '#ecd2ae', '#d9b48a'],
    dwarf: ['#e8ac84', '#f2c6a4', '#c98b63', '#a8694a'],
    orc: ['#7cb518', '#5c8a14', '#94c23c', '#5f9e6e'],
});
const HAIR_COLOURS = Object.freeze({
    human: ['#5c3d28', '#e2b65a', '#a0522d', '#2d241f'],
    elf: ['#f4d35e', '#8d5524', '#e9ecef', '#c77d3a'],
    dwarf: ['#8d5524', '#d95d39', '#e9a23b', '#3b3a4a'],
    orc: ['#2b1d12', '#3b2416', '#6e1d24', '#1f1a14'],
});
const ELDER_HAIR = ['#e9ecef', '#d8dee4', '#cfd6dc', '#bcc4cc'];
/** Armour plate ramps ('[', '=', ']'): steel, gilded silver, dark iron, blackened iron. */
const ARMOUR = Object.freeze({
    human: ['#e4e9ee', '#a9b4bf', '#5f6b76'],
    elf: ['#f3efd0', '#c9c08a', '#7d7546'],
    dwarf: ['#b8bfc8', '#7b8591', '#3f4650'],
    orc: ['#a39a8f', '#6e655c', '#3d3631'],
});
const TUNICS = Object.freeze({
    human: ['#3a6fd6', '#4f772d', '#8c2d4b', '#a96b3f'],
    elf: ['#2ea89c', '#386641', '#6a3fa0', '#6a994e'],
    dwarf: ['#c86d51', '#5b6470', '#9b2226', '#2b4c7e'],
    orc: ['#9c3b2f', '#8a6a48', '#4a4f57', '#b5651d'],
});

/** [light, mid, dark] ramp from a mid colour (warm light, ink-leaning dark). */
export function ramp3(mid) {
    return [mixHex(mid, '#fff3dc', 0.32), mid, mixHex(mid, INK.outline, 0.38)];
}

function rampMap(chars, mid) {
    const r = ramp3(mid);
    return { [chars[0]]: r[0], [chars[1]]: r[1], [chars[2]]: r[2] };
}

const lookPalCache = new Map();

/**
 * Per-look palette overrides (skin / hair / cloth variants, era blade colours, outfit fixes).
 * Combine with resolvePalette(race, era, kingdomColor) as `base` and PERSON_LOCAL.
 */
export function personPalette(look) {
    const key = `${look.race}|${look.era}|${look.role}|${look.outfit}|${look.age}|${look.variant}`;
    let pal = lookPalCache.get(key);
    if (pal) return pal;
    const race = SKIN_TONES[look.race] ? look.race : 'human';
    const v = (look.variant ?? 0) & 3;
    pal = {
        ...rampMap(['E', 'e', 'y'], SKIN_TONES[race][v]),
        ...rampMap(['H', 'h', 'j'], look.age === 'elder' ? ELDER_HAIR[v] : HAIR_COLOURS[race][v]),
        ...rampMap(['C', 'c', 'd'], TUNICS[race][v]),
        ...(ERA_BLADES[look.era] || ERA_BLADES.tribal),
        '[': ARMOUR[race][0], '=': ARMOUR[race][1], ']': ARMOUR[race][2],
    };
    if (look.outfit === 'healer') Object.assign(pal, rampMap(['C', 'c', 'd'], '#e8e4da'));
    if (look.outfit === 'scholar') Object.assign(pal, rampMap(['C', 'c', 'd'], '#4b3f72'));
    Object.freeze(pal);
    if (lookPalCache.size > 4096) lookPalCache.clear();
    lookPalCache.set(key, pal);
    return pal;
}

// --- part definitions (string sprites) ----------------------------------------------------
// Tools are authored pointing up; grip = the hand position (x, y) inside the rows.

export const TOOLS = Object.freeze({
    axe: { grip: [0, 7], rows: [
        't45.',
        't455',
        't556',
        't66.',
        't...',
        't...',
        't...',
        't...',
        'u...',
    ] },
    pick: { grip: [3, 6], rows: [
        '.45556.',
        '4..t..6',
        '...t...',
        '...t...',
        '...t...',
        '...t...',
        '...t...',
        '...u...',
    ] },
    sickle: { grip: [2, 6], rows: [
        '.445.',
        '4...5',
        '....5',
        '...56',
        '..t..',
        '..t..',
        '..t..',
        '..u..',
    ] },
    hammer: { grip: [2, 6], rows: [
        '44556',
        '45566',
        '..t..',
        '..t..',
        '..t..',
        '..t..',
        '..t..',
        '..u..',
    ] },
    rod: { grip: [0, 11], rows: ['t', 't', 't', 't', 't', 't', 't', 't', 't', 't', 'u', 'u', 'u'] },
    sword: { grip: [2, 8], rows: [
        '..4..',
        '..4..',
        '..45.',
        '..45.',
        '..45.',
        '..45.',
        '.DBBD',
        '..u..',
        '..u..',
        '..B..',
    ] },
    spear: { grip: [1, 10], rows: [
        '.4.',
        '456',
        '.5.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.u.',
    ] },
    staff: { grip: [1, 9], rows: [
        '.G.',
        'GgG',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.t.',
        '.u.',
    ] },
    scepter: { grip: [1, 6], rows: [
        '.3.',
        'B3B',
        '.B.',
        '.D.',
        '.B.',
        '.D.',
        '.B.',
        '.D.',
    ] },
    club: { grip: [1, 7], rows: [
        'TT.',
        'TtT',
        'ttu',
        '.tu',
        '.t.',
        '.t.',
        '.t.',
        '.u.',
        '.u.',
    ] },
});

/** Bow (side view, belly facing forward / right). pull = string draw in px (0..3). */
function bowRows(pull) {
    const rows = [];
    const H = 11;
    for (let y = 0; y < H; y++) {
        const t = Math.abs(y - 5) / 5; // 1 at tips, 0 at grip
        const arcX = Math.round(3 - 3 * t * t); // limb x
        const strX = Math.round(-pull * (1 - t)); // string bends back at the middle
        rows.push({ y, arcX, strX });
    }
    let minX = 0;
    for (const r of rows) minX = Math.min(minX, r.strX);
    const out = [];
    for (const r of rows) {
        const w = 4 - minX;
        const line = new Array(w).fill('.');
        line[r.strX - minX] = 'L';
        line[r.arcX - minX] = r.arcX >= 2 ? 't' : 'u';
        if (r.y === 5) line[r.arcX - minX] = 'u';
        out.push(line.join(''));
    }
    return { grip: [3 - minX, 5], rows: out };
}
const BOWS = [bowRows(0), bowRows(2), bowRows(3)];

/** Carried items (from inventory). mode: 'shoulder' (over the shoulder) or 'front' (held at the chest). */
export const CARRY_PARTS = Object.freeze({
    wood: { mode: 'shoulder', rows: [
        'utttttttt',
        'uTTTTTTTt',
        'utttttttt',
        '.uTTTTTTt',
        '.utttttt.',
    ] },
    stone: { mode: 'front', rows: [
        '.SSs.',
        'SSssz',
        'Ssssz',
        '.zzz.',
    ] },
    ore: { mode: 'front', rows: [
        '.SAs.',
        'SssBz',
        'SBssz',
        '.zzz.',
    ] },
    grain: { mode: 'front', rows: [
        '9.9.9',
        '09090',
        '11112',
        '12122',
        '.222.',
    ] },
    fish: { mode: 'front', rows: [
        '.7.',
        '777',
        '787',
        '787',
        '787',
        '.8.',
        '8.8',
    ] },
    herb: { mode: 'front', rows: [
        'F.F.F',
        'fFfFf',
        '.fvf.',
        '.1.2.',
    ] },
});

/** Status icons above / beside the head (separate tiny sprites). */
export const ICON_PARTS = Object.freeze({
    sleep: { palette: { Z: '#e3f2ff' }, rows: [
        'ZZZZ',
        '..Z.',
        '.Z..',
        'ZZZZ',
    ] },
    hungry: { palette: { Z: '#f3e3c3', W: '#d08a3a', X: '#9c5a1e' }, rows: [
        '.WW..',
        'WWWW.',
        'XWWW.',
        '.XXZZ',
        '...ZZ',
    ] },
    hurt: { palette: { Z: '#e63946' }, rows: [
        '.Z.',
        'ZZZ',
        '.Z.',
    ] },
    torch: { palette: { A: '#ffd166', R: '#ff7b2e', T: '#7a4f26' }, rows: ['.A.', 'RAR', 'RRR', '.T.', '.T.', '.T.', '.T.'] },
    torch2: { palette: { A: '#fff0a0', R: '#ff9a3c', T: '#7a4f26' }, rows: ['A..', '.AR', 'RAR', '.T.', '.T.', '.T.', '.T.'] },
    flee: { palette: { Z: '#ffd166' }, rows: [
        'Z',
        'Z',
        'Z',
        '.',
        'Z',
    ] },
});

/**
 * Emote bubbles: what people are chatting, laughing or worrying about (social.js picks the topic).
 * '.' is the bubble's paper.
 */
export const EMOTE_PARTS = Object.freeze({
    chat: { palette: { Z: '#6b5b4b' }, rows: ['.......', '.......', 'Z..Z..Z', '.......', '.......'] },
    laugh: { palette: { Z: '#3b2a1e', R: '#e4572e' }, rows: ['.......', 'ZZ...ZZ', '.......', 'ZRRRRRZ', '.ZRRRZ.', '..ZZZ..'] },
    heart: { palette: { R: '#e63964', P: '#ff8fab' }, rows: ['.RR.RR.', 'RPRRRRR', 'RRRRRRR', '.RRRRR.', '..RRR..', '...R...'] },
    note: { palette: { Z: '#5a4fcf' }, rows: ['..ZZZZ.', '..Z..Z.', '..Z..Z.', '..Z..Z.', 'ZZZ.ZZ.', 'ZZ..ZZ.'] },
    ale: { palette: { A: '#e9a23b', B: '#b5701c', F: '#d8d2c2' }, rows: ['.FFFF..', 'FFFFFF.', 'BAAAABB', 'BAAAB.B', 'BAAAABB', 'BBBBBB.'] },
    bread: { palette: { A: '#e0a458', B: '#a9682b' }, rows: ['..AAAA.', '.AABAAB', 'AABAABB', 'BAAABB.', '.BBBB..'] },
    grain: { palette: { A: '#e6b422', G: '#7a8f3c' }, rows: ['.A.A.A.', '.AAAAA.', '..AAA..', '...G...', '..GG...', '...G...'] },
    hammer: { palette: { M: '#8a97a5', T: '#9a6a3a' }, rows: ['MMMMM..', 'MMMMM..', '..T....', '...T...', '....T..', '.....T.'] },
    axe: { palette: { M: '#8a97a5', T: '#9a6a3a' }, rows: ['..TMM..', '..TMMM.', '..TMM..', '..T....', '..T....', '..T....'] },
    ore: { palette: { S: '#8d99a6', A: '#f0b429' }, rows: ['..SSS..', '.SSASS.', 'SASSSSS', 'SSSSASS', '.SSSSS.'] },
    fish: { palette: { B: '#4f8fb8', C: '#a9d6ea' }, rows: ['.......', '.BBB..B', 'BCBBBBB', '.BCBB.B', '..BB...'] },
    sword: { palette: { M: '#8a97a5', T: '#a9742f' }, rows: ['.....MM', '....MM.', '...MM..', 'T.MM...', '.TM....', 'T.T....'] },
    shield: { palette: { K: '#3a6fd6', M: '#c9d3dd' }, rows: ['KKKMKKK', 'KKKMKKK', 'MMMMMMM', '.KKMKK.', '..KMK..', '...M...'] },
    crown: { palette: { A: '#f0b429', R: '#c0392b' }, rows: ['A..A..A', 'AA.A.AA', 'AAAAAAA', 'ARAAARA', 'AAAAAAA'] },
    coin: { palette: { A: '#f0b429', B: '#a9742f' }, rows: ['..AAA..', '.AABAA.', '.ABBAA.', '.AABBA.', '.AABAA.', '..AAA..'] },
    book: { palette: { B: '#8c2d4b', W: '#cbbfa6' }, rows: ['BBB.BBB', 'BWWBWWB', 'BWWBWWB', 'BWWBWWB', '.BBBBB.'] },
    star: { palette: { A: '#f0b429' }, rows: ['...A...', '...A...', 'AAAAAAA', '.AAAAA.', '.AA.AA.', '.A...A.'] },
    sun: { palette: { A: '#f0a020' }, rows: ['A..A..A', '..AAA..', '.AAAAA.', 'AAAAAAA', '..AAA..', 'A..A..A'] },
    tear: { palette: { B: '#4a90d9', C: '#a9d6ea' }, rows: ['...B...', '..BBB..', '.BBBBB.', '.BCBBB.', '.BBCBB.', '..BBB..'] },
    skull: { palette: { Z: '#5b5048' }, rows: ['.ZZZZZ.', 'Z.ZZZ.Z', 'Z.ZZZ.Z', 'ZZZ.ZZZ', '.ZZZZZ.', '.Z.Z.Z.'] },
    paw: { palette: { Z: '#7a4a3a' }, rows: ['.Z...Z.', '.Z.Z.Z.', 'Z..Z..Z', '..ZZZ..', '.ZZZZZ.', '.ZZ.ZZ.'] },
    alert: { palette: { R: '#e63946' }, rows: ['..RR...', '..RR...', '..RR...', '..RR...', '.......', '..RR...'] },
    ask: { palette: { Z: '#3a6fd6' }, rows: ['..ZZZ..', '.Z...Z.', '....ZZ.', '...Z...', '.......', '...Z...'] },
    angry: { palette: { R: '#c1121f' }, rows: ['.R...R.', '..R.R..', '.......', '..R.R..', '.R...R.'] },
    home: { palette: { R: '#b5482f', W: '#d9b48a', T: '#6f4e37' }, rows: ['...R...', '..RRR..', '.RRRRR.', '.WWWWW.', '.WWTWW.', '.WWTWW.'] },
    ball: { palette: { R: '#e4572e', Y: '#f0b429' }, rows: ['..RRR..', '.RYYRR.', '.YRRYR.', '.RRYYR.', '..RRR..'] },
});
export const EMOTES = Object.freeze(Object.keys(EMOTE_PARTS));

// --- grid painter ---------------------------------------------------------------------------

const GW = 64;
const GH = 72;
const GOX = 32; // grid x of art x = 0
const GOY = 56; // grid y of art y = 0

class Grid {
    constructor() {
        this.c = new Array(GW * GH).fill('.');
    }
    set(x, y, ch) {
        const gx = x + GOX;
        const gy = y + GOY;
        if (gx < 0 || gy < 0 || gx >= GW || gy >= GH) return;
        this.c[gy * GW + gx] = ch;
    }
    get(x, y) {
        const gx = x + GOX;
        const gy = y + GOY;
        if (gx < 0 || gy < 0 || gx >= GW || gy >= GH) return '.';
        return this.c[gy * GW + gx];
    }
    rect(x, y, w, h, ch) {
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, ch);
    }
    /** Shaded box lit from the top-left: left column light, right column (and base) dark. */
    box(x, y, w, h, r, darkBase = false) {
        if (w <= 0 || h <= 0) return;
        this.rect(x, y, w, h, r[1]);
        if (w >= 3) {
            for (let j = 0; j < h; j++) {
                this.set(x, y + j, r[0]);
                this.set(x + w - 1, y + j, r[2]);
            }
        } else if (w === 2) {
            for (let j = 0; j < h; j++) this.set(x + 1, y + j, r[2]);
        }
        if (darkBase && h >= 3) for (let i = 1; i < w; i++) this.set(x + i, y + h - 1, r[2]);
    }
    /** Thick line (limb). */
    line(x0, y0, x1, y1, w, ch) {
        const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
        const vertical = Math.abs(y1 - y0) >= Math.abs(x1 - x0);
        for (let k = 0; k <= n; k++) {
            const x = Math.round(x0 + ((x1 - x0) * k) / n);
            const y = Math.round(y0 + ((y1 - y0) * k) / n);
            for (let t = 0; t < w; t++) this.set(vertical ? x + t : x, vertical ? y : y + t, ch);
        }
    }
    /** Pastes string rows with their top-left at (x, y); mirror = horizontal flip of the part. */
    blit(rows, x, y, mirror = false) {
        const w = rows.reduce((m, r) => Math.max(m, r.length), 0);
        for (let j = 0; j < rows.length; j++) {
            const row = rows[j];
            for (let i = 0; i < row.length; i++) {
                const ch = row[i];
                if (ch === '.') continue;
                this.set(x + (mirror ? w - 1 - i : i), y + j, ch);
            }
        }
    }
    /** Pastes a list of { x, y, ch } cells at an offset (rotated tools). */
    cells(list, x, y, mirror = false) {
        for (const p of list) this.set(x + (mirror ? -p.x : p.x), y + p.y, p.ch);
    }
    bbox() {
        let x0 = GW, y0 = GH, x1 = -1, y1 = -1;
        for (let gy = 0; gy < GH; gy++) {
            for (let gx = 0; gx < GW; gx++) {
                if (this.c[gy * GW + gx] === '.') continue;
                if (gx < x0) x0 = gx;
                if (gx > x1) x1 = gx;
                if (gy < y0) y0 = gy;
                if (gy > y1) y1 = gy;
            }
        }
        return x1 < 0 ? null : { x0: x0 - GOX, y0: y0 - GOY, x1: x1 - GOX, y1: y1 - GOY };
    }
    /** Rotates everything (inverse nearest-neighbour) by deg clockwise around (px, py). */
    rotate(deg, px, py) {
        const src = this.c;
        const out = new Array(GW * GH).fill('.');
        const a = (deg * Math.PI) / 180;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        for (let gy = 0; gy < GH; gy++) {
            for (let gx = 0; gx < GW; gx++) {
                const dx = gx - GOX - px + 0.5;
                const dy = gy - GOY - py + 0.5;
                // inverse rotation
                const sx = Math.floor(dx * cs + dy * sn + px - 0.5 + 0.5);
                const sy = Math.floor(-dx * sn + dy * cs + py - 0.5 + 0.5);
                const ix = sx + GOX;
                const iy = sy + GOY;
                if (ix < 0 || iy < 0 || ix >= GW || iy >= GH) continue;
                out[gy * GW + gx] = src[iy * GW + ix];
            }
        }
        this.c = out;
    }
    /** Moves everything by (dx, dy). */
    shift(dx, dy) {
        const src = this.c;
        const out = new Array(GW * GH).fill('.');
        for (let gy = 0; gy < GH; gy++) {
            for (let gx = 0; gx < GW; gx++) {
                const sx = gx - dx;
                const sy = gy - dy;
                if (sx < 0 || sy < 0 || sx >= GW || sy >= GH) continue;
                out[gy * GW + gx] = src[sy * GW + sx];
            }
        }
        this.c = out;
    }
    /** Brown-ink silhouette outline: empty / shadow cells touching a solid cell become 'o'. */
    outline() {
        const c = this.c;
        const mark = [];
        for (let gy = 0; gy < GH; gy++) {
            for (let gx = 0; gx < GW; gx++) {
                const i = gy * GW + gx;
                const ch = c[i];
                if (ch !== '.' && ch !== 'a') continue;
                const solid = (j) => !NON_SOLID.has(c[j]);
                if ((gx > 0 && solid(i - 1)) || (gx < GW - 1 && solid(i + 1)) ||
                    (gy > 0 && solid(i - GW)) || (gy < GH - 1 && solid(i + GW))) mark.push(i);
            }
        }
        for (const i of mark) c[i] = 'o';
    }
    /** Trimmed sprite layer. */
    toLayer() {
        const b = this.bbox();
        if (!b) return { ox: 0, oy: 0, rows: [] };
        const rows = [];
        for (let y = b.y0; y <= b.y1; y++) {
            let s = '';
            for (let x = b.x0; x <= b.x1; x++) s += this.get(x, y);
            rows.push(s);
        }
        return { ox: b.x0, oy: b.y0, rows };
    }
}

// --- rotated part cache ---------------------------------------------------------------------

const partCache = new Map();

/** Cells of a part rotated deg clockwise about its grip: [{ x, y, ch }] relative to the grip. */
export function rotatePart(part, deg, cacheKey = null) {
    const k = cacheKey ? `${cacheKey}@${deg}` : null;
    if (k && partCache.has(k)) return partCache.get(k);
    const [gx, gy] = part.grip;
    const rows = part.rows;
    const H = rows.length;
    const W = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const a = (deg * Math.PI) / 180;
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    const R = Math.ceil(Math.hypot(Math.max(gx, W - gx), Math.max(gy, H - gy))) + 1;
    const out = [];
    for (let y = -R; y <= R; y++) {
        for (let x = -R; x <= R; x++) {
            const sx = Math.round(x * cs + y * sn);
            const sy = Math.round(-x * sn + y * cs);
            const rx = sx + gx;
            const ry = sy + gy;
            if (ry < 0 || ry >= H || rx < 0 || rx >= rows[ry].length) continue;
            const ch = rows[ry][rx];
            if (ch === '.') continue;
            out.push({ x, y, ch });
        }
    }
    if (k) {
        if (partCache.size > 2048) partCache.clear();
        partCache.set(k, out);
    }
    return out;
}

// --- poses ----------------------------------------------------------------------------------
// Tool angle: degrees clockwise from straight up, in the facing direction ('e' = right).

const WORK_SWINGS = Object.freeze({
    chop: { tool: 'axe', angles: [-25, 35, 115, 75], lean: [-1, 0, 1, 0], crouch: [0, 0, 1, 0] },
    dig: { tool: 'pick', angles: [-35, 25, 125, 70], lean: [-1, 0, 1, 1], crouch: [0, 0, 1, 1] },
    harvest: { tool: 'sickle', angles: [70, 120, 150, 100], lean: [0, 1, 1, 1], crouch: [2, 2, 2, 2] },
    build: { tool: 'hammer', angles: [-15, 40, 105, 45], lean: [0, 0, 1, 0], crouch: [1, 1, 2, 1] },
    fish: { tool: 'rod', angles: [55, 60, 55, 50], lean: [0, 0, 0, 0], crouch: [0, 0, 0, 0] },
});
const ATTACK_SWINGS = Object.freeze({
    slash: { angles: [-40, 120, 80], lean: [-1, 1, 0], reach: [0, 1, 0] },
    stab: { angles: [80, 90, 90], lean: [-1, 1, 0], reach: [-2, 3, 1] },
    shoot: { angles: [0, 0, 0], lean: [0, -1, 0], reach: [1, 1, 1] },
});
/** Weapon id → attack kind. */
export const WEAPON_ATTACK = Object.freeze({
    sword: 'slash', club: 'slash', axe: 'slash', pick: 'slash', hammer: 'slash', staff: 'slash',
    scepter: 'slash', sickle: 'slash', spear: 'stab', bow: 'shoot',
});
/** Resting angle of a weapon carried while idle / walking. */
const REST_ANGLE = Object.freeze({ sword: 160, club: 160, axe: 150, pick: 150, hammer: 160, sickle: 150, spear: 0, staff: 0, scepter: 10, bow: 0, rod: 20 });

/**
 * Resolves the painter parameters for an animation frame.
 * pose: { anim, frame, dir: 's'|'n'|'e', kind?: work/attack kind, weapon?: id, carry?: item id }
 */
export function posePlan(pose, look) {
    const anim = pose.anim || 'idle';
    const n = ANIM_FRAMES[anim] || 1;
    const f = ((pose.frame | 0) % n + n) % n;
    const P = {
        crouch: 0, breath: 0, lean: 0, legA: 0, legB: 0, swing: 0, eyes: 'open',
        tool: null, toolAngle: 0, reach: 0, carry: null, armsUp: false, rotate: 0, fx: null, bowPull: 0,
        armL: 'down', armR: 'down', hop: 0, sit: false, nod: 0, mouth: false, waveOff: 0, food: false,
    };
    const weapon = pose.weapon || look?.weapon || null;
    switch (anim) {
        case 'idle':
            if (f === 1) { P.breath = 1; P.eyes = 'closed'; }
            if (weapon) { P.tool = weapon; P.toolAngle = REST_ANGLE[weapon] ?? 0; P.rest = true; }
            P.carry = pose.carry || null;
            break;
        case 'walk':
            P.crouch = f === 0 || f === 2 ? 1 : 0;
            P.legA = [3, 0, -3, 0][f];
            P.legB = -P.legA;
            P.swing = [-2, 0, 2, 0][f];
            if (weapon) { P.tool = weapon; P.toolAngle = REST_ANGLE[weapon] ?? 0; P.rest = true; }
            P.carry = pose.carry || null;
            break;
        case 'work': {
            const S = WORK_SWINGS[pose.kind] || WORK_SWINGS.build;
            P.tool = S.tool;
            P.toolAngle = S.angles[f];
            P.lean = S.lean[f];
            P.crouch = S.crouch[f];
            if (pose.kind === 'fish') P.fishLine = f;
            if (f === 2 && pose.kind !== 'fish') P.fx = 'impact';
            break;
        }
        case 'attack': {
            const kind = WEAPON_ATTACK[weapon] || 'slash';
            const S = ATTACK_SWINGS[kind];
            P.tool = weapon || 'club';
            P.toolAngle = kind === 'shoot' ? 0 : S.angles[f];
            P.lean = S.lean[f];
            P.reach = S.reach[f];
            if (kind === 'shoot') P.bowPull = [1, 2, 0][f];
            if (kind === 'slash' && f === 1) P.fx = 'slash';
            if (kind === 'stab' && f === 1) P.fx = 'stab';
            P.eyes = 'angry';
            break;
        }
        case 'hurt':
            P.lean = -1;
            P.armsUp = true;
            P.eyes = 'hurt';
            break;
        case 'sleep':
            P.eyes = 'closed';
            P.rotate = 90;
            break;
        case 'death':
            P.eyes = 'closed';
            if (f === 0) { P.crouch = 3; P.lean = 1; P.armsUp = true; }
            if (f === 1) { P.crouch = 2; P.rotate = 50; }
            if (f === 2) P.rotate = 90;
            break;
        default:
            lifePose(P, anim, f, weapon);
            break;
    }
    return P;
}

/**
 * Poses of daily life. Arms are set one by one: armR is the viewer's right (the near arm in profile,
 * the one that holds a weapon at rest), armL the other. 'down' | 'up' | 'out' | 'mouth' | 'fold'.
 * Armed people gesture with their free hand.
 */
function lifePose(P, anim, f, weapon) {
    const free = weapon ? 'armL' : 'armR';
    const restWeapon = () => {
        if (weapon) { P.tool = weapon; P.toolAngle = REST_ANGLE[weapon] ?? 0; P.rest = true; }
    };
    switch (anim) {
        case 'talk':
            restWeapon();
            if (f === 0) { P[free] = 'out'; P.mouth = true; }
            if (f === 1) P.breath = 1;
            if (f === 2) { P[free] = weapon ? 'up' : 'out'; if (!weapon) P.armL = 'out'; P.mouth = true; P.lean = 1; }
            break;
        case 'listen':
            restWeapon();
            if (f === 1) P.nod = 1;
            break;
        case 'wave':
            restWeapon();
            P[free] = 'up';
            P.waveOff = f;
            P.mouth = f === 0;
            break;
        case 'cheer':
            if (weapon) { P.tool = weapon; P.toolAngle = [20, 5, 0, 10][f]; }
            P.armL = P.armR = f === 0 ? 'out' : 'up';
            P.crouch = f === 0 ? 1 : 0;
            P.hop = [0, 2, 3, 1][f];
            P.mouth = f > 0;
            break;
        case 'dance':
            P.armL = ['up', 'out', 'out', 'down'][f];
            P.armR = ['out', 'down', 'up', 'out'][f];
            P.legA = [3, 0, -3, 0][f];
            P.legB = -P.legA;
            P.lean = [-1, 0, 1, 0][f];
            P.hop = f & 1 ? 0 : 1;
            P.mouth = f === 0;
            break;
        case 'sit':
            P.sit = true;
            P.crouch = 99;
            if (f === 1) { P.breath = 1; P.eyes = 'closed'; }
            if (f === 2) { P.armR = 'out'; P.mouth = true; }
            if (f === 3) P.armR = 'mouth';
            break;
        case 'stretch':
            P.armsUp = true;
            P.eyes = 'closed';
            P.lean = f === 1 ? -1 : 0;
            P.breath = f === 1 ? 1 : 0;
            P.mouth = f === 0; // a yawn
            break;
        case 'eat':
            P.armR = f === 0 ? 'mouth' : 'out';
            P.food = f === 1;
            P.eyes = f === 0 ? 'closed' : 'open';
            break;
        case 'mourn':
            P.nod = 1;
            P.eyes = 'closed';
            P.armL = P.armR = 'fold';
            P.breath = f;
            break;
        case 'pray':
            P.sit = true;
            P.crouch = 99;
            P.nod = f;
            P.eyes = 'closed';
            P.armL = P.armR = 'fold';
            break;
        default:
            return false;
    }
    return true;
}

// --- outfit ---------------------------------------------------------------------------------

const R_SKIN = ['E', 'e', 'y'];
const R_HAIR = ['H', 'h', 'j'];
const R_CLOTH = ['C', 'c', 'd'];
const R_WOOD = ['T', 't', 'u'];
const R_METAL = ['M', 'm', 'n'];
const R_KING = ['Q', 'K', 'k'];
const R_GOLD = ['A', 'B', 'D'];
const R_CLOAK = ['U', 'V', 'X'];
const R_ROBE = ['P', 'O', 'I'];
const R_ARMOUR = ['[', '=', ']'];
const DARKER = { E: 'e', e: 'y', y: 'y', C: 'c', c: 'd', d: 'd', T: 't', t: 'u', u: 'u', M: 'm', m: 'n', n: 'n', Q: 'K', K: 'k', k: 'k', U: 'V', V: 'X', X: 'X', P: 'O', O: 'I', I: 'I', H: 'h', h: 'j', j: 'j', A: 'B', B: 'D', D: 'D', '[': '=', '=': ']', ']': ']' };
const darkRamp = (r) => [DARKER[r[0]] || r[0], DARKER[r[1]] || r[1], DARKER[r[2]] || r[2]];

function outfitOf(look) {
    const o = {
        torso: R_CLOTH, sleeve: R_CLOTH, legs: R_WOOD, boots: 'u', belt: 'K', band: null,
        hat: null, cape: false, shield: false, quiver: false, pack: false, apron: false, robe: false,
    };
    const era = look.era;
    switch (look.role) {
        case 'soldier': {
            const heavy = era !== 'tribal';
            o.torso = heavy ? R_ARMOUR : R_WOOD;
            o.sleeve = heavy ? R_ARMOUR : R_CLOTH;
            o.legs = heavy && look.race !== 'elf' ? R_ARMOUR : R_WOOD;
            o.band = 'tabard';
            o.belt = 'u';
            o.hat = heavy ? 'helmet' : 'cap';
            o.shield = look.weapon === 'sword' || look.weapon === 'club';
            o.quiver = look.weapon === 'bow';
            if (look.weapon === 'bow') { o.torso = R_WOOD; o.hat = 'hood'; }
            if (look.weapon === 'staff') { o.torso = R_CLOTH; o.robe = true; o.hat = 'hood'; }
            break;
        }
        case 'scout':
            o.torso = R_CLOAK;
            o.sleeve = R_CLOAK;
            o.hat = 'hood';
            o.pack = true;
            o.band = 'sash';
            break;
        case 'leader':
            o.torso = R_ROBE;
            o.sleeve = R_ROBE;
            o.belt = 'B';
            o.cape = true;
            o.hat = 'crown';
            break;
        default:
            switch (look.outfit) {
                case 'farmer': o.hat = 'straw'; break;
                case 'miner': o.hat = 'miner'; break;
                case 'fisher': o.hat = 'brim'; break;
                case 'lumberjack': o.hat = 'beanie'; break;
                case 'builder': o.apron = true; break;
                case 'scholar': o.robe = true; break;
                case 'healer': o.robe = true; o.band = 'cross'; break;
                default: break;
            }
    }
    if (look.age === 'child') {
        if (o.hat !== 'crown') o.hat = null;
        o.apron = false;
        o.pack = false;
        o.shield = false;
        o.quiver = false;
    }
    return o;
}

// --- painter --------------------------------------------------------------------------------

/**
 * Paints a figure and returns a sprite definition { scale, palette, layers } (anchor = entity).
 * look: { race, era, role, outfit, age, variant, gender, weapon }
 * pose: { anim, frame, dir, kind?, carry? }
 */
export function composePerson(look, pose) {
    const M = bodyMetrics(look.race, look.age);
    const P = posePlan(pose, look);
    const O = outfitOf(look);
    const dir = pose.dir === 'n' ? 'n' : pose.dir === 'e' || pose.dir === 'w' ? 'e' : 's';
    const side = dir === 'e';
    const back = dir === 'n';
    const g = new Grid();

    const G = FEET_Y - P.hop; // the soles (off the ground in a hop; the shadow stays down)
    const legs = Math.max(2, M.legs - P.crouch);
    const hipY = G - legs + 1;
    const torsoBot = hipY - 1;
    const torsoTop = torsoBot - M.torso + 1 + P.breath;
    const headBot = torsoTop - 1;
    const headTop = headBot - M.head + 1;
    const hunch = M.elder ? 1 : 0;
    const lean = P.lean;
    const tw = side ? M.sw : M.tw;
    const half = tw >> 1;
    const hx = side ? lean + hunch : 0; // head x offset (profile lean / stoop)
    const headY = headTop + (M.elder && !side ? 1 : 0) + P.nod;
    const armLen = Math.max(3, M.torso - 1);
    const armW = look.race === 'orc' && !M.child ? 3 : 2;
    const shoulderY = torsoTop + 1;

    // Tool hand position (relative to anchor). Side: near arm; front: viewer's right; back: viewer's left.
    const toolDef = P.tool ? (P.tool === 'bow' ? BOWS[P.bowPull | 0] : TOOLS[P.tool]) : null;
    const handSide = back ? -1 : 1;
    let hand = null;
    if (toolDef) {
        const sx = side ? lean : handSide * (half + 1);
        if (P.rest) {
            hand = side ? { x: sx + 1, y: shoulderY + armLen - 3 } : { x: sx + handSide, y: shoulderY + armLen - 2 };
        } else if (P.tool === 'bow') {
            hand = side ? { x: sx + 3 + P.reach, y: shoulderY + 2 } : { x: sx + handSide * 2, y: shoulderY + 2 };
        } else {
            const reach = Math.max(3, armLen - 2) + P.reach;
            const a = (P.toolAngle * Math.PI) / 180;
            const ux = Math.sin(a) * (side ? 1 : handSide);
            hand = { x: Math.round(sx + ux * reach), y: Math.round(shoulderY - Math.cos(a) * reach) };
        }
    }

    // ---- back layers
    if (O.cape && !side && !back) {
        g.box(-half - 2, torsoTop + 1, tw + 4, Math.min(M.torso + 2, M.torso + legs - 2), R_KING);
    }
    if (O.cape && side) {
        const flow = P.swing !== 0 || P.legA !== 0 ? 1 : 0;
        for (let y = torsoTop; y <= Math.min(G - 2, torsoBot + legs - 2); y++) {
            const t = (y - torsoTop) / Math.max(1, M.torso);
            const w = 2 + Math.round(t * (2 + flow));
            g.rect(lean - half - w + 1, y, w, 1, 'K');
            g.set(lean - half - w + 1, y, 'k');
        }
    }
    if (O.quiver && !back) {
        const qx = side ? lean - half - 2 : half - 1;
        g.box(qx, torsoTop - 2, 2, M.torso - 1, R_WOOD);
        g.set(qx, torsoTop - 3, '4');
        g.set(qx + 1, torsoTop - 4, '4');
    }
    if (O.pack && side) g.box(lean - half - 3, torsoTop + 1, 3, Math.max(3, M.torso - 3), R_WOOD, true);

    // Carried item behind the body when seen from behind ('front' items) or at the shoulder in profile.
    const carry = P.carry ? CARRY_PARTS[P.carry] : null;
    if (carry && back && carry.mode === 'front') g.blit(carry.rows, -2, torsoTop + 1);

    // ---- far arm (profile)
    const sleeveCh = O.sleeve[1];
    if (side) {
        const far = DARKER[sleeveCh] || sleeveCh;
        const to = P.armL === 'down' ? null : sideHand(P.armL, lean, shoulderY, armLen, headY, P.waveOff);
        if (to) {
            g.line(lean, shoulderY, to.x, to.y, 2, far);
            g.rect(to.x, to.y - (P.armL === 'up' ? 1 : 0), 2, 2, 'y');
        } else {
            const fx = lean - 1 - P.swing;
            g.line(lean, shoulderY, fx, shoulderY + armLen - 2, 2, far);
            g.rect(fx, shoulderY + armLen - 2, 2, 2, 'y');
        }
    }

    // ---- legs
    if (side) {
        const paintLeg = (dx, near) => {
            const r = near ? O.legs : darkRamp(O.legs);
            const x0 = -1;
            for (let y = hipY; y <= G; y++) {
                const t = (y - hipY) / Math.max(1, G - hipY);
                const x = x0 + Math.round(dx * t);
                const boot = y >= G - 1;
                g.set(x, y, boot ? (near ? O.boots : 'u') : r[1]);
                g.set(x + 1, y, boot ? (near ? O.boots : 'u') : r[2]);
                if (y === G) g.set(x + 2, y, near ? O.boots : 'u');
            }
        };
        if (P.sit) {
            // on the ground, knees forward
            const r = darkRamp(O.legs);
            g.rect(-2, hipY, 7, 1, O.legs[1]);
            g.rect(-2, hipY + 1, 6, 1, r[1]);
            g.rect(5, hipY, 2, 2, O.boots);
        } else {
            paintLeg(P.legB, false);
            paintLeg(P.legA, true);
        }
    } else {
        const lw = tw >= 7 ? 3 : 2;
        const lx = -lw;
        const rx = 1;
        const liftL = P.legA > 0 ? 1 : 0;
        const liftR = P.legA < 0 ? 1 : 0;
        g.box(lx, hipY, lw, legs - liftL, O.legs);
        g.box(rx, hipY, lw, legs - liftR, O.legs);
        g.rect(lx, G - 1 - liftL, lw, 2, O.boots);
        g.rect(rx, G - 1 - liftR, lw, 2, O.boots);
        // crotch: fill the 1px gap under the torso so the legs read as one garment at the top
        g.set(0, hipY, O.legs[1]);
    }

    // ---- torso
    if (side) {
        g.box(lean - half, torsoTop, tw, M.torso - P.breath, O.torso);
        if (O.robe) g.box(lean - half, torsoBot, tw, Math.max(1, legs >> 1), O.torso);
    } else {
        g.box(-half, torsoTop, tw, M.torso - P.breath, O.torso);
        if (O.robe) g.box(-half, torsoBot, tw, Math.max(1, legs >> 1) + 1, O.torso);
    }
    const tx = side ? lean - half : -half;
    // belt (kingdom band on workers)
    if (!O.robe || O.band === 'cross') {
        const by = torsoBot - 1;
        for (let i = 0; i < tw; i++) g.set(tx + i, by, i === 0 ? (O.belt === 'K' ? 'Q' : O.belt) : O.belt);
        if (O.belt === 'u' || O.belt === 'B') g.set(tx + half, by, O.belt === 'B' ? 'A' : 'B'); // buckle
    }
    if (O.apron && !back) g.box(side ? lean : -half + 1, torsoBot - 2, side ? half + 1 : tw - 2, Math.max(3, (legs >> 1) + 2), R_WOOD);
    if (O.band === 'tabard') {
        if (back) {
            g.rect(-1, torsoTop + 1, 3, M.torso - 3, 'K');
        } else if (side) {
            g.rect(lean - 1, torsoTop + 1, 2, M.torso - 2, 'K');
            g.set(lean - 1, torsoTop + 1, 'Q');
        } else {
            g.rect(-1, torsoTop + 1, 3, M.torso - 1, 'K');
            g.set(-1, torsoTop + 1, 'Q');
            g.set(1, torsoTop + 1, 'k');
            if (look.era === 'modern') { g.set(-half, torsoTop, 'G'); g.set(half, torsoTop, 'G'); }
        }
    } else if (O.band === 'sash') {
        // diagonal kingdom sash across the cloak
        for (let k = 0; k < M.torso - 2; k++) {
            const x = side ? lean - half + Math.round((k * (tw - 1)) / Math.max(1, M.torso - 3)) : -half + Math.round((k * (tw - 1)) / Math.max(1, M.torso - 3));
            g.set(x, torsoTop + k, 'K');
        }
    } else if (O.band === 'cross' && !back) {
        const cx = side ? lean : 0;
        const cy = torsoTop + 2;
        g.set(cx, cy, 'K'); g.set(cx, cy + 1, 'K'); g.set(cx, cy + 2, 'K');
        g.set(cx - 1, cy + 1, 'K'); g.set(cx + 1, cy + 1, 'K');
    }
    if (O.cape && back) g.box(-half - 1, torsoTop, tw + 2, Math.min(M.torso + legs - 3, M.torso + 4), R_KING, true);
    if (O.cape && !back) {
        // ermine collar and gold placket
        g.rect(tx, torsoTop, tw, 1, 'Y');
        g.set(tx + (side ? 1 : 2), torsoTop, 'o');
        if (!side) for (let y = torsoTop + 1; y < torsoBot - 1; y++) g.set(0, y, 'B');
    }
    if (O.pack && back) g.box(-2, torsoTop + 1, 5, Math.max(3, M.torso - 3), R_WOOD, true);
    if (O.quiver && back) {
        g.box(half - 2, torsoTop - 1, 2, M.torso - 1, R_WOOD);
        g.set(half - 2, torsoTop - 2, '4');
        g.set(half - 1, torsoTop - 3, '4');
    }
    if (carry && back && carry.mode === 'shoulder') g.blit(carry.rows, -4, torsoTop - 2);

    // ---- front / back arms (both), unless carrying in front or holding a tool
    const frontCarry = carry && carry.mode === 'front' && !back;
    const paintFrontArms = () => {
        for (const s of [-1, 1]) {
            const ax = s < 0 ? -half - armW : half + 1;
            const holds = hand && s === handSide;
            if (holds) continue;
            const r = s < 0 ? O.sleeve : darkRamp(O.sleeve);
            const pose = P.armsUp ? 'up' : s < 0 ? P.armL : P.armR;
            const skin = s < 0 ? 'E' : 'e';
            if (pose === 'up') {
                // reaching up past the hat, the hand swinging outward in a wave
                const wx = s * (1 + P.waveOff);
                const top = shoulderY - armLen - 2;
                g.box(ax, shoulderY - 3, armW, 5, r);
                g.box(ax + wx, top + 2, armW, Math.max(1, armLen - 3), r);
                g.rect(ax + wx, top, armW, 2, skin);
            } else if (pose === 'out') {
                // elbow bent, palm up beside the body
                g.box(ax, shoulderY, armW, 3, r);
                g.rect(ax + s, shoulderY + 2, armW, 2, r[1]);
                g.rect(ax + s * 2, shoulderY + 1, armW, 2, skin);
                if (P.food) g.rect(ax + s * 2, shoulderY, 2, 1, '2');
            } else if (pose === 'mouth') {
                g.box(ax, shoulderY, armW, 3, r);
                g.line(ax, shoulderY + 1, s * 2, shoulderY - 1, 2, r[1]);
                g.rect(s, shoulderY - 2, 2, 2, skin);
            } else if (pose === 'fold' && back) {
                g.box(ax, shoulderY, armW, 3, r);
            } else if (pose === 'fold') {
                g.box(ax, shoulderY, armW, 3, r);
                g.rect(s < 0 ? ax + 1 : 0, shoulderY + 3, half + 1, 2, r[1]);
                g.rect(s < 0 ? -1 : 0, shoulderY + 2, 1, 2, skin);
            } else if (frontCarry) {
                g.box(ax, shoulderY, armW, 3, r);
                g.rect(s < 0 ? ax + 1 : ax - 1, shoulderY + 3, 2, 2, 'e');
            } else {
                const dy = !side && P.swing ? (s * P.swing > 0 ? -1 : 1) : 0;
                const len = armLen - 2 + Math.min(0, dy);
                g.box(ax, shoulderY, armW, len, r);
                g.rect(ax, shoulderY + len, armW, 2, s < 0 ? 'E' : 'e');
            }
        }
    };
    if (!side) paintFrontArms();

    // ---- head
    paintHead(g, look, M, O, P, dir, hx, headY);

    // ---- near arm (profile) without a tool
    if (side && !hand) {
        const to = P.armsUp || P.armR === 'down' ? null : sideHand(P.armR, lean, shoulderY, armLen, headY, P.waveOff);
        if (P.armsUp) {
            g.line(lean, shoulderY, lean - 1, shoulderY - armLen + 2, 2, sleeveCh);
            g.rect(lean - 1, shoulderY - armLen + 1, 2, 2, 'E');
        } else if (to) {
            g.line(lean, shoulderY, to.x, to.y, 2, O.sleeve[0]);
            g.rect(to.x, to.y - (P.armR === 'up' ? 1 : 0), 2, 2, 'E');
            if (P.food) g.rect(to.x, to.y - 1, 3, 1, '2');
        } else if (frontCarry) {
            g.line(lean, shoulderY, lean + 2, shoulderY + 3, 2, sleeveCh);
        } else {
            const nx = lean + P.swing;
            g.line(lean, shoulderY, nx, shoulderY + armLen - 2, 2, O.sleeve[0]);
            g.rect(nx, shoulderY + armLen - 2, 2, 2, 'E');
        }
    }

    // ---- shield (front of the far arm in profile; viewer's left arm facing the camera)
    if (O.shield && !back) {
        const sx = side ? lean - 2 : -half - armW - 1;
        const sy = shoulderY + 1;
        g.blit(['.]]].', ']QKK]', ']KmK]', ']KKk]', '.]k].'], sx, sy);
    }

    // ---- held tool
    if (toolDef && hand) {
        const deg = side ? P.toolAngle : (back ? -P.toolAngle : P.toolAngle);
        const cells = P.tool === 'bow'
            ? rotatePart(toolDef, side ? 0 : 0, `bow${P.bowPull | 0}`)
            : rotatePart(toolDef, deg, P.tool);
        const mirror = !side && back;
        g.cells(cells, hand.x, hand.y, mirror);
        // arm to the hand, then the hand over the grip
        const sx = side ? lean : handSide * (half + 1);
        g.line(sx, shoulderY, hand.x, hand.y, 2, side ? O.sleeve[0] : O.sleeve[1]);
        g.rect(hand.x, hand.y, 2, 2, 'E');
        g.set(hand.x + 1, hand.y + 1, 'e');
        if (P.tool === 'bow' && P.bowPull > 0) {
            // arrow nocked along the draw line
            for (let k = -P.bowPull - 1; k <= 3; k++) g.set(hand.x + k, hand.y, k >= 2 ? '5' : 't');
        }
        if (P.fishLine !== undefined) {
            const tip = cells.reduce((best, c) => (c.y < best.y ? c : best), cells[0]);
            const tx0 = hand.x + tip.x;
            const ty0 = hand.y + tip.y;
            const drop = 9 + ((P.fishLine === 1 || P.fishLine === 2) ? 1 : 0);
            for (let k = 1; k <= drop; k++) g.set(tx0 + 1, ty0 + k, 'L');
            g.set(tx0 + 1, ty0 + drop + 1, '3');
        }
    }

    // ---- carried item in front / on the shoulder
    if (carry && !back) {
        if (carry.mode === 'front') {
            const cw = carry.rows[0].length;
            const cx = side ? lean + 1 : -(cw >> 1);
            g.blit(carry.rows, cx, shoulderY + 1);
        } else {
            const cx = side ? lean - 6 : -4;
            g.blit(carry.rows, cx, torsoTop - 2);
            if (side) g.rect(lean + 1, torsoTop - 1, 2, 2, 'E');
        }
    }

    // ---- fx
    if (P.fx === 'slash' && hand) {
        const fx = side ? hand.x + 3 : hand.x + handSide * 3;
        const s = side ? 1 : handSide;
        for (let k = 0; k < 6; k++) g.set(fx + s * (k >> 1), hand.y - 5 + k * 2, 'p');
        for (let k = 0; k < 5; k++) g.set(fx + s * (1 + (k >> 1)), hand.y - 4 + k * 2, 'p');
    } else if (P.fx === 'stab' && hand) {
        const s = side ? 1 : handSide;
        for (let k = 0; k < 3; k++) g.set(hand.x + s * (12 + k), hand.y - 1 + (k & 1), 'p');
    } else if (P.fx === 'impact' && hand) {
        const cells = rotatePart(toolDef, P.toolAngle, P.tool);
        let far = cells[0];
        for (const c of cells) if (c.x * c.x + c.y * c.y > far.x * far.x + far.y * far.y) far = c;
        const s = side ? 1 : handSide;
        const ix = hand.x + s * far.x;
        const iy = hand.y + far.y;
        g.set(ix + s * 2, iy - 1, 'p');
        g.set(ix + s * 3, iy + 1, 'p');
        g.set(ix, iy - 3, 'p');
    }

    // ---- whole-body rotation (falling / lying)
    if (P.rotate) {
        g.rotate(P.rotate, 0, G);
        // settle on the ground: lowest solid row on the feet line; centre a lying body on the anchor
        const b = g.bbox();
        if (b) {
            const dx = P.rotate >= 80 ? -Math.round((b.x0 + b.x1) / 2) : 0;
            g.shift(dx, G - b.y1);
        }
    }

    // ---- contact shadow (under the feet / lying body)
    const bb = g.bbox();
    if (bb) {
        const sw = P.rotate >= 80 ? bb.x1 - bb.x0 + 2 : Math.max(8, tw + 4);
        const sx0 = P.rotate >= 80 ? bb.x0 - 1 : -(sw >> 1);
        for (let x = sx0; x < sx0 + sw; x++) {
            if (g.get(x, FEET_Y + 1) === '.') g.set(x, FEET_Y + 1, 'a');
            if (x > sx0 && x < sx0 + sw - 1 && g.get(x, FEET_Y + 2) === '.') g.set(x, FEET_Y + 2, 'a');
        }
    }

    g.outline();
    return { scale: PERSON_SCALE, palette: PERSON_LOCAL, layers: [g.toLayer()] };
}

/** Hand position of a raised / gesturing arm in profile (facing right). */
function sideHand(pose, lean, shoulderY, armLen, headY, off) {
    switch (pose) {
        case 'up': return { x: lean + 4 + off, y: shoulderY - armLen - 1 };
        case 'out': return { x: lean + 4, y: shoulderY + 1 };
        case 'mouth': return { x: lean + 4, y: headY + 5 };
        case 'fold': return { x: lean + 3, y: shoulderY + 3 };
        default: return null;
    }
}

function paintHead(g, look, M, O, P, dir, hx, headY) {
    const side = dir === 'e';
    const back = dir === 'n';
    const H = M.head;
    const x0 = hx - 3;
    const hairTop = headY - 1;
    const v = (look.variant ?? 0) & 3;
    const female = look.gender === 'f';
    const style = look.race === 'orc' ? (v === 2 ? 4 : 1) : (female ? 2 + (v & 1) : (v & 1));
    // face / skull
    g.box(x0, headY, 7, H, R_SKIN);
    if (back && style !== 4) g.rect(x0, headY, 7, H - 1, 'h');

    // eyes
    const eyeY = headY + 3 + (M.child ? 0 : 0);
    if (!back) {
        const shut = P.eyes === 'closed' || P.eyes === 'hurt';
        if (side) {
            g.set(hx + 2, eyeY, shut ? 'y' : 'o');
            g.set(hx + 4, eyeY + 1, 'E'); // nose
            if (P.mouth) g.set(hx + 3, eyeY + 2, 'o');
            if (P.eyes === 'angry') g.set(hx + 1, eyeY - 1, 'o');
        } else {
            const ec = shut ? 'y' : 'o';
            g.set(hx - 2, eyeY, ec);
            g.set(hx + 2, eyeY, ec);
            if (P.eyes === 'angry') { g.set(hx - 2, eyeY - 1, 'o'); g.set(hx + 2, eyeY - 1, 'o'); }
            if (P.eyes === 'hurt') { g.set(hx - 1, eyeY - 1, 'o'); g.set(hx + 1, eyeY - 1, 'o'); }
            if (!M.beard || female) g.set(hx, eyeY + 2, P.mouth ? 'o' : 'y'); // mouth shadow
        }
    }

    // hair
    if (style !== 4) {
        g.rect(x0 + 1, hairTop, 5, 1, 'h');
        g.set(x0 + 1, hairTop, 'H');
        g.rect(x0, headY, 7, style === 1 ? 1 : 2, 'h');
        g.set(x0, headY, 'H');
        g.set(x0 + 1, headY, 'H');
        if (style === 1) g.rect(x0 + 1, hairTop, 5, 1, 'j');
        if (side) {
            g.rect(x0, headY, 3, style === 1 ? 3 : 4, 'h');
            g.set(x0, headY + 2, 'j');
        } else if (!back) {
            g.set(x0, headY + 2, 'h');
            g.set(x0 + 6, headY + 2, 'j');
        }
        if (back) g.rect(x0, headY, 7, style === 1 ? 3 : H - 2, 'h');
        if (style === 2) {
            // long hair: down to the shoulders
            if (side) g.rect(x0 - 1, headY + 1, 3, H + 1, 'h');
            else if (back) g.rect(x0, headY, 7, H + 2, 'h');
            else { g.rect(x0 - 1, headY + 1, 1, H, 'h'); g.rect(x0 + 7, headY + 1, 1, H, 'j'); }
        } else if (style === 3) {
            // bun / ponytail
            if (side) { g.rect(x0 - 2, headY + 1, 2, 3, 'h'); g.set(x0 - 2, headY + 1, 'H'); }
            else g.rect(hx - 1, hairTop - 2, 3, 2, 'h');
        }
        if (style === 0 && !back && !side) g.set(x0 + 2, headY + 1, 'H'); // fringe highlight
    } else {
        // orc mohawk
        g.rect(hx - 1, hairTop - 1, 2, 3, 'h');
        g.set(hx - 1, hairTop - 1, 'H');
    }

    // race details
    if (look.race === 'elf' && !back) {
        if (side) { g.set(x0 + 1, headY + 3, 'e'); g.set(x0, headY + 2, 'E'); g.set(x0 - 1, headY + 1, 'E'); }
        else { g.set(x0 - 1, headY + 3, 'E'); g.set(x0 - 2, headY + 2, 'E'); g.set(x0 + 7, headY + 3, 'e'); g.set(x0 + 8, headY + 2, 'e'); }
    }
    if (look.race === 'orc' && !back && !M.child) {
        if (side) g.set(hx + 3, headY + H - 2, 'Y');
        else { g.set(hx - 2, headY + H - 2, 'Y'); g.set(hx + 2, headY + H - 2, 'Y'); }
    }
    if (M.beard && look.gender !== 'f' && look.age !== 'child' && !back) {
        // dwarf beard: covers the jaw and spills over the chest
        if (side) {
            g.rect(hx, headY + 4, 4, H - 3, 'h');
            g.rect(hx, headY + H, 3, 3, 'h');
            g.set(hx + 2, headY + H + 2, 'j');
        } else {
            g.rect(x0, headY + 4, 7, H - 4, 'h');
            g.rect(x0 + 1, headY + H, 5, 3, 'h');
            g.rect(x0 + 2, headY + H + 3, 3, 1, 'j');
            g.set(x0 + 1, headY + 4, 'H');
        }
    }

    // headgear
    switch (O.hat) {
        case 'helmet': {
            g.box(x0, hairTop, 7, 3, R_ARMOUR);
            g.rect(x0 + 1, hairTop - 1, 5, 1, '=');
            g.rect(x0, headY + 1, 7, 1, 'm'); // rim in the race metal
            if (!back && !side) g.set(hx, headY + 2, ']'); // nasal guard
            if (side) g.rect(x0, headY + 2, 2, 2, ']');
            if (back) g.box(x0, headY + 2, 7, 2, R_ARMOUR);
            if (look.era === 'modern') g.rect(x0 + 1, headY + 1, 5, 1, 'G');
            else g.rect(hx - 1, hairTop - 2, 2, 1, 'K'); // crest in kingdom colour
            break;
        }
        case 'cap':
            g.box(x0, hairTop, 7, 2, R_WOOD);
            g.set(x0 + (side ? 0 : 5), hairTop - 1, 'K');
            g.set(x0 + (side ? -1 : 6), hairTop - 2, 'K');
            break;
        case 'hood': {
            const r = look.role === 'scout' ? R_CLOAK : O.torso;
            if (back) g.box(x0 - 1, hairTop, 9, H, r);
            else if (side) { g.box(x0 - 1, hairTop, 6, 3, r); g.box(x0 - 1, hairTop + 3, 3, H - 1, r); }
            else {
                g.box(x0 - 1, hairTop, 9, 2, r);
                g.rect(x0 - 1, hairTop + 2, 1, H - 1, r[0]);
                g.rect(x0 + 7, hairTop + 2, 1, H - 1, r[2]);
            }
            break;
        }
        case 'crown':
            g.rect(x0 + 1, hairTop - 1, 5, 2, 'B');
            g.set(x0 + 1, hairTop - 2, 'A');
            g.set(hx, hairTop - 2, 'A');
            g.set(x0 + 5, hairTop - 2, 'A');
            if (!back) g.set(hx, hairTop, '3');
            break;
        case 'straw':
            g.rect(x0 - 2, hairTop + 1, 11, 1, '2');
            g.rect(x0 - 1, hairTop + 1, 9, 1, '1');
            g.rect(x0 + 1, hairTop - 1, 5, 2, '1');
            g.set(x0 + 5, hairTop, '2');
            break;
        case 'miner':
            g.box(x0, hairTop, 7, 2, ['M', 'm', 'n']);
            if (!back) g.set(side ? x0 + 6 : hx, hairTop + 1, 'l');
            break;
        case 'brim':
            g.rect(x0 - 1, hairTop + 1, 9, 1, 'u');
            g.rect(x0 + 1, hairTop - 1, 5, 2, 't');
            break;
        case 'beanie':
            g.rect(x0, hairTop - 1, 7, 2, 'd');
            g.rect(x0, hairTop + 1, 7, 1, 'c');
            g.set(hx, hairTop - 2, 'C');
            break;
        default:
            break;
    }
}

// --- compile --------------------------------------------------------------------------------

/** Mixes every non-outline pixel toward white (hit flash). Mutates and returns px. */
export function flashPixels(px, t = 0.72) {
    const d = px.data;
    const ink = [0x2b, 0x1d, 0x14];
    for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 128) continue;
        if (d[i] === ink[0] && d[i + 1] === ink[1] && d[i + 2] === ink[2]) continue;
        d[i] = Math.round(d[i] + (255 - d[i]) * t);
        d[i + 1] = Math.round(d[i + 1] + (255 - d[i + 1]) * t);
        d[i + 2] = Math.round(d[i + 2] + (255 - d[i + 2]) * t);
    }
    return px;
}

/**
 * Compiles a person frame to RGBA pixels.
 * @param {object} look - see composePerson
 * @param {object} pose - { anim, frame, dir: 's'|'n'|'e'|'w', kind?, carry? }
 * @param {object} base - resolvePalette(race, era, kingdomColor)
 */
export function compilePerson(look, pose, base) {
    const def = composePerson(look, pose);
    const px = compileSprite(def, { base, palette: personPalette(look) });
    if (pose.anim === 'hurt') flashPixels(px);
    return pose.dir === 'w' ? flipPixels(px) : px;
}

/** Compiles a status icon (sleep / hungry / hurt / flee) or an emote bubble; anchor = its bottom-left. */
export function compileStatusIcon(id) {
    const part = ICON_PARTS[id] ?? EMOTE_PARTS[id];
    if (!part) return null;
    const g = new Grid();
    if (EMOTE_PARTS[id]) {
        // a speech bubble with rounded corners and a tail toward the speaker
        const w = Math.max(9, part.rows[0].length + 4);
        const h = part.rows.length + 3;
        const top = -h - 3;
        g.rect(2, top, w - 2, h, '+');
        g.rect(1, top + 1, w, h - 2, '+');
        g.rect(2, top + h - 1, w - 2, 1, '-');
        g.rect(2, top + h, 2, 1, '+');
        g.set(2, top + h + 1, '+');
        g.blit(part.rows, 1 + ((w - part.rows[0].length) >> 1), top + 1 + ((h - 2 - part.rows.length) >> 1));
        g.outline();
        return compileSprite({ scale: PERSON_SCALE, palette: { '+': '#fffaf0', '-': '#e2d8c4', ...part.palette }, layers: [g.toLayer()] }, { base: { o: INK.outline } });
    }
    g.blit(part.rows, 1, -part.rows.length - 1);
    g.outline();
    return compileSprite({ scale: PERSON_SCALE, palette: { ...part.palette }, layers: [g.toLayer()] }, { base: { o: INK.outline } });
}
