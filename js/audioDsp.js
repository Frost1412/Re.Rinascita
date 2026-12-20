/**
 * Sample-level sound synthesis for RE.Rinascita's SFX bank (js/sfxBank.js).
 *
 * Pure: no DOM, no Web Audio. Everything renders into Float32Array at a given sample rate and is
 * deterministic for a given random generator, so the same code runs in the page, in a Web Worker,
 * in Node (tests, tools/renderSfx.mjs) and in the dev audition page (tools/sfx-lab.html).
 *
 * Conventions
 * - `sr` is the sample rate in Hz, `n` a length in samples, times are in seconds.
 * - A frequency or gain argument documented as "num|arr" is either a constant or a Float32Array
 *   with one value per sample (a contour, see `curve`).
 * - Generators return a new Float32Array; filters and shapers work in place and return their input.
 * - `mixInto(out, x, at, gain)` adds a layer into an output buffer at a sample offset.
 */

export const TAU = Math.PI * 2;
const LN1000 = Math.log(1000); // t60: time for a decay of 60 dB

// =============================================================================
// Random numbers
// =============================================================================

/** Small, fast, deterministic [0, 1) generator (Mulberry32). */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return function rng() {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 32-bit FNV-1a hash of the parts (seeds per cue / variant). */
export function hashSeed(...parts) {
    const s = parts.join('|');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

/** Uniform in [lo, hi). */
export const rr = (rng, lo, hi) => lo + (hi - lo) * rng();
/** Integer in [lo, hi]. */
export const ri = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
/** One element of arr. */
export const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
/** x scaled by a random factor in [1 - amt, 1 + amt]. */
export const vary = (rng, x, amt) => x * (1 + (rng() * 2 - 1) * amt);
/** Approximately normal (sum of 3 uniforms), mean 0, sd ~0.5. */
export const gauss = (rng) => rng() + rng() + rng() - 1.5;

// =============================================================================
// Levels and buffers
// =============================================================================

export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => (g > 0 ? 20 * Math.log10(g) : -Infinity);
/** Seconds → samples (at least 1). */
export const ns = (sr, sec) => Math.max(1, Math.round(sec * sr));
/** Semitones → frequency ratio. */
export const semi = (st) => Math.pow(2, st / 12);

/** Adds x × gain into out starting at sample `at` (clipped to out's bounds). gain: num|arr (per x sample). */
export function mixInto(out, x, at = 0, gain = 1) {
    const o = Math.round(at);
    const i0 = Math.max(0, -o);
    const i1 = Math.min(x.length, out.length - o);
    if (typeof gain === 'number') {
        for (let i = i0; i < i1; i++) out[o + i] += x[i] * gain;
    } else {
        for (let i = i0; i < i1; i++) out[o + i] += x[i] * gain[i];
    }
    return out;
}

/** Multiplies x by g (num|arr) in place. */
export function mul(x, g) {
    if (typeof g === 'number') {
        for (let i = 0; i < x.length; i++) x[i] *= g;
    } else {
        const n = Math.min(x.length, g.length);
        for (let i = 0; i < n; i++) x[i] *= g[i];
        for (let i = n; i < x.length; i++) x[i] = 0;
    }
    return x;
}

/** Element-wise a + b × gain into a (lengths may differ). */
export function addTo(a, b, gain = 1) {
    return mixInto(a, b, 0, gain);
}

/** Reversed copy. */
export function reversed(x) {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = x[x.length - 1 - i];
    return y;
}

// =============================================================================
// Envelopes and contours
// =============================================================================

/**
 * Breakpoint contour: pts [[t, v], ...] (t in seconds, ascending). Before the first point the first
 * value holds, after the last the last value holds. mode 'lin' interpolates linearly, 'exp'
 * geometrically (for frequencies; values must be > 0), 'cos' with a raised-cosine ease.
 */
export function curve(n, sr, pts, mode = 'lin') {
    const out = new Float32Array(n);
    const m = pts.length;
    if (!m) return out;
    // before the first point: hold its value
    let i = 0;
    const firstEnd = Math.min(n, Math.max(0, Math.ceil(pts[0][0] * sr)));
    const v0 = pts[0][1];
    for (; i < firstEnd; i++) out[i] = v0;
    for (let k = 0; k < m - 1 && i < n; k++) {
        const ta = pts[k][0];
        const va = pts[k][1];
        const tb = pts[k + 1][0];
        const vb = pts[k + 1][1];
        const end = Math.min(n, Math.ceil(tb * sr));
        const span = Math.max(1e-9, (tb - ta) * sr);
        if (mode === 'exp') {
            // geometric steps: v(i) = va · (vb/va)^((i - ta·sr) / span)
            const step = Math.pow(vb / va, 1 / span);
            let v = va * Math.pow(vb / va, (i - ta * sr) / span);
            for (; i < end; i++) {
                out[i] = v;
                v *= step;
            }
        } else if (mode === 'cos') {
            for (; i < end; i++) {
                const u = (i - ta * sr) / span;
                out[i] = va + (vb - va) * (0.5 - 0.5 * Math.cos(Math.PI * u));
            }
        } else {
            const step = (vb - va) / span;
            let v = va + (i - ta * sr) * step;
            for (; i < end; i++) {
                out[i] = v;
                v += step;
            }
        }
    }
    const last = pts[m - 1][1];
    for (; i < n; i++) out[i] = last;
    return out;
}

/**
 * Percussive envelope: raised-cosine attack (seconds), optional hold at 1, then exponential decay
 * with the given t60 (time to fall 60 dB). Reaches exactly 0 at the end of the buffer.
 */
export function envPerc(n, sr, attack, t60, hold = 0) {
    const out = new Float32Array(n);
    const an = Math.max(1, Math.round(attack * sr));
    const hn = Math.round(hold * sr);
    const k = Math.exp(-LN1000 / Math.max(1, t60 * sr));
    let v = 1;
    for (let i = 0; i < n; i++) {
        if (i < an) out[i] = 0.5 - 0.5 * Math.cos((Math.PI * i) / an);
        else if (i < an + hn) out[i] = 1;
        else {
            v *= k;
            out[i] = v;
        }
    }
    endRamp(out, Math.min(n, Math.round(sr * 0.004)));
    return out;
}

/**
 * ADSR: attack (raised cosine), exponential decay to `s` over d, sustain until a + d + hold,
 * exponential-ish release over r. Total length = n (zero after the release).
 */
export function envADSR(n, sr, { a = 0.01, d = 0.1, s = 0.7, hold = 0, r = 0.2 } = {}) {
    const out = new Float32Array(n);
    // segments longer than the buffer are scaled down so the release always completes inside it
    const want = (a + d + hold + r) * sr;
    const k = want > n ? n / want : 1;
    const an = Math.min(n, Math.max(1, Math.round(a * sr * k)));
    const dn = Math.max(1, Math.round(d * sr * k));
    const hn = Math.round(hold * sr * k);
    const rn = Math.max(1, Math.round(r * sr * k));
    let i = 0;
    for (; i < an; i++) out[i] = 0.5 - 0.5 * Math.cos((Math.PI * i) / an);
    // decay: s + (1 - s)·e^(-5u)
    const kd = Math.exp(-5 / dn);
    let e = 1;
    for (const end = Math.min(n, an + dn); i < end; i++) {
        out[i] = s + (1 - s) * e;
        e *= kd;
    }
    const sus = s + (1 - s) * Math.exp(-5);
    for (const end = Math.min(n, an + dn + hn); i < end; i++) out[i] = sus;
    // release: sus·(1 - u)·e^(-3u)
    const kr = Math.exp(-3 / rn);
    e = 1;
    for (let j = 0, end = Math.min(n, an + dn + hn + rn); i < end; i++, j++) {
        out[i] = sus * (1 - j / rn) * e;
        e *= kr;
    }
    return out;
}

/**
 * K-weighting-style loudness filter (in place): high-pass ~60 Hz plus a +4 dB presence shelf, so a
 * loudness measure discounts sub-bass the way ears (and small speakers) do.
 */
export function kWeight(x, sr) {
    biquad(x, sr, 'highpass', 60, 0.5);
    biquad(x, sr, 'highshelf', 1500, 0.7, 4);
    return x;
}

/** Perceived loudness proxy: loudest 100 ms RMS of the K-weighted signal (linear). */
export function loudness(x, sr) {
    return momentaryMax(kWeight(x.slice(), sr), sr);
}

/** Smoothly ramps the last m samples of x to 0 (in place). */
function endRamp(x, m) {
    const n = x.length;
    m = Math.min(m, n);
    for (let i = 0; i < m; i++) x[n - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / m);
}

/** Raised-cosine fade in over `sec` (in place). */
export function fadeIn(x, sr, sec) {
    const m = Math.min(x.length, Math.max(1, Math.round(sec * sr)));
    for (let i = 0; i < m; i++) x[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / m);
    return x;
}

/** Raised-cosine fade out over the last `sec` (in place); the last sample becomes 0. */
export function fadeOut(x, sr, sec) {
    endRamp(x, Math.max(1, Math.round(sec * sr)));
    if (x.length) x[x.length - 1] = 0;
    return x;
}

/** Slow random contour (value noise, ~`rate` Hz, range -1..1), for drift, roughness, gusts. */
export function wander(n, sr, rng, rate = 4) {
    const out = new Float32Array(n);
    const step = Math.max(1, Math.round(sr / Math.max(0.01, rate)));
    let a = rng() * 2 - 1;
    let b = rng() * 2 - 1;
    for (let i = 0; i < n; i++) {
        const k = i % step;
        if (k === 0 && i > 0) {
            a = b;
            b = rng() * 2 - 1;
        }
        const u = k / step;
        const s = u * u * (3 - 2 * u);
        out[i] = a + (b - a) * s;
    }
    return out;
}

/** Vibrato / tremolo contour 1 + depth·sin(2π rate t), faded in over `delay` seconds. */
export function lfo(n, sr, rate, depth, { delay = 0, phase = 0 } = {}) {
    const out = new Float32Array(n);
    const dn = Math.round(delay * sr);
    for (let i = 0; i < n; i++) {
        const fade = dn > 0 && i < dn ? i / dn : 1;
        out[i] = 1 + depth * fade * Math.sin(TAU * (rate * (i / sr)) + phase);
    }
    return out;
}

// =============================================================================
// Oscillators (freq: num|arr in Hz)
// =============================================================================

function polyBlep(t, dt) {
    if (t < dt) {
        t /= dt;
        return t + t - t * t - 1;
    }
    if (t > 1 - dt) {
        t = (t - 1) / dt;
        return t * t + t + t + 1;
    }
    return 0;
}

/** Sine. */
export function sine(n, sr, freq, phase = 0) {
    const out = new Float32Array(n);
    let ph = phase;
    const inv = 1 / sr;
    const arr = typeof freq !== 'number';
    for (let i = 0; i < n; i++) {
        out[i] = Math.sin(TAU * ph);
        ph += (arr ? freq[i] : freq) * inv;
        if (ph >= 1) ph -= Math.floor(ph);
    }
    return out;
}

/** Band-limited sawtooth (polyBLEP). */
export function saw(n, sr, freq, phase = 0) {
    const out = new Float32Array(n);
    let ph = phase;
    const inv = 1 / sr;
    const arr = typeof freq !== 'number';
    for (let i = 0; i < n; i++) {
        const dt = Math.min(0.5, (arr ? freq[i] : freq) * inv);
        out[i] = 2 * ph - 1 - polyBlep(ph, dt);
        ph += dt;
        if (ph >= 1) ph -= 1;
    }
    return out;
}

/** Band-limited pulse / square (polyBLEP), pulse width pw in (0, 1). */
export function square(n, sr, freq, pw = 0.5, phase = 0) {
    const out = new Float32Array(n);
    let ph = phase;
    const inv = 1 / sr;
    const arr = typeof freq !== 'number';
    for (let i = 0; i < n; i++) {
        const dt = Math.min(0.5, (arr ? freq[i] : freq) * inv);
        let v = ph < pw ? 1 : -1;
        v += polyBlep(ph, dt);
        let p2 = ph + 1 - pw;
        if (p2 >= 1) p2 -= 1;
        v -= polyBlep(p2, dt);
        out[i] = v;
        ph += dt;
        if (ph >= 1) ph -= 1;
    }
    return out;
}

/** Triangle (naive; its harmonics fall at 12 dB/oct so aliasing stays far below audibility). */
export function triangle(n, sr, freq, phase = 0) {
    const out = new Float32Array(n);
    let ph = phase;
    const inv = 1 / sr;
    const arr = typeof freq !== 'number';
    for (let i = 0; i < n; i++) {
        out[i] = 1 - 4 * Math.abs(ph - 0.5);
        ph += (arr ? freq[i] : freq) * inv;
        if (ph >= 1) ph -= Math.floor(ph);
    }
    return out;
}

/**
 * Two-operator FM: sin(2π fc t + index·sin(2π fc·ratio t + fb·prev)).
 * fc: num|arr, index: num|arr (radians). ratio > 1 and non-integer → bell / metallic spectra.
 */
export function fm(n, sr, fc, ratio, index, { fb = 0, phase = 0 } = {}) {
    const out = new Float32Array(n);
    let pc = phase;
    let pm = 0;
    let prev = 0;
    const inv = 1 / sr;
    const fa = typeof fc !== 'number';
    const ia = typeof index !== 'number';
    for (let i = 0; i < n; i++) {
        const f = fa ? fc[i] : fc;
        const m = Math.sin(TAU * pm + fb * prev);
        prev = m;
        out[i] = Math.sin(TAU * pc + (ia ? index[i] : index) * m);
        pc += f * inv;
        pm += f * ratio * inv;
        if (pc >= 1) pc -= Math.floor(pc);
        if (pm >= 1) pm -= Math.floor(pm);
    }
    return out;
}

// =============================================================================
// Noise
// =============================================================================

export function white(n, rng) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = rng() * 2 - 1;
    return out;
}

/** Pink noise (Paul Kellet's refined filter), roughly ±1. */
export function pink(n, rng) {
    const out = new Float32Array(n);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
        const w = rng() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
    }
    return out;
}

/** Brown (red) noise: leaky integrated white, roughly ±1. */
export function brown(n, rng) {
    const out = new Float32Array(n);
    let last = 0;
    for (let i = 0; i < n; i++) {
        last = (last + 0.02 * (rng() * 2 - 1)) / 1.02;
        out[i] = last * 3.5;
    }
    return out;
}

/** Sparse impulses: on average `rate` per second, random sign and amplitude (crackle / grit). */
export function dust(n, sr, rng, rate, { minAmp = 0.2 } = {}) {
    const out = new Float32Array(n);
    const p = rate / sr;
    for (let i = 0; i < n; i++) {
        if (rng() < p) out[i] = (rng() < 0.5 ? -1 : 1) * (minAmp + (1 - minAmp) * rng());
    }
    return out;
}

// =============================================================================
// Filters (in place; freq: num|arr)
// =============================================================================

/** RBJ cookbook biquad coefficients, normalised: [b0, b1, b2, a1, a2]. */
export function biquadCoefs(type, f, q, gainDb, sr, out = new Float64Array(5)) {
    const w0 = (TAU * Math.min(Math.max(f, 5), sr * 0.49)) / sr;
    const cw = Math.cos(w0);
    const sw = Math.sin(w0);
    const Q = Math.max(0.05, q);
    const alpha = sw / (2 * Q);
    const A = Math.pow(10, gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    switch (type) {
        case 'highpass':
            b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0;
            a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
            break;
        case 'bandpass': // constant 0 dB peak gain
            b0 = alpha; b1 = 0; b2 = -alpha;
            a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
            break;
        case 'notch':
            b0 = 1; b1 = -2 * cw; b2 = 1;
            a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
            break;
        case 'allpass':
            b0 = 1 - alpha; b1 = -2 * cw; b2 = 1 + alpha;
            a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
            break;
        case 'peak':
            b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
            a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
            break;
        case 'lowshelf': {
            const s2 = 2 * Math.sqrt(A) * alpha;
            b0 = A * (A + 1 - (A - 1) * cw + s2);
            b1 = 2 * A * (A - 1 - (A + 1) * cw);
            b2 = A * (A + 1 - (A - 1) * cw - s2);
            a0 = A + 1 + (A - 1) * cw + s2;
            a1 = -2 * (A - 1 + (A + 1) * cw);
            a2 = A + 1 + (A - 1) * cw - s2;
            break;
        }
        case 'highshelf': {
            const s2 = 2 * Math.sqrt(A) * alpha;
            b0 = A * (A + 1 + (A - 1) * cw + s2);
            b1 = -2 * A * (A - 1 + (A + 1) * cw);
            b2 = A * (A + 1 + (A - 1) * cw - s2);
            a0 = A + 1 - (A - 1) * cw + s2;
            a1 = 2 * (A - 1 - (A + 1) * cw);
            a2 = A + 1 - (A - 1) * cw - s2;
            break;
        }
        default: // lowpass
            b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0;
            a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
    }
    out[0] = b0 / a0;
    out[1] = b1 / a0;
    out[2] = b2 / a0;
    out[3] = a1 / a0;
    out[4] = a2 / a0;
    return out;
}

/**
 * RBJ biquad in place (transposed direct form II). type: lowpass | highpass | bandpass | notch |
 * peak | lowshelf | highshelf | allpass. freq num|arr (coefficients follow a contour every 16 samples).
 */
export function biquad(x, sr, type, freq, q = Math.SQRT1_2, gainDb = 0) {
    const c = biquadCoefs(type, typeof freq === 'number' ? freq : freq[0], q, gainDb, sr);
    let z1 = 0;
    let z2 = 0;
    const arr = typeof freq !== 'number';
    for (let i = 0; i < x.length; i++) {
        if (arr && (i & 15) === 0 && i > 0) biquadCoefs(type, freq[Math.min(i, freq.length - 1)], q, gainDb, sr, c);
        const v = x[i];
        const y = c[0] * v + z1;
        z1 = c[1] * v - c[3] * y + z2;
        z2 = c[2] * v - c[4] * y;
        x[i] = y;
    }
    return x;
}

/** One-pole low-pass in place (6 dB/oct). freq num|arr. */
export function lp1(x, sr, freq) {
    let y = 0;
    const arr = typeof freq !== 'number';
    let a = 1 - Math.exp((-TAU * (arr ? freq[0] : freq)) / sr);
    for (let i = 0; i < x.length; i++) {
        if (arr && (i & 15) === 0) a = 1 - Math.exp((-TAU * freq[Math.min(i, freq.length - 1)]) / sr);
        y += a * (x[i] - y);
        x[i] = y;
    }
    return x;
}

/** One-pole high-pass in place (6 dB/oct). */
export function hp1(x, sr, freq) {
    let y = 0;
    const a = 1 - Math.exp((-TAU * freq) / sr);
    for (let i = 0; i < x.length; i++) {
        y += a * (x[i] - y);
        x[i] -= y;
    }
    return x;
}

/** One-pole smoothing with a time constant in seconds (control signals). */
export function smooth(x, sr, tau) {
    let y = x[0] ?? 0;
    const a = 1 - Math.exp(-1 / Math.max(1, tau * sr));
    for (let i = 0; i < x.length; i++) {
        y += a * (x[i] - y);
        x[i] = y;
    }
    return x;
}

/** DC blocker in place (first-order high-pass at `fc` Hz). */
export function dcBlock(x, sr, fc = 12) {
    const R = Math.exp((-TAU * fc) / sr);
    let px = 0;
    let py = 0;
    for (let i = 0; i < x.length; i++) {
        const v = x[i];
        py = v - px + R * py;
        px = v;
        x[i] = py;
    }
    return x;
}

/** Feedback comb with a one-pole damper in the loop (Freeverb style), in place. */
export function comb(x, delay, feedback, damp = 0) {
    const d = Math.max(1, Math.round(delay));
    const buf = new Float32Array(d);
    let idx = 0;
    let store = 0;
    for (let i = 0; i < x.length; i++) {
        const out = buf[idx];
        store = out * (1 - damp) + store * damp;
        buf[idx] = x[i] + store * feedback;
        x[i] = out;
        if (++idx >= d) idx = 0;
    }
    return x;
}

/** Schroeder all-pass diffuser, in place. */
export function allpass(x, delay, g = 0.5) {
    const d = Math.max(1, Math.round(delay));
    const buf = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < x.length; i++) {
        const b = buf[idx];
        const v = x[i];
        buf[idx] = v + b * g;
        x[i] = b - v * g;
        if (++idx >= d) idx = 0;
    }
    return x;
}

const FV_COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const FV_APS = [556, 441, 341, 225];

/**
 * Mono Freeverb-style room on x (in place: x += mix × wet). size 0..1 (room size / decay),
 * damp 0..1 (high-frequency absorption), predelay seconds, spread offsets the comb tunings
 * (use different values for decorrelated stereo).
 */
export function reverb(x, sr, { size = 0.6, damp = 0.35, mix = 0.25, predelay = 0.01, spread = 0 } = {}) {
    const k = sr / 44100;
    const fb = 0.7 + 0.28 * Math.min(1, Math.max(0, size));
    const pd = Math.round(predelay * sr);
    const inp = new Float32Array(x.length);
    for (let i = pd; i < x.length; i++) inp[i] = x[i - pd] * 0.015;
    const wet = new Float32Array(x.length);
    for (const t of FV_COMBS) {
        const c = comb(inp.slice(), (t + spread) * k, fb, damp);
        for (let i = 0; i < x.length; i++) wet[i] += c[i];
    }
    for (const t of FV_APS) allpass(wet, (t + spread) * k, 0.5);
    for (let i = 0; i < x.length; i++) x[i] += wet[i] * mix;
    return x;
}

/** Feedback echo (slap / canyon), in place: x += echo. damp low-passes each repeat. */
export function echo(x, sr, { time = 0.15, feedback = 0.3, mix = 0.3, damp = 0.4 } = {}) {
    const d = Math.max(1, Math.round(time * sr));
    const buf = new Float32Array(d);
    let idx = 0;
    let lp = 0;
    for (let i = 0; i < x.length; i++) {
        const dl = buf[idx];
        lp += (1 - damp) * (dl - lp);
        buf[idx] = x[i] + lp * feedback;
        x[i] += lp * mix;
        if (++idx >= d) idx = 0;
    }
    return x;
}

// =============================================================================
// Physical and spectral models
// =============================================================================

/**
 * Karplus-Strong string. freq (Hz, fractional delay), t60 (s) of the fundamental, bright 0..1
 * (excitation brightness and loop damping), pick 0..1 (pluck position comb: 0 = none).
 * excite: optional Float32Array excitation (else a noise burst one period long).
 */
export function karplus(n, sr, freq, rng, { t60 = 1.2, bright = 0.5, pick = 0.15, excite = null } = {}) {
    const out = new Float32Array(n);
    const L = sr / freq;
    const size = Math.ceil(L) + 4;
    const line = new Float32Array(size);
    // excitation: low-passed noise burst, with a pluck-position comb
    const burstN = Math.max(2, Math.round(L));
    let ex = excite;
    if (!ex) {
        ex = white(burstN, rng);
        lp1(ex, sr, 800 + 9000 * bright);
        if (pick > 0) {
            const pd = Math.max(1, Math.round(pick * L));
            for (let i = ex.length - 1; i >= pd; i--) ex[i] -= ex[i - pd];
        }
    }
    // per-period loss from t60, loop low-pass mix s (0 = bright, 0.5 = classic average)
    const g = Math.pow(10, -3 / (t60 * freq));
    const s = 0.5 - 0.42 * bright;
    const Ld = Math.max(2, L - s); // the loop filter adds s samples of delay
    let w = 0;
    let prev = 0;
    for (let i = 0; i < n; i++) {
        // read one period behind the write head (linear interpolation)
        const rp = w - Ld;
        const ip = Math.floor(rp);
        const fr = rp - ip;
        const a = line[((ip % size) + size) % size];
        const b = line[(((ip + 1) % size) + size) % size];
        const cur = a + (b - a) * fr;
        const y = g * ((1 - s) * cur + s * prev);
        prev = cur;
        const v = y + (i < ex.length ? ex[i] : 0);
        line[w % size] = v;
        out[i] = v;
        w++;
    }
    return out;
}

/**
 * Modal synthesis: adds a sum of exponentially decaying sinusoids (one per mode) into `out` at
 * sample `at`. modes: [{ f, a, t60, ph }]. attack (s) softens the strike (mallet hardness).
 * Each mode is a two-pole recursion (2 multiplies per sample) cut when it falls below -80 dB.
 */
export function modal(out, sr, at, modes, { attack = 0.0004, gain = 1 } = {}) {
    const o = Math.round(at);
    const len = out.length - o;
    if (len <= 0) return out;
    const an = Math.max(1, Math.round(attack * sr));
    for (const m of modes) {
        if (!(m.f > 0) || m.f >= sr * 0.47 || !(m.a > 0)) continue;
        const w = (TAU * m.f) / sr;
        const r = Math.exp(-LN1000 / Math.max(1, m.t60 * sr));
        const nMax = Math.min(len, Math.ceil(Math.log(1e-4) / Math.log(r)));
        const c = 2 * r * Math.cos(w);
        const r2 = r * r;
        const amp = m.a * gain;
        const ph = m.ph ?? 0;
        let y0 = amp * Math.sin(ph); // y[0]
        let ym = (amp / r) * Math.sin(ph - w); // y[-1]
        for (let i = 0; i < nMax; i++) {
            out[o + i] += i < an ? y0 * (0.5 - 0.5 * Math.cos((Math.PI * i) / an)) : y0;
            const next = c * y0 - r2 * ym;
            ym = y0;
            y0 = next;
        }
    }
    return out;
}

/**
 * Resonator bank driven by an excitation signal (bowing, scraping, noise into a body): returns a
 * new buffer. modes: [{ f, a, t60 }]; each mode is a two-pole resonator normalised to unity peak gain.
 */
export function resonate(x, sr, modes) {
    const out = new Float32Array(x.length);
    for (const m of modes) {
        if (!(m.f > 0) || m.f >= sr * 0.47) continue;
        const w = (TAU * m.f) / sr;
        const r = Math.exp(-LN1000 / Math.max(1, m.t60 * sr));
        const c = 2 * r * Math.cos(w);
        const r2 = r * r;
        const g = (1 - r) * Math.sqrt(1 - 2 * r * Math.cos(2 * w) + r2) * (m.a ?? 1);
        let y1 = 0;
        let y2 = 0;
        for (let i = 0; i < x.length; i++) {
            const y = g * x[i] + c * y1 - r2 * y2;
            y2 = y1;
            y1 = y;
            out[i] += y;
        }
    }
    return out;
}

/** Partial ratios of common struck bodies (relative to the fundamental or strike note). */
export const RATIOS = Object.freeze({
    bar: [1, 2.756, 5.404, 8.933, 13.344, 18.64], // free-free bar (xylophone blank, blade, tube)
    marimba: [1, 3.984, 9.16, 15.42], // tuned bar
    membrane: [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.6, 3.652], // ideal drum head
    timpani: [1, 1.504, 1.742, 2, 2.245, 2.494, 2.8, 2.852], // air-loaded kettle drum
    church: [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166, 5.433, 6.796], // hum..upper partials
    handbell: [1, 2.32, 4.25, 6.63, 9.38, 12.9], // small bell / wine glass
    plate: [1, 1.58, 2.07, 2.68, 3.35, 3.92, 4.6, 5.2, 5.9, 6.7], // thin plate / gong
    disc: [1, 1.47, 2.09, 2.56, 2.9, 3.6, 4.15], // coin, cymbal blank
    wood: [1, 2.57, 4.21, 6.3], // wooden plank / log
    stone: [1, 1.82, 2.71, 3.62, 4.9], // rock slab
});

/** Default relative mode amplitudes where 1/sqrt(k) is wrong (church bells: the nominal leads, the hum sits under it). */
export const MODE_AMPS = Object.freeze({
    church: [0.45, 0.7, 0.75, 0.35, 1, 0.5, 0.45, 0.35, 0.3, 0.2, 0.15],
    bar: [1, 0.85, 0.7, 0.55, 0.4, 0.3],
});

/**
 * Modes for a struck body. kind: a RATIOS key. f0 fundamental, t60 of the fundamental, damping
 * (higher modes decay as (f0/f)^damping × t60), bright (soft mallet 0 → hard 1, rolls off highs),
 * detune (random inharmonicity), extra (random inharmonic modes, for clangy metal), doublet (Hz
 * beating between split modes, bells).
 */
export function bodyModes(kind, f0, rng, { t60 = 0.5, damping = 0.6, bright = 0.6, detune = 0.01, extra = 0, doublet = 0, amps = null, maxF = 15000 } = {}) {
    const ratios = RATIOS[kind] ?? RATIOS.bar;
    if (!amps && kind === 'church') amps = MODE_AMPS.church;
    const modes = [];
    const fc = f0 * (2 + 22 * bright * bright);
    const push = (f, a, t) => {
        if (f > maxF) return;
        const roll = Math.exp(-Math.pow(f / fc, 1.5) * 0.7);
        if (doublet > 0) {
            const beat = doublet * (0.5 + rng());
            modes.push({ f: f - beat / 2, a: a * roll * 0.55, t60: t, ph: rng() * TAU });
            modes.push({ f: f + beat / 2, a: a * roll * 0.45, t60: t * 0.95, ph: rng() * TAU });
        } else {
            modes.push({ f, a: a * roll, t60: t, ph: rng() * 0.3 });
        }
    };
    ratios.forEach((r, k) => {
        const f = f0 * r * (1 + (rng() * 2 - 1) * detune * (k > 0 ? 1 : 0.2));
        const a = (amps ? amps[k] ?? 0.3 : 1 / Math.sqrt(1 + k)) * (0.7 + 0.6 * rng());
        const t = t60 * Math.pow(f0 / f, damping) * (0.8 + 0.4 * rng());
        push(f, a, t);
    });
    for (let k = 0; k < extra; k++) {
        const r = 1.3 + rng() * (ratios[ratios.length - 1] * 1.4);
        const f = f0 * r;
        push(f, (0.25 + 0.5 * rng()) / Math.sqrt(1 + r), t60 * Math.pow(f0 / f, damping) * (0.5 + 0.7 * rng()));
    }
    return modes;
}

/** Vowel formants [freq Hz, bandwidth Hz, gain dB] × 4 (adult voice; scale with `shift`). */
export const VOWELS = Object.freeze({
    a: [[730, 90, 0], [1090, 110, -5], [2440, 140, -18], [3400, 200, -26]],
    ae: [[660, 90, 0], [1720, 110, -6], [2410, 140, -14], [3400, 200, -24]],
    e: [[530, 70, 0], [1840, 100, -8], [2480, 140, -14], [3500, 200, -24]],
    i: [[300, 60, 0], [2290, 100, -9], [3010, 140, -11], [3700, 200, -22]],
    o: [[570, 80, 0], [840, 90, -4], [2410, 140, -22], [3400, 200, -30]],
    u: [[320, 60, 0], [870, 80, -10], [2240, 130, -26], [3400, 200, -34]],
    aw: [[640, 90, 0], [1000, 100, -4], [2500, 140, -20], [3400, 200, -28]],
    er: [[490, 80, 0], [1350, 100, -8], [1690, 140, -10], [3400, 200, -24]],
    m: [[250, 70, 0], [1200, 200, -24], [2200, 250, -30], [3300, 250, -36]], // nasal hum
});

/**
 * Formant filter bank (parallel band-passes) on x, returns a new buffer. path: [[t, vowel], ...]
 * where vowel is a VOWELS key or a formant array; the formants glide linearly between points.
 * shift scales all formant frequencies (small creature > 1, huge creature < 1).
 */
export function formants(x, sr, path, { shift = 1, bwScale = 1, count = 4 } = {}) {
    const out = new Float32Array(x.length);
    const pts = path.map(([t, v]) => [t, typeof v === 'string' ? VOWELS[v] ?? VOWELS.a : v]);
    const nf = Math.min(count, pts[0][1].length);
    const fq = new Float64Array(3);
    const cur = (t, k) => {
        let j = 0;
        while (j < pts.length - 1 && t >= pts[j + 1][0]) j++;
        const A = pts[j][1][k];
        if (j >= pts.length - 1 || t <= pts[j][0]) {
            fq[0] = A[0];
            fq[1] = A[1];
            fq[2] = A[2];
            return;
        }
        const B = pts[j + 1][1][k];
        const u = (t - pts[j][0]) / (pts[j + 1][0] - pts[j][0]);
        fq[0] = A[0] + (B[0] - A[0]) * u;
        fq[1] = A[1] + (B[1] - A[1]) * u;
        fq[2] = A[2] + (B[2] - A[2]) * u;
    };
    const c = new Float64Array(5);
    for (let k = 0; k < nf; k++) {
        let z1 = 0;
        let z2 = 0;
        let g = 1;
        for (let i = 0; i < x.length; i++) {
            if ((i & 31) === 0) {
                cur(i / sr, k);
                const fs = fq[0] * shift;
                biquadCoefs('bandpass', fs, fs / (fq[1] * bwScale * Math.max(0.6, shift)), 0, sr, c);
                g = dbToGain(fq[2]);
            }
            const v = x[i];
            const y = c[0] * v + z1;
            z1 = c[1] * v - c[3] * y + z2;
            z2 = c[2] * v - c[4] * y;
            out[i] += y * g;
        }
    }
    return out;
}

/**
 * Voiced source for creature / human voices: band-limited pulse at f0 (num|arr) with jitter
 * (random pitch wobble), shimmer (amplitude wobble), roughness (period-doubling growl), subharmonic
 * (an octave-down component), breath (aspiration noise) and spectral tilt (lower = darker).
 */
export function glottal(n, sr, f0, rng, { jitter = 0.01, shimmer = 0.08, rough = 0, sub = 0, breath = 0.05, tilt = 0.5 } = {}) {
    const out = new Float32Array(n);
    const jit = wander(n, sr, rng, 28);
    const shim = wander(n, sr, rng, 22);
    const arr = typeof f0 !== 'number';
    const inv = 1 / sr;
    let ph = 0;
    let odd = false;
    let subPh = 0;
    for (let i = 0; i < n; i++) {
        const f = (arr ? f0[i] : f0) * (1 + jitter * jit[i]);
        const dt = Math.min(0.5, f * inv);
        // derivative-of-glottal-flow approximation: falling saw (sharp closure = buzz)
        let v = 1 - 2 * ph + polyBlep(ph, dt);
        if (rough > 0 && odd) v *= 1 - rough;
        if (sub > 0) v += sub * Math.sin(TAU * subPh);
        out[i] = v * (1 + shimmer * shim[i]);
        ph += dt;
        subPh += dt * 0.5;
        if (subPh >= 1) subPh -= 1;
        if (ph >= 1) {
            ph -= 1;
            odd = !odd;
        }
    }
    // tilt: 0 → very dark (low-pass near 2·f0), 1 → raw buzz
    const fRef = arr ? f0[0] : f0;
    lp1(out, sr, Math.min(sr * 0.45, fRef * (1.5 + 30 * tilt * tilt)));
    if (breath > 0) {
        const b = white(n, rng);
        hp1(b, sr, 900);
        for (let i = 0; i < n; i++) out[i] += b[i] * breath * (0.6 + 0.4 * (1 + shim[i]) * 0.5);
    }
    return out;
}

// =============================================================================
// Shaping and dynamics
// =============================================================================

/**
 * Saturation in place. mode 'tanh' (peak-preserving), 'soft' (cubic soft clip), 'asym' (tube-ish,
 * even harmonics; run dcBlock after), 'fold' (wave folder).
 */
export function saturate(x, drive = 2, mode = 'tanh') {
    const norm = mode === 'tanh' ? 1 / Math.tanh(drive) : 1;
    for (let i = 0; i < x.length; i++) {
        const v = x[i] * drive;
        switch (mode) {
            case 'soft':
                x[i] = v > 1 ? 2 / 3 : v < -1 ? -2 / 3 : v - (v * v * v) / 3;
                break;
            case 'asym':
                x[i] = Math.tanh(v + 0.3) - 0.2913;
                break;
            case 'fold':
                x[i] = Math.sin(v);
                break;
            default:
                x[i] = Math.tanh(v) * norm;
        }
    }
    return x;
}

/** Soft limiter: leaves |x| < knee untouched, rounds peaks smoothly towards `ceil`. In place. */
export function softLimit(x, ceil = 0.9, knee = 0.6) {
    const k = knee * ceil;
    const span = ceil - k;
    for (let i = 0; i < x.length; i++) {
        const v = x[i];
        const a = Math.abs(v);
        if (a > k) x[i] = Math.sign(v) * (k + span * Math.tanh((a - k) / span));
    }
    return x;
}

// =============================================================================
// Scattering (granular events)
// =============================================================================

/**
 * Calls fn(t, k, rng) `count` times at random times in [t0, t1). shape > 1 bunches events towards
 * t0 (debris after an impact), < 1 towards t1 (a build-up). Times are sorted.
 */
export function scatter(rng, count, t0, t1, fn, shape = 1) {
    const ts = [];
    for (let k = 0; k < count; k++) ts.push(t0 + (t1 - t0) * Math.pow(rng(), shape));
    ts.sort((a, b) => a - b);
    ts.forEach((t, k) => fn(t, k, rng));
}

// =============================================================================
// Measurement and finishing
// =============================================================================

export function peak(x) {
    let p = 0;
    for (let i = 0; i < x.length; i++) {
        const a = Math.abs(x[i]);
        if (a > p) p = a;
    }
    return p;
}

export function rms(x, from = 0, to = x.length) {
    let s = 0;
    for (let i = from; i < to; i++) s += x[i] * x[i];
    return Math.sqrt(s / Math.max(1, to - from));
}

export function mean(x) {
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i];
    return s / Math.max(1, x.length);
}

/** Loudest RMS over a sliding window (`win` s, hop win/4): a momentary-loudness proxy. */
export function momentaryMax(x, sr, win = 0.1) {
    const w = Math.max(1, Math.min(x.length, Math.round(win * sr)));
    const hop = Math.max(1, Math.round(w / 4));
    let best = 0;
    for (let s = 0; s + w <= x.length; s += hop) best = Math.max(best, rms(x, s, s + w));
    if (x.length < w || best === 0) best = rms(x);
    return best;
}

/**
 * Normalises x in place to a momentary loudness target (dB of `loudness`: K-weighted RMS over
 * 100 ms), then lowers it if the peak would pass `ceilDb`. Returns { gain, loudDb, peakDb } after.
 */
export function normalize(x, sr, { targetDb = -18, ceilDb = -1 } = {}) {
    const loud = loudness(x, sr);
    const p = peak(x);
    if (!(loud > 0) || !(p > 0)) return { gain: 1, loudDb: -Infinity, peakDb: -Infinity };
    let g = dbToGain(targetDb) / loud;
    const ceil = dbToGain(ceilDb);
    if (p * g > ceil) g = ceil / p;
    mul(x, g);
    return { gain: g, loudDb: gainToDb(loud * g), peakDb: gainToDb(p * g) };
}

/**
 * Drops the silent tail: returns a copy ending `pad` seconds after the last sample above
 * `threshDb` relative to the peak, with a short fade out. Never shorter than minSec.
 */
export function trimTail(x, sr, { threshDb = -62, pad = 0.03, minSec = 0.02 } = {}) {
    const th = peak(x) * dbToGain(threshDb);
    let last = x.length - 1;
    while (last > 0 && Math.abs(x[last]) < th) last--;
    const end = Math.min(x.length, Math.max(ns(sr, minSec), last + ns(sr, pad)));
    const y = x.slice(0, end);
    return fadeOut(y, sr, Math.min(0.02, (end / sr) * 0.25));
}

/** Resamples by `ratio` (> 1: shorter and higher) with cubic Hermite interpolation. */
export function resample(x, ratio) {
    const n = Math.max(1, Math.floor(x.length / ratio));
    const y = new Float32Array(n);
    const at = (i) => (i < 0 ? 0 : i >= x.length ? 0 : x[i]);
    for (let j = 0; j < n; j++) {
        const p = j * ratio;
        const i = Math.floor(p);
        const t = p - i;
        const xm = at(i - 1), x0 = at(i), x1 = at(i + 1), x2 = at(i + 2);
        const c1 = 0.5 * (x1 - xm);
        const c2 = xm - 2.5 * x0 + 2 * x1 - 0.5 * x2;
        const c3 = 0.5 * (x2 - xm) + 1.5 * (x0 - x1);
        y[j] = ((c3 * t + c2) * t + c1) * t + x0;
    }
    return y;
}

/** Equal-power pan of a mono signal: returns [left, right]. pan -1..1. */
export function panMono(x, pan = 0) {
    const a = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
    const L = new Float32Array(x.length);
    const R = new Float32Array(x.length);
    const gl = Math.cos(a);
    const gr = Math.sin(a);
    for (let i = 0; i < x.length; i++) {
        L[i] = x[i] * gl;
        R[i] = x[i] * gr;
    }
    return [L, R];
}

/** 16-bit PCM WAV bytes for 1..n channels of equal length. */
export function encodeWav(channels, sr) {
    const nc = channels.length;
    const n = channels[0].length;
    const bytes = new Uint8Array(44 + n * nc * 2);
    const v = new DataView(bytes.buffer);
    const str = (o, s) => {
        for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
    };
    str(0, 'RIFF');
    v.setUint32(4, 36 + n * nc * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, nc, true);
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * nc * 2, true);
    v.setUint16(32, nc * 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, n * nc * 2, true);
    let o = 44;
    for (let i = 0; i < n; i++) {
        for (let c = 0; c < nc; c++) {
            const s = Math.max(-1, Math.min(1, channels[c][i]));
            v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
            o += 2;
        }
    }
    return bytes;
}

/** In-place radix-2 FFT (re, im of power-of-two length). */
export function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            [re[i], re[j]] = [re[j], re[i]];
            [im[i], im[j]] = [im[j], im[i]];
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -TAU / len;
        const wr = Math.cos(ang);
        const wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1;
            let ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k;
                const b = a + len / 2;
                const tr = re[b] * cr - im[b] * ci;
                const ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                const nr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = nr;
            }
        }
    }
}

/**
 * Averaged power spectrum (Welch, Hann window, 50 % overlap). Returns { power: Float64Array(size/2),
 * binHz }. Silent frames count too, so shares stay energy-weighted.
 */
export function spectrum(x, sr, size = 4096) {
    const power = new Float64Array(size / 2);
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    const win = new Float64Array(size);
    for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((TAU * i) / size);
    let frames = 0;
    for (let s = 0; s === 0 || s + size <= x.length; s += size / 2) {
        for (let i = 0; i < size; i++) {
            re[i] = (x[s + i] ?? 0) * win[i];
            im[i] = 0;
        }
        fft(re, im);
        for (let k = 0; k < size / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
        frames++;
        if (s + size >= x.length) break;
    }
    for (let k = 0; k < power.length; k++) power[k] /= frames;
    return { power, binHz: sr / size };
}

/** Share (0..1) of the spectrum's power between lo and hi Hz. */
export function bandShare(spec, lo, hi) {
    let tot = 0;
    let band = 0;
    for (let k = 1; k < spec.power.length; k++) {
        const f = k * spec.binHz;
        tot += spec.power[k];
        if (f >= lo && f < hi) band += spec.power[k];
    }
    return tot > 0 ? band / tot : 0;
}

/** Power-weighted mean frequency (brightness). */
export function centroid(spec) {
    let tot = 0;
    let acc = 0;
    for (let k = 1; k < spec.power.length; k++) {
        tot += spec.power[k];
        acc += spec.power[k] * k * spec.binHz;
    }
    return tot > 0 ? acc / tot : 0;
}

/**
 * Tonality: ratio of the strongest bin to the median bin power in dB, over lo..hi Hz. Pitched /
 * ringing sounds (bells) score high; noise scores low.
 */
export function peakToMedianDb(spec, lo = 60, hi = 12000) {
    const vals = [];
    let best = 0;
    for (let k = 1; k < spec.power.length; k++) {
        const f = k * spec.binHz;
        if (f < lo || f >= hi) continue;
        vals.push(spec.power[k]);
        if (spec.power[k] > best) best = spec.power[k];
    }
    vals.sort((a, b) => a - b);
    const med = vals[Math.floor(vals.length / 2)] || 1e-30;
    return 10 * Math.log10(best / med);
}
