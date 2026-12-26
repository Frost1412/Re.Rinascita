/**
 * Era beast pressure: after dusk, wolf packs come to prowl around primitive villages and hunt the
 * citizens they find outside, one pack after another until the night is over; the day is safe. The pressure belongs to the early eras: T1 villages get a pack every
 * night, T2 villages some nights, and from T3 on (walls, weapons, lit streets) the wild keeps away.
 *
 * A prowling wolf (entity.prowlVillageId) is hostile to that village's citizens whatever their
 * race, and they to it (AISystem._isHostilePair), and it counts as a monster threat for the
 * village's defence (AISystem._monstersThreatening). At dawn the pack leaves: it heads back into the
 * wild and is removed once far enough from the village (or after PROWL_LEAVE_TICKS).
 */
import { RaceId } from './race.js';
import { DAY_CYCLE_TICKS } from './dayClock.js';
import { TileType } from './config.js';
import { dist, isTileWalkable } from './pathfinding.js';
import { buildingAtTile } from './building.js';
import { simRandom } from './simContext.js';

/**
 * The day (dayClock.js) and the tick in it when the first pack arrives: just after dusk, while the
 * last workers are still out in the fields; citizens turn in once night deepens. Further packs
 * follow every PROWL_WAVE_TICKS, PROWL_WAVES in all, so the last one leaves with the morning light.
 */
export const DAY_TICKS = DAY_CYCLE_TICKS;
export const DUSK_TICK = Math.round(DAY_CYCLE_TICKS * 0.51);
export const PROWL_WAVE_TICKS = DAY_CYCLE_TICKS / 6;
export const PROWL_WAVES = 3;
/** A pack prowls this long, then has PROWL_LEAVE_TICKS to leave before it is removed. */
export const PROWL_TICKS = 216;
export const PROWL_LEAVE_TICKS = 240;
/** Leaving wolves are removed once this far from the village they prowled. */
export const PROWL_GONE_DIST = 22;
/** Villages smaller than this are left alone (a fresh settlement is not wiped out by one night). */
export const PROWL_MIN_POP = 4;
/** Distance band (tiles from the village centre) where a pack appears. */
export const PROWL_SPAWN_MIN = 11;
export const PROWL_SPAWN_SPAN = 4;
/** A prowling pack circles this far from the village centre (its home range anchor). */
export const PROWL_HOME_DIST = 7;
/** Hunger makes a prowling wolf bolder (courage x) and it chases further (+ tiles). */
export const PROWL_COURAGE_MULT = 3;
export const PROWL_CHASE_BONUS = 5;
/**
 * A primitive village has no watch: it only notices a prowling wolf inside its core (tiles from the
 * centre), so the pack can stalk workers on the outskirts before the garrison turns out.
 */
export const PROWL_ALARM_DIST = 8;
/** A prowling wolf goes for unarmed citizens; it fights an armed one only this close (cornered). */
export const PROWL_ARMED_CONTACT = 1.6;

/** True for citizens a prowling wolf avoids picking as prey (soldiers, leaders, militia). */
export function isArmedCitizen(o) {
    return o.role === 'soldier' || o.role === 'leader' || Boolean(o.isMilitia);
}

/**
 * Per era: chance that a pack comes on a given night, and pack size = base + pop / perPop, capped.
 * Eras missing from the table get no packs.
 */
export const BEAST_PRESSURE_BY_ERA = Object.freeze({
    // T1 still faces a meaningful nightly threat, but a fresh settlement should be
    // able to recover from a bad night instead of losing most of its civilians.
    // The lower floor and gentler population scaling keep the pressure close to the
    // intended 1.5–2.5× T1 mortality band over a long multi-seed soak.
    // (Packs used to come round the clock, twice as often; the nights got one more wolf each instead.)
    1: Object.freeze({ race: RaceId.DIREWOLF, chance: 1, base: 3, perPop: 18, max: 5 }),
    2: Object.freeze({ race: RaceId.DIREWOLF, chance: 0.35, base: 2, perPop: 20, max: 3 }),
});

/** Pack size a village of `pop` citizens draws at `era` (0: no pack). */
export function prowlPackSize(era, pop) {
    const cfg = BEAST_PRESSURE_BY_ERA[era];
    if (!cfg || pop < PROWL_MIN_POP) return 0;
    return Math.min(cfg.max, cfg.base + Math.floor(pop / cfg.perPop));
}

/** A land tile in the prowl band around the village, free of buildings; null after 8 tries. */
function prowlSpawnSpot(ai, v) {
    const cx = v.centerX + 0.5;
    const cy = v.centerY + 0.5;
    for (let k = 0; k < 8; k++) {
        const ang = simRandom() * Math.PI * 2;
        const r = PROWL_SPAWN_MIN + simRandom() * PROWL_SPAWN_SPAN;
        const tx = Math.floor(cx + Math.cos(ang) * r);
        const ty = Math.floor(cy + Math.sin(ang) * r);
        const t = ai.world.getTile(tx, ty);
        if (!t || !t.isLand() || t.type === TileType.LAVA || t.buildingId != null || buildingAtTile(ai.world, tx, ty)) continue;
        if (!isTileWalkable(ai.world, tx, ty, false, false)) continue;
        return { x: tx + 0.5, y: ty + 0.5, ang };
    }
    return null;
}

/** Sends a pack to prowl around `v` tonight; returns the wolves spawned. */
export function sendProwlPack(ai, v, size, tick, race = RaceId.WOLF) {
    const spot = prowlSpawnSpot(ai, v);
    if (!spot) return [];
    const pack = [];
    for (let i = 0; i < size; i++) {
        const w = ai.spawnEntity(race, spot.x + (simRandom() - 0.5) * 1.6, spot.y + (simRandom() - 0.5) * 1.6);
        if (!w) break;
        w.prowlVillageId = v.id;
        w.prowlUntil = tick + PROWL_TICKS;
        w.prowlLeaving = false;
        w.breedCooldown = 1e6; // a raiding pack does not settle and breed
        // Home range on the village outskirts: the pack circles the settlement instead of its den.
        w.homeX = v.centerX + 0.5 + Math.cos(spot.ang) * PROWL_HOME_DIST;
        w.homeY = v.centerY + 0.5 + Math.sin(spot.ang) * PROWL_HOME_DIST;
        pack.push(w);
    }
    return pack;
}

/**
 * Called every tick by AISystem.step: packs after dusk, retreat and removal every 20 ticks.
 * Cheap when nothing happens (two modulo checks).
 */
export function updateBeastPressure(ai) {
    const tick = ai.world.tickCount;
    const sinceDusk = (tick % DAY_TICKS) - DUSK_TICK;
    if (sinceDusk >= 0 && sinceDusk % PROWL_WAVE_TICKS === 0 && sinceDusk < PROWL_WAVES * PROWL_WAVE_TICKS) {
        for (const v of ai.villages) {
            const size = prowlPackSize(v.techLevel, v.population);
            if (size <= 0) continue;
            const cfg = BEAST_PRESSURE_BY_ERA[v.techLevel];
            if (simRandom() >= cfg.chance) continue;
            sendProwlPack(ai, v, size, tick, cfg.race);
        }
    }
    if (tick % 20 !== 0) return;
    for (let i = ai.entities.length - 1; i >= 0; i--) {
        const e = ai.entities[i];
        if (e.prowlVillageId == null && !e.prowlLeaving) continue;
        const v = ai.getVillage(e.prowlVillageId ?? e.prowlFromVillageId);
        if (!e.prowlLeaving && (tick >= e.prowlUntil || !v)) {
            // Dawn (or the village is gone): back to the wild, away from the settlement.
            e.prowlFromVillageId = e.prowlVillageId;
            e.prowlVillageId = null;
            e.prowlLeaving = true;
            if (v) {
                const ang = Math.atan2(e.y - (v.centerY + 0.5), e.x - (v.centerX + 0.5));
                e.homeX = Math.max(0.5, Math.min(ai.world.width - 0.5, v.centerX + 0.5 + Math.cos(ang) * (PROWL_GONE_DIST + 4)));
                e.homeY = Math.max(0.5, Math.min(ai.world.height - 0.5, v.centerY + 0.5 + Math.sin(ang) * (PROWL_GONE_DIST + 4)));
            }
            continue;
        }
        if (e.prowlLeaving) {
            const far = !v || dist(e.x, e.y, v.centerX + 0.5, v.centerY + 0.5) > PROWL_GONE_DIST;
            if (far || tick >= e.prowlUntil + PROWL_LEAVE_TICKS || !e.isAlive()) {
                if (e.isAlive()) ai._removeEntity(e, i);
            }
        }
    }
}
