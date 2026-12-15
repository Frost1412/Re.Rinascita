/**
 * Palettes for the sprite pipeline (see spriteCompiler.js).
 *
 * Sprites are strings of palette characters. A character is resolved, in order, through:
 *   1. the per-call overrides passed to compileSprite (variant / season / kingdom swaps),
 *   2. the sprite's own `palette` (local colours of a ported or one-off sprite),
 *   3. the shared palette built by resolvePalette(race, era, kingdomColor) below.
 *
 * Shared character conventions (later phases: people, creatures, buildings, vessels):
 *   '.'            transparent
 *   'o' / 'i'      ink outline (warm brown, never pure black) / inner light outline
 *   ramps          each material has 3 steps: [light, mid, dark] -> e.g. wall 'W','w','x'
 *   'K','k','Q'    kingdom colour (mid, dark, light) — swapped per village from v.color
 *   'G','g'        era accent (gilding / tech glow) — from eraBand(techLevel)
 *   'N'            window: dark by day, swapped to NIGHT_WINDOW by the night layer
 */

export const TRANSPARENT_CHAR = '.';

/** Characters that are replaced by the kingdom colour ramp (v.color). */
export const KINGDOM_CHARS = Object.freeze({ mid: 'K', dark: 'k', light: 'Q' });

/** Characters for the era accent ramp. */
export const ERA_CHARS = Object.freeze({ mid: 'G', dark: 'g' });

/** Material ramp characters: [light, mid, dark]. */
export const MATERIAL_CHARS = Object.freeze({
    wall: ['W', 'w', 'x'],
    roof: ['R', 'r', 'q'],
    wood: ['T', 't', 'u'],
    stone: ['S', 's', 'z'],
    metal: ['M', 'm', 'n'],
    foliage: ['F', 'f', 'v'],
    skin: ['E', 'e', 'y'],
    hair: ['H', 'h', 'j'],
    cloth: ['C', 'c', 'd'],
});

/** Shared ink / light colours (title-screen language: ink, parchment, gilt, vermilion). */
export const INK = Object.freeze({
    outline: '#2b1d14',
    innerLight: '#f3e3c3',
    parchment: '#e9d8b4',
    gilt: '#d4a62a',
    vermilion: '#b8332a',
});

export const NIGHT_WINDOW = '#ffe066';
export const DAY_WINDOW = '#3a2a1e';

/**
 * Per-race palettes: material ramps [light, mid, dark]. Base hues follow RACES[race].archStyle
 * (wall / roof / trim) so ported buildings keep their identity.
 */
export const RACE_PALETTES = Object.freeze({
    human: {
        wall: ['#f1dcc4', '#e6ccb2', '#b89a7e'],
        roof: ['#d9853b', '#bc6c25', '#7f4512'],
        wood: ['#a47148', '#7f5539', '#4a2f1d'],
        stone: ['#d4c8b4', '#a89c88', '#6f6556'],
        metal: ['#dee2e6', '#adb5bd', '#6c757d'],
        foliage: ['#74c69d', '#40916c', '#1b4332'],
        skin: ['#f7d9b6', '#e8b98f', '#b5835a'],
        hair: ['#8d5524', '#5c3a21', '#2b1d12'],
        cloth: ['#5c8fd6', '#3a86ff', '#22508f'],
    },
    elf: {
        wall: ['#fbf9f0', '#f4f1de', '#c9c3a8'],
        roof: ['#52c49a', '#2d9b72', '#17583f'],
        wood: ['#b08d57', '#8a6a3e', '#5a4426'],
        stone: ['#f8f9fa', '#dee2e6', '#adb5bd'],
        metal: ['#fff3b0', '#ffd166', '#c9a227'],
        foliage: ['#95d5b2', '#52b788', '#2d6a4f'],
        skin: ['#fbeedd', '#f7e1c4', '#d1b08a'],
        hair: ['#fff3b0', '#f4d35e', '#b08d22'],
        cloth: ['#b7e4c7', '#52b788', '#2d6a4f'],
    },
    dwarf: {
        wall: ['#b5bfcd', '#8d99ae', '#5c6679'],
        roof: ['#6b6f8e', '#4a4e69', '#2b2d42'],
        wood: ['#8d6a4a', '#6f4e37', '#3b2416'],
        stone: ['#adb5bd', '#6c757d', '#343a40'],
        metal: ['#f4c28d', '#f4a261', '#b56a2c'],
        foliage: ['#74c69d', '#40916c', '#1b4332'],
        skin: ['#f2c6a4', '#e0a07a', '#a8694a'],
        hair: ['#e76f51', '#a8432a', '#5c2214'],
        cloth: ['#f08a6e', '#e07a5f', '#9c4a34'],
    },
    orc: {
        wall: ['#a47148', '#7f5539', '#4f3220'],
        roof: ['#c0353b', '#9b2226', '#5e1013'],
        wood: ['#7f5539', '#5c3a21', '#3b2416'],
        stone: ['#8a817c', '#5e5753', '#36302d'],
        metal: ['#adb5bd', '#6c757d', '#343a40'],
        foliage: ['#a7c957', '#6a994e', '#386641'],
        skin: ['#a3d14a', '#7cb518', '#4f7a0d'],
        hair: ['#3b2416', '#2b1d12', '#140c08'],
        cloth: ['#e9545d', '#e63946', '#8f1d26'],
    },
});

/** Technology era bands: tribal (1-2), classical (3-5), modern (6+). */
export function eraBand(techLevel = 1) {
    if (techLevel >= 6) return 'modern';
    if (techLevel >= 3) return 'classical';
    return 'tribal';
}

/**
 * Era accents. The modern era keeps the existing teal (#72efdd), but only as an accent ramp —
 * sprites decide which few pixels use 'G'/'g', the whole building is never tinted.
 */
export const ERA_ACCENTS = Object.freeze({
    tribal: { G: '#d4a373', g: '#8d5524' },
    classical: { G: '#ffd166', g: '#c9a227' },
    modern: { G: '#72efdd', g: '#2ec4b6' },
});

/** Seasonal foliage swaps used by the ported nature sprites (slot chars are sprite-local). */
export const SEASON_FOLIAGE = Object.freeze({
    // Fallen log moss (G)
    log: { spring: { G: '#52b788' }, summer: { G: '#52b788' }, autumn: { G: '#e9b44c' }, winter: { G: '#edf3f8' } },
    // Berry bush: dark / mid / light leaf ramp (D, M, L)
    bush: {
        spring: { D: '#11291e', M: '#2d6a4f', L: '#52b788' },
        summer: { D: '#11291e', M: '#2d6a4f', L: '#52b788' },
        autumn: { D: '#4f2818', M: '#c85a17', L: '#f4a261' },
        winter: { D: '#3b505c', M: '#9cb5c4', L: '#edf3f8' },
    },
});

/** Blossom (P) variants of the spring cherry, and leaf (M, m) variants of the autumn maple. */
export const CHERRY_BLOSSOM = Object.freeze([{ P: '#ffb3c6' }, { P: '#ff8fab' }]);
export const MAPLE_LEAVES = Object.freeze([
    { M: '#fcbf49', m: '#ffe082' },
    { M: '#f77f00', m: '#ffe082' },
    { M: '#d62828', m: '#ff758f' },
]);

// --- colour helpers -----------------------------------------------------------------------

function hexToRgb(hex) {
    let h = String(hex).trim().replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    if (!Number.isFinite(n)) return null;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${c(r)}${c(g)}${c(b)}`;
}

/** Mixes a hex colour toward another hex colour by t (0..1). */
export function mixHex(a, b, t) {
    const ca = hexToRgb(a);
    const cb = hexToRgb(b);
    if (!ca || !cb) return a;
    return rgbToHex([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t]);
}

/** Kingdom ramp from v.color: { K: mid, k: dark, Q: light }. Dark leans toward ink, not black. */
export function kingdomRamp(color) {
    const mid = hexToRgb(color) ? color : '#ffd166';
    return {
        [KINGDOM_CHARS.mid]: mid,
        [KINGDOM_CHARS.dark]: mixHex(mid, INK.outline, 0.4),
        [KINGDOM_CHARS.light]: mixHex(mid, '#ffffff', 0.35),
    };
}

const resolvedCache = new Map();

/**
 * Shared palette for (race, era, kingdomColor) as a flat { char: colour } map.
 * Cached; treat the result as read-only.
 */
export function resolvePalette(race = 'human', era = 'tribal', kingdomColor = null) {
    const key = `${race}|${era}|${kingdomColor ?? ''}`;
    let pal = resolvedCache.get(key);
    if (pal) return pal;
    pal = { o: INK.outline, i: INK.innerLight, N: DAY_WINDOW };
    const rp = RACE_PALETTES[race] || RACE_PALETTES.human;
    for (const [mat, chars] of Object.entries(MATERIAL_CHARS)) {
        const ramp = rp[mat];
        if (!ramp) continue;
        for (let k = 0; k < 3; k++) pal[chars[k]] = ramp[k];
    }
    Object.assign(pal, ERA_ACCENTS[era] || ERA_ACCENTS.tribal);
    Object.assign(pal, kingdomRamp(kingdomColor || INK.gilt));
    Object.freeze(pal);
    if (resolvedCache.size > 512) resolvedCache.clear();
    resolvedCache.set(key, pal);
    return pal;
}
