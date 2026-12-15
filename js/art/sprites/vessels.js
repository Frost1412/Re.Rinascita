/**
 * Vessel sprites.
 *
 * Phase 2 ports the small fishing/scout skiff (16px, anchor = vessel position (sx, sy), facing
 * right; left-facing is the compiler's horizontal flip). Race colours are palette swaps from
 * VESSEL_SPECS: h = hullDark, H = hull, T = trim, S = sail. The 'catch' layer is the silver
 * gleam shown while returning. Wake foam stays procedural in the renderer.
 *
 * Large ships (galleon / swan ship / ironclad / longship) are still legacy (Renderer._drawVessel).
 * Later phases add 5 vessel kinds as direction sets { e, w?, n?, s? } (see pickDirection).
 */

import { VESSEL_SPECS } from '../../vessel.js';
import { compileSprite } from '../spriteCompiler.js';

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
