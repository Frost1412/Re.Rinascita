/**
 * SFX bank for RE.Rinascita: every game sound as a layered synthesis recipe (attack / body / tail),
 * rendered sample by sample with js/audioDsp.js. Pure (no DOM, no Web Audio): the AudioEngine
 * renders cues into AudioBuffers (in a Worker or on the main thread), Node renders them for tests
 * and tools/renderSfx.mjs.
 *
 * - Each cue has `variants` renders (different seeds → different pitches, timings, debris), played
 *   round-robin with a small random playback-rate offset so repeats never sound mechanical.
 * - Every render is finished the same way: DC removal, fade-in, silent-tail trim, optional soft
 *   limiting, then loudness normalisation to its category target with a -1 dBFS peak ceiling.
 * - Deterministic: renderCue(id, variant, { seed }) returns identical samples for identical input.
 */

import {
    mulberry32, hashSeed, rr, ri, pick, ns, semi, mixInto, mul, curve, envPerc, envADSR, lfo, wander,
    sine, saw, triangle, fm, white, pink, brown, dust, biquad, lp1, dcBlock, echo,
    karplus, modal, resonate, bodyModes, MODE_AMPS, formants, glottal, saturate, softLimit, scatter, peak,
    fadeIn, trimTail, normalize, reverb,
} from './audioDsp.js';

/** Render rate: high enough for crisp metal and glass (Nyquist 16 kHz), a third cheaper than 48 kHz. */
export const SFX_SR = 32000;

/**
 * Per category:
 * - loud: the buffer's loudness target, dB of the loudest 100 ms after K-weighting (audioDsp.loudness);
 *   peaks stay at or below -1 dBFS. Buffers are kept hot so WAV previews and the lab are audible.
 * - mix: playback gain in dB the engine applies on top. loud + mix is the level heard in game, set
 *   against measured music and ambience so that work, combat and UI stand clear of the score.
 * - pitchVar: playback-rate spread (± fraction) for micro-variation; 0 for UI and fanfares.
 */
export const CATEGORIES = Object.freeze({
    ui: { loud: -25, mix: -5, pitchVar: 0 },
    tool: { loud: -24, mix: -4, pitchVar: 0.04 },
    combat: { loud: -21, mix: -6, pitchVar: 0.04 },
    work: { loud: -23, mix: -5, pitchVar: 0.05 },
    creature: { loud: -22, mix: -7, pitchVar: 0.04 },
    ambient: { loud: -29, mix: -4, pitchVar: 0.06 },
    power: { loud: -17, mix: -9, pitchVar: 0.03 },
    impact: { loud: -14, mix: -5, pitchVar: 0.03 },
    civ: { loud: -19, mix: -10, pitchVar: 0.01 },
    folk: { loud: -23, mix: -9, pitchVar: 0.05 },
    event: { loud: -16, mix: -11, pitchVar: 0 },
});

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const OSC = { sine, saw, tri: triangle };

// =============================================================================
// Instruments: each renders one layer, normalised where its raw level is not obvious, scaled by
// `gain` and mixed into R.out at time t (seconds). R = { sr, rng, v (variant), out }.
// =============================================================================

function put(R, t, y, gain) {
    mixInto(R.out, y, Math.round(t * R.sr), gain);
}

function unit(y) {
    const p = peak(y);
    if (p > 0) mul(y, 1 / p);
    return y;
}

/** Filtered noise burst. f → f1 sweeps the filter; env: breakpoints, else perc (a, t60). */
function noiseHit(R, t, { dur, color = 'white', type = 'bandpass', f = 1000, f1 = 0, q = 0.8, order = 1, a = 0.001, t60 = 0, env = null, gain = 1 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const y = color === 'pink' ? pink(n, rng) : color === 'brown' ? brown(n, rng) : white(n, rng);
    const freq = f1 ? curve(n, sr, [[0, f], [dur, f1]], 'exp') : f;
    for (let k = 0; k < order; k++) biquad(y, sr, type, freq, q);
    mul(y, env ? curve(n, sr, env, 'lin') : envPerc(n, sr, a, t60 || dur * 0.4));
    put(R, t, unit(y), gain);
}

/** Tiny noise tick (rain on leaves, grit). */
function tick(R, t, { f = 4000, q = 1.2, dur = 0.003, gain = 1 }) {
    const n = ns(R.sr, dur);
    const y = white(n, R.rng);
    biquad(y, R.sr, 'bandpass', f, q);
    mul(y, envPerc(n, R.sr, 0.0002, dur * 0.6));
    put(R, t, unit(y), gain);
}

/** Pitched oscillator layer. f: Hz or breakpoints [[t, Hz]] (exp glide). vib/trem: [rate, depth, delay]. */
function tone(R, t, { wave = 'sine', f, dur, env = null, a = 0.004, t60 = 0, lp = 0, q = 0.707, vib = null, trem = null, gain = 1 }) {
    const { sr } = R;
    const n = ns(sr, dur);
    let fc = Array.isArray(f) ? curve(n, sr, f, 'exp') : f;
    if (vib) {
        if (typeof fc === 'number') fc = new Float32Array(n).fill(fc);
        mul(fc, lfo(n, sr, vib[0], vib[1], { delay: vib[2] ?? 0 }));
    }
    const y = OSC[wave](n, sr, fc, R.rng() * 0.2);
    if (lp) biquad(y, sr, 'lowpass', Array.isArray(lp) ? curve(n, sr, lp, 'exp') : lp, q);
    const e = env ? curve(n, sr, env, 'lin') : envPerc(n, sr, a, t60 || dur * 0.4);
    if (trem) mul(e, lfo(n, sr, trem[0], trem[1], { delay: trem[2] ?? 0 }));
    mul(y, e);
    put(R, t, y, gain);
}

/** Pitch-dropping sine thump (kick, body blow, boom) with an optional click. */
function thump(R, t, { f0 = 120, f1 = 50, sweep = 0.08, t60 = 0.3, gain = 1, click = 0, a = 0.0015 }) {
    const { sr } = R;
    const n = ns(sr, t60 * 1.2 + 0.02);
    const y = sine(n, sr, curve(n, sr, [[0, f0], [sweep, f1]], 'exp'));
    mul(y, envPerc(n, sr, a, t60));
    saturate(y, 1.4);
    put(R, t, unit(y), gain);
    if (click > 0) noiseHit(R, t, { dur: 0.006, type: 'highpass', f: 2500, t60: 0.003, gain: gain * click });
}

/** Low rumble: brown/pink noise, low-passed, wandering amplitude. env breakpoints or a + t60. */
function rumble(R, t, { dur, f = 120, gain = 1, a = 0.05, t60 = 0, env = null, rate = 3, depth = 0.5, color = 'brown' }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const y = color === 'pink' ? pink(n, rng) : brown(n, rng);
    biquad(y, sr, 'lowpass', f, 0.7);
    biquad(y, sr, 'lowpass', f * 1.3, 0.6);
    const am = wander(n, sr, rng, rate);
    for (let i = 0; i < n; i++) am[i] = 1 + depth * am[i];
    mul(y, am);
    mul(y, env ? curve(n, sr, env, 'lin') : envPerc(n, sr, a, t60 || dur * 0.5));
    put(R, t, unit(y), gain);
}

/** Band-passed noise sweep that swells and fades (whoosh, wind gust, riser). */
function whoosh(R, t, { dur, f0, f1, q = 1.5, gain = 1, peakAt = 0.5, color = 'pink' }) {
    noiseHit(R, t, { dur, color, type: 'bandpass', f: f0, f1, q, gain, env: [[0, 0], [dur * peakAt, 1], [dur, 0]] });
}

/** Struck body (modal). kind: RATIOS key. Renders the modes, normalises, mixes. */
function strike(R, t, { kind = 'bar', f, t60 = 0.4, damping = 0.6, bright = 0.6, detune = 0.01, extra = 0, doublet = 0, attack = 0.0004, gain = 1, amps = null }) {
    const modes = bodyModes(kind, f, R.rng, { t60, damping, bright, detune, extra, doublet, amps, maxF: R.sr * 0.45 });
    strikeModes(R, t, modes, { attack, gain });
    return modes;
}

function strikeModes(R, t, modes, { attack = 0.0004, gain = 1 }) {
    let longest = 0.02;
    for (const m of modes) longest = Math.max(longest, m.t60);
    const y = new Float32Array(ns(R.sr, Math.min(longest * 1.35, 8)));
    modal(y, R.sr, 0, modes, { attack });
    put(R, t, unit(y), gain);
}

/** Karplus-Strong pluck (bow string, harp, music box). */
function pluck(R, t, { f, t60 = 0.8, bright = 0.6, pick: pk = 0.15, dur = 0, gain = 1 }) {
    const y = karplus(ns(R.sr, dur || t60 * 1.2), R.sr, f, R.rng, { t60, bright, pick: pk });
    fadeIn(y, R.sr, 0.0005);
    put(R, t, unit(y), gain);
}

/** Minnaert bubble: a sine that rises in pitch as it nears the surface, with a fast decay. */
function bubble(R, t, { f, dur = 0.03, rise = 0.6, gain = 1 }) {
    const { sr } = R;
    const n = ns(sr, dur * 1.6);
    const y = sine(n, sr, curve(n, sr, [[0, f], [dur * 1.6, f * (1 + rise * 1.6)]], 'exp'));
    mul(y, envPerc(n, sr, 0.0008, dur));
    put(R, t, y, gain);
}

/** High sine pings scattered over time (magic sparkle, glints). */
function sparkle(R, t, { count = 8, spread = 0.6, fLo = 3000, fHi = 7000, gain = 1 }) {
    const { rng } = R;
    scatter(rng, count, t, t + spread, (tt, k) => {
        const f = fLo * Math.pow(fHi / fLo, rng());
        tone(R, tt, { f: [[0, f], [0.08, f * 1.01]], dur: rr(rng, 0.06, 0.18), a: 0.002, t60: rr(rng, 0.05, 0.14), gain: gain * rr(rng, 0.3, 1) * (1 - (0.5 * k) / count) });
    });
}

/** Two-operator FM bell (glass, magic, chimes): bright attack, pure tail. */
function fmBell(R, t, { f, ratio = 3.5, index = 2, t60 = 1.2, gain = 1, detune = 0 }) {
    const { sr } = R;
    const n = ns(sr, t60 * 1.2);
    const idx = envPerc(n, sr, 0.001, t60 * 0.35);
    mul(idx, index);
    const y = fm(n, sr, f * (1 + detune), ratio, idx);
    mul(y, envPerc(n, sr, 0.002, t60));
    put(R, t, y, gain);
}

/** Scattered small impacts after a break (stone, wood, metal, glass, dirt); later ones quieter. */
function debris(R, t, { count, spread, shape = 1.6, mat = 'stone', fLo = 600, fHi = 3000, gain = 1 }) {
    const { sr, rng } = R;
    scatter(rng, count, t, t + spread, (tt) => {
        const vel = Math.pow(Math.max(0, 1 - (tt - t) / spread), 1.4) * rr(rng, 0.25, 1) * gain;
        const f = fLo * Math.pow(fHi / fLo, rng());
        const at = Math.round(tt * sr);
        if (mat === 'dirt') {
            tick(R, tt, { f, q: 0.7, dur: rr(rng, 0.004, 0.012), gain: vel * 0.8 });
            return;
        }
        const kind = mat === 'wood' ? 'wood' : mat === 'metal' ? 'bar' : mat === 'glass' ? 'handbell' : 'stone';
        const t60 = mat === 'metal' ? rr(rng, 0.08, 0.25) : mat === 'glass' ? rr(rng, 0.05, 0.2) : mat === 'wood' ? rr(rng, 0.02, 0.06) : rr(rng, 0.012, 0.035);
        const modes = bodyModes(kind, f, rng, { t60, damping: 0.7, bright: 0.85, detune: 0.06 });
        modal(R.out, sr, at, modes, { gain: vel * 0.35 });
        if (mat !== 'glass') tick(R, tt, { f: f * 1.5, q: 1, dur: 0.003, gain: vel * 0.3 });
    }, shape);
}

/** Fire crackle: sparse pops (tiny band-passed bursts), some ringing snaps. */
function crackle(R, t, { dur, rate = 40, gain = 1, fLo = 1200, fHi = 7000, snap = 0.25 }) {
    const { rng } = R;
    scatter(rng, Math.max(1, Math.round(rate * dur)), t, t + dur, (tt) => {
        const amp = (0.15 + 0.85 * Math.pow(rng(), 2.5)) * gain;
        const f = fLo * Math.pow(fHi / fLo, rng());
        tick(R, tt, { f, q: rr(rng, 0.6, 2), dur: rr(rng, 0.002, 0.008), gain: amp });
        if (rng() < snap) modal(R.out, R.sr, Math.round(tt * R.sr), [{ f: f * 0.7, a: amp * 0.25, t60: rr(rng, 0.01, 0.03) }]);
    });
}

/** Metallic scrape: rough stick-slip noise exciting a resonator bank (blade on blade). */
function scrape(R, t, { dur, modes, gain = 1, rough = 0.5 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const x = dust(n, sr, rng, 900, { minAmp: 0.3 });
    const w = white(n, rng);
    for (let i = 0; i < n; i++) x[i] = x[i] * rough + w[i] * (1 - rough) * 0.4;
    mul(x, curve(n, sr, [[0, 0], [0.004, 1], [dur * 0.6, 0.6], [dur, 0]], 'lin'));
    const y = resonate(x, sr, modes.map((m) => ({ f: m.f, a: m.a, t60: Math.min(m.t60, 0.08) })));
    put(R, t, unit(y), gain);
}

/** Wood creak: stick-slip pulse train (rate glides) through wooden modes. */
function creak(R, t, { dur, rate0 = 40, rate1 = 110, f = 300, gain = 1 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const x = new Float32Array(n);
    const rate = curve(n, sr, [[0, rate0], [dur, rate1]], 'exp');
    let ph = 0;
    for (let i = 0; i < n; i++) {
        ph += rate[i] / sr;
        if (ph >= 1) {
            ph -= 1;
            x[i] = 0.5 + 0.5 * rng();
        }
    }
    mul(x, curve(n, sr, [[0, 0], [dur * 0.2, 1], [dur * 0.8, 1], [dur, 0]], 'lin'));
    const y = resonate(x, sr, bodyModes('wood', f, rng, { t60: 0.05, bright: 0.7, detune: 0.03 }).concat(bodyModes('wood', f * 2.3, rng, { t60: 0.03 })));
    put(R, t, unit(y), gain);
}

/**
 * Voice: glottal source → formant bank → envelope. f0: breakpoints [[t, Hz]]; vowels: [[t, vowel]];
 * src: glottal options; vib / trem [rate, depth, delay]; drive: saturation.
 */
function voice(R, t, { dur, f0, vowels, shift = 1, bw = 1, src = {}, vib = null, trem = null, a = 0.03, r = 0.12, env = null, drive = 0, gain = 1 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const fc = curve(n, sr, f0, 'exp');
    if (vib) mul(fc, lfo(n, sr, vib[0], vib[1], { delay: vib[2] ?? 0 }));
    const s = glottal(n, sr, fc, rng, src);
    const y = formants(s, sr, vowels, { shift, bwScale: bw });
    const d = Math.min(0.08, Math.max(0.005, dur - a - r));
    const e = env ? curve(n, sr, env, 'lin') : envADSR(n, sr, { a, d, s: 0.85, hold: Math.max(0, dur - a - d - r), r });
    if (trem) mul(e, lfo(n, sr, trem[0], trem[1], { delay: trem[2] ?? 0 }));
    mul(y, e);
    unit(y);
    if (drive) {
        saturate(y, drive);
        dcBlock(y, sr, 20);
    }
    put(R, t, unit(y), gain);
}

/** Brass section note: detuned saws, brightness follows loudness, lip scoop, delayed vibrato. */
function brass(R, t, { f, dur, gain = 1, voices = 3, bright = 0.6, cents = 6, scoop = 0.035, vib = 0.006, mute = false, a = 0.035, r = 0.14, fall = 0 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur + r);
    const d = Math.min(0.22, Math.max(0.01, dur - a));
    const env = envADSR(n, sr, { a, d, s: 0.8, hold: Math.max(0, dur - a - d), r });
    const vibL = lfo(n, sr, 5 + rng(), vib, { delay: Math.min(0.3, dur * 0.4) });
    const fc = new Float32Array(n);
    const fallStart = dur - 0.25;
    for (let i = 0; i < n; i++) {
        const tt = i / sr;
        let ff = f * (1 - scoop * Math.exp(-tt / 0.035));
        if (fall && tt > fallStart) ff *= Math.pow(semi(-fall), Math.min(1, (tt - fallStart) / 0.3));
        fc[i] = ff * vibL[i];
    }
    const sum = new Float32Array(n);
    const fv = new Float32Array(n);
    for (let v = 0; v < voices; v++) {
        const det = voices > 1 ? semi(((v / (voices - 1)) * 2 - 1) * (cents / 100)) : 1;
        for (let i = 0; i < n; i++) fv[i] = fc[i] * det;
        mixInto(sum, saw(n, sr, fv, rng()), 0, 1 / voices);
    }
    const cut = new Float32Array(n);
    for (let i = 0; i < n; i++) cut[i] = 150 + f * (1 + (mute ? 2.5 : 10) * bright * env[i]);
    biquad(sum, sr, 'lowpass', cut, 0.9);
    biquad(sum, sr, 'lowpass', cut, 0.6);
    biquad(sum, sr, 'peak', mute ? 1500 : 1100, 1.2, mute ? 8 : 3);
    const breath = white(n, rng);
    biquad(breath, sr, 'bandpass', 1800, 0.8);
    const be = envPerc(n, sr, 0.005, 0.08);
    for (let i = 0; i < n; i++) sum[i] = sum[i] * env[i] + breath[i] * be[i] * 0.08 * bright;
    unit(sum);
    saturate(sum, 1.4);
    put(R, t, unit(sum), gain);
}

/** Drum: pitch-dropping fundamental + membrane overtones + stick/hand slap. kind: 'membrane' | 'timpani'. */
function drum(R, t, { f = 80, t60 = 0.5, bend = 1.6, gain = 1, slap = 0.3, kind = 'membrane', bright = 0.5 }) {
    const { sr, rng } = R;
    const n = ns(sr, t60 * 1.3 + 0.02);
    const body = sine(n, sr, curve(n, sr, [[0, f * bend], [0.045, f * 1.04], [t60, f]], 'exp'));
    mul(body, envPerc(n, sr, 0.0012, t60));
    const modes = bodyModes(kind, f, rng, { t60: t60 * 0.55, damping: 0.8, bright, detune: 0.015 }).slice(1);
    modal(body, sr, 0, modes, { gain: 0.35 });
    put(R, t, unit(body), gain);
    if (slap > 0) noiseHit(R, t, { dur: 0.04, color: 'pink', type: 'bandpass', f: 900 + 2200 * bright, q: 0.9, t60: 0.02, gain: gain * slap });
}

/** Bell: modal partials (church: hum, prime, tierce, quint, nominal...) with beating doublets + clapper. */
function bell(R, t, { f, kind = 'church', t60 = 2.5, gain = 1, bright = 0.65, doublet = 1.2, damping = 0.7, extra = 0, clapper = 0.25 }) {
    strike(R, t, { kind, f, t60, damping, bright, detune: 0.004, extra, doublet, attack: 0.0006, gain });
    if (clapper > 0) noiseHit(R, t, { dur: 0.02, type: 'bandpass', f: Math.min(9000, f * 4), q: 1, t60: 0.008, gain: gain * clapper });
}

/** Marimba-like mallet note. */
function mallet(R, t, f, gain = 1, t60 = 0.45) {
    strike(R, t, { kind: 'marimba', f, t60, damping: 1.1, bright: 0.55, detune: 0.003, attack: 0.0008, gain });
}

/** Glockenspiel / music-box note. */
function glock(R, t, f, gain = 1, t60 = 1.0) {
    strike(R, t, { kind: 'bar', f, t60, damping: 0.55, bright: 0.8, detune: 0.002, attack: 0.0003, gain });
}

/** Hammer on wood with a nail tink. */
function hammer(R, t, gain = 1, nailF = 2800) {
    const { rng } = R;
    strike(R, t, { kind: 'wood', f: rr(rng, 300, 420), t60: rr(rng, 0.05, 0.08), bright: 0.65, gain });
    strike(R, t, { kind: 'bar', f: nailF * rr(rng, 0.97, 1.03), t60: 0.05, bright: 0.9, gain: gain * 0.28 });
    noiseHit(R, t, { dur: 0.01, type: 'bandpass', f: 2500, q: 0.8, t60: 0.004, gain: gain * 0.35 });
}

/** Crash / swell cymbal: bright noise plus clangy plate modes. swell: reversed (rising) envelope. */
function cymbal(R, t, { t60 = 1.2, gain = 1, swell = 0 }) {
    const { sr, rng } = R;
    if (swell > 0) {
        noiseHit(R, t, { dur: swell, type: 'highpass', f: 3500, q: 0.6, gain, env: [[0, 0], [swell * 0.85, 0.7], [swell, 1]] });
        return;
    }
    noiseHit(R, t, { dur: t60 * 1.1, type: 'highpass', f: 4000, q: 0.5, a: 0.001, t60, gain });
    const y = new Float32Array(ns(sr, t60 * 0.9));
    modal(y, sr, 0, bodyModes('plate', rr(rng, 380, 460), rng, { t60: t60 * 0.6, damping: 0.2, bright: 1, extra: 10, detune: 0.05 }));
    put(R, t, unit(y), gain * 0.35);
}

/** Flute-ish tone: soft triangle + breath noise around the pitch, vibrato. */
function flute(R, t, { f, dur, gain = 1, breath = 0.2, vib = 0.007, a = 0.04, r = 0.08 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur + r);
    const fc = Array.isArray(f) ? curve(n, sr, f, 'exp') : new Float32Array(n).fill(f);
    mul(fc, lfo(n, sr, 5.2, vib, { delay: 0.12 }));
    const y = triangle(n, sr, fc);
    lp1(y, sr, (Array.isArray(f) ? f[0][1] : f) * 2.5);
    const b = white(n, rng);
    biquad(b, sr, 'bandpass', (Array.isArray(f) ? f[0][1] : f) * 2, 1.5);
    unit(b);
    for (let i = 0; i < n; i++) y[i] += b[i] * breath;
    const d = Math.min(0.1, Math.max(0.01, dur - a));
    mul(y, envADSR(n, sr, { a, d, s: 0.85, hold: Math.max(0, dur - a - d), r }));
    put(R, t, unit(y), gain);
}

/** Choir pad: two breathy voices per note, slow attack. */
function choir(R, t, { notes, dur, vowel = 'a', gain = 1, a = 0.25, r = 0.5, shift = 1 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur + r);
    const sum = new Float32Array(n);
    for (const f of notes) {
        for (let k = 0; k < 2; k++) {
            const fc = new Float32Array(n).fill(f * (k ? 1.004 : 0.997));
            mul(fc, lfo(n, sr, 4.8 + rng(), 0.01, { delay: 0.15, phase: rng() * 6 }));
            const s = glottal(n, sr, fc, rng, { jitter: 0.006, shimmer: 0.05, breath: 0.12, tilt: 0.35 });
            mixInto(sum, formants(s, sr, [[0, vowel]], { shift: shift * (f > 300 ? 1.1 : 1), count: 3 }), 0, 1);
        }
    }
    const d = Math.min(0.2, Math.max(0.01, dur - a));
    mul(sum, envADSR(n, sr, { a, d, s: 0.9, hold: Math.max(0, dur - a - d), r }));
    put(R, t, unit(sum), gain);
}

/** Crowd: many formant voices babbling (murmur) or shouting (roar, excite → 1), over a noise wash. */
function crowd(R, t, { dur, voices = 8, excite = 0.3, gain = 1 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const sum = new Float32Array(n);
    const vowelsAll = excite > 0.6 ? ['a', 'a', 'ae', 'o', 'e'] : ['a', 'e', 'i', 'o', 'u', 'ae', 'er', 'aw'];
    for (let v = 0; v < voices; v++) {
        const female = rng() < 0.45;
        const base = (female ? rr(rng, 180, 250) : rr(rng, 95, 145)) * (1 + excite * 0.5);
        const fc = wander(n, sr, rng, rr(rng, 2, 4));
        const lift = wander(n, sr, rng, 0.8);
        for (let i = 0; i < n; i++) fc[i] = base * (1 + 0.1 * fc[i] + excite * 0.12 * lift[i]);
        const path = [];
        for (let tt = 0; tt < dur; tt += rr(rng, 0.1, 0.22)) path.push([tt, pick(rng, vowelsAll)]);
        const s = glottal(n, sr, fc, rng, { jitter: 0.02, breath: 0.12 + excite * 0.1, tilt: 0.35 + excite * 0.4, rough: excite * 0.15 });
        const y = formants(s, sr, path, { shift: female ? 1.15 : 1, count: 3 });
        // syllables: gated amplitude, steadier when shouting
        const am = wander(n, sr, rng, rr(rng, 3.5, 6));
        const t0 = rr(rng, 0, dur * 0.3);
        const t1 = rr(rng, dur * 0.65, dur);
        for (let i = 0; i < n; i++) {
            const tt = i / sr;
            const g = Math.max(0, excite > 0.6 ? 0.6 + 0.4 * am[i] : am[i] + 0.2);
            const w = tt < t0 || tt > t1 ? 0 : Math.min(1, (tt - t0) / 0.08, (t1 - tt) / 0.12);
            y[i] *= g * g * w;
        }
        mixInto(sum, unit(y), 0, rr(rng, 0.4, 1));
    }
    const wash = pink(n, rng);
    biquad(wash, sr, 'bandpass', 600 + excite * 500, 0.7);
    mixInto(sum, unit(wash), 0, 0.25);
    put(R, t, unit(sum), gain);
}

/** Bird syllable: a sine chirp along a pitch path, with an optional trill. */
function chirp(R, t, { f, dur, gain = 1, trill = null, harm = 0.12 }) {
    const { sr } = R;
    const n = ns(sr, dur);
    const fc = curve(n, sr, f, 'exp');
    if (trill) mul(fc, lfo(n, sr, trill[0], trill[1]));
    const y = sine(n, sr, fc);
    if (harm) {
        for (let i = 0; i < n; i++) fc[i] *= 2;
        mixInto(y, sine(n, sr, fc), 0, harm);
    }
    mul(y, curve(n, sr, [[0, 0], [Math.min(0.006, dur * 0.2), 1], [dur * 0.7, 0.7], [dur, 0]], 'cos'));
    put(R, t, y, gain);
}

/** Buzzing fly: thin saw wandering in pitch, band-passed, fading in and out. */
function fly(R, t, { dur, f = 210, gain = 1 }) {
    const { sr, rng } = R;
    const n = ns(sr, dur);
    const fc = wander(n, sr, rng, 5);
    for (let i = 0; i < n; i++) fc[i] = f * (1 + 0.08 * fc[i]);
    const y = saw(n, sr, fc);
    biquad(y, sr, 'bandpass', f * 3, 1.2);
    const am = wander(n, sr, rng, 3);
    for (let i = 0; i < n; i++) am[i] = 0.6 + 0.4 * am[i];
    mul(y, am);
    mul(y, curve(n, sr, [[0, 0], [dur * 0.25, 1], [dur * 0.75, 1], [dur, 0]], 'cos'));
    put(R, t, unit(y), gain);
}

/** Saturates the whole render (normalised first so `amount` means the same everywhere). */
function drive(R, amount) {
    unit(R.out);
    saturate(R.out, amount);
}

// =============================================================================
// Cue table
// =============================================================================

const CUES = {};

/**
 * cue(id, category, variants, maxDur, render, extra)
 * extra: { loud (dB override), limit (soft-limit before normalising: lets punchy cues reach their
 * loudness), hp (Hz high-pass), param }.
 */
function cue(id, cat, variants, dur, render, extra = {}) {
    CUES[id] = { id, cat, variants, dur, render, ...extra };
}

// ---------------------------------------------------------------------- UI --
cue('click', 'ui', 4, 0.07, (R) => {
    const { rng } = R;
    strike(R, 0, { kind: 'wood', f: rr(rng, 1900, 2500), t60: rr(rng, 0.012, 0.02), bright: 0.9, damping: 0.4, gain: 0.8 });
    noiseHit(R, 0, { dur: 0.006, type: 'highpass', f: 3500, t60: 0.003, gain: 0.35 });
    thump(R, 0, { f0: 420, f1: 260, sweep: 0.01, t60: 0.015, gain: 0.3 });
}, { hp: 120 });

const TAB_PITCH = { genesis: 72, flora: 74, fauna: 71, myths: 67, cataclysm: 57, realms: 76 };
for (const [dom, m] of Object.entries(TAB_PITCH)) {
    cue(`tab.${dom}`, 'ui', 2, 0.7, (R) => {
        const f = mtof(m);
        if (dom === 'cataclysm') {
            strike(R, 0, { kind: 'plate', f: f * 0.5, t60: 0.6, damping: 0.4, bright: 0.5, extra: 4, gain: 0.8 });
            thump(R, 0, { f0: 110, f1: 70, t60: 0.12, gain: 0.5 });
            return;
        }
        mallet(R, 0, f, 1, 0.4);
        mallet(R, 0.045, f * 1.5, 0.45, 0.3);
        fmBell(R, 0.045, { f: f * 3, ratio: 3.5, index: 1, t60: 0.25, gain: 0.08 });
    }, { hp: 120 });
}

cue('dice', 'ui', 4, 0.6, (R) => {
    const { rng } = R;
    for (let d = 0; d < 2; d++) {
        let t = rr(rng, 0, 0.02) + d * 0.017;
        let amp = 1;
        let gap = rr(rng, 0.05, 0.08);
        const f = rr(rng, 1100, 1700);
        const hits = ri(rng, 5, 8);
        for (let k = 0; k < hits && t < 0.5; k++) {
            strike(R, t, { kind: 'wood', f: f * rr(rng, 0.9, 1.1), t60: rr(rng, 0.02, 0.04), bright: 0.85, gain: amp * 0.6 });
            tick(R, t, { f: 3500, dur: 0.003, gain: amp * 0.3 });
            t += gap * rr(rng, 0.7, 1.2);
            gap *= 0.78;
            amp *= rr(rng, 0.65, 0.85);
        }
    }
}, { hp: 150 });

cue('preset', 'ui', 3, 0.6, (R) => {
    const k = pick(R.rng, [0, 2, -3]);
    strike(R, 0, { kind: 'wood', f: rr(R.rng, 380, 460), t60: 0.05, bright: 0.6, gain: 0.5 });
    mallet(R, 0.02, mtof(67 + k), 0.7);
    mallet(R, 0.09, mtof(74 + k), 0.6);
}, { hp: 100 });

cue('save', 'ui', 2, 1.0, (R) => {
    const k = R.v ? 2 : 0;
    glock(R, 0, mtof(84 + k), 0.8, 0.8);
    glock(R, 0.09, mtof(91 + k), 0.7, 0.9);
    fmBell(R, 0.09, { f: mtof(96 + k), ratio: 3.5, index: 1, t60: 0.6, gain: 0.12 });
}, { hp: 150 });

cue('load', 'ui', 2, 0.8, (R) => {
    whoosh(R, 0, { dur: 0.4, f0: 350, f1: 2600, q: 1.2, peakAt: 0.6, gain: 0.6 });
    [67, 72, 76].forEach((m, i) => mallet(R, 0.12 + i * 0.06, mtof(m + (R.v ? 2 : 0)), 0.5));
}, { hp: 120 });

// ------------------------------------------------------------------- Tools --
cue('paint', 'tool', 6, 0.18, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.09, color: 'pink', type: 'bandpass', f: rr(rng, 500, 800), f1: rr(rng, 1200, 1800), q: 0.9, a: 0.008, t60: 0.06, gain: 0.7 });
    thump(R, 0.005, { f0: rr(rng, 230, 280), f1: 140, sweep: 0.04, t60: 0.05, gain: 0.45 });
    debris(R, 0.02, { count: ri(rng, 2, 4), spread: 0.08, mat: 'dirt', fLo: 1500, fHi: 4000, gain: 0.3 });
});

cue('fire', 'tool', 4, 0.6, (R) => {
    whoosh(R, 0, { dur: 0.3, f0: 600, f1: 2400, q: 0.8, peakAt: 0.25, gain: 0.8 });
    rumble(R, 0.02, { dur: 0.5, f: 500, gain: 0.5, a: 0.04, t60: 0.4, rate: 8, depth: 0.6, color: 'pink' });
    crackle(R, 0.03, { dur: 0.45, rate: 50, gain: 0.6 });
});

// ------------------------------------------------------------------ Combat --
cue('hit', 'combat', 6, 0.2, (R) => {
    const { rng } = R;
    thump(R, 0, { f0: rr(rng, 220, 280), f1: rr(rng, 110, 130), sweep: 0.03, t60: rr(rng, 0.04, 0.06), gain: 0.55, click: 0.12 });
    noiseHit(R, 0, { dur: 0.08, color: 'pink', type: 'bandpass', f: rr(rng, 700, 1100), q: 0.7, t60: 0.045, gain: 0.9 });
    noiseHit(R, 0.002, { dur: 0.03, type: 'bandpass', f: rr(rng, 1800, 2800), q: 1.2, t60: 0.015, gain: 0.6 });
    noiseHit(R, 0, { dur: 0.012, type: 'highpass', f: rr(rng, 2600, 3800), t60: 0.006, gain: rr(rng, 0.35, 0.7) }); // the crack
    if (R.v % 3 === 0) strike(R, rr(rng, 0.004, 0.018), { kind: 'plate', f: rr(rng, 700, 1100), t60: 0.09, bright: 0.7, extra: 3, gain: 0.3 }); // a buckle or a shield rim
    else strike(R, rr(rng, 0, 0.012), { kind: 'wood', f: rr(rng, 300, 560), t60: rr(rng, 0.03, 0.06), bright: 0.5, gain: 0.45 });
    if (R.v % 2) noiseHit(R, rr(rng, 0.05, 0.075), { dur: 0.06, color: 'pink', type: 'bandpass', f: rr(rng, 500, 900), q: 0.8, a: 0.008, t60: 0.05, gain: 0.3 }); // cloth and leather
}, { limit: true });

cue('sword', 'combat', 6, 0.8, (R) => {
    const { rng } = R;
    const f = rr(rng, 700, 1100);
    const modes = strike(R, 0, { kind: 'bar', f, t60: rr(rng, 0.5, 0.9), damping: 0.4, bright: 0.95, detune: 0.03, extra: 7, attack: 0.0003, amps: MODE_AMPS.bar, gain: 1 });
    strike(R, 0.003, { kind: 'bar', f: f * rr(rng, 0.75, 0.88), t60: 0.4, damping: 0.5, bright: 0.9, detune: 0.03, extra: 4, gain: 0.45 });
    scrape(R, 0.004, { dur: rr(rng, 0.06, 0.16), modes, gain: 0.35, rough: 0.6 });
    noiseHit(R, 0, { dur: 0.012, type: 'highpass', f: 2500, t60: 0.006, gain: 0.8 });
    thump(R, 0, { f0: 220, f1: 120, sweep: 0.02, t60: 0.04, gain: 0.25 });
}, { limit: true });

cue('bow', 'combat', 6, 0.5, (R) => {
    const { rng } = R;
    pluck(R, 0, { f: rr(rng, 95, 140), t60: 0.18, bright: 0.75, pick: 0.1, dur: 0.25, gain: 0.5 });
    strike(R, 0, { kind: 'wood', f: rr(rng, 260, 340), t60: 0.03, bright: 0.6, gain: 0.22 });
    const fly = rr(rng, 0.12, 0.2);
    whoosh(R, 0.015, { dur: fly, f0: rr(rng, 2600, 3200), f1: rr(rng, 900, 1200), q: 1.6, peakAt: 0.75, gain: 0.8, color: 'white' });
    // the arrow lands (the cue is placed at the target)
    const ti = 0.015 + fly;
    strike(R, ti, { kind: 'wood', f: rr(rng, 180, 260), t60: 0.05, bright: 0.5, gain: 0.6 });
    noiseHit(R, ti, { dur: 0.04, color: 'pink', type: 'lowpass', f: 1400, t60: 0.025, gain: 0.45 });
});

cue('cannon', 'combat', 4, 1.8, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.05, type: 'highpass', f: 1200, t60: 0.03, gain: 0.9 });
    thump(R, 0, { f0: rr(rng, 130, 160), f1: rr(rng, 45, 55), sweep: 0.12, t60: rr(rng, 0.35, 0.5), gain: 0.65 });
    noiseHit(R, 0.002, { dur: 0.6, color: 'pink', type: 'lowpass', f: 4000, f1: 300, q: 0.8, a: 0.002, t60: 0.45, gain: 0.9 });
    noiseHit(R, 0.003, { dur: 0.4, color: 'pink', type: 'bandpass', f: rr(rng, 450, 650), q: 0.8, a: 0.002, t60: 0.25, gain: 0.8 });
    rumble(R, 0.04, { dur: 1.5, f: 220, a: 0.08, t60: 1.0, gain: 0.35, rate: 4, depth: 0.4, color: 'pink' });
    echo(R.out, R.sr, { time: rr(rng, 0.22, 0.34), feedback: 0.25, mix: 0.3, damp: 0.6 });
    drive(R, 1.6);
}, { limit: true, loud: -18 });

cue('plasma', 'combat', 4, 0.4, (R) => {
    const { sr, rng } = R;
    const n = ns(sr, 0.3);
    const fc = curve(n, sr, [[0, rr(rng, 2200, 2800)], [0.22, rr(rng, 160, 220)]], 'exp');
    const idx = curve(n, sr, [[0, 5], [0.25, 0.3]], 'lin');
    const y = fm(n, sr, fc, 1.414, idx);
    mul(y, envPerc(n, sr, 0.002, 0.22));
    put(R, 0, y, 0.7);
    const half = fc.map((v) => v * 0.5);
    const s = saw(n, sr, half);
    biquad(s, sr, 'lowpass', curve(n, sr, [[0, 7000], [0.25, 400]], 'exp'), 5);
    mul(s, envPerc(n, sr, 0.002, 0.18));
    put(R, 0, unit(s), 0.35);
    crackle(R, 0, { dur: 0.15, rate: 300, fLo: 3000, fHi: 9000, gain: 0.3, snap: 0 });
});

cue('poison', 'combat', 4, 0.5, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.4, type: 'bandpass', f: rr(rng, 4500, 6000), q: 1.4, a: 0.02, t60: 0.3, gain: 0.7 });
    noiseHit(R, 0, { dur: 0.03, type: 'highpass', f: 2000, t60: 0.015, gain: 0.5 });
    const k = ri(rng, 2, 4);
    for (let i = 0; i < k; i++) bubble(R, rr(rng, 0.03, 0.3), { f: rr(rng, 300, 700), dur: rr(rng, 0.02, 0.04), rise: 0.6, gain: 0.35 });
});

cue('frost', 'combat', 4, 0.8, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.02, type: 'highpass', f: 3500, t60: 0.008, gain: 0.8 });
    strike(R, 0, { kind: 'handbell', f: rr(rng, 1800, 2400), t60: 0.3, bright: 1, extra: 3, gain: 0.5 });
    debris(R, 0.005, { count: ri(rng, 14, 22), spread: 0.4, shape: 1.8, mat: 'glass', fLo: 2500, fHi: 7000, gain: 0.8 });
});

// -------------------------------------------------------------------- Work --
cue('chop', 'work', 6, 0.35, (R) => {
    const { rng } = R;
    strike(R, 0, { kind: 'wood', f: rr(rng, 170, 240), t60: rr(rng, 0.06, 0.1), bright: 0.55, damping: 0.6, gain: 1 });
    noiseHit(R, 0, { dur: 0.05, color: 'pink', type: 'bandpass', f: rr(rng, 900, 1300), q: 1, t60: 0.03, gain: 0.7 });
    strike(R, 0, { kind: 'bar', f: rr(rng, 2400, 3000), t60: 0.04, bright: 0.9, gain: 0.12 });
    noiseHit(R, 0, { dur: 0.014, type: 'highpass', f: rr(rng, 2200, 3400), t60: 0.007, gain: 0.55 }); // the edge bites
    thump(R, 0.001, { f0: rr(rng, 130, 170), f1: rr(rng, 70, 90), sweep: 0.03, t60: rr(rng, 0.07, 0.11), gain: 0.4 }); // the trunk
    if (R.v % 3 === 2) creak(R, rr(rng, 0.09, 0.13), { dur: 0.14, f: rr(rng, 320, 460), gain: 0.14 });
    debris(R, 0.03, { count: ri(rng, 1, 4), spread: 0.14, mat: 'wood', fLo: 1200, fHi: 2500, gain: 0.3 });
}, { limit: true });

cue('mine', 'work', 6, 0.45, (R) => {
    const { rng } = R;
    strike(R, 0, { kind: 'bar', f: rr(rng, 2000, 2900), t60: rr(rng, 0.1, 0.18), bright: 0.95, extra: 2, gain: 0.6 });
    noiseHit(R, 0, { dur: 0.025, type: 'bandpass', f: rr(rng, 1800, 2800), q: 1.2, t60: 0.012, gain: 0.8 });
    strike(R, 0, { kind: 'stone', f: rr(rng, 300, 500), t60: 0.03, bright: 0.7, gain: 0.5 });
    debris(R, 0.04, { count: ri(rng, 3, 6), spread: 0.25, mat: 'stone', fLo: 1500, fHi: 4500, gain: 0.4 });
}, { limit: true });

cue('anvil', 'work', 4, 1.5, (R) => {
    const { rng } = R;
    const f = rr(rng, 950, 1250);
    const hit = (t, g) => {
        strike(R, t, { kind: 'bar', f, t60: rr(rng, 1.0, 1.4), damping: 0.3, bright: 1, detune: 0.02, extra: 6, amps: MODE_AMPS.bar, doublet: 2.5, gain: g });
        noiseHit(R, t, { dur: 0.015, type: 'highpass', f: 2500, t60: 0.006, gain: g * 0.6 });
        thump(R, t, { f0: 300, f1: 180, sweep: 0.02, t60: 0.03, gain: g * 0.2 });
    };
    hit(0, 1);
    if (R.v % 2) hit(rr(rng, 0.28, 0.34), 0.5);
}, { limit: true, loud: -21 });

cue('build', 'work', 4, 1.1, (R) => {
    const { rng } = R; // the last blows, then the beam settles into place
    const nail = rr(rng, 2300, 3000);
    hammer(R, 0, 0.7, nail);
    hammer(R, rr(rng, 0.15, 0.19), 0.85, nail * 1.04);
    hammer(R, rr(rng, 0.33, 0.39), 1, nail * 1.09);
    strike(R, 0.52, { kind: 'wood', f: rr(rng, 120, 170), t60: 0.16, bright: 0.45, damping: 0.6, gain: 0.8 });
    thump(R, 0.52, { f0: 120, f1: 65, sweep: 0.05, t60: 0.14, gain: 0.5 });
    debris(R, 0.56, { count: ri(rng, 3, 6), spread: 0.25, mat: 'wood', fLo: 900, fHi: 2400, gain: 0.25 });
}, { loud: -21 });

cue('construct', 'work', 4, 1.0, (R) => {
    const { rng } = R;
    const hits = ri(rng, 3, 4);
    const nail = rr(rng, 2400, 2800);
    let t = 0;
    for (let k = 0; k < hits; k++) {
        hammer(R, t, rr(rng, 0.7, 1), nail * (1 + 0.04 * k));
        t += rr(rng, 0.16, 0.22);
    }
    if (R.v % 2 === 0) strike(R, t, { kind: 'wood', f: rr(rng, 120, 160), t60: 0.12, bright: 0.5, gain: 0.6 });
}, { limit: true });

cue('collapse', 'impact', 3, 2.2, (R) => {
    const { rng } = R;
    creak(R, 0, { dur: 0.25, rate0: 35, rate1: 90, f: rr(rng, 250, 350), gain: 0.45 });
    const tc = 0.22;
    noiseHit(R, tc, { dur: 0.06, type: 'highpass', f: 1500, t60: 0.03, gain: 0.8 });
    strike(R, tc, { kind: 'wood', f: rr(rng, 400, 600), t60: 0.08, bright: 0.8, gain: 0.6 });
    thump(R, tc + 0.05, { f0: 100, f1: 40, sweep: 0.15, t60: 0.4, gain: 0.8, click: 0.1 });
    debris(R, tc + 0.03, { count: 30, spread: 1.3, shape: 1.9, mat: 'stone', fLo: 500, fHi: 3000, gain: 0.9 });
    debris(R, tc + 0.03, { count: 12, spread: 0.9, shape: 1.6, mat: 'wood', fLo: 300, fHi: 1200, gain: 0.8 });
    rumble(R, tc, { dur: 1.6, f: 400, a: 0.05, t60: 1.1, gain: 0.5, rate: 6, depth: 0.5, color: 'pink' });
}, { limit: true, loud: -16 });

cue('splash', 'work', 4, 1.0, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.05, type: 'bandpass', f: 2500, q: 0.6, t60: 0.03, gain: 0.8 });
    noiseHit(R, 0.005, { dur: 0.35, color: 'pink', type: 'bandpass', f: 1600, f1: 500, q: 0.8, a: 0.01, t60: 0.25, gain: 0.7 });
    scatter(rng, ri(rng, 18, 30), 0.01, 0.5, (t) => bubble(R, t, { f: rr(rng, 500, 1800), dur: rr(rng, 0.01, 0.035), rise: rr(rng, 0.3, 0.9), gain: rr(rng, 0.1, 0.35) }), 1.5);
    scatter(rng, ri(rng, 6, 12), 0.2, 0.75, (t) => bubble(R, t, { f: rr(rng, 1800, 4000), dur: rr(rng, 0.004, 0.01), rise: 0.5, gain: rr(rng, 0.05, 0.15) }));
}, { loud: -20 });

cue('village', 'civ', 3, 1.9, (R) => {
    const k = pick(R.rng, [0, 2, -2]);
    hammer(R, 0, 0.6);
    hammer(R, 0.14, 0.7);
    [67, 72, 76, 79].forEach((m, i) => mallet(R, 0.3 + i * 0.09, mtof(m + k), 0.6, 0.6));
    brass(R, 0.3, { f: mtof(48 + k), dur: 1.0, voices: 2, bright: 0.25, gain: 0.3, a: 0.12 });
    brass(R, 0.3, { f: mtof(55 + k), dur: 1.0, voices: 2, bright: 0.25, gain: 0.25, a: 0.12 });
});

// ------------------------------------------------------------------ Powers --
cue('rain', 'power', 4, 0.7, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.7, color: 'pink', type: 'bandpass', f: rr(rng, 2200, 3000), q: 0.5, env: [[0, 0], [0.12, 1], [0.45, 0.8], [0.7, 0]], gain: 0.5 });
    scatter(rng, ri(rng, 120, 170), 0.02, 0.62, (t) => {
        if (rng() < 0.55) bubble(R, t, { f: rr(rng, 1500, 4800), dur: rr(rng, 0.003, 0.01), rise: rr(rng, 0.4, 1.2), gain: rr(rng, 0.05, 0.25) });
        else tick(R, t, { f: rr(rng, 2500, 7000), dur: rr(rng, 0.001, 0.003), gain: rr(rng, 0.05, 0.3) });
    });
}, { loud: -22 });

cue('acid', 'power', 4, 0.55, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.5, type: 'highpass', f: 3000, q: 0.7, env: [[0, 0], [0.03, 1], [0.25, 0.6], [0.5, 0]], gain: 0.4 });
    crackle(R, 0, { dur: 0.45, rate: 220, fLo: 2500, fHi: 9000, gain: 0.8, snap: 0.05 });
    for (let i = 0; i < 4; i++) bubble(R, rr(rng, 0.02, 0.35), { f: rr(rng, 900, 2200), dur: 0.012, rise: 0.8, gain: 0.2 });
}, { loud: -22 });

cue('lightning', 'impact', 3, 3.2, (R) => {
    const { rng } = R;
    scatter(rng, ri(rng, 8, 14), 0, 0.06, (t) => noiseHit(R, t, { dur: rr(rng, 0.004, 0.012), type: 'highpass', f: rr(rng, 1200, 3000), t60: rr(rng, 0.003, 0.01), gain: rr(rng, 0.5, 1) }), 1.2);
    noiseHit(R, 0.005, { dur: 0.35, type: 'bandpass', f: 3000, f1: 1200, q: 0.6, a: 0.002, t60: 0.2, gain: 0.6 });
    thump(R, 0.01, { f0: 110, f1: 38, sweep: 0.2, t60: 0.8, gain: 0.8 });
    const rolls = ri(rng, 3, 5);
    let t = 0.08;
    for (let k = 0; k < rolls; k++) {
        rumble(R, t, { dur: rr(rng, 0.8, 1.6), f: rr(rng, 280, 520), a: rr(rng, 0.05, 0.15), t60: rr(rng, 0.7, 1.4), gain: rr(rng, 0.5, 1) * (1 - k * 0.12), rate: 8, depth: 0.7, color: 'pink' });
        t += rr(rng, 0.25, 0.5);
    }
    rumble(R, 0.05, { dur: 3.0, f: 110, a: 0.3, t60: 2.4, gain: 0.6, rate: 2, depth: 0.5 });
}, { limit: true });

function explosion(R, s) {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.06, type: 'highpass', f: 900, t60: 0.035, gain: 1 });
    noiseHit(R, 0.002, { dur: 0.7 * s, color: 'pink', type: 'lowpass', f: 5000, f1: 300, q: 0.9, a: 0.002, t60: 0.5 * s, gain: 1 });
    noiseHit(R, 0.004, { dur: 0.6 * s, color: 'pink', type: 'bandpass', f: rr(rng, 500, 800), q: 0.7, a: 0.003, t60: 0.35 * s, gain: 0.9 });
    thump(R, 0, { f0: 110, f1: 32, sweep: 0.25, t60: 0.5 * s, gain: 0.65 });
    debris(R, 0.06, { count: Math.round(12 * s * s), spread: 0.6 + 0.5 * s, shape: 1.7, mat: 'stone', fLo: 400, fHi: 2800, gain: 0.55 });
    if (s > 1) debris(R, 0.08, { count: Math.round(6 * s), spread: 0.8 * s, shape: 1.5, mat: 'wood', fLo: 250, fHi: 900, gain: 0.45 });
    if (s > 1.4) debris(R, 0.1, { count: 5, spread: 1.0, shape: 1.3, mat: 'metal', fLo: 1200, fHi: 3000, gain: 0.25 });
    rumble(R, 0.05, { dur: 1.2 + 1.2 * s, f: 220, a: 0.1, t60: 0.9 * s, gain: 0.45, rate: 3, depth: 0.5, color: 'pink' });
    if (s > 1.4) echo(R.out, R.sr, { time: rr(rng, 0.3, 0.42), feedback: 0.2, mix: 0.25, damp: 0.7 });
    drive(R, 1.3 + 0.4 * s);
}
const EXPLOSION_TIERS = { s: 0.8, m: 1.2, l: 1.7 };
for (const [k, s] of Object.entries(EXPLOSION_TIERS)) {
    cue(`explosion.${k}`, 'impact', 3, 1.2 + 1.3 * s, (R) => explosion(R, s), { limit: true, loud: -14 + (s - 1.2) * 4 });
}

cue('quake', 'impact', 3, 2.3, (R) => {
    const { sr, rng } = R;
    const env = [[0, 0], [0.25, 1], [1.2, 0.8], [2.1, 0]];
    rumble(R, 0, { dur: 2.1, f: 110, env, gain: 0.9, rate: 6, depth: 0.6 });
    tone(R, 0, { f: rr(rng, 34, 42), dur: 2.1, env, trem: [rr(rng, 5, 8), 0.5], gain: 0.4 });
    const n = ns(sr, 2.1);
    const g = brown(n, rng);
    const fg = rr(rng, 300, 420);
    biquad(g, sr, 'bandpass', fg, 1.6);
    biquad(g, sr, 'bandpass', fg, 1.6);
    const am = wander(n, sr, rng, 22);
    const e = curve(n, sr, env, 'lin');
    for (let i = 0; i < n; i++) g[i] *= Math.max(0, 0.35 + 0.8 * am[i]) * e[i];
    put(R, 0, unit(g), 0.65);
    const cracks = ri(rng, 3, 5);
    for (let k = 0; k < cracks; k++) {
        const t = rr(rng, 0.1, 1.6);
        strike(R, t, { kind: 'stone', f: rr(rng, 200, 500), t60: 0.06, bright: 0.7, gain: 0.45 });
        noiseHit(R, t, { dur: 0.03, type: 'bandpass', f: rr(rng, 900, 2000), q: 0.9, t60: 0.015, gain: 0.4 });
    }
    debris(R, 0.2, { count: 14, spread: 1.6, shape: 1, mat: 'stone', fLo: 600, fHi: 2200, gain: 0.25 });
}, { limit: true });

cue('heal', 'power', 3, 1.7, (R) => {
    const { rng } = R;
    const root = mtof(pick(rng, [72, 74, 77]));
    for (const st of [0, 4, 7]) {
        for (const d of [0.997, 1.003]) tone(R, 0, { f: root * semi(st) * d, dur: 1.4, env: [[0, 0], [0.18, 1], [0.6, 0.8], [1.4, 0]], gain: 0.12 });
    }
    [0, 4, 7, 12, 16].forEach((st, i) => fmBell(R, 0.05 + i * 0.07, { f: root * semi(st + 12), ratio: 3.5, index: 1.4, t60: 1.1, gain: 0.3, detune: rr(rng, -0.002, 0.002) }));
    whoosh(R, 0, { dur: 0.6, f0: 800, f1: 4000, q: 2, peakAt: 0.6, gain: 0.25 });
    sparkle(R, 0.1, { count: 10, spread: 1.0, fLo: 3000, fHi: 7000, gain: 0.25 });
});

cue('plague', 'power', 3, 1.4, (R) => {
    const { rng } = R;
    const f = rr(rng, 88, 110);
    const env = [[0, 0], [0.3, 1], [0.9, 0.8], [1.3, 0]];
    for (const d of [1, 1.025, 1.46]) tone(R, 0, { wave: 'saw', f: f * d, dur: 1.3, env, lp: 650, gain: 0.3 });
    tone(R, 0.1, { f: 200, dur: 1.0, env: [[0, 0], [0.3, 1], [1, 0]], gain: 0.06 });
    tone(R, 0.1, { f: 212, dur: 1.0, env: [[0, 0], [0.3, 1], [1, 0]], gain: 0.06 });
    scatter(rng, ri(rng, 12, 20), 0.05, 1.1, (t) => bubble(R, t, { f: rr(rng, 120, 420), dur: rr(rng, 0.03, 0.08), rise: rr(rng, 0.5, 1.4), gain: rr(rng, 0.25, 0.6) }));
    for (let k = 0; k < 2; k++) fly(R, rr(rng, 0, 0.3), { dur: rr(rng, 0.7, 1.0), f: rr(rng, 180, 240), gain: 0.2 });
});

cue('meteor', 'power', 3, 1.2, (R) => {
    const { rng } = R;
    const env = [[0, 0], [0.3, 0.4], [1.0, 1], [1.12, 0]];
    tone(R, 0, { f: [[0, rr(rng, 2200, 2800)], [1.1, rr(rng, 300, 420)]], dur: 1.12, env, gain: 0.3 });
    noiseHit(R, 0, { dur: 1.12, type: 'bandpass', f: 3000, f1: 500, q: 8, env, gain: 0.5 });
    noiseHit(R, 0, { dur: 1.12, color: 'pink', type: 'lowpass', f: 400, f1: 2000, q: 0.7, env, gain: 0.8 });
    crackle(R, 0.2, { dur: 0.9, rate: 30, gain: 0.2 });
});

cue('nova', 'impact', 2, 3.8, (R) => {
    const { sr, rng } = R;
    const tc = 0.5;
    const n = ns(sr, tc);
    const fc = curve(n, sr, [[0, 180], [tc, 1400]], 'exp');
    const y = fm(n, sr, fc, 1.5, curve(n, sr, [[0, 1], [tc, 6]], 'lin'));
    mul(y, curve(n, sr, [[0, 0], [tc * 0.9, 1], [tc, 0]], 'lin'));
    put(R, 0, y, 0.35);
    whoosh(R, 0, { dur: tc, f0: 400, f1: 6000, q: 1.5, peakAt: 0.95, gain: 0.5 });
    noiseHit(R, tc, { dur: 0.06, type: 'highpass', f: 1000, t60: 0.04, gain: 1 });
    thump(R, tc, { f0: 90, f1: 26, sweep: 0.35, t60: 1.4, gain: 1 });
    noiseHit(R, tc, { dur: 1.2, color: 'pink', type: 'lowpass', f: 4000, f1: 150, a: 0.002, t60: 0.9, gain: 1 });
    rumble(R, tc + 0.05, { dur: 3.0, f: 110, a: 0.1, t60: 2.2, gain: 0.7, rate: 2.5 });
    [0, 7, 12, 16, 19].forEach((st, i) => fmBell(R, tc + 0.05 + i * 0.03, { f: mtof(72 + st) * rr(rng, 0.995, 1.005), ratio: 2, index: 1.2, t60: 2.2, gain: 0.2 }));
    drive(R, 1.6);
}, { limit: true });

cue('ufo', 'power', 3, 1.5, (R) => {
    const { rng } = R;
    const f = rr(rng, 140, 180);
    const env = [[0, 0], [0.2, 1], [1.1, 1], [1.45, 0]];
    tone(R, 0, { f, dur: 1.45, env, vib: [7, 0.02], trem: [8, 0.4], gain: 0.4 });
    tone(R, 0, { f: f * 1.5 + 2, dur: 1.45, env, trem: [8, 0.4], gain: 0.25 });
    tone(R, 0, { f: [[0, rr(rng, 450, 550)], [0.5, rr(rng, 800, 900)], [1.0, rr(rng, 550, 650)], [1.45, rr(rng, 700, 850)]], dur: 1.45, env, vib: [6.5, 0.015], gain: 0.35 });
    noiseHit(R, 0, { dur: 1.45, color: 'pink', type: 'bandpass', f: 300, q: 3, env, gain: 0.25 });
});

cue('crabzilla', 'power', 3, 2.0, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.85, 1.15);
    const f0 = [[0, 70 * k], [0.25, 95 * k], [1.0, 85 * k], [1.7, 55 * k]];
    const vowels = [[0, 'o'], [0.25, 'a'], [1.1, 'aw'], [1.7, 'u']];
    voice(R, 0.05, { dur: 1.7, f0, vowels, shift: 0.55, src: { rough: 0.6, sub: 0.5, jitter: 0.05, breath: 0.3, tilt: 0.85 }, a: 0.08, r: 0.4, drive: 2.5, gain: 1 });
    voice(R, 0.05, { dur: 1.7, f0: f0.map(([t, f]) => [t, f * 1.5]), vowels, shift: 0.75, src: { rough: 0.3, jitter: 0.04, breath: 0.2, tilt: 0.7 }, a: 0.1, r: 0.4, gain: 0.35 });
    for (let c = 0; c < 3; c++) strike(R, rr(rng, 0, 0.04) + c * 0.09, { kind: 'wood', f: rr(rng, 900, 1400), t60: 0.025, bright: 0.9, gain: 0.35 });
    rumble(R, 0.1, { dur: 1.6, f: 100, a: 0.2, t60: 1.2, gain: 0.4 });
});

cue('golem', 'power', 4, 1.0, (R) => {
    const { rng } = R;
    thump(R, 0, { f0: rr(rng, 85, 100), f1: 38, sweep: 0.12, t60: 0.3, gain: 0.6, click: 0.2 });
    noiseHit(R, 0, { dur: 0.1, color: 'pink', type: 'bandpass', f: rr(rng, 500, 800), q: 0.7, t60: 0.07, gain: 1 });
    strike(R, 0, { kind: 'stone', f: rr(rng, 220, 320), t60: 0.08, bright: 0.7, gain: 0.7 });
    debris(R, 0.03, { count: ri(rng, 6, 10), spread: 0.4, shape: 1.6, mat: 'stone', fLo: 700, fHi: 2500, gain: 0.45 });
    rumble(R, 0.02, { dur: 0.8, f: 200, t60: 0.45, gain: 0.35, color: 'pink' });
}, { limit: true });

function phoenixCry(R, t, gain = 1, len = 0.7) {
    const { rng } = R;
    const k = rr(R.rng, 0.9, 1.1);
    voice(R, t, {
        dur: len, f0: [[0, 1700 * k], [0.1 * len, 2300 * k], [len, 1450 * k]], vowels: [[0, 'i'], [0.5 * len, 'e']], shift: 2.1,
        src: { rough: 0.3, jitter: 0.03, breath: 0.25, tilt: 0.6 }, vib: [rr(rng, 20, 28), 0.03], a: 0.02, r: 0.2, gain,
    });
}

cue('phoenixRebirth', 'power', 2, 2.2, (R) => {
    whoosh(R, 0, { dur: 0.8, f0: 300, f1: 3000, q: 0.9, peakAt: 0.8, gain: 0.8 });
    crackle(R, 0.3, { dur: 1.2, rate: 40, gain: 0.35 });
    phoenixCry(R, 0.55, 0.8, 0.9);
    [69, 73, 76, 81].forEach((m, i) => fmBell(R, 0.6 + i * 0.08, { f: mtof(m + 12), ratio: 3.5, index: 1.5, t60: 1.4, gain: 0.3 }));
});

cue('spawn', 'creature', 4, 0.5, (R) => {
    const { rng } = R;
    bubble(R, 0, { f: rr(rng, 380, 520), dur: 0.05, rise: 1.4, gain: 0.8 });
    pluck(R, 0.01, { f: rr(rng, 520, 700), t60: 0.25, bright: 0.8, gain: 0.35 });
    sparkle(R, 0.03, { count: 5, spread: 0.3, fLo: 2500, fHi: 5000, gain: 0.3 });
});

// --------------------------------------------------------------- Creatures --
cue('sheep', 'creature', 5, 0.8, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.88, 1.12);
    const dur = rr(rng, 0.5, 0.72);
    voice(R, 0, {
        dur, f0: [[0, 300 * k], [0.08, 335 * k], [dur * 0.7, 310 * k], [dur, 270 * k]], vowels: [[0, 'e'], [0.1, 'ae'], [dur * 0.6, 'a']],
        shift: 1.3, src: { jitter: 0.025, breath: 0.12, tilt: 0.6, rough: 0.12 }, vib: [rr(rng, 6.5, 8), 0.05], trem: [rr(rng, 6.5, 8), 0.45, 0.06], a: 0.03, r: 0.12,
    });
});

cue('wolf', 'creature', 4, 2.2, (R) => {
    const { rng } = R;
    const howl = (t, k, dur, gain) => voice(R, t, {
        dur, f0: [[0, 380 * k], [0.28, 560 * k], [dur * 0.65, 600 * k], [dur, 450 * k]], vowels: [[0, 'u'], [0.3, 'o'], [dur * 0.7, 'o'], [dur, 'u']],
        shift: 1, src: { jitter: 0.006, breath: 0.07, tilt: 0.15, shimmer: 0.04 }, vib: [5, 0.01, 0.3], a: 0.12, r: 0.35, gain,
    });
    howl(0, rr(rng, 0.9, 1.08), rr(rng, 1.4, 1.8), 1);
    if (R.v === 3) howl(0.45, rr(rng, 1.15, 1.3), 1.3, 0.55);
});

cue('bear', 'creature', 4, 1.0, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.85, 1.15);
    voice(R, 0, {
        dur: 0.85, f0: [[0, 90 * k], [0.3, 112 * k], [0.85, 72 * k]], vowels: [[0, 'aw'], [0.5, 'o'], [0.85, 'u']], shift: 0.7,
        src: { rough: 0.5, sub: 0.3, jitter: 0.05, breath: 0.3, tilt: 0.7 }, trem: [rr(rng, 15, 22), 0.4], a: 0.06, r: 0.25, drive: 2,
    });
});

cue('deer', 'creature', 4, 0.4, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.85, 1.15);
    voice(R, 0, {
        dur: rr(rng, 0.25, 0.35), f0: [[0, 900 * k], [0.05, 1000 * k], [0.3, 650 * k]], vowels: [[0, 'i'], [0.2, 'e']], shift: 1.6,
        src: { breath: 0.3, tilt: 0.4, jitter: 0.02 }, a: 0.015, r: 0.1,
    });
});

cue('boar', 'creature', 5, 0.6, (R) => {
    const { rng } = R;
    const grunts = ri(rng, 2, 3);
    let t = 0;
    for (let g = 0; g < grunts; g++) {
        const d = rr(rng, 0.08, 0.13);
        const f = rr(rng, 100, 135);
        voice(R, t, { dur: d, f0: [[0, f], [d, f * 0.75]], vowels: [[0, 'o'], [d, 'u']], shift: 0.9, src: { rough: 0.6, breath: 0.35, tilt: 0.7, jitter: 0.05 }, a: 0.01, r: 0.04, gain: rr(rng, 0.7, 1) });
        t += d + rr(rng, 0.06, 0.12);
    }
    noiseHit(R, t, { dur: 0.06, type: 'bandpass', f: 1200, q: 1.5, a: 0.01, t60: 0.04, gain: 0.35 });
});

cue('fox', 'creature', 5, 0.5, (R) => {
    const { rng } = R;
    const yips = ri(rng, 2, 3);
    let t = 0;
    for (let y = 0; y < yips; y++) {
        const k = rr(rng, 0.9, 1.1);
        voice(R, t, { dur: 0.09, f0: [[0, 700 * k], [0.03, 1100 * k], [0.09, 750 * k]], vowels: [[0, 'a'], [0.09, 'e']], shift: 1.5, src: { breath: 0.15, tilt: 0.6, rough: 0.15 }, a: 0.008, r: 0.03 });
        t += rr(rng, 0.12, 0.17);
    }
});

cue('chicken', 'creature', 5, 1.0, (R) => {
    const { rng } = R;
    const clucks = ri(rng, 3, 5);
    let t = 0;
    for (let c = 0; c < clucks; c++) {
        const f = rr(rng, 380, 460);
        voice(R, t, { dur: rr(rng, 0.05, 0.07), f0: [[0, f], [0.06, f * 0.85]], vowels: [[0, 'o'], [0.06, 'u']], shift: 1.5, src: { rough: 0.3, breath: 0.2, tilt: 0.6 }, a: 0.006, r: 0.02, gain: rr(rng, 0.6, 0.9) });
        t += rr(rng, 0.1, 0.14);
    }
    if (R.v % 2 === 0) {
        voice(R, t + 0.02, { dur: 0.3, f0: [[0, 600], [0.05, 950], [0.3, 800]], vowels: [[0, 'a'], [0.3, 'aw']], shift: 1.6, src: { rough: 0.25, breath: 0.2, tilt: 0.7 }, a: 0.01, r: 0.08 });
    }
});

cue('penguin', 'creature', 4, 0.9, (R) => {
    const { rng } = R;
    const honks = ri(rng, 2, 3);
    let t = 0;
    for (let h = 0; h < honks; h++) {
        const k = rr(rng, 0.9, 1.1);
        const d = h === honks - 1 ? 0.28 : 0.14;
        voice(R, t, { dur: d, f0: [[0, 380 * k], [d * 0.6, 430 * k], [d, 360 * k]], vowels: [[0, 'ae'], [d, 'a']], shift: 1.15, src: { rough: 0.35, tilt: 0.9, breath: 0.1 }, a: 0.01, r: 0.05 });
        t += d + 0.04;
        if (h < honks - 1) voice(R, t, { dur: 0.05, f0: [[0, 900], [0.05, 1100]], vowels: [[0, 'i']], shift: 1.4, src: { breath: 0.5, tilt: 0.3 }, a: 0.01, r: 0.02, gain: 0.3 });
        t += 0.07;
    }
});

cue('slime', 'creature', 5, 0.45, (R) => {
    const { rng } = R;
    const n = ri(rng, 2, 3);
    for (let i = 0; i < n; i++) bubble(R, i * rr(rng, 0.05, 0.09), { f: rr(rng, 160, 340), dur: 0.07, rise: 1.5, gain: 0.8 });
    noiseHit(R, 0, { dur: 0.2, color: 'pink', type: 'bandpass', f: 500, f1: 1500, q: 3, a: 0.01, t60: 0.12, gain: 0.7 });
    tone(R, 0, { f: rr(rng, 180, 240), dur: 0.25, vib: [18, 0.2], a: 0.005, t60: 0.15, gain: 0.35 });
});

cue('dragon', 'creature', 3, 2.0, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.88, 1.12);
    const f0 = [[0, 70 * k], [0.2, 95 * k], [0.9, 80 * k], [1.4, 55 * k]];
    const vowels = [[0, 'o'], [0.2, 'a'], [1.0, 'aw'], [1.4, 'u']];
    voice(R, 0, { dur: 1.45, f0, vowels, shift: 0.6, src: { rough: 0.5, sub: 0.5, jitter: 0.05, breath: 0.35, tilt: 0.85 }, a: 0.08, r: 0.35, drive: 2, gain: 1 });
    voice(R, 0.02, { dur: 1.4, f0: f0.map(([t, f]) => [t, f * 1.5]), vowels, shift: 0.8, src: { rough: 0.3, breath: 0.3, tilt: 0.75 }, a: 0.1, r: 0.3, gain: 0.4 });
    whoosh(R, 0.9, { dur: 0.9, f0: 700, f1: 1900, q: 0.8, peakAt: 0.3, gain: 0.4 });
    crackle(R, 1.0, { dur: 0.7, rate: 35, gain: 0.2 });
}, { loud: -19 });

cue('phoenix', 'creature', 4, 0.9, (R) => {
    phoenixCry(R, 0, 1, rr(R.rng, 0.55, 0.8));
    crackle(R, 0.05, { dur: 0.5, rate: 30, gain: 0.25 });
});

cue('kraken', 'creature', 3, 2.0, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.85, 1.15);
    voice(R, 0, {
        dur: 1.6, f0: [[0, 40 * k], [0.6, 55 * k], [1.6, 35 * k]], vowels: [[0, 'u'], [0.6, 'o'], [1.6, 'u']], shift: 0.45,
        src: { rough: 0.4, sub: 0.6, breath: 0.5, tilt: 0.4 }, a: 0.2, r: 0.5, drive: 1.6,
    });
    scatter(rng, 30, 0.1, 1.7, (t) => bubble(R, t, { f: rr(rng, 100, 400), dur: rr(rng, 0.03, 0.08), rise: 0.8, gain: rr(rng, 0.1, 0.35) }));
    rumble(R, 0, { dur: 1.9, f: 500, env: [[0, 0], [0.4, 1], [1.9, 0]], rate: 2, depth: 0.7, color: 'pink', gain: 0.35 });
}, { loud: -19 });

cue('demon', 'creature', 4, 1.1, (R) => {
    const { sr, rng } = R;
    const k = rr(rng, 0.85, 1.15);
    const f0 = [[0, 65 * k], [0.3, 85 * k], [0.9, 60 * k]];
    voice(R, 0, { dur: 0.95, f0, vowels: [[0, 'aw'], [0.5, 'er'], [0.95, 'u']], shift: 0.6, src: { rough: 0.7, sub: 0.6, breath: 0.3, tilt: 0.8 }, a: 0.05, r: 0.3, drive: 2.5 });
    voice(R, 0.02, { dur: 0.9, f0: f0.map(([t, f]) => [t, f * 4.24]), vowels: [[0, 'i'], [0.9, 'e']], shift: 1.1, src: { rough: 0.4, breath: 0.5, tilt: 0.6 }, a: 0.08, r: 0.3, gain: 0.3 });
    const n = R.out.length;
    const ring = sine(n, sr, rr(rng, 26, 34));
    for (let i = 0; i < n; i++) R.out[i] *= 0.65 + 0.35 * ring[i];
});

cue('magicChime', 'creature', 4, 1.2, (R) => {
    const { rng } = R;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const root = 79 + pick(rng, [0, 2, 5]);
    const notes = ri(rng, 3, 5);
    let idx = ri(rng, 0, 2);
    for (let i = 0; i < notes; i++) {
        const f = mtof(root + scale[Math.min(scale.length - 1, idx)]);
        fmBell(R, i * rr(rng, 0.06, 0.09), { f, ratio: 3.5, index: 1.2, t60: 0.8, gain: 0.5 });
        fmBell(R, i * 0.075 + 0.004, { f: f * 1.004, ratio: 3.5, index: 0.8, t60: 0.7, gain: 0.25 });
        idx += ri(rng, 1, 2);
    }
    sparkle(R, 0.05, { count: 6, spread: 0.6, fLo: 4000, fHi: 8000, gain: 0.25 });
});

// ----------------------------------------------------------------- Ambient --
cue('birds', 'ambient', 6, 0.9, (R) => {
    const { rng } = R;
    const k = rr(rng, 0.9, 1.12);
    switch (R.v) {
        case 0: // two-note whistle
            chirp(R, 0, { f: [[0, 3000 * k], [0.15, 2950 * k]], dur: 0.16 });
            chirp(R, 0.22, { f: [[0, 2500 * k], [0.18, 2400 * k]], dur: 0.18 });
            break;
        case 1: { // trill
            const n = ri(rng, 10, 16);
            for (let i = 0; i < n; i++) chirp(R, i * 0.032, { f: [[0, 4200 * k], [0.022, 3200 * k]], dur: 0.024, gain: 0.7 + 0.3 * Math.sin(i / 3) });
            break;
        }
        case 2: // warble
            chirp(R, 0, { f: [[0, 2600 * k], [0.25, 3100 * k], [0.5, 2800 * k]], dur: 0.5, trill: [rr(rng, 22, 30), 0.12] });
            break;
        case 3: // upward chirps
            for (let i = 0; i < 4; i++) chirp(R, i * rr(rng, 0.09, 0.12), { f: [[0, 2000 * k], [0.05, 3500 * k]], dur: 0.055 });
            break;
        case 4: // chick-a-dee
            chirp(R, 0, { f: [[0, 4200 * k], [0.03, 3600 * k]], dur: 0.035 });
            chirp(R, 0.07, { f: [[0, 4000 * k], [0.03, 3400 * k]], dur: 0.035 });
            for (let i = 0; i < 3; i++) chirp(R, 0.16 + i * 0.1, { f: [[0, 2300 * k], [0.08, 2200 * k]], dur: 0.08, trill: [60, 0.04], gain: 0.8 });
            break;
        default: // dove coo
            voice(R, 0, { dur: 0.6, f0: [[0, 420 * k], [0.2, 470 * k], [0.6, 380 * k]], vowels: [[0, 'u']], shift: 1.2, src: { tilt: 0.1, breath: 0.15 }, a: 0.08, r: 0.2 });
    }
}, { hp: 300 });

cue('cricket', 'ambient', 6, 0.75, (R) => {
    const { sr, rng } = R;
    const insects = ri(rng, 2, 3); // one near, the others answering further off
    for (let c = 0; c < insects; c++) {
        const f = rr(rng, 3900, 5000);
        const at = c === 0 ? 0 : rr(rng, 0.14, 0.42);
        const gap = rr(rng, 0.044, 0.056);
        const level = c === 0 ? 1 : rr(rng, 0.2, 0.5);
        const pulses = ri(rng, 3, 5);
        for (let p = 0; p < pulses; p++) {
            const d = rr(rng, 0.016, 0.022);
            const n = ns(sr, d);
            const y = sine(n, sr, f);
            const am = sine(n, sr, rr(rng, 250, 320));
            for (let i = 0; i < n; i++) y[i] *= 0.55 + 0.45 * am[i];
            mul(y, curve(n, sr, [[0, 0], [0.003, 1], [d - 0.004, 0.8], [d, 0]], 'cos'));
            put(R, at + p * gap, y, level);
        }
    }
}, { hp: 1500 });

cue('crackle', 'ambient', 6, 0.08, (R) => {
    const { rng } = R;
    const f = rr(rng, 1500, 6000);
    tick(R, 0, { f, q: rr(rng, 0.7, 1.5), dur: rr(rng, 0.002, 0.006), gain: 1 });
    if (R.v % 2) modal(R.out, R.sr, 0, [{ f: f * 0.6, a: 0.25, t60: 0.02 }, { f: f * 1.3, a: 0.15, t60: 0.012 }]);
    noiseHit(R, 0, { dur: 0.04, color: 'pink', type: 'lowpass', f: 500, t60: 0.025, gain: 0.25 });
}, { hp: 200 });

cue('waves', 'ambient', 4, 2.3, (R) => {
    const { rng } = R;
    const env = [[0, 0], [0.7, 1], [1.0, 0.85], [2.2, 0]];
    noiseHit(R, 0, { dur: 2.2, color: 'pink', type: 'bandpass', f: 300, f1: 700, q: 0.7, env, gain: 0.8 });
    noiseHit(R, 0.55, { dur: 1.4, type: 'highpass', f: 2500, q: 0.6, env: [[0, 0], [0.25, 1], [1.4, 0]], gain: 0.25 });
    crackle(R, 0.6, { dur: 1.0, rate: 60, fLo: 3000, fHi: 8000, gain: 0.12, snap: 0 });
    rumble(R, 0, { dur: 2.2, f: 150, env, gain: 0.5 });
}, { loud: -27 });

cue('wind', 'ambient', 4, 2.3, (R) => {
    const { sr, rng } = R;
    const dur = 2.2;
    const n = ns(sr, dur);
    const env = curve(n, sr, [[0, 0], [0.6, 1], [1.2, 0.8], [dur, 0]], 'cos');
    for (let b = 0; b < 2; b++) {
        const y = pink(n, rng);
        const fw = wander(n, sr, rng, 0.8);
        const base = rr(rng, 500, 900);
        for (let i = 0; i < n; i++) fw[i] = base * (1 + 0.35 * fw[i]);
        biquad(y, sr, 'bandpass', fw, b ? 5 : 1.5);
        mul(y, env);
        put(R, 0, unit(y), b ? 0.35 : 0.7);
    }
    rumble(R, 0, { dur, f: 160, env: [[0, 0], [0.6, 1], [dur, 0]], gain: 0.3, color: 'pink' });
}, { loud: -28 });

// ------------------------------------------------------------- Civilisation --
cue('coronation', 'event', 3, 2.6, (R) => {
    const { rng } = R;
    const k = pick(rng, [0, 2, -2]);
    const m = (x) => mtof(x + k);
    const motif = R.v === 1
        ? [[0, 67, 0.1], [0.11, 72, 0.1], [0.22, 76, 0.1], [0.33, 79, 0.3], [0.66, 76, 0.12], [0.8, 79, 0.9]]
        : [[0, 67, 0.09], [0.1, 67, 0.09], [0.2, 67, 0.09], [0.32, 72, 0.28], [0.62, 76, 0.18], [0.82, 79, 0.9]];
    for (const [t, note, d] of motif) brass(R, t, { f: m(note), dur: d, bright: 0.8, gain: 0.8, a: 0.02 });
    brass(R, 0.82, { f: m(72), dur: 0.9, bright: 0.65, gain: 0.5 });
    brass(R, 0.82, { f: m(64), dur: 0.9, bright: 0.55, gain: 0.45 });
    drum(R, 0, { kind: 'timpani', f: m(43), t60: 0.8, bend: 1.1, slap: 0.15, gain: 0.6 });
    drum(R, 0.82, { kind: 'timpani', f: m(36), t60: 1.2, bend: 1.1, slap: 0.15, gain: 0.8 });
    cymbal(R, 0.82, { t60: 1.4, gain: 0.35 });
});

cue('proclaim', 'civ', 3, 1.1, (R) => {
    const k = pick(R.rng, [0, 2, -3]);
    brass(R, 0, { f: mtof(67 + k), dur: 0.2, bright: 0.7, gain: 0.8 });
    brass(R, 0.22, { f: mtof(74 + k), dur: 0.55, bright: 0.75, gain: 0.9 });
    drum(R, 0.22, { f: 140, t60: 0.15, bend: 1.3, slap: 0.4, gain: 0.35 });
});

cue('funeral', 'event', 2, 3.8, (R) => {
    const { rng } = R;
    const f = rr(rng, 110, 130);
    bell(R, 0, { f: f * 2, t60: 4, doublet: 1.5, gain: 1, bright: 0.5 });
    bell(R, 1.45, { f: f * 2, t60: 3.5, doublet: 1.5, gain: 0.8, bright: 0.5 });
    for (const st of [0, 3, 7]) brass(R, 0.1, { f: f * semi(st - 12), dur: 2.6, bright: 0.2, voices: 2, a: 0.5, r: 0.8, gain: 0.25 });
}, { loud: -18 });

cue('warhorn', 'event', 3, 2.2, (R) => {
    const { sr, rng } = R;
    const f = mtof(pick(rng, [43, 45, 46]));
    const dur = rr(rng, 1.3, 1.6);
    brass(R, 0, { f, dur, voices: 3, bright: 0.6, cents: 9, scoop: 0.12, vib: 0.004, a: 0.12, r: 0.3, fall: 2, gain: 1 });
    brass(R, 0, { f: f * 0.5, dur, voices: 2, bright: 0.4, scoop: 0.1, a: 0.15, r: 0.3, fall: 2, gain: 0.35 });
    biquad(R.out, sr, 'peak', 450, 1.5, 5);
    noiseHit(R, 0, { dur: dur + 0.2, color: 'pink', type: 'bandpass', f: 600, q: 0.8, env: [[0, 0], [0.15, 1], [dur, 0.6], [dur + 0.2, 0]], gain: 0.12 });
    drive(R, 1.5);
});

cue('wardrums', 'civ', 4, 1.7, (R) => {
    const { rng } = R;
    const patterns = [
        [[0, 1], [0.2, 0.6], [0.4, 0.85], [0.5, 0.6], [0.7, 1]],
        [[0, 1], [0.15, 0.5], [0.3, 0.5], [0.45, 1], [0.75, 0.9], [0.9, 0.7]],
        [[0, 1], [0.24, 0.8], [0.48, 1], [0.6, 0.6], [0.72, 0.6], [0.84, 1]],
        [[0, 1], [0.3, 1], [0.45, 0.5], [0.6, 1], [0.9, 1]],
    ];
    const f = rr(rng, 62, 80);
    for (const [t, acc] of patterns[R.v % patterns.length]) {
        const tt = t + rr(rng, -0.008, 0.008);
        drum(R, tt, { f: f * rr(rng, 0.97, 1.03), t60: 0.55, bend: 1.7, slap: 0.55, bright: 0.6, gain: acc });
        if (acc < 0.7) strike(R, tt, { kind: 'wood', f: rr(rng, 700, 900), t60: 0.03, bright: 0.8, gain: 0.25 });
    }
}, { limit: true, loud: -18 });

cue('peace', 'event', 2, 2.2, (R) => {
    const k = R.v ? 2 : 0;
    const m = (x) => mtof(x + k);
    for (const n of [53, 57, 60]) brass(R, 0, { f: m(n), dur: 0.6, bright: 0.3, voices: 2, a: 0.08, gain: 0.35 });
    for (const n of [48, 55, 60, 64]) brass(R, 0.6, { f: m(n), dur: 1.0, bright: 0.3, voices: 2, a: 0.08, r: 0.4, gain: 0.35 });
    bell(R, 0.6, { kind: 'handbell', f: m(84), t60: 1.6, doublet: 0, clapper: 0.1, gain: 0.35 });
    [60, 64, 67, 72].forEach((n, i) => pluck(R, 0.62 + i * 0.07, { f: m(n), t60: 1.2, bright: 0.55, gain: 0.3 }));
}, { loud: -18 });

cue('coup', 'civ', 3, 1.3, (R) => {
    const { rng } = R;
    const f = rr(rng, 900, 1100);
    const strikes = ri(rng, 5, 7);
    for (let i = 0; i < strikes; i++) bell(R, i * 0.085, { kind: 'handbell', f: i % 2 ? f * 1.06 : f, t60: 0.5, doublet: 0, clapper: 0.4, gain: 0.7 - i * 0.05 });
    brass(R, 0, { f: rr(rng, 98, 110), dur: 0.6, bright: 0.5, voices: 2, a: 0.02, gain: 0.5 });
    brass(R, 0, { f: rr(rng, 98, 110) * semi(1), dur: 0.6, bright: 0.5, voices: 2, a: 0.02, gain: 0.35 });
});

cue('rebellion', 'event', 3, 1.9, (R) => {
    const { rng } = R;
    crowd(R, 0, { dur: 1.8, voices: 10, excite: 0.9, gain: 1 });
    for (let c = 0; c < ri(rng, 2, 3); c++) {
        const t = rr(rng, 0.2, 1.2);
        strike(R, t, { kind: 'bar', f: rr(rng, 700, 1100), t60: 0.4, bright: 0.95, extra: 4, gain: 0.35 });
    }
    drum(R, 0, { f: 70, t60: 0.5, bend: 1.6, slap: 0.3, gain: 0.5 });
}, { loud: -18 });

cue('betrayal', 'event', 3, 2.3, (R) => {
    const { rng } = R;
    cymbal(R, 0, { swell: 0.45, gain: 0.35 });
    const root = mtof(pick(rng, [47, 48, 50]));
    for (const st of [0, 6, 13]) {
        tone(R, 0.45, { wave: 'saw', f: root * semi(st), dur: 1.6, env: [[0, 0], [0.02, 1], [0.2, 0.55], [1.6, 0]], lp: [[0, 3200], [1.6, 900]], vib: [5.5, 0.006, 0.1], gain: 0.3 });
    }
    thump(R, 0.45, { f0: 80, f1: 35, sweep: 0.2, t60: 0.9, gain: 0.8 });
}, { loud: -17 });

cue('refused', 'civ', 3, 0.9, (R) => {
    const { sr, rng } = R;
    const f = mtof(52 + R.v * 2) * rr(rng, 0.99, 1.01);
    const gap = rr(rng, 0.22, 0.3);
    const open = pick(rng, ['a', 'aw', 'o']);
    for (const [t, ff] of [[0, f], [gap, f * semi(-rr(rng, 1, 2))]]) {
        const d = t ? rr(rng, 0.35, 0.45) : 0.2;
        const n = ns(sr, d + 0.1);
        const s = saw(n, sr, ff);
        const y = formants(s, sr, [[0, 'u'], [d * 0.35, open], [d, 'u']], { shift: rr(rng, 0.85, 1), count: 3 });
        mul(y, envADSR(n, sr, { a: 0.02, d: 0.06, s: 0.8, hold: d - 0.08, r: 0.08 }));
        put(R, t, unit(y), 0.8);
    }
});

cue('decline', 'civ', 3, 1.5, (R) => {
    const k = R.v - 1;
    [[0, 67], [0.3, 65], [0.6, 62]].forEach(([t, n], i) => flute(R, t, { f: mtof(n + k + 12), dur: i === 2 ? 0.6 : 0.26, gain: 0.8 }));
});

cue('coins', 'civ', 5, 0.8, (R) => {
    const { rng } = R;
    noiseHit(R, 0, { dur: 0.05, color: 'pink', type: 'lowpass', f: 500, t60: 0.04, gain: 0.35 });
    scatter(rng, ri(rng, 8, 16), 0, 0.35, (t, k) => {
        const vel = (1 - k / 20) * rr(rng, 0.4, 1);
        strike(R, t, { kind: 'disc', f: rr(rng, 2500, 5500), t60: rr(rng, 0.15, 0.45), bright: 0.9, damping: 0.5, detune: 0.03, gain: vel * 0.5 });
    }, 1.4);
}, { loud: -20 });

cue('tradeBell', 'civ', 3, 1.5, (R) => {
    const f = rr(R.rng, 1200, 1500);
    bell(R, 0, { kind: 'handbell', f, t60: 1.0, doublet: 0.8, clapper: 0.3, gain: 1 });
    bell(R, 0.2, { kind: 'handbell', f, t60: 0.9, doublet: 0.8, clapper: 0.3, gain: 0.7 });
});

cue('shipBell', 'civ', 2, 2.3, (R) => {
    const f = rr(R.rng, 650, 800);
    bell(R, 0, { f, t60: 1.8, doublet: 1.2, bright: 0.7, gain: 1 });
    bell(R, 0.32, { f, t60: 1.7, doublet: 1.2, bright: 0.7, gain: 0.85 });
});

cue('festival', 'civ', 3, 1.9, (R) => {
    const { rng } = R;
    const pat = [[0, 1, 'd'], [0.18, 0.5, 't'], [0.27, 0.5, 't'], [0.45, 0.9, 'd'], [0.63, 0.5, 't'], [0.9, 1, 'd'], [1.08, 0.5, 't'], [1.17, 0.5, 't']];
    for (const [t, g, kind] of pat) {
        if (kind === 'd') drum(R, t, { f: 110, t60: 0.25, bend: 1.4, slap: 0.4, gain: g * 0.6 });
        else drum(R, t, { f: 320, t60: 0.08, bend: 1.2, slap: 0.8, bright: 0.9, gain: g * 0.45 });
        strike(R, t + 0.01, { kind: 'disc', f: rr(rng, 3500, 5000), t60: 0.15, bright: 1, detune: 0.05, gain: 0.25 });
    }
    const scale = [0, 2, 4, 7, 9, 12];
    let t = 0.05;
    const root = 76 + pick(rng, [0, 2, -3]);
    while (t < 1.4) {
        const d = pick(rng, [0.09, 0.09, 0.18]);
        flute(R, t, { f: mtof(root + pick(rng, scale)), dur: d, breath: 0.15, gain: 0.45, a: 0.015, r: 0.04 });
        t += d;
    }
    crowd(R, 0.2, { dur: 1.6, voices: 6, excite: 0.5, gain: 0.25 });
});

cue('wedding', 'event', 2, 2.8, (R) => {
    const { rng } = R;
    const tones = [79, 77, 76, 74].map((n) => mtof(n + pick(rng, [0, 0, 2])));
    const order = R.v === 1 ? [0, 2, 1, 3, 0, 1, 2, 3] : [0, 1, 2, 3, 0, 1, 2, 3];
    order.forEach((b, i) => bell(R, i * 0.21, { f: tones[b] * 0.5, t60: 1.8, doublet: 1, bright: 0.6, gain: i < 4 ? 0.8 : 0.65, clapper: 0.15 }));
}, { loud: -18 });

cue('birth', 'civ', 3, 1.2, (R) => {
    const k = [0, 2, 5][R.v];
    [84, 88, 91].forEach((n, i) => glock(R, i * 0.12, mtof(n + k), 0.6 - i * 0.05, 0.8));
    sparkle(R, 0.25, { count: 4, spread: 0.4, fLo: 4000, fHi: 7000, gain: 0.15 });
}, { loud: -23 });

cue('crowd', 'civ', 3, 1.7, (R) => {
    crowd(R, 0, { dur: 1.6, voices: 8, excite: 0.3, gain: 1 });
}, { loud: -21 });

cue('relic', 'event', 2, 2.2, (R) => {
    const { rng } = R;
    choir(R, 0, { notes: [mtof(45), mtof(52), mtof(57), mtof(61)], dur: 1.4, vowel: 'o', a: 0.35, r: 0.5, gain: 0.7 });
    bell(R, 0.05, { kind: 'handbell', f: rr(rng, 1800, 2400), t60: 1.6, doublet: 2, clapper: 0.1, gain: 0.6 });
    fmBell(R, 0.15, { f: mtof(88), ratio: 3.5, index: 1.5, t60: 1.4, gain: 0.3 });
    sparkle(R, 0.2, { count: 8, spread: 1.2, fLo: 3000, fHi: 7000, gain: 0.25 });
});

cue('scout', 'civ', 3, 1.0, (R) => {
    const { rng } = R;
    const k = pick(rng, [0, 2, 4]);
    brass(R, 0, { f: mtof(72 + k), dur: 0.14, bright: 0.45, voices: 1, a: 0.02, gain: 0.6 });
    brass(R, 0.16, { f: mtof(79 + k), dur: 0.35, bright: 0.5, voices: 1, a: 0.02, gain: 0.7 });
    scatter(rng, 14, 0.4, 0.8, (t) => tick(R, t, { f: rr(rng, 2000, 5000), q: 0.6, dur: rr(rng, 0.005, 0.02), gain: rr(rng, 0.1, 0.3) }));
}, { loud: -21 });

cue('techUp', 'event', 3, 1.4, (R) => {
    const { rng } = R;
    const k = pick(rng, [0, 2, 4]);
    [72, 76, 79, 84].forEach((n, i) => mallet(R, i * 0.06, mtof(n + k), 0.7, 0.5));
    glock(R, 0.26, mtof(91 + k), 0.6, 1.0);
    fmBell(R, 0.26, { f: mtof(96 + k), ratio: 3.5, index: 1.2, t60: 0.9, gain: 0.2 });
    strike(R, 0, { kind: 'bar', f: 3200, t60: 0.03, bright: 1, gain: 0.15 });
    strike(R, 0.05, { kind: 'bar', f: 3600, t60: 0.03, bright: 1, gain: 0.12 });
}, { loud: -18 });

cue('era', 'event', 2, 4.0, (R) => {
    const k = R.v ? 2 : 0;
    const m = (x) => mtof(x + k);
    // timpani roll crescendo into the downbeat
    for (let t = 0, i = 0; t < 0.78; t += 0.045, i++) drum(R, t, { kind: 'timpani', f: m(36) * (i % 2 ? 1.002 : 0.998), t60: 0.5, bend: 1.05, slap: 0.1, gain: 0.15 + 0.6 * (t / 0.8) });
    cymbal(R, 0, { swell: 0.8, gain: 0.3 });
    const tc = 0.8;
    drum(R, tc, { kind: 'timpani', f: m(36), t60: 1.6, bend: 1.1, slap: 0.2, gain: 1 });
    cymbal(R, tc, { t60: 2.0, gain: 0.45 });
    for (const n of [48, 55, 60, 64, 67]) brass(R, tc, { f: m(n), dur: 1.8, bright: 0.75, voices: 3, a: 0.05, r: 0.6, gain: 0.45 });
    choir(R, tc + 0.05, { notes: [m(60), m(64), m(67)], dur: 1.8, vowel: 'a', a: 0.3, r: 0.7, gain: 0.4 });
    bell(R, tc, { f: m(60), t60: 3, doublet: 1, bright: 0.6, gain: 0.35, clapper: 0.1 });
    sparkle(R, tc + 0.3, { count: 10, spread: 1.8, fLo: 3000, fHi: 7000, gain: 0.2 });
}, { limit: true, loud: -15 });

cue('season', 'event', 2, 2.6, (R) => {
    const { sr, rng } = R;
    const n = ns(sr, 2.4);
    const b = pink(n, rng);
    const fw = wander(n, sr, rng, 0.7);
    for (let i = 0; i < n; i++) fw[i] = 1000 * (1 + 0.4 * fw[i]);
    biquad(b, sr, 'bandpass', fw, 1.2);
    mul(b, curve(n, sr, [[0, 0], [0.5, 1], [1.4, 0.6], [2.4, 0]], 'cos'));
    put(R, 0, unit(b), 0.3);
    const scale = [0, 2, 4, 7, 9];
    const root = 81 + pick(rng, [0, 2, -2]);
    scatter(rng, ri(rng, 6, 9), 0.15, 1.9, (t) => {
        const f = mtof(root + pick(rng, scale) + pick(rng, [0, 12]));
        strike(R, t, { kind: 'bar', f, t60: rr(rng, 1.0, 1.6), damping: 0.4, bright: 0.6, detune: 0.004, gain: rr(rng, 0.25, 0.6) });
    });
}, { loud: -20 });

// ------------------------------------------------------------------- Folk --
/** One spoken syllable: consonant noise, then a voiced vowel gliding to the next. */
function syllable(R, t, { dur, f0, f1, from, to, shift, gain = 1, cons = 0.25 }) {
    const { rng } = R;
    if (cons > 0) noiseHit(R, t, { dur: rr(rng, 0.018, 0.04), type: 'bandpass', f: rr(rng, 1800, 5200), q: 1.1, a: 0.003, t60: 0.03, gain: gain * cons });
    voice(R, t + 0.012, {
        dur, f0: [[0, f0], [dur * 0.4, f0 * 1.06], [dur, f1]], vowels: [[0, from], [dur * 0.45, to], [dur, to]], shift,
        src: { jitter: 0.015, shimmer: 0.08, breath: 0.08, tilt: 0.42 }, a: 0.018, r: 0.05, gain,
    });
}

/**
 * A sentence of nobody's language: 4-7 syllables that fall in pitch, or rise at the end of a question.
 * who: 'man' | 'woman' | 'child'.
 */
function sentence(R, who) {
    const { rng } = R;
    const base = who === 'woman' ? rr(rng, 185, 225) : who === 'child' ? rr(rng, 270, 320) : rr(rng, 100, 135);
    const shift = who === 'woman' ? 1.16 : who === 'child' ? 1.32 : rr(rng, 0.94, 1.04);
    const vowels = ['a', 'e', 'i', 'o', 'u', 'ae', 'er', 'aw'];
    const n = ri(rng, 4, 7);
    const question = rng() < 0.35;
    let t = 0.01;
    for (let k = 0; k < n && t < 1.35; k++) {
        const u = k / (n - 1);
        const last = k === n - 1;
        const f = base * (1.12 - 0.22 * u + (question && last ? 0.3 : 0)) * rr(rng, 0.95, 1.07);
        const dur = rr(rng, 0.09, 0.17) * (last ? 1.5 : 1);
        syllable(R, t, {
            dur, f0: f, f1: f * (question && last ? 1.18 : 0.94), from: pick(rng, vowels), to: pick(rng, vowels), shift,
            gain: (rng() < 0.3 ? 1 : 0.7) * (1 - 0.25 * u), cons: rng() < 0.75 ? rr(rng, 0.12, 0.3) : 0,
        });
        t += dur + rr(rng, 0.015, 0.06) + (rng() < 0.12 ? 0.12 : 0);
    }
}

/** A few "ha"s, each lower, softer and a little later than the last. */
function laughter(R, who) {
    const { rng } = R;
    const base = who === 'woman' ? rr(rng, 270, 340) : who === 'child' ? rr(rng, 400, 500) : rr(rng, 150, 190);
    const shift = who === 'woman' ? 1.17 : who === 'child' ? 1.34 : 1;
    const vowel = pick(rng, who === 'child' ? ['e', 'i', 'ae'] : ['a', 'ae', 'e', 'o']);
    const n = who === 'child' ? ri(rng, 5, 8) : ri(rng, 4, 7);
    const pace = who === 'child' ? 0.8 : 1;
    let t = 0.01;
    for (let k = 0; k < n && t < 1.25; k++) {
        const f = base * Math.pow(0.95, k) * (k === 0 ? 1.12 : 1) * rr(rng, 0.97, 1.03);
        const dur = rr(rng, 0.075, 0.11) * pace;
        const g = Math.pow(0.88, k);
        noiseHit(R, t, { dur: 0.06, color: 'pink', type: 'bandpass', f: 1500 * shift, q: 0.7, a: 0.015, t60: 0.05, gain: 0.3 * g }); // the h
        voice(R, t + 0.03, { dur, f0: [[0, f * 1.08], [dur, f * 0.86]], vowels: [[0, vowel], [dur, 'er']], shift, src: { jitter: 0.02, breath: 0.22, tilt: 0.5 }, a: 0.012, r: 0.045, gain: g });
        t += rr(rng, 0.165, 0.205) * pace * (1 + 0.04 * k);
    }
}

for (const [who, variants] of [['man', 5], ['woman', 5], ['child', 4]]) {
    cue(`chatter.${who}`, 'folk', variants, 1.7, (R) => sentence(R, who), { hp: 110 });
    cue(`laugh.${who}`, 'folk', who === 'child' ? 4 : 3, 1.5, (R) => laughter(R, who), { hp: 130 });
}

cue('hammering', 'work', 5, 1.6, (R) => {
    const { rng } = R; // a carpenter somewhere in town: 3-6 uneven blows, one nail
    const n = ri(rng, 3, 6), nail = rr(rng, 2300, 3100), beat = rr(rng, 0.2, 0.27);
    for (let k = 0; k < n; k++) hammer(R, 0.005 + k * beat * rr(rng, 0.95, 1.05), rr(rng, 0.65, 1), nail * (1 + 0.03 * k));
}, { limit: true });

// Cues whose content sits well below 12 kHz render at 24 kHz: a quarter less memory and CPU, no
// audible loss (rumbles, roars, horns, big low bells, wind and surf).
const LOW_RATE = ['quake', 'wind', 'waves', 'kraken', 'dragon', 'crabzilla', 'bear', 'wolf', 'warhorn', 'funeral', 'wardrums', 'plague',
    'betrayal', 'peace', 'collapse', 'cannon', 'lightning', 'explosion.s', 'explosion.m', 'explosion.l', 'golem', 'ufo', 'crowd', 'rebellion'];
for (const id of LOW_RATE) CUES[id].rate = 24000;

// Never called by the game any more (the ambience beds replaced them): rendered on first use only.
for (const id of ['waves', 'wind']) CUES[id].lazy = true;

// =============================================================================
// Public API
// =============================================================================

/** Cue ids, in table order. */
export const CUE_IDS = Object.freeze(Object.keys(CUES));

/** Per-cue metadata the engine needs (category, variant count, max duration, loudness, playback gain, pitch spread). */
export const SFX_CUES = Object.freeze(Object.fromEntries(CUE_IDS.map((id) => {
    const c = CUES[id];
    const cat = CATEGORIES[c.cat];
    return [id, Object.freeze({
        id, cat: c.cat, variants: c.variants, dur: c.dur, rate: c.rate ?? SFX_SR, lazy: Boolean(c.lazy),
        loud: c.loud ?? cat.loud, mix: Math.pow(10, cat.mix / 20), pitchVar: c.pitchVar ?? cat.pitchVar,
    })];
})));

/** Warm-up order: the cues heard most often first (UI, combat, work, ambience), the rest after; lazy cues left out. */
export const WARM_ORDER = Object.freeze((() => {
    const first = ['click', 'hit', 'sword', 'bow', 'chop', 'mine', 'crackle', 'birds', 'cricket', 'paint', 'fire', 'build', 'construct',
        'sheep', 'chicken', 'wolf', 'deer', 'boar', 'fox', 'tradeBell', 'warhorn', 'peace', 'village', 'coins', 'tab.realms', 'preset', 'dice'];
    return first.concat(CUE_IDS.filter((id) => !first.includes(id))).filter((id) => !CUES[id].lazy);
})());

/** Seed of a cue variant (exposed for tests and tools). */
export function cueSeed(id, variant, seed = 0) {
    return hashSeed('sfx', id, variant, seed);
}

/**
 * Renders one variant of a cue: a mono Float32Array, normalised to its category loudness with peaks
 * at or below -1 dBFS. sr defaults to the cue's own rate (SFX_CUES[id].rate). Deterministic for
 * (id, variant, sr, seed).
 */
export function renderCue(id, variant = 0, { sr = 0, seed = 0 } = {}) {
    const c = CUES[id];
    if (c && !sr) sr = c.rate ?? SFX_SR;
    if (!c) throw new Error(`Unknown SFX cue: ${id}`);
    const v = ((variant % c.variants) + c.variants) % c.variants;
    const R = { sr, rng: mulberry32(cueSeed(id, v, seed)), v, out: new Float32Array(ns(sr, c.dur)) };
    c.render(R);
    return finish(R.out, sr, c);
}

/** Shared finishing chain: DC / rumble removal, fade-in, tail trim, soft limit, loudness. */
function finish(x, sr, c) {
    for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) x[i] = 0;
    dcBlock(x, sr, 15);
    if (c.hp) biquad(x, sr, 'highpass', c.hp, 0.7);
    fadeIn(x, sr, 0.0008);
    let y = trimTail(x, sr, { threshDb: -60 });
    if (c.limit) {
        unit(y);
        softLimit(y, 1, 0.45);
    }
    const target = c.loud ?? CATEGORIES[c.cat].loud;
    normalize(y, sr, { targetDb: target, ceilDb: -1.1 });
    y = y.length ? y : new Float32Array(1);
    return y;
}

/** Simple stereo preview: mono cue + a Freeverb tail (the engine uses its convolution send instead). */
export function previewWet(x, sr, send = 0.3) {
    const L = new Float32Array(x.length + ns(sr, 1.5));
    L.set(x);
    const Rr = L.slice();
    reverb(L, sr, { size: 0.75, damp: 0.4, mix: send * 2.2, predelay: 0.012, spread: 0 });
    reverb(Rr, sr, { size: 0.75, damp: 0.4, mix: send * 2.2, predelay: 0.012, spread: 23 });
    const p = Math.max(peak(L), peak(Rr));
    if (p > 0.89) {
        mul(L, 0.89 / p);
        mul(Rr, 0.89 / p);
    }
    return [L, Rr];
}
