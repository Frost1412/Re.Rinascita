/**
 * Smooth visual positions. The simulation moves each entity once every ENTITY_UPDATE_TICKS ticks, so
 * drawing the raw position would show 4 jumps a second and easing toward it makes people lurch. This
 * replays each jump as an even walk: a move seen in the sim is spread over the time until the next
 * one is due, so a steady walker is drawn at a steady speed (a quarter of a second behind the sim).
 *
 * Time is the sim clock in ticks (fractional between ticks): motion stops with the pause button and
 * keeps pace at 2x / 5x. Only fields of the drawing layer are written (visualX/Y, _mv*).
 */

/** Ticks between two updates of the same entity (AISystem.step staggers them over 5 buckets). */
export const ENTITY_UPDATE_TICKS = 5;
/** A move longer than this (tiles) is a teleport, a landing or a throw: jump there at once. */
const SNAP_DIST = 2.6;
/** Slower than this (tiles per tick) is being nudged by the crowd, not walking. */
const WALK_MIN_SPEED = 0.012;
/** The clock jumped (load, new world, a long background tab): start over from the real position. */
const MAX_GAP_TICKS = 60;

function snap(e, now) {
    e.visualX = e._mvX = e._mvFx = e.x;
    e.visualY = e._mvY = e._mvFy = e.y;
    e._mvT = e._mvEnd = e._mvNow = now;
    e._mvSpeed = 0;
    e._mvDx = 0;
    e._mvDy = 0;
    if (e._mvDist === undefined) e._mvDist = 0;
}

/**
 * Advances the drawn position of `e` to sim time `now` (= aiTick + fraction of the next tick).
 * Also keeps e._mvDist (tiles walked so far, drives the leg cycle), e._mvSpeed (tiles per tick, 0
 * when standing) and e._mvDx/_mvDy (direction of the current move).
 */
export function updateVisual(e, now) {
    const last = e._mvNow;
    if (last === undefined || now < last - 2 || now - last > MAX_GAP_TICKS) {
        snap(e, now);
        return;
    }
    if (now < last) now = last; // the engine dropped a fraction of a tick (slow frame)
    if (e.x !== e._mvX || e.y !== e._mvY) {
        const dx = e.x - e.visualX;
        const dy = e.y - e.visualY;
        if (dx > SNAP_DIST || dx < -SNAP_DIST || dy > SNAP_DIST || dy < -SNAP_DIST) {
            snap(e, now);
            return;
        }
        e._mvX = e.x;
        e._mvY = e.y;
        e._mvFx = e.visualX;
        e._mvFy = e.visualY;
        e._mvT = last;
        // its bucket's latest tick; the next update is due one stride later
        const tick = Math.floor(now);
        const behind = (((tick - e.id) % ENTITY_UPDATE_TICKS) + ENTITY_UPDATE_TICKS) % ENTITY_UPDATE_TICKS;
        e._mvEnd = Math.max(now, tick - behind + ENTITY_UPDATE_TICKS);
        const span = Math.max(1, e._mvEnd - last);
        const speed = Math.hypot(dx, dy) / span;
        e._mvSpeed = speed >= WALK_MIN_SPEED ? speed : 0;
        e._mvDx = dx;
        e._mvDy = dy;
    }
    e._mvNow = now;
    const ox = e.visualX;
    const oy = e.visualY;
    if (now >= e._mvEnd) {
        e.visualX = e._mvX;
        e.visualY = e._mvY;
        // one tick of grace: the next step may be a frame late, the legs should not stop for it
        if (now > e._mvEnd + 1) e._mvSpeed = 0;
    } else {
        const k = (now - e._mvT) / (e._mvEnd - e._mvT);
        e.visualX = e._mvFx + (e._mvX - e._mvFx) * k;
        e.visualY = e._mvFy + (e._mvY - e._mvFy) * k;
    }
    if (e._mvSpeed > 0) e._mvDist += Math.hypot(e.visualX - ox, e.visualY - oy);
}

/** True while `e` is drawn walking. */
export const isWalking = (e) => (e._mvSpeed ?? 0) > 0;
