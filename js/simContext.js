/**
 * Simulation context: the seeded RNG stream and id counters used by simulation logic.
 *
 * Each World owns `world.rng` (a SeededRandom seeded from the world seed) and each AISystem owns
 * `ai.ids` (an IdCounters). Simulation code calls `simRandom()` / `nextSimId(kind)`, which read from
 * the currently *active* context. World.step / AISystem entry points re-activate their own context,
 * so in the browser (one world) and in tests (several worlds run one after another) each world
 * consumes only its own stream.
 *
 * Rendering, VFX, particles, audio, UI and the title backdrop keep using Math.random on purpose:
 * they must never consume the simulation stream, or headless and rendered runs would diverge.
 */

import { SeededRandom } from './noise.js';

/** Mixes a world seed into a well-spread 32-bit RNG seed (avoids sharing a stream with terrain noise). */
export function rngSeedFor(seed) {
    let h = (Number(seed) >>> 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
}

/** Deterministic initial wind direction (radians) for a world seed. */
export function windAngleForSeed(seed) {
    return SeededRandom.hash2D(Number(seed) >>> 0, 7919, 104729) * Math.PI * 2;
}

export function createSimRng(seed) {
    return new SeededRandom(rngSeedFor(seed));
}

export const ID_KINDS = ['entity', 'building', 'village', 'vessel', 'campaign'];

/** Per-world id counters (reset on a new world, advanced past loaded ids on load). */
export class IdCounters {
    constructor() {
        this.reset();
    }

    reset() {
        for (const k of ID_KINDS) this[k] = 1;
    }

    next(kind) {
        return this[kind]++;
    }

    /** Makes sure the next id of `kind` is greater than `id`. */
    ensureAbove(kind, id) {
        if (Number.isInteger(id) && id >= this[kind]) this[kind] = id + 1;
    }

    copyFrom(other) {
        for (const k of ID_KINDS) this[k] = other[k];
    }
}

let activeRng = null;
let randomOverride = null;
const fallbackIds = new IdCounters();
let activeIds = fallbackIds;

/** Makes `rng` the stream used by simRandom(). */
export function activateSimRng(rng) {
    if (rng) activeRng = rng;
}

/** Makes `ids` the counters used by nextSimId(). */
export function activateSimIds(ids) {
    if (ids) activeIds = ids;
}

/**
 * Test hook: while set, simRandom() returns `fn()` instead of reading the active stream.
 * Pass null to clear. Returns the previous override.
 */
export function setSimRandomOverride(fn) {
    const prev = randomOverride;
    randomOverride = typeof fn === 'function' ? fn : null;
    return prev;
}

/** Simulation random number in [0, 1). */
export function simRandom() {
    if (randomOverride) return randomOverride();
    return activeRng ? activeRng.next() : Math.random();
}

/** Allocates the next id of `kind` from the active world's counters. */
export function nextSimId(kind) {
    return activeIds.next(kind);
}

/** Runs fn with `rng` as the active stream, restoring the previous one afterwards. */
export function withSimRng(rng, fn) {
    const prev = activeRng;
    activeRng = rng;
    try {
        return fn();
    } finally {
        activeRng = prev;
    }
}

/**
 * Runs fn with `ids` as the active counters, restoring the previous ones afterwards
 * (used to build objects for a save being loaded without touching the live counters).
 */
export function withSimIds(ids, fn) {
    const prev = activeIds;
    activeIds = ids;
    try {
        return fn();
    } finally {
        activeIds = prev;
    }
}
