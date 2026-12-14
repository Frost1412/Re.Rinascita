/**
 * Deterministic seeded PRNG (Mulberry32) and 2D value-noise fBm generator.
 * Used for procedural island generation and deterministic per-tile micro-detail.
 */

export class SeededRandom {
    constructor(seed = 1337) {
        this.state = seed >>> 0;
    }

    /** Returns a pseudo-random float in [0, 1). */
    next() {
        // Keep state a uint32: an unbounded float would lose precision after ~5M draws.
        let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    /** Returns a deterministic hash float in [0, 1) for integer coordinates. */
    static hash2D(x, y, seed = 0) {
        let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
        h = (h ^ (h >>> 13)) >>> 0;
        h = Math.imul(h, 1274126177) >>> 0;
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
}

function fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

/**
 * 2D smooth value noise in [0, 1].
 */
export function valueNoise2D(x, y, seed = 0) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = fade(x - xi);
    const yf = fade(y - yi);

    const n00 = SeededRandom.hash2D(xi, yi, seed);
    const n10 = SeededRandom.hash2D(xi + 1, yi, seed);
    const n01 = SeededRandom.hash2D(xi, yi + 1, seed);
    const n11 = SeededRandom.hash2D(xi + 1, yi + 1, seed);

    return lerp(lerp(n00, n10, xf), lerp(n01, n11, xf), yf);
}

/**
 * Fractal Brownian Motion (fBm) combining multiple octaves of value noise.
 * Returns normalized float in [0, 1].
 */
export function fbm2D(x, y, seed = 0, octaves = 5, persistence = 0.5, lacunarity = 2.0) {
    let total = 0;
    let amplitude = 1;
    let frequency = 1;
    let maxValue = 0;

    for (let i = 0; i < octaves; i++) {
        total += valueNoise2D(x * frequency, y * frequency, seed + i * 1013) * amplitude;
        maxValue += amplitude;
        amplitude *= persistence;
        frequency *= lacunarity;
    }

    return total / maxValue;
}
