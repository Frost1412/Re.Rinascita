/**
 * The one day/night clock of the game. Everything that depends on the hour reads it: citizens going
 * to bed, undead waking up, the darkness the renderer paints, crickets, the dawn music. It runs on
 * simulation ticks, so it stops with the pause button and speeds up with the time controls.
 *
 * Tick 0 is mid-morning; noon is a quarter of a day later, dusk half a day, midnight three quarters.
 */

/** Ticks of one day (108 s at 1x). */
export const DAY_CYCLE_TICKS = 2160;
/** Tick of the first noon / midnight. */
export const NOON_TICK = DAY_CYCLE_TICKS / 4;
export const MIDNIGHT_TICK = (DAY_CYCLE_TICKS * 3) / 4;
/** Night factor from which the sky is visibly dark. */
export const DARK_FROM = 0.58;

const TAU = Math.PI * 2;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Phase of the day, 0..1 (0 = mid-morning, 0.25 = noon, 0.5 = dusk, 0.75 = midnight). */
export function dayPhase(tick) {
    const p = (tick / DAY_CYCLE_TICKS) % 1;
    return p < 0 ? p + 1 : p;
}

/** Night factor, 0 (noon) .. 1 (midnight). */
export function nightFactorAt(tick) {
    return 0.5 - 0.5 * Math.sin(dayPhase(tick) * TAU);
}

/** Darkness painted over the world, 0 (all day long) .. 1 (midnight). */
export function darknessAt(tick) {
    return clamp01((nightFactorAt(tick) - DARK_FROM) / (1 - DARK_FROM));
}

/** True in the second half of the night (the light is coming back). */
export function isMorningSide(tick) {
    const p = dayPhase(tick);
    return p >= 0.75 || p < 0.25;
}

/** Dawn, 0..1: the last of the night and the first light after it, with soft edges. */
export function dawnAt(tick) {
    // around p = 0 (night factor 0.5 and falling): from 0.92 of a day to 0.10 of the next
    const p = dayPhase(tick);
    const x = p > 0.5 ? p - 1 : p;
    return Math.min(clamp01((x + 0.082) / 0.048), clamp01((0.101 - x) / 0.056));
}
