/**
 * Building sprites.
 *
 * Phase 2 ports only the war/disaster ruin (pixel-exact 16px, anchor = tile top-left). Every
 * other building is still drawn by Renderer._drawRaceBuilding (legacy fillRect) as a world-pass
 * callback.
 *
 * Later phases (multi-tile footprints, 90 types x 4 races, 32px art):
 *   BUILDING_SPRITES[type] = {
 *       footprint: { w, h },            // tiles; must match BUILDING_DEFS[type].footprint
 *       scale: 0.5,                     // 32px-per-tile art
 *       races: { human: def, elf: def, dwarf: def, orc: def },   // or a single `def`
 *       eras?: { tribal: def, classical: def, modern: def },     // optional per-era overrides
 *       night?: def,                    // optional glow layer (windows 'N' -> NIGHT_WINDOW)
 *   }
 * Anchor = top-left of the footprint origin tile; the world pass sorts by the footprint's bottom
 * edge (see footprintSortY in js/render/worldPass.js). Shared chars come from
 * resolvePalette(race, eraBand(techLevel), v.color): materials, kingdom 'K/k/Q', era 'G/g'.
 */

import { compileSprite } from '../spriteCompiler.js';

export const BUILDING_SPRITES = {
    ruin: {
        palette: { a: 'rgba(15,12,10,0.34)', b: '#2b2626', c: '#4a4341', d: '#1a1616', e: '#6c584c' },
        layers: [
            { ox: 2, oy: 5, rows: [
                '.cccc........',
                'bccccbbbbbbb.',
                'bccccbbbcccb.',
                'eeeeeeeeeccb.',
                'bcccddddcccb.',
                'bcccddddcccb.',
                'bcccddddcccb.',
                'bcccddddcccba',
                'bbbbddddbbbba',
                'aaaaaaaaaaaaa',
                'aaaaaaaaaaaaa',
            ] },
        ],
    },
};

/** Compiles a building sprite (pure). */
export function compileBuilding(name, opts = {}) {
    const def = BUILDING_SPRITES[name];
    return def ? compileSprite(def, opts) : null;
}
