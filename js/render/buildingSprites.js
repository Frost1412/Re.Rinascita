/**
 * Building sprite selection for the renderer (Phase 6).
 *
 * Per building and frame: state (complete / build stage / ruin), era band, race, kingdom colour,
 * night windows, animation frame, auto-join mask (walls, bridges), legacy 1x1 and LOD -> an atlas
 * entry of the procedural sprite from js/art/sprites/buildings.js, compiled lazily and cached.
 * The fast path is a WeakMap lookup + an integer compare; the atlas key string is only built when
 * one of those inputs changes.
 *
 * Pure helpers (buildingState, joinMask) are unit-tested in Node.
 */

import { spriteKey } from '../art/spriteAtlas.js';
import { eraBand } from '../art/palettes.js';
import { compileBuildingSprite, constructionStage, isAnimatedBuilding, JOINING_TYPES, ART_RACES, ART_ERAS } from '../art/sprites/buildings.js';
import { buildingAtTile } from '../building.js';

const STATE_IDX = { complete: 0, build0: 1, build1: 2, build2: 3, ruin: 4 };

/** Visual state of a building. */
export function buildingState(b) {
    if (b.ruined) return 'ruin';
    if (!b.constructed) return `build${constructionStage(b.progress ?? 0, b.buildWork ?? 1)}`;
    return 'complete';
}

/**
 * Auto-join mask for walls / bridges: E=1, W=2, N=4, S=8 (+16 on every few segments: banner).
 * Neighbours come from the world's tile -> building index.
 */
export function joinMask(world, b) {
    const join = JOINING_TYPES[b.type];
    if (!join) return 0;
    const at = (dx, dy) => {
        const o = buildingAtTile(world, b.x + dx, b.y + dy);
        return !!o && o !== b && join.includes(o.type);
    };
    let m = 0;
    if (at(1, 0)) m |= 1;
    if (at(-1, 0)) m |= 2;
    if (at(0, -1)) m |= 4;
    if (at(0, 1)) m |= 8;
    if ((b.x * 7 + b.y * 13) % 5 === 0) m |= 16;
    return m;
}

export class BuildingSprites {
    constructor(atlas) {
        this.atlas = atlas;
        this.cache = new WeakMap(); // building -> { code, color, gen, e: [frame0, frame1] }
        this.t = 0;
        this.night = false;
        this.lod = false;
    }

    beginFrame(elapsedTime, night, lod) {
        this.t = elapsedTime;
        this.night = !!night;
        this.lod = !!lod;
    }

    /** Atlas entry for building b of village v (null when nothing to draw). */
    entry(b, v, world) {
        const state = buildingState(b);
        const era = eraBand(v.techLevel);
        const rawRace = b.styleRace || v.race;
        const race = ART_RACES.includes(rawRace) ? rawRace : 'human';
        const legacy = !!b.legacy1x1;
        const mask = JOINING_TYPES[b.type] ? joinMask(world, b) : 0;
        const night = this.night && state !== 'ruin';
        const anim = state === 'complete' && isAnimatedBuilding(b.type);
        const frame = anim ? Math.floor(this.t * 2.2 + b.x * 0.37 + b.y * 0.61) & 1 : 0;
        const code = ((((((STATE_IDX[state] * 3 + ART_ERAS.indexOf(era)) * 4 + ART_RACES.indexOf(race)) * 2 + (legacy ? 1 : 0)) * 32 + mask) * 2 + (night ? 1 : 0)) * 2) + (this.lod ? 1 : 0);
        const gen = this.atlas.generation;
        let c = this.cache.get(b);
        if (!c || c.code !== code || c.color !== v.color || c.gen !== gen || c.type !== b.type) {
            c = { code, color: v.color, gen, type: b.type, e: [undefined, undefined] };
            this.cache.set(b, c);
        }
        let e = c.e[frame];
        if (e === undefined) {
            const key = spriteKey('bld', race, era, v.color, frame, `${b.type}:${state}:${legacy ? 1 : 0}:${mask}:${night ? 1 : 0}`);
            const build = () => compileBuildingSprite(b.type, { race, era, color: v.color, night, state, frame, legacy, mask });
            e = this.lod ? this.atlas.getLod(key, build) : this.atlas.get(key, build);
            // The atlas may have been reset while building: re-stamp the generation
            c.gen = this.atlas.generation;
            c.e[frame] = e;
        }
        return e;
    }
}
