/**
 * Creature sprites (21 creatures incl. mythic bosses) — layout placeholder.
 *
 * Still legacy in Phase 2: drawn by Renderer._drawSingleEntitySprite.
 *
 * Planned format: CREATURE_SPRITES[raceId] = { scale, dirs: { s, n, e }, frames: { idle, walk } },
 * anchor = feet, atlas key spriteKey('creature', raceId, '', '', frame, dir). Bosses may be
 * larger than a tile; the world pass sorts them by their feet like every other entity.
 */

export const CREATURE_SPRITES = {};
