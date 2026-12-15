/**
 * Vessel sprites.
 *
 * Phase 2 ports the small fishing/scout skiff (16px, anchor = vessel position (sx, sy), facing
 * right; left-facing is the compiler's horizontal flip). Race colours are palette swaps from
 * VESSEL_SPECS: h = hullDark, H = hull, T = trim, S = sail. The 'catch' layer is the silver
 * gleam shown while returning. Wake foam stays procedural in the renderer.
 *
 * Phase 4: five procedural hull classes (32px-per-tile art, scale 0.5, anchor = waterline centre
 * at the vessel position, facing right; left = the compiler's flip), see VESSEL_CLASSES below.
 * The skiff above stays as the legacy 16px port (kept for tests / fallback).
 */

import { VESSEL_SPECS } from '../../vessel.js';
import { compileSprite } from '../spriteCompiler.js';
import { PixelGrid } from '../pixelKit.js';
import { mixHex, RACE_PALETTES } from '../palettes.js';

export const VESSEL_SPRITES = {
    skiff: {
        palette: { a: 'rgba(8,22,42,0.34)', b: '#3b2416', c: '#f4e0c8', d: '#72efdd' },
        layers: [
            { ox: -9, oy: -9, rows: [
                '.........b........',
                '.........bSSSS....',
                '.........bSSSS....',
                '.........bSSSS....',
                '.........bSSSSS...',
                '.........bSSSSS...',
                '......cc.bSSSSS...',
                '......cc.b......TT',
                'hhhhhhhhhbhhhhhhTT',
                'hhHHHHHHHHHHHHHHhh',
                '.hHHHHHHHHHHHHHHh.',
                '.hHHHHHHHHHHHHHHh.',
                '.hhhhhhhhhhhhhhhh.',
                '.aaaaaaaaaaaaaaaa.',
                '.aaaaaaaaaaaaaaaa.',
            ] },
            { when: 'catch', ox: -6, oy: -1, rows: [
                'ddd',
                'ddd',
            ] },
        ],
    },
};

/** Palette swap for a race's vessel colours. */
export function vesselPalette(race) {
    const s = VESSEL_SPECS[race] || VESSEL_SPECS.human;
    return { h: s.hullDark, H: s.hull, T: s.trim, S: s.sail };
}

/** Compiles the skiff for a race / facing / catch flag (pure). */
export function compileSkiff(race, facing = 1, withCatch = false) {
    return compileSprite(VESSEL_SPRITES.skiff, {
        palette: vesselPalette(race),
        flags: { catch: withCatch },
        flip: facing < 0,
    });
}

// --- Phase 4: five vessel classes -----------------------------------------------------------------

/**
 * Game vessel kinds (js/vessel.js) -> art classes. 'ferry' is the transport boat; unknown kinds
 * fall back on size (isLarge -> merchant, else fishing).
 */
export const VESSEL_KIND_CLASS = Object.freeze({
    fishing: 'fishing',
    ferry: 'transport',
    trader: 'merchant',
    expedition: 'explorer',
    warship: 'warship',
});

/** Hull length in tiles and deck crew slots per class. */
export const VESSEL_CLASSES = Object.freeze({
    fishing: { tiles: 1, crew: 1, frames: 2 },
    transport: { tiles: 2, crew: 3, frames: 2 },
    merchant: { tiles: 3, crew: 4, frames: 2 },
    explorer: { tiles: 3, crew: 5, frames: 2 },
    warship: { tiles: 3.5, crew: 6, frames: 2 },
});

export function vesselClassOf(kind, isLarge = false) {
    return VESSEL_KIND_CLASS[kind] ?? (isLarge ? 'merchant' : 'fishing');
}

const INK = '#2b1d14';
const LIGHT = '#fff1d0';
const r3 = (c, l = 0.3, d = 0.38) => [mixHex(c, LIGHT, l), c, mixHex(c, INK, d)];

function vesselGrid(race, kingdom) {
    const s = VESSEL_SPECS[race] || VESSEL_SPECS.human;
    const rp = RACE_PALETTES[race] || RACE_PALETTES.human;
    const g = new PixelGrid(160);
    g.mat('hull', r3(s.hull));
    g.mat('hullD', r3(s.hullDark, 0.25, 0.3));
    g.mat('deck', r3(mixHex(s.hull, LIGHT, 0.25), 0.25, 0.25));
    g.mat('trim', r3(s.trim, 0.3, 0.35));
    g.mat('sail', r3(s.sail, 0.35, 0.22));
    g.mat('k', r3(kingdom || s.trim, 0.3, 0.35));
    g.mat('mast', ['#8d6a4a', '#5c3d28', '#3b2416']);
    g.mat('rope', '#6b5440', { flat: true });
    g.mat('iron', ['#6c757d', '#343a40', '#1b1e22']);
    g.mat('port', '#1b1410', { flat: true });
    g.mat('win', '#ffe066', { flat: true });
    g.mat('skin', rp.skin);
    g.mat('hair', rp.hair);
    g.mat('shirt', r3(kingdom || '#a47148', 0.3, 0.35));
    g.mat('gold', ['#fff3b0', '#ffd166', '#a8790c']);
    g.mat('white', ['#ffffff', '#eef2f3', '#b9c3c8']);
    g.mat('fish', ['#e6f7ff', '#a8dadc', '#5e8fa3'], { glow: true });
    g.mat('under', 'rgba(8,22,42,0.34)', { glow: true });
    return g;
}

/** Hull side profile: deck line at y = -h, bow at +L rising, stern at -L. */
function hull(g, L, h, bowRise, sternRise, opts = {}) {
    g.ellipse(0, 1.5, L * 0.95, 2.2, 'under');
    g.poly([
        [-L, -h - sternRise], [-L * 0.55, -h], [L * 0.7, -h], [L + 1, -h - bowRise],
        [L * 0.82, -1], [L * 0.55, 1.5], [-L * 0.75, 1.5], [-L * 0.95, -1],
    ], 'hull');
    // lower hull band, wale and deck rail
    g.poly([[L * 0.82, -2.5], [L * 0.55, 1.5], [-L * 0.75, 1.5], [-L * 0.93, -2.5]], 'hullD');
    g.line(-L * 0.9, -h + 1, L * 0.85, -h + 1, opts.stripe ?? 'trim', 1);
    if (opts.kStripe) g.line(-L * 0.85, -h * 0.45, L * 0.78, -h * 0.45, 'k', 1);
}

function crew(g, xs, deckY, n) {
    for (let i = 0; i < Math.min(n, xs.length); i++) {
        const x = xs[i];
        g.rect(x - 1, deckY - 4, 3, 4, 'shirt');
        g.ellipse(x + 0.5, deckY - 6, 1.6, 1.6, 'skin');
        g.dot(x - 1, deckY - 7, 'hair', 1); g.dot(x, deckY - 8, 'hair', 1); g.dot(x + 1, deckY - 8, 'hair', 1);
    }
}

/** Square sail on a mast at x, from yTop to yBot, half-width w, billow (0/1 frame). */
function squareSail(g, x, yTop, yBot, w, billow, mat = 'sail') {
    const b = billow ? 1.2 : 0;
    g.poly([[x - w, yTop], [x + w, yTop], [x + w + b, (yTop + yBot) / 2], [x + w, yBot], [x - w, yBot], [x - w + b, (yTop + yBot) / 2]], mat);
    g.line(x - w - 1, yTop, x + w + 1, yTop, 'mast', 2);
}

function figurehead(g, race, x, y) {
    if (race === 'elf') { g.capsule(x, y + 1, x + 2, y - 4, 1, 0.8, 'white'); g.ellipse(x + 3, y - 5, 1.6, 1.3, 'white'); g.dot(x + 5, y - 5, 'gold', 1); }
    else if (race === 'orc') { g.ellipse(x + 1, y - 1, 2, 2, 'white'); g.dot(x + 1, y - 1, 'port', 1); g.capsule(x, y - 3, x - 1, y - 6, 0.8, 0.3, 'white'); }
    else if (race === 'dwarf') g.poly([[x - 1, y - 1], [x + 4, y + 1], [x - 1, y + 3]], 'iron');
    else g.capsule(x, y, x + 3, y - 2, 1, 0.6, 'gold');
}

/**
 * Vessel sprite definition (pure). cls from VESSEL_CLASSES, race for hull colours, kingdom = v.color
 * (sail emblem / flag / warship stripe), crewN = people on deck, frame = sail billow / flag wave,
 * withCatch = fish gleam on returning fishing boats.
 */
export function vesselDef(cls, race = 'human', kingdom = null, crewN = 0, frame = 0, withCatch = false) {
    const g = vesselGrid(race, kingdom);
    const f = frame % 2;
    const wave = f ? 1 : 0;
    if (cls === 'fishing') {
        const L = 15, h = 5;
        g.line(1, -h, 1, -h - 17, 'mast', 1);
        g.poly([[2, -h - 17], [2, -h - 2], [11 + wave, -h - 3]], 'sail');
        g.line(1, -h - 2, 12, -h - 2, 'mast', 2);
        crew(g, [-6], -h + 1, Math.max(1, crewN));
        hull(g, L, h, 3, 1);
        // net & rod at the stern
        g.line(-9, -h - 1, -15, -h - 9, 'mast', 0);
        g.line(-15, -h - 9, -16, -h + 1, 'rope', 1);
        if (withCatch) { g.ellipse(-3, -h - 1, 2.5, 1.2, 'fish'); g.ellipse(-1, -h - 2, 2, 1, 'fish'); }
    } else if (cls === 'transport') {
        const L = 31, h = 6;
        g.line(-2, -h, -2, -h - 22, 'mast', 1);
        squareSail(g, -2, -h - 21, -h - 6, 8, wave);
        g.rect(-5, -h - 17, 6, 5, 'k');
        crew(g, [-18, -11, 6, 13, 20], -h + 1, crewN);
        hull(g, L, h, 4, 3, { stripe: 'trim' });
        // oars
        for (const x of [-20, -10, 10, 20]) g.line(x, -h + 2, x - 3 + wave * 2, 3, 'mast', 1);
        figurehead(g, race, L - 1, -h - 3);
    } else {
        const war = cls === 'warship';
        const L = war ? 55 : 47, h = war ? 11 : 9;
        const masts = cls === 'explorer' ? [-20, 2, 22] : war ? [-24, 0, 23] : [-14, 14];
        // masts & sails (behind the crew)
        masts.forEach((x, i) => {
            const tall = (i === 1 || masts.length === 2) ? 40 : 32;
            g.line(x, -h, x, -h - tall, 'mast', 1);
            g.line(x + 1, -h, x + 1, -h - tall, 'mast', 2);
            const w = tall > 35 ? 10 : 8;
            const sailMat = war ? 'sail' : 'sail';
            squareSail(g, x, -h - tall + 3, -h - tall * 0.58, w - 1, wave, sailMat);
            squareSail(g, x, -h - tall * 0.52, -h - 5, w, wave, sailMat);
            if (cls === 'merchant' || war) g.ellipse(x, -h - tall * 0.3, 3, 3, 'k');
            if (cls === 'explorer') g.line(x - w, -h - tall * 0.52 + 2, x + w, -h - tall * 0.52 + 2, 'gold', 1);
            // rigging
            g.line(x, -h - tall, x + (i === masts.length - 1 ? L * 0.35 : 14), -h - 1, 'rope', 1);
        });
        const top = masts[Math.floor(masts.length / 2)];
        const tallest = 40;
        if (war) {
            // kingdom flag streaming from the main masthead
            g.poly([[top + 1, -h - tallest - 7], [top + 12, -h - tallest - 5 + wave], [top + 1, -h - tallest - 1]], 'k');
            g.line(top, -h - tallest, top, -h - tallest - 8, 'mast', 1);
        } else if (cls === 'explorer') {
            g.rect(top - 3, -h - tallest - 1, 7, 3, 'mast'); // crow's nest
            g.poly([[top + 1, -h - tallest - 9], [top + 16, -h - tallest - 7 + wave], [top + 1, -h - tallest - 5]], 'k');
            g.line(top, -h - tallest, top, -h - tallest - 9, 'mast', 1);
        } else {
            g.poly([[top + 1, -h - tallest - 6], [top + 8, -h - tallest - 4 + wave], [top + 1, -h - tallest - 2]], 'k');
            g.line(top, -h - tallest, top, -h - tallest - 6, 'mast', 1);
        }
        // stern castle with lit windows
        g.rect(-L, -h - 9, 13, 9, 'hullD');
        g.rect(-L + 1, -h - 8, 11, 7, 'hull');
        g.line(-L, -h - 9, -L + 12, -h - 9, 'trim', 1);
        g.rect(-L + 3, -h - 6, 2, 2, 'win');
        g.rect(-L + 7, -h - 6, 2, 2, 'win');
        // deck crew (in front of the masts, behind the rail)
        const slots = war ? [-34, -24, -12, 6, 16, 30, 38] : cls === 'explorer' ? [-30, -10, 8, 18, 30] : [-28, -6, 6, 26];
        crew(g, slots, -h + 1, crewN);
        // cargo crates on the merchant
        if (cls === 'merchant') { g.rect(-4, -h - 4, 5, 4, 'mast'); g.rect(1, -h - 3, 4, 3, 'deck'); }
        hull(g, L, h, 6, 4, { stripe: 'trim', kStripe: war });
        if (war) {
            // gun deck: ports with brass frames and protruding cannon muzzles
            for (let x = -L * 0.62; x <= L * 0.6; x += 9) {
                g.rect(x - 1, -h * 0.45 + 1, 5, 5, 'gold');
                g.rect(x, -h * 0.45 + 2, 3, 3, 'port');
                g.rect(x + 1, -h * 0.45 + 3, 3, 1, 'iron');
            }
        } else {
            for (let x = -L * 0.6; x <= L * 0.6; x += 12) g.rect(x, -h * 0.5, 2, 2, 'port');
        }
        // bowsprit + figurehead
        g.line(L, -h - 4, L + 12, -h - 10, 'mast', 1);
        g.line(L + 12, -h - 10, masts[masts.length - 1], -h - 30, 'rope', 1);
        figurehead(g, race, L + 1, -h - 3);
    }
    g.outline();
    return g.toDef(0.5);
}

export function compileVessel(cls, race, kingdom, crewN, frame, facing = 1, withCatch = false) {
    return compileSprite(vesselDef(cls, race, kingdom, crewN, frame, withCatch), { flip: facing < 0 });
}
