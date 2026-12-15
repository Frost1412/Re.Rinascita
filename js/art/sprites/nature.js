/**
 * Nature props (trees, bushes, reeds, palms, cacti, rocks, lily pads...).
 *
 * Pixel-exact 16px ports (scale 1) of the pre-Phase-2 fillRect recipes of Renderer._drawPropsAndFoliage,
 * generated once from those recipes. Anchor = the legacy (cx, cy) point of the tile
 * (cx = tile centre + hash jitter, cy = tile top + 10).
 *
 * Swap slots (upper-case sprite-local chars) come from palettes.js: SEASON_FOLIAGE (log G,
 * bush D/M/L), CHERRY_BLOSSOM (P), MAPLE_LEAVES (M/m). Layers named 'sway' are shifted by the wind
 * (-1/0/+1 px) as separate cached frames; 'when' layers are optional details (berries, flowers, lotus).
 */

import { SEASON_FOLIAGE, CHERRY_BLOSSOM, MAPLE_LEAVES } from '../palettes.js';
import { compileSprite } from '../spriteCompiler.js';

export const NATURE_SPRITES = {
    log: {
        palette: { a: '#3b2416', b: '#6f4e37' },
        layers: [
            { ox: -6, oy: -1, rows: [
                'aaaGGGGaaaaa',
                'abbGGGGbbbba',
                'abbbbbbbbbba',
                'aaaaaaaaaaaa',
            ] },
        ],
    },
    bush: {
        palette: { a: '#e63946' },
        layers: [
            { ox: -5, oy: -4, rows: [
                'DDDDDDDDDD',
                'DMLLLLMMMD',
                'DMLLLLMMMD',
                'DMMMMMMMMD',
                'DMMMMMMMMD',
                'DMMMMMMMMD',
                'DDDDDDDDDD',
            ] },
            { when: 'berries', ox: -2, oy: -2, rows: [
                '....a',
                'a....',
            ] },
        ],
    },
    cherry: {
        palette: { a: 'rgba(0,0,0,0.2)', b: '#5c3d28', c: '#4a2030', d: '#fff0f5' },
        layers: [
            { ox: -6, oy: -2, rows: [
                '.....bb.....',
                '.....bb.....',
                '.....bb.....',
                '.....bb.....',
                'aaaaabbaaaaa',
                'aaaaaaaaaaaa',
                'aaaaaaaaaaaa',
            ] },
            { name: 'sway', ox: -7, oy: -14, rows: [
                '..cccccccccc..',
                '..cPPPPPPPPc..',
                '..cPPPPPPPPc..',
                'ccdddddPPPPccc',
                'cPdddddPPPPPPc',
                'cPdddddPPPPPPc',
                'cPdddddPPPPPPc',
                'cPPPPPPPPPPPPc',
                'cPPPPPPPPPPPPc',
                'cPPPPPPPPPPPPc',
                'cPPPPPPPPPPPPc',
                'cccccccccccccc',
            ] },
        ],
    },
    maple: {
        palette: { a: 'rgba(0,0,0,0.22)', b: '#4a2f1d', c: '#3b150c' },
        layers: [
            { ox: -7, oy: -2, rows: [
                '.....bbbb.....',
                '.....bbbb.....',
                '.....bbbb.....',
                '.....bbbb.....',
                'aaaaabbbbaaaaa',
                'aaaaaaaaaaaaaa',
                'aaaaaaaaaaaaaa',
            ] },
            { name: 'sway', ox: -7, oy: -14, rows: [
                '..cccccccccc..',
                '..cMMMMMMMMc..',
                '..cMMMMMMMMc..',
                'ccmmmmmMMMMccc',
                'cMmmmmmMMMMMMc',
                'cMmmmmmMMMMMMc',
                'cMmmmmmMMMMMMc',
                'cMMMMMMMMMMMMc',
                'cMMMMMMMMMMMMc',
                'cMMMMMMMMMMMMc',
                'cMMMMMMMMMMMMc',
                'cccccccccccccc',
            ] },
        ],
    },
    snowPine: {
        palette: { a: 'rgba(0,0,0,0.22)', b: '#4a3220', c: '#1c2f3b', d: '#3b5c6e', e: '#eef5fa' },
        layers: [
            { ox: -7, oy: -16, rows: [
                '....cccccc....',
                '....ceeeec....',
                '....ceeeec....',
                '....ceeeec....',
                '....cccccc....',
                '..ceeeeeeeec..',
                '..ceeeeeeeec..',
                '..cddddddddc..',
                '..cddddddddc..',
                '..cddddddddc..',
                'ceeeeeeeeeeeec',
                'ceeeeeeeeeeeec',
                'cddddddddddddc',
                'cddddddddddddc',
                'cddddddddddddc',
                'cccccccccccccc',
                '.....bbbb.....',
                '.....bbbb.....',
                'aaaaabbbbaaaaa',
                'aaaaabbbbaaaaa',
                'aaaaaaaaaaaaaa',
                'aaaaaaaaaaaaaa',
            ] },
        ],
    },
    cypress: {
        palette: { a: 'rgba(0,0,0,0.2)', b: '#4a3220', c: '#0f281c', d: '#1f593c', e: '#3f966a' },
        layers: [
            { ox: -4, oy: -18, rows: [
                '..cccc..',
                '..cddc..',
                '..cddc..',
                '..cddc..',
                '..cddc..',
                '..cddc..',
                'cceedccc',
                'cdeedddc',
                'cdeedddc',
                'cdeedddc',
                'cdeedddc',
                'cdeedddc',
                'cdeedddc',
                'cddddddc',
                'cddddddc',
                'cddddddc',
                'cddddddc',
                'cccccccc',
                '...bb...',
                '...bb...',
                '.aabbaaa',
                '.aabbaaa',
                '.aaaaaaa',
            ] },
        ],
    },
    pine: {
        palette: { a: 'rgba(0,0,0,0.25)', b: '#5c3d28', c: '#0e241a', d: '#1b5139', e: '#40996d', f: '#7de0a8' },
        layers: [
            { ox: -7, oy: -16, rows: [
                '....cccccc....',
                '....cddddc....',
                '....cdffdc....',
                '....cdffdc....',
                '....cddddc....',
                '..cccddddccc..',
                '..cdeeeedddc..',
                '..cdeeeedddc..',
                '..cdeeeedddc..',
                '..cddddddddc..',
                'cccddddddddccc',
                'cdeeeeeddddddc',
                'cdeeeeeddddddc',
                'cddddddddddddc',
                'cddddddddddddc',
                'cccccccccccccc',
                '.....bbbb.....',
                '.....bbbb.....',
                'aaaaabbbbaaaaa',
                'aaaaabbbbaaaaa',
                'aaaaaaaaaaaaaa',
                'aaaaaaaaaaaaaa',
            ] },
        ],
    },
    oak: {
        palette: { a: 'rgba(0,0,0,0.25)', b: '#5c3d28', c: '#0e241a', d: '#2d7352', e: '#58c283', f: '#92ebb5' },
        layers: [
            { ox: -8, oy: -15, rows: [
                '..cccccccccccc..',
                '..cddddddddddc..',
                '..cdfffddddddc..',
                '..eefffeeddddc..',
                'cceeeeeeeddddccc',
                'cdeeeeeeeddddddc',
                'cdeeeeeeeddddddc',
                'cdeeeeeeeddddddc',
                'cddddddddddddddc',
                'cddddddddddddddc',
                'cddddddddddddddc',
                'cddddddddddddddc',
                'cddddddddddddddc',
                'cccddddddddddccc',
                '..cccccccccccc..',
                '......bbbb......',
                '......bbbb......',
                'aaaaaabbbbaaaaaa',
                'aaaaaabbbbaaaaaa',
                'aaaaaaaaaaaaaaaa',
                'aaaaaaaaaaaaaaaa',
            ] },
        ],
    },
    reeds: {
        palette: { a: '#2d6a4f', b: '#6f4518' },
        layers: [
            { ox: -3, oy: -3, rows: [
                'a.......',
                'a......a',
                'a......a',
                'a......a',
                'a......a',
                'a......a',
            ] },
            { name: 'sway', ox: 1, oy: -6, rows: [
                'bb',
                'bb',
                'bb',
                'a.',
                'a.',
                'a.',
                'a.',
                'a.',
                'a.',
            ] },
        ],
    },
    willow: {
        palette: { a: 'rgba(0,0,0,0.22)', b: '#5a3d28', c: '#1d4d32', d: '#52b788', e: '#74c69d' },
        layers: [
            { ox: -6, oy: -3, rows: [
                '.....bbb....',
                '.....bbb....',
                '.....bbb....',
                '.....bbb....',
                '.....bbb....',
                'aaaaabbbaaaa',
                'aaaaaaaaaaaa',
                'aaaaaaaaaaaa',
            ] },
            { name: 'sway', ox: -6, oy: -10, rows: [
                'cccccccccccc',
                'cddddddddddc',
                'cddddddddddc',
                'cddddddddddc',
                'cddddddddddc',
                'ceeddddddddc',
                'ceeddddddeec',
                'ceecccccceec',
                '.ee......ee.',
                '.ee......ee.',
            ] },
        ],
    },
    shrub: {
        palette: { a: 'rgba(0,0,0,0.2)', b: '#143322', c: '#38995d', d: '#74d680', e: '#ffd166' },
        layers: [
            { ox: -5, oy: -4, rows: [
                'bbbbbbbbbb',
                'bcddddcccb',
                'bcddddcccb',
                'bccccccccb',
                'bccccccccb',
                'bbbbbbbbbb',
                'aaaaaaaaaa',
                'aaaaaaaaaa',
            ] },
            { when: 'flowers', ox: -2, oy: -2, rows: [
                'e....',
                '....e',
            ] },
        ],
    },
    ruinPillar: {
        palette: { a: 'rgba(0,0,0,0.24)', b: '#495057', c: '#adb5bd', d: '#dee2e6', e: '#52b788' },
        layers: [
            { ox: -4, oy: -9, rows: [
                'dddddddd.',
                'dddddddd.',
                '.bccccb..',
                '.bccccb..',
                '.bccccb..',
                '.bccccb..',
                '.beeccb..',
                '.beeccb..',
                '.beeccb..',
                '.bccccb..',
                '.bccccb..',
                'abbbbbbaa',
                'aaaaaaaaa',
                'aaaaaaaaa',
            ] },
        ],
    },
    lily: {
        palette: { a: '#1f5e3b', b: '#40916c', c: '#ff99ac', d: '#fff3b0' },
        layers: [
            { ox: -3, oy: -1, rows: [
                'abbbba',
                'abbbba',
                'aaaaaa',
            ] },
            { when: 'lotus', ox: -1, oy: -2, rows: [
                'cd',
                'cc',
            ] },
        ],
    },
    palm: {
        palette: { a: 'rgba(0,0,0,0.18)', b: '#8a5a32', c: '#1e5c35', d: '#409e58' },
        layers: [
            { ox: -5, oy: -11, rows: [
                '.....bb....',
                '.....bb....',
                '.....bb....',
                '....bbb....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                '....bb.....',
                'aaaaaaaaaaa',
                'aaaaaaaaaaa',
                'aaaaaaaaaaa',
            ] },
            { name: 'sway', ox: -7, oy: -14, rows: [
                '..dddddddddddd..',
                '.cddddddddddddc.',
                '.cccccccccccccc.',
                'dddccccccccccddd',
                'ddd..........ddd',
            ] },
        ],
    },
    cactus: {
        palette: { a: 'rgba(0,0,0,0.16)', b: '#1e5631', c: '#52b788' },
        layers: [
            { ox: -4, oy: -9, rows: [
                '...bbb.bb',
                'bb.bcb.bb',
                'bb.bcb.bb',
                'bb.bcbbbb',
                'bbbbcbbbb',
                'bbbbcb...',
                '...bcb...',
                '...bcb...',
                '...bcb...',
                '...bcb...',
                '...bbb...',
                '.aabbbaa.',
                '.aaaaaaa.',
            ] },
        ],
    },
    iceSpire: {
        palette: { a: 'rgba(50,95,130,0.25)', b: '#4895ef', c: '#90e0ef', d: '#ffffff' },
        layers: [
            { ox: -4, oy: -10, rows: [
                '...cc....',
                '...dc....',
                '..bdcb...',
                '..bdcb...',
                '..bdcb...',
                '..bccb...',
                '..bccb...',
                '..bccb...',
                '..bccb...',
                '..bccb...',
                '..bccb...',
                'aabbbbaaa',
                'aaaaaaaaa',
                'aaaaaaaaa',
            ] },
        ],
    },
    peak: {
        palette: { a: '#2d3338', b: '#a0a9b2', c: '#535b64', d: '#f0f5fa' },
        layers: [
            { ox: -7, oy: -13, rows: [
                '....aaaaaa....',
                '....adddda....',
                '....adddda....',
                '....adddda....',
                '..abbbbcccca..',
                '..abbbbcccca..',
                '..abbbbcccca..',
                '..abbbbcccca..',
                '..abbbbcccca..',
                'abbbbbbcccccca',
                'abbbbbbcccccca',
                'abbbbbbcccccca',
                'abbbbbbcccccca',
                'abbbbbbcccccca',
                'abbbbbbcccccca',
                'abbbbbbcccccca',
                'aaaaaaaaaaaaaa',
            ] },
        ],
    },
    ashStump: {
        palette: { a: '#1a1617', b: '#332c2d' },
        layers: [
            { ox: -2, oy: -4, rows: [
                'aaaa',
                'abba',
                'abba',
                'abba',
                'abba',
                'aaaa',
            ] },
        ],
    },
};

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

/** Variant tables: index -> compile options. Index 0 is the default. */
export const NATURE_VARIANTS = {
    log: SEASONS.map((s) => ({ palette: SEASON_FOLIAGE.log[s] })),
    bush: SEASONS.map((s) => ({ palette: SEASON_FOLIAGE.bush[s], flags: { berries: s !== 'winter' } })),
    cherry: CHERRY_BLOSSOM.map((p) => ({ palette: p })),
    maple: MAPLE_LEAVES.map((p) => ({ palette: p })),
    shrub: [{}, { flags: { flowers: true } }],
    lily: [{}, { flags: { lotus: true } }],
};

/** Season name -> variant index for the seasonal sprites. */
export function seasonIndex(season) {
    const i = SEASONS.indexOf(season);
    return i < 0 ? 1 : i;
}

export const NATURE_NAMES = Object.freeze(Object.keys(NATURE_SPRITES));
export const NATURE_ID = Object.freeze(Object.fromEntries(NATURE_NAMES.map((n, i) => [n, i])));

/** Compiles one nature sprite variant (pure; used by the atlas build callbacks and tests). */
export function compileNature(name, variant = 0, sway = 0) {
    const def = NATURE_SPRITES[name];
    if (!def) return null;
    const v = NATURE_VARIANTS[name]?.[variant] || {};
    return compileSprite(def, { palette: v.palette, flags: v.flags, offsets: sway ? { sway: [sway, 0] } : null });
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
