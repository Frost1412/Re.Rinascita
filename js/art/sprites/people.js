/**
 * People sprites (civilised races) — layout placeholder for the character phase.
 *
 * Still legacy in Phase 2: Renderer._drawSingleEntitySprite draws every person procedurally and
 * the world pass calls it per entity (y-sorted with trees and buildings).
 *
 * Planned format (32px art, scale 0.5, anchor = feet):
 *   PEOPLE_SPRITES[race] = {
 *       body:   { s: def, n: def, e: def },  // 'w' = flipped 'e' via pickDirection()
 *       outfit: { [role]: { s, n, e } },     // villager / soldier / leader / scout ... ('K' = kingdom colour)
 *       hair:   { [variant]: { s, n, e } },
 *       tool:   { [state]: { s, n, e } },    // axe / pickaxe / hammer / sickle
 *       frames: { idle: 2, walk: 4 },        // frame index -> layer offsets (e.g. { legs: [0, -1] })
 *   }
 * Compose with stackSprites(body, outfit, hair, tool), compile with
 * { base: resolvePalette(race, era, v.color), offsets: frameOffsets, flip } and cache in the atlas
 * under spriteKey('person', race, era, v.color, frame, `${role}:${dir}:${hair}`).
 */

export const PEOPLE_SPRITES = {};
