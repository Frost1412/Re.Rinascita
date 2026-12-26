/**
 * Procedural instrument samples for the music sampler (pure: no Web Audio, Node-testable).
 *
 * Every instrument is rendered once, at a few root pitches, with sample-level DSP; the player
 * (audioMusic.js in the browser, tools/renderMusic.mjs offline) pitches a root sample to each note
 * with its playback rate and shapes it with a gain envelope.
 *
 *   plucked   extended Karplus-Strong: tuned fractional delay (all-pass), pick-position comb,
 *             loop low-pass, body resonances (lute, harp, dulcimer, plucked bass)
 *   wind      additive harmonics + band-passed breath noise, attack chiff, delayed vibrato
 *   pads      detuned band-limited (polyBLEP) saws through a low-pass (strings, synth pad),
 *             a glottal ensemble through vowel formants (choir "ah" / "oo"), filter-swept brass
 *   keys      two-operator FM electric piano
 *   mallets   modal synthesis (damped resonators): celesta, marimba, kalimba, bell, anvil, timpani
 *   drums     pitch-swept membranes + shaped noise: taiko, frame drum, snare, tabor, toms, kick,
 *             shaker, hats, cymbal, reverse swell
 *
 * Renders are generators that yield every few thousand samples, so the browser can spread them
 * over idle slices (no frame hitch); renderSync() runs one to completion (tests, offline render).
 * Each instrument renders from its own seeded generator, so a sample is identical on every run.
 */

/** Sample rate of every rendered instrument (the player resamples to the device rate). */
export const SYNTH_SR = 32000;

const TAU = Math.PI * 2;
const YIELD_MASK = 1023; // yield every 1024 samples (~0.02-0.2 ms of work)

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** Small fast seeded PRNG ([0, 1)). */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** FNV-1a hash of a string (seeds). */
export function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** RBJ biquad, transposed direct form II. */
class Biquad {
    constructor(type = 'lowpass', f = 1000, q = 0.707, sr = SYNTH_SR, gainDb = 0) {
        this.z1 = 0;
        this.z2 = 0;
        this.set(type, f, q, sr, gainDb);
    }

    set(type, f, q, sr, gainDb = 0) {
        const w = (TAU * clamp(f, 10, sr * 0.48)) / sr;
        const cs = Math.cos(w);
        const sn = Math.sin(w);
        const alpha = sn / (2 * q);
        let b0, b1, b2, a0, a1, a2;
        if (type === 'highpass') {
            b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2;
            a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha;
        } else if (type === 'bandpass') {
            b0 = alpha; b1 = 0; b2 = -alpha;
            a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha;
        } else if (type === 'peak') {
            const A = Math.pow(10, gainDb / 40);
            b0 = 1 + alpha * A; b1 = -2 * cs; b2 = 1 - alpha * A;
            a0 = 1 + alpha / A; a1 = -2 * cs; a2 = 1 - alpha / A;
        } else {
            b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2;
            a0 = 1 + alpha; a1 = -2 * cs; a2 = 1 - alpha;
        }
        this.b0 = b0 / a0;
        this.b1 = b1 / a0;
        this.b2 = b2 / a0;
        this.a1 = a1 / a0;
        this.a2 = a2 / a0;
        return this;
    }

    run(x) {
        const y = this.b0 * x + this.z1;
        this.z1 = this.b1 * x - this.a1 * y + this.z2;
        this.z2 = this.b2 * x - this.a2 * y;
        return y;
    }
}

/** Band-limited sawtooth step (polyBLEP correction). */
function blep(t, dt) {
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

// ---------------------------------------------------------------------------------------------
// Plucked strings: extended Karplus-Strong
// ---------------------------------------------------------------------------------------------

/** Excitation burst of n samples: shaped noise / soft finger / hammer, pick-position comb, no DC. */
function excitation(n, o, rnd) {
    const e = new Float32Array(n);
    const shape = o.shape ?? 'noise';
    const a = clamp(o.bright ?? 0.5, 0.02, 1); // one-pole low-pass coefficient (1 = raw noise)
    let lp = 0;
    for (let i = 0; i < n; i++) {
        let v = rnd() * 2 - 1;
        if (shape === 'soft') {
            v = v * 0.35 + Math.sin((Math.PI * i) / n) * 1.3;
        } else if (shape === 'hammer') {
            const w = Math.max(2, Math.floor(n * (o.hammer ?? 0.18)));
            const p = Math.floor(n * 0.2);
            const k = i - p;
            v = v * 0.25 + (k >= 0 && k < w ? 0.5 - 0.5 * Math.cos((TAU * k) / w) : 0) * 2;
        }
        lp += a * (v - lp);
        e[i] = lp;
    }
    const P = Math.max(1, Math.round(n * (o.pick ?? 0.13)));
    for (let i = n - 1; i >= P; i--) e[i] -= e[i - P] * 0.85;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += e[i];
    mean /= n;
    let peak = 1e-9;
    for (let i = 0; i < n; i++) {
        e[i] -= mean;
        peak = Math.max(peak, Math.abs(e[i]));
    }
    for (let i = 0; i < n; i++) e[i] /= peak;
    return e;
}

/**
 * One string, added into `out`. o: { t60 (s at the fundamental), stretch (loop low-pass 0..0.5,
 * 0.5 = darkest), detune (cents), gain, shape, bright, pick, hammer }.
 */
/** Loop low-pass mix so that content at 3 kHz falls 60 dB in t60hi seconds, whatever the pitch. */
function stretchFor(f, t60hi, sr) {
    const k = (1 - Math.pow(10, -60 / (t60hi * 10 * f))) / (2 * (1 - Math.cos((TAU * 3000) / sr)));
    return k >= 0.25 ? 0.5 : 0.5 - Math.sqrt(0.25 - k);
}
function* ksString(out, sr, f0, o, rnd) {
    const f = f0 * Math.pow(2, (o.detune ?? 0) / 1200);
    const S = o.t60hi ? stretchFor(f, o.t60hi, sr) : o.stretch ?? 0.5;
    const period = sr / f;
    let N = Math.floor(period - S - 0.15);
    if (N < 2) N = 2;
    const frac = period - S - N;
    const C = (1 - frac) / (1 + frac); // first-order all-pass fractional delay (tuning)
    const rho = Math.pow(10, -3 / (o.t60 * f)); // loop gain per period -> T60 at the fundamental
    const buf = excitation(N, o, rnd);
    const g = o.gain ?? 1;
    let idx = 0;
    let xPrev = 0;
    let apX = 0;
    let apY = 0;
    for (let i = 0; i < out.length; i++) {
        const x = buf[idx];
        const lp = (1 - S) * x + S * xPrev;
        xPrev = x;
        const ap = C * (lp - apY) + apX;
        apX = lp;
        apY = ap;
        buf[idx] = ap * rho;
        if (++idx === N) idx = 0;
        out[i] += x * g;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Body resonances: dry + band-passed modes (lute / guitar bowl). modes: [[f, q, gain], ...]. */
function* body(out, sr, modes, lowpass = 0) {
    const fs = modes.map(([f, q]) => new Biquad('bandpass', f, q, sr));
    const lp = lowpass ? new Biquad('lowpass', lowpass, 0.6, sr) : null;
    for (let i = 0; i < out.length; i++) {
        const x = out[i];
        let y = x;
        for (let k = 0; k < fs.length; k++) y += fs[k].run(x) * modes[k][2];
        out[i] = lp ? lp.run(y) : y;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

// ---------------------------------------------------------------------------------------------
// Sustained voices
// ---------------------------------------------------------------------------------------------

/** Flute / ocarina / recorder: harmonics + breath + chiff + delayed vibrato. */
function* wind(out, sr, f, o, rnd) {
    const harm = o.harm;
    const kMax = Math.max(1, Math.min(harm.length, Math.floor((sr * 0.45) / f)));
    const breath = new Biquad('bandpass', f, o.breathQ ?? 7, sr);
    const breath2 = new Biquad('bandpass', Math.min(sr * 0.4, f * 2), 4, sr);
    const air = new Biquad('highpass', Math.min(sr * 0.42, 2400), 0.7, sr);
    const chiffF = new Biquad('bandpass', Math.min(sr * 0.42, f * 3.2), 1.4, sr);
    const vibRate = (o.vibRate ?? 5.1) * (0.96 + rnd() * 0.08);
    let ph = 0;
    let vph = rnd() * TAU;
    const flPh = rnd() * TAU;
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const vd = (o.vib ?? 0.004) * smooth01((t - 0.18) / 0.55);
        const fr = f * (1 + vd * Math.sin(vph));
        vph += (TAU * vibRate) / sr;
        ph += fr / sr;
        if (ph >= 1) ph -= 1;
        let s = 0;
        for (let k = 0; k < kMax; k++) s += harm[k] * Math.sin(TAU * (k + 1) * ph);
        const nz = rnd() * 2 - 1;
        const flutter = 1 + 0.035 * Math.sin(TAU * 0.6 * t + flPh);
        const br = (breath.run(nz) * (o.breath ?? 0.2) + breath2.run(nz) * (o.breath ?? 0.2) * 0.4 + air.run(nz) * (o.air ?? 0.02)) * flutter;
        const env = 1 - Math.exp(-t / (o.rise ?? 0.04));
        const chiff = (o.chiff ?? 0.25) * Math.exp(-t / 0.03) * chiffF.run(nz);
        out[i] = (s * flutter + br) * env + chiff;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Detuned saw ensemble through a low-pass: strings (slow drift, bow noise) and synth pads (swept). */
function* sawEnsemble(out, sr, f, o, rnd) {
    const n = o.voices ?? 7;
    const spread = o.spread ?? 11; // cents, outermost voice
    const voices = [];
    for (let v = 0; v < n; v++) {
        const c = n === 1 ? 0 : o.players ? (v === 0 ? 0 : (rnd() + rnd() - 1) * spread) : (v / (n - 1) - 0.5) * 2 * spread + (rnd() - 0.5) * 2;
        voices.push({
            ph: rnd(),
            ratio: Math.pow(2, c / 1200),
            drRate: 0.15 + rnd() * 0.35,
            drPh: rnd() * TAU,
            g: o.players ? (v === 0 ? 2.4 : 0.62) : 1,
            vr: 5 + rnd() * 1.6, vp: rnd() * TAU, vd: (o.vib ?? 0) * (0.6 + 0.8 * rnd()),
            pulse: o.pulse && v % 3 === 1,
        });
    }
    const lp = new Biquad('lowpass', o.cutoff, o.q ?? 0.7, sr);
    const lp2 = new Biquad('lowpass', o.cutoff * 1.4, 0.6, sr);
    const hp = new Biquad('highpass', o.highpass ?? 60, 0.7, sr);
    const bow = new Biquad('bandpass', Math.min(sr * 0.4, 2800), 0.9, sr);
    const sweep = o.sweep ?? 0;
    const sweepRate = o.sweepRate ?? 0.5;
    const drift = (o.drift ?? 3) / 1200;
    const norm = 1 / Math.sqrt(n);
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        let s = 0;
        for (let v = 0; v < n; v++) {
            const vo = voices[v];
            const fr = f * vo.ratio * (1 + drift * Math.sin(TAU * vo.drRate * t + vo.drPh) + vo.vd * smooth01((t - 0.12) / 0.4) * Math.sin(TAU * vo.vr * t + vo.vp));
            const dt = fr / sr;
            vo.ph += dt;
            if (vo.ph >= 1) vo.ph -= 1;
            let x = 2 * vo.ph - 1 - blep(vo.ph, dt);
            if (vo.pulse) {
                let p2 = vo.ph + 0.5;
                if (p2 >= 1) p2 -= 1;
                x -= 2 * p2 - 1 - blep(p2, dt); // saw minus shifted saw = band-limited square
            }
            s += x * vo.g;
        }
        if (sweep && (i & 31) === 0) {
            const c = o.cutoff * (1 + sweep * Math.sin(TAU * sweepRate * t));
            lp.set('lowpass', c, o.q ?? 0.7, sr);
        }
        let y = lp2.run(lp.run(s * norm));
        y = hp.run(y);
        if (o.bow) y += bow.run(rnd() * 2 - 1) * o.bow;
        const env = 1 - Math.exp(-t / (o.rise ?? 0.12));
        out[i] = y * env;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Vowel formants (Hz, relative gain, bandwidth Hz). */
const VOWELS = Object.freeze({
    ah: [[760, 1, 80], [1150, 0.5, 90], [2650, 0.28, 120], [3400, 0.12, 140]],
    oo: [[340, 1, 60], [760, 0.32, 70], [2400, 0.08, 120]],
});

/** Choir: an ensemble of glottal (saw) voices with vibrato and jitter, through vowel formants. */
function* choir(out, sr, f, o, rnd) {
    const n = o.voices ?? 5;
    const voices = [];
    for (let v = 0; v < n; v++) {
        voices.push({
            ph: rnd(),
            ratio: Math.pow(2, ((rnd() - 0.5) * 2 * (o.spread ?? 9)) / 1200),
            vRate: 4.6 + rnd() * 1.4,
            vPh: rnd() * TAU,
            aPh: rnd() * TAU,
        });
    }
    const forms = VOWELS[o.vowel ?? 'ah'].map(([ff, g, bw]) => ({ f: new Biquad('bandpass', ff, ff / bw, sr), g }));
    const src = new Biquad('lowpass', 3200, 0.7, sr);
    const asp = new Biquad('highpass', 1800, 0.7, sr);
    const warm = new Biquad('lowpass', Math.min(1400, f * 3), 0.7, sr);
    const norm = 1 / Math.sqrt(n);
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const vd = 0.0045 * smooth01((t - 0.1) / 0.6);
        let s = 0;
        for (let v = 0; v < n; v++) {
            const vo = voices[v];
            const fr = f * vo.ratio * (1 + vd * Math.sin(TAU * vo.vRate * t + vo.vPh));
            const dt = fr / sr;
            vo.ph += dt;
            if (vo.ph >= 1) vo.ph -= 1;
            s += (2 * vo.ph - 1 - blep(vo.ph, dt)) * (1 + 0.12 * Math.sin(TAU * 0.9 * t + vo.aPh));
        }
        s = src.run(s * norm) + asp.run(rnd() * 2 - 1) * (o.breath ?? 0.05);
        let y = warm.run(s) * (o.body ?? 0.25);
        for (let k = 0; k < forms.length; k++) y += forms[k].f.run(s) * forms[k].g;
        const env = 1 - Math.exp(-t / 0.035);
        out[i] = y * env;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Soft brass section: lip scoop, filter that blooms on the attack then settles, late vibrato. */
function* brass(out, sr, f, o, rnd) {
    const n = 3;
    const vo = [];
    for (let v = 0; v < n; v++) vo.push({ ph: rnd(), ratio: Math.pow(2, ((v - 1) * 5 + (rnd() - 0.5) * 2) / 1200) });
    const lp = new Biquad('lowpass', f * 2, 1.1, sr);
    const lp2 = new Biquad('lowpass', 5200, 0.6, sr);
    const bright = o.bright ?? 1;
    const vibPh = rnd() * TAU;
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const scoop = Math.pow(2, (-0.35 * Math.exp(-t / 0.045)) / 12);
        const vib = 1 + 0.0035 * smooth01((t - 0.45) / 0.5) * Math.sin(TAU * 5.2 * t + vibPh);
        let s = 0;
        for (let v = 0; v < n; v++) {
            const fr = f * vo[v].ratio * scoop * vib;
            const dt = fr / sr;
            vo[v].ph += dt;
            if (vo[v].ph >= 1) vo[v].ph -= 1;
            s += 2 * vo[v].ph - 1 - blep(vo[v].ph, dt);
        }
        if ((i & 15) === 0) {
            const bloom = (1 - Math.exp(-t / 0.05)) * (0.55 + 0.45 * Math.exp(-t / 0.3));
            const c = Math.min(6000, f * (1.3 + 4.6 * bright * bloom) + 150);
            lp.set('lowpass', c, 1.1, sr);
        }
        let y = lp2.run(lp.run(s / n));
        y = Math.tanh(y * 1.6) * 0.8;
        const env = 1 - Math.exp(-t / 0.025);
        out[i] = y * env;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Two-operator FM electric piano with a tine "bark" and a gentle chorus pair. */
function* epiano(out, sr, f, o, rnd, midi) {
    const tau = clamp(1.6 * Math.pow(2, -(midi - 60) / 24), 0.5, 3.2);
    const pairs = [Math.pow(2, 1.6 / 1200), Math.pow(2, -1.6 / 1200)];
    const ph = [rnd(), rnd()];
    const mph = [rnd(), rnd()];
    let tph = rnd();
    const tine = 14 * f < sr * 0.45;
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const idx = 1.5 * Math.exp(-t / 0.5) + 0.25;
        let s = 0;
        for (let k = 0; k < 2; k++) {
            const fr = f * pairs[k];
            mph[k] += fr / sr;
            ph[k] += fr / sr;
            if (mph[k] >= 1) mph[k] -= 1;
            if (ph[k] >= 1) ph[k] -= 1;
            s += Math.sin(TAU * ph[k] + idx * Math.sin(TAU * mph[k]));
        }
        s *= 0.5;
        if (tine) {
            tph += (14 * f) / sr;
            if (tph >= 1) tph -= 1;
            s += 0.22 * Math.exp(-t / 0.03) * Math.sin(TAU * tph);
        }
        const env = Math.exp(-t / tau) * (1 - Math.exp(-t / 0.002));
        out[i] = s * env;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Synth bass: saw + sub through a closing low-pass, plucky decay. */
function* synthBass(out, sr, f, o, rnd) {
    let ph = rnd();
    let sph = 0;
    const lp = new Biquad('lowpass', f * 8, 1.4, sr);
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const dt = f / sr;
        ph += dt;
        if (ph >= 1) ph -= 1;
        sph += dt;
        if (sph >= 1) sph -= 1;
        if ((i & 15) === 0) lp.set('lowpass', Math.min(5000, f * (1.6 + 7 * Math.exp(-t / 0.12))), 1.4, sr);
        const s = lp.run(2 * ph - 1 - blep(ph, dt)) * 0.7 + Math.sin(TAU * sph) * 0.6;
        out[i] = s * Math.exp(-t / 0.9) * (1 - Math.exp(-t / 0.003));
        if ((i & YIELD_MASK) === 0) yield;
    }
}

// ---------------------------------------------------------------------------------------------
// Modal synthesis (mallets, bells, timpani)
// ---------------------------------------------------------------------------------------------

/**
 * Sum of exponentially decaying partials as 2-pole resonators, plus a mallet/strike noise.
 * partials: [[ratio, amp, t60], ...] (t60 in s); o: { mallet (noise gain), malletLp (Hz), malletDecay }.
 */
function* modal(out, sr, f, partials, o, rnd) {
    const ps = [];
    for (const [ratio, amp, t60] of partials) {
        const fr = f * ratio * (1 + (rnd() - 0.5) * 0.002);
        if (fr >= sr * 0.45) continue;
        const r = Math.pow(10, -3 / (t60 * sr));
        const th = (TAU * fr) / sr;
        // y[n] = 2 r cos(th) y[n-1] - r^2 y[n-2], started as amp * r^n * sin(n th + phi)
        const phi = rnd() * 0.6;
        ps.push({ a1: 2 * r * Math.cos(th), a2: r * r, y1: amp * Math.sin(phi), y2: amp * Math.sin(phi - th) / r });
    }
    const lp = new Biquad('lowpass', o.malletLp ?? 3000, 0.7, sr);
    const md = o.malletDecay ?? 0.004;
    const mg = o.mallet ?? 0.3;
    for (let i = 0; i < out.length; i++) {
        let s = 0;
        for (let k = 0; k < ps.length; k++) {
            const p = ps[k];
            const y = p.a1 * p.y1 - p.a2 * p.y2;
            p.y2 = p.y1;
            p.y1 = y;
            s += y;
        }
        const t = i / sr;
        if (t < md * 8) s += lp.run((rnd() * 2 - 1) * Math.exp(-t / md)) * mg;
        out[i] = s * (1 - Math.exp(-t / 0.0007));
        if ((i & YIELD_MASK) === 0) yield;
    }
}

// ---------------------------------------------------------------------------------------------
// Drums
// ---------------------------------------------------------------------------------------------

/**
 * Membrane: a pitch-swept body mode (+ an overtone) and band-passed noise.
 * o: { f0, f1 (Hz), sweep (s), t60, over (ratio), overAmp, overT60, noiseF, noiseQ, noiseAmp, noiseT,
 *      rumble (low noise amp), rumbleT }
 */
function* membrane(out, sr, o, rnd) {
    let ph = 0;
    let ph2 = rnd();
    const nf = new Biquad('bandpass', o.noiseF ?? 800, o.noiseQ ?? 1, sr);
    const rf = new Biquad('lowpass', 160, 0.7, sr);
    const k = 6.907755; // ln(1000)
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const fr = o.f1 + (o.f0 - o.f1) * Math.exp(-t / (o.sweep ?? 0.04));
        ph += fr / sr;
        if (ph >= 1) ph -= 1;
        ph2 += (fr * (o.over ?? 1.6)) / sr;
        if (ph2 >= 1) ph2 -= 1;
        let s = Math.sin(TAU * ph) * Math.exp((-k * t) / o.t60);
        if (o.overAmp) s += Math.sin(TAU * ph2) * o.overAmp * Math.exp((-k * t) / (o.overT60 ?? o.t60 * 0.5));
        const nz = rnd() * 2 - 1;
        if (o.noiseAmp) s += nf.run(nz) * o.noiseAmp * Math.exp(-t / (o.noiseT ?? 0.03));
        if (o.rumble) s += rf.run(nz) * o.rumble * Math.exp(-t / (o.rumbleT ?? 0.25));
        out[i] = s * (1 - Math.exp(-t / 0.0006));
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Snare / tabor: two shell modes + wire noise. */
function* snare(out, sr, o, rnd) {
    let p1 = 0;
    let p2 = 0;
    const hp = new Biquad('highpass', o.wireHp ?? 1400, 0.7, sr);
    const bp = new Biquad('bandpass', o.wireF ?? 4200, 0.8, sr);
    const k = 6.907755;
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const f1 = o.f * (1 + 0.25 * Math.exp(-t / 0.01));
        p1 += f1 / sr;
        if (p1 >= 1) p1 -= 1;
        p2 += (f1 * 1.78) / sr;
        if (p2 >= 1) p2 -= 1;
        const shell = (Math.sin(TAU * p1) + 0.5 * Math.sin(TAU * p2)) * Math.exp((-k * t) / (o.shellT60 ?? 0.18));
        const nz = rnd() * 2 - 1;
        const wires = (hp.run(nz) * 0.6 + bp.run(nz) * 0.7) * Math.exp((-k * t) / (o.wireT60 ?? 0.3));
        out[i] = (shell * (o.shell ?? 0.6) + wires) * (1 - Math.exp(-t / 0.0005));
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Metallic noise: six detuned square oscillators (hats, cymbal) + white noise, high-passed. */
function* metal(out, sr, o, rnd) {
    const base = o.base ?? 330;
    const ratios = [1, 1.483, 1.932, 2.546, 2.63, 3.897];
    const ph = ratios.map(() => rnd());
    const hp = new Biquad('highpass', o.hp ?? 7000, 0.7, sr);
    const pk = new Biquad('peak', o.peak ?? 9000, 1, sr, 4);
    const k = 6.907755;
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        let s = 0;
        for (let j = 0; j < 6; j++) {
            ph[j] += (base * ratios[j]) / sr;
            if (ph[j] >= 1) ph[j] -= 1;
            s += ph[j] < 0.5 ? 1 : -1;
        }
        s = s / 6 * (o.tone ?? 0.6) + (rnd() * 2 - 1) * (o.noise ?? 0.5);
        const env = Math.exp((-k * t) / o.t60) * (1 - Math.exp(-t / (o.attack ?? 0.0006)));
        out[i] = pk.run(hp.run(s)) * env;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Shaker: band-passed noise with a swish envelope and grain flutter. */
function* shaker(out, sr, o, rnd) {
    const bp = new Biquad('bandpass', o.f ?? 6200, 1.1, sr);
    const gr = new Biquad('lowpass', 300, 0.7, sr);
    for (let i = 0; i < out.length; i++) {
        const t = i / sr;
        const nz = rnd() * 2 - 1;
        const grain = 0.6 + 0.4 * Math.abs(gr.run(rnd() * 2 - 1)) * 6;
        const env = (1 - Math.exp(-t / 0.008)) * Math.exp(-t / (o.decay ?? 0.045));
        out[i] = bp.run(nz) * env * grain;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

// ---------------------------------------------------------------------------------------------
// Instrument table
// ---------------------------------------------------------------------------------------------

/**
 * kind: pitched (melodic; notes pitch a root sample) or perc (one sample, small pitch variation).
 * roots: rendered root notes (MIDI). range: playable notes. len(midi): seconds rendered.
 * loop: [start, end] seconds of the sustain loop (sustained voices; the sample stops at end).
 * env: playback envelope { attack, release } seconds. family: used for fallbacks and arrangement.
 * gain: trim on top of loudness matching (rendered samples are matched by their RMS).
 */
export const INSTRUMENTS = Object.freeze({
    lute: {
        kind: 'pitched', family: 'pluck', roots: [52, 64, 76], range: [43, 84], gain: 1,
        env: { attack: 0.002, release: 0.35 }, len: (m) => clamp(3.2 - (m - 50) * 0.04, 1.6, 3),
        *render(out, sr, f, rnd, m) {
            const t60 = clamp(2.6 - (m - 52) * 0.05, 0.9, 3.2);
            yield* ksString(out, sr, f, { t60, t60hi: 0.55, shape: 'noise', bright: 0.55, pick: 0.14, detune: -1.5, gain: 0.7 }, rnd);
            yield* ksString(out, sr, f, { t60, t60hi: 0.5, shape: 'noise', bright: 0.5, pick: 0.12, detune: 1.5, gain: 0.6 }, rnd);
            yield* body(out, sr, [[115, 2.5, 0.5], [270, 3, 0.35], [520, 2.5, 0.2]], 5200);
        },
    },
    harp: {
        kind: 'pitched', family: 'pluck', roots: [48, 60, 72, 84], range: [36, 96], gain: 1,
        env: { attack: 0.002, release: 0.8 }, len: (m) => clamp(4.2 - (m - 48) * 0.05, 1.8, 4.2),
        *render(out, sr, f, rnd, m) {
            const t60 = clamp(4.5 * Math.pow(2, -(m - 60) / 26), 1.2, 6);
            yield* ksString(out, sr, f, { t60, t60hi: clamp(1.3 - (m - 48) * 0.015, 0.6, 1.3), shape: m < 60 ? 'soft' : 'noise', bright: m < 60 ? 0.6 : 0.42, pick: 0.23, gain: 1 }, rnd);
            yield* body(out, sr, [[180, 1.5, 0.25], [420, 2, 0.12]], 6500);
        },
    },
    dulcimer: {
        kind: 'pitched', family: 'pluck', roots: [60, 72, 84], range: [50, 91], gain: 0.9,
        env: { attack: 0.002, release: 0.6 }, len: () => 2.6,
        *render(out, sr, f, rnd, m) {
            const t60 = clamp(3.2 - (m - 60) * 0.04, 1.4, 3.4);
            for (const d of [-3.5, 0, 3]) {
                yield* ksString(out, sr, f, { t60, t60hi: 1.0, shape: 'hammer', hammer: 0.12, bright: 0.85, pick: 0.2, detune: d, gain: 0.45 }, rnd);
            }
            yield* body(out, sr, [[300, 2, 0.25], [900, 2, 0.15]], 9000);
        },
    },
    pluckBass: {
        kind: 'pitched', family: 'bass', roots: [36, 48], range: [26, 58], gain: 1,
        env: { attack: 0.003, release: 0.2 }, len: () => 2.2,
        *render(out, sr, f, rnd) {
            yield* ksString(out, sr, f, { t60: 2.2, stretch: 0.5, shape: 'soft', bright: 0.15, pick: 0.2, gain: 1 }, rnd);
            yield* body(out, sr, [[90, 1.4, 0.5], [200, 2, 0.2]], 1600);
        },
    },
    flute: {
        kind: 'pitched', family: 'wind', roots: [66, 78, 90], range: [60, 96], gain: 0.85,
        env: { attack: 0.05, release: 0.18 }, len: () => 3, loop: [1.0, 3.0],
        *render(out, sr, f, rnd, m) {
            const low = m < 72;
            yield* wind(out, sr, f, { harm: low ? [1, 0.45, 0.2, 0.09, 0.04] : [1, 0.22, 0.07, 0.03], breath: 0.22, air: 0.018, vib: 0.0045, chiff: 0.28 }, rnd);
        },
    },
    ocarina: {
        kind: 'pitched', family: 'wind', roots: [66, 78], range: [58, 88], gain: 0.85,
        env: { attack: 0.04, release: 0.15 }, len: () => 3, loop: [1.0, 3.0],
        *render(out, sr, f, rnd) {
            yield* wind(out, sr, f, { harm: [1, 0.08, 0.035], breath: 0.12, breathQ: 10, air: 0.01, vib: 0.0025, vibRate: 4.6, chiff: 0.12, rise: 0.03 }, rnd);
        },
    },
    strings: {
        kind: 'pitched', family: 'pad', roots: [42, 54, 66, 78], range: [33, 90], gain: 0.9,
        env: { attack: 0.35, release: 0.9 }, len: () => 3.2, loop: [1.0, 3.2],
        *render(out, sr, f, rnd) {
            yield* sawEnsemble(out, sr, f, { voices: 10, players: true, spread: 12, vib: 0.0038, cutoff: Math.min(5200, 900 + f * 3.6), q: 0.7, drift: 5, bow: 0.03, rise: 0.02, highpass: 55 }, rnd);
        },
    },
    choir: {
        kind: 'pitched', family: 'pad', roots: [52, 62, 72], range: [43, 81], gain: 0.9,
        env: { attack: 0.45, release: 1.1 }, len: () => 3.2, loop: [1.0, 3.2],
        *render(out, sr, f, rnd) {
            yield* choir(out, sr, f, { vowel: 'ah', voices: 5, spread: 10, breath: 0.05 }, rnd);
        },
    },
    choirOo: {
        kind: 'pitched', family: 'pad', roots: [48, 60, 72], range: [40, 81], gain: 0.9,
        env: { attack: 0.5, release: 1.2 }, len: () => 3.2, loop: [1.0, 3.2],
        *render(out, sr, f, rnd) {
            yield* choir(out, sr, f, { vowel: 'oo', voices: 5, spread: 8, breath: 0.03, body: 0.5 }, rnd);
        },
    },
    brass: {
        kind: 'pitched', family: 'brass', roots: [40, 52, 64], range: [31, 76], gain: 0.85,
        env: { attack: 0.04, release: 0.3 }, len: () => 2.8, loop: [1.0, 2.8],
        *render(out, sr, f, rnd, m) {
            yield* brass(out, sr, f, { bright: m < 46 ? 0.7 : 1 }, rnd);
        },
    },
    synthPad: {
        kind: 'pitched', family: 'pad', roots: [48, 60, 72], range: [36, 88], gain: 0.85,
        env: { attack: 0.6, release: 1.4 }, len: () => 3.0, loop: [1.0, 3.0],
        *render(out, sr, f, rnd) {
            // one full filter-sweep period (2 s) inside the loop
            yield* sawEnsemble(out, sr, f, { voices: 6, spread: 16, cutoff: Math.min(3800, 600 + f * 2.6), q: 1.6, drift: 4, sweep: 0.45, sweepRate: 0.5, pulse: true, rise: 0.04, highpass: 70 }, rnd);
        },
    },
    synthLead: {
        kind: 'pitched', family: 'wind', roots: [64, 76, 88], range: [55, 96], gain: 0.7,
        env: { attack: 0.012, release: 0.2 }, len: () => 2.6, loop: [1.0, 2.6],
        *render(out, sr, f, rnd) {
            yield* sawEnsemble(out, sr, f, { voices: 3, spread: 7, cutoff: Math.min(6000, f * 5), q: 1.3, drift: 2, pulse: true, rise: 0.008, highpass: 120 }, rnd);
        },
    },
    synthBass: {
        kind: 'pitched', family: 'bass', roots: [36, 48], range: [26, 58], gain: 0.9,
        env: { attack: 0.003, release: 0.15 }, len: () => 1.8,
        *render(out, sr, f, rnd) {
            yield* synthBass(out, sr, f, {}, rnd);
        },
    },
    epiano: {
        kind: 'pitched', family: 'keys', roots: [52, 64, 76], range: [40, 90], gain: 0.9,
        env: { attack: 0.002, release: 0.4 }, len: (m) => clamp(3.6 - (m - 52) * 0.05, 1.8, 3.6),
        *render(out, sr, f, rnd, m) {
            yield* epiano(out, sr, f, {}, rnd, m);
        },
    },
    celesta: {
        kind: 'pitched', family: 'mallet', roots: [72, 84, 96], range: [60, 108], gain: 0.8,
        env: { attack: 0.001, release: 0.9 }, len: () => 2.4,
        *render(out, sr, f, rnd) {
            yield* modal(out, sr, f, [[1, 1, 2.1], [2, 0.22, 1.0], [3.01, 0.16, 0.6], [4.16, 0.22, 0.35], [5.43, 0.14, 0.2], [6.79, 0.1, 0.12]], { mallet: 0.45, malletLp: 7000, malletDecay: 0.003 }, rnd);
        },
    },
    marimba: {
        kind: 'pitched', family: 'mallet', roots: [57, 69, 81], range: [45, 93], gain: 0.9,
        env: { attack: 0.001, release: 0.3 }, len: () => 1.5,
        *render(out, sr, f, rnd, m) {
            const d = clamp(1.1 - (m - 57) * 0.02, 0.35, 1.3);
            yield* modal(out, sr, f, [[1, 1, d], [3.93, 0.32, d * 0.3], [9.2, 0.08, 0.08]], { mallet: 0.4, malletLp: 900, malletDecay: 0.004 }, rnd);
        },
    },
    kalimba: {
        kind: 'pitched', family: 'mallet', roots: [64, 76, 88], range: [55, 96], gain: 0.9,
        env: { attack: 0.001, release: 0.5 }, len: () => 2.0,
        *render(out, sr, f, rnd) {
            yield* modal(out, sr, f, [[1, 1, 1.5], [2.0, 0.1, 0.9], [5.95, 0.4, 0.45], [6.27, 0.18, 0.3], [13.6, 0.14, 0.12], [1.003, 0.3, 1.1]], { mallet: 0.8, malletLp: 3800, malletDecay: 0.004 }, rnd);
        },
    },
    bell: {
        kind: 'pitched', family: 'mallet', roots: [60, 72, 84], range: [45, 96], gain: 0.75,
        env: { attack: 0.001, release: 1.5 }, len: () => 3.6,
        *render(out, sr, f, rnd) {
            yield* modal(out, sr, f, [
                [0.5, 0.35, 4.2], [1, 1, 3.4], [1.006, 0.5, 3.2], [1.19, 0.55, 2.6], [1.5, 0.3, 2.1],
                [2, 0.45, 1.6], [2.51, 0.2, 1.1], [2.66, 0.15, 1], [3.01, 0.12, 0.8], [4.16, 0.08, 0.5],
            ], { mallet: 0.2, malletLp: 5000, malletDecay: 0.002 }, rnd);
        },
    },
    timpani: {
        kind: 'pitched', family: 'drum', roots: [41, 48], range: [33, 55], gain: 1,
        env: { attack: 0.001, release: 0.6 }, len: () => 2.4,
        *render(out, sr, f, rnd) {
            yield* modal(out, sr, f, [[1, 1, 2.4], [1.5, 0.55, 1.5], [1.98, 0.42, 1.1], [2.44, 0.24, 0.85], [2.94, 0.14, 0.6], [3.42, 0.08, 0.45]], { mallet: 0.5, malletLp: 700, malletDecay: 0.006 }, rnd);
        },
    },

    // ---- unpitched percussion (midi = nominal root; rr = round-robin variants)
    taiko: {
        kind: 'perc', family: 'drum', roots: [36], rr: 2, gain: 1, env: { attack: 0.001, release: 0.3 }, len: () => 1.4,
        *render(out, sr, f, rnd) {
            yield* membrane(out, sr, { f0: 118 + rnd() * 8, f1: 62 + rnd() * 4, sweep: 0.035, t60: 1.1, over: 1.58, overAmp: 0.35, overT60: 0.5, noiseF: 520, noiseQ: 0.9, noiseAmp: 0.9, noiseT: 0.022, rumble: 0.8, rumbleT: 0.3 }, rnd);
        },
    },
    frameLow: {
        kind: 'perc', family: 'drum', roots: [40], gain: 1, env: { attack: 0.001, release: 0.2 }, len: () => 0.9,
        *render(out, sr, f, rnd) {
            yield* membrane(out, sr, { f0: 112, f1: 88, sweep: 0.03, t60: 0.6, over: 1.68, overAmp: 0.4, overT60: 0.3, noiseF: 700, noiseQ: 1, noiseAmp: 0.5, noiseT: 0.015, rumble: 0.3, rumbleT: 0.15 }, rnd);
        },
    },
    frameSlap: {
        kind: 'perc', family: 'drum', roots: [64], rr: 2, gain: 0.85, env: { attack: 0.001, release: 0.1 }, len: () => 0.4,
        *render(out, sr, f, rnd) {
            yield* membrane(out, sr, { f0: 470, f1: 410, sweep: 0.01, t60: 0.12, over: 2.3, overAmp: 0.3, overT60: 0.05, noiseF: 2300, noiseQ: 1.1, noiseAmp: 1.4, noiseT: 0.03 }, rnd);
        },
    },
    lowTom: {
        kind: 'perc', family: 'drum', roots: [45], gain: 1, env: { attack: 0.001, release: 0.2 }, len: () => 1.0,
        *render(out, sr, f, rnd) {
            yield* membrane(out, sr, { f0: 150, f1: 98, sweep: 0.05, t60: 0.7, over: 1.5, overAmp: 0.3, overT60: 0.3, noiseF: 900, noiseQ: 0.9, noiseAmp: 0.45, noiseT: 0.02 }, rnd);
        },
    },
    kick: {
        kind: 'perc', family: 'drum', roots: [36], gain: 1, env: { attack: 0.001, release: 0.15 }, len: () => 0.8,
        *render(out, sr, f, rnd) {
            yield* membrane(out, sr, { f0: 150, f1: 47, sweep: 0.045, t60: 0.55, overAmp: 0, noiseF: 3000, noiseQ: 0.7, noiseAmp: 0.35, noiseT: 0.004, rumble: 0.2, rumbleT: 0.1 }, rnd);
        },
    },
    snare: {
        kind: 'perc', family: 'drum', roots: [62], rr: 2, gain: 0.9, env: { attack: 0.001, release: 0.15 }, len: () => 0.6,
        *render(out, sr, f, rnd) {
            yield* snare(out, sr, { f: 190, shellT60: 0.16, wireT60: 0.28, shell: 0.55 }, rnd);
        },
    },
    tabor: {
        kind: 'perc', family: 'drum', roots: [60], rr: 2, gain: 0.9, env: { attack: 0.001, release: 0.15 }, len: () => 0.7,
        *render(out, sr, f, rnd) {
            yield* snare(out, sr, { f: 160, shellT60: 0.22, wireT60: 0.4, shell: 0.75, wireHp: 900, wireF: 2600 }, rnd);
        },
    },
    shaker: {
        kind: 'perc', family: 'drum', roots: [82], rr: 2, gain: 0.7, env: { attack: 0.001, release: 0.05 }, len: () => 0.25,
        *render(out, sr, f, rnd) {
            yield* shaker(out, sr, { f: 6000 + rnd() * 600, decay: 0.04 }, rnd);
        },
    },
    hat: {
        kind: 'perc', family: 'drum', roots: [86], rr: 2, gain: 0.6, env: { attack: 0.001, release: 0.04 }, len: () => 0.25,
        *render(out, sr, f, rnd) {
            yield* metal(out, sr, { base: 340, t60: 0.08, hp: 7200, peak: 10000, tone: 0.5, noise: 0.5 }, rnd);
        },
    },
    hatOpen: {
        kind: 'perc', family: 'drum', roots: [86], gain: 0.55, env: { attack: 0.001, release: 0.15 }, len: () => 0.7,
        *render(out, sr, f, rnd) {
            yield* metal(out, sr, { base: 340, t60: 0.5, hp: 6500, peak: 9500, tone: 0.5, noise: 0.5 }, rnd);
        },
    },
    cymbal: {
        kind: 'perc', family: 'drum', roots: [84], gain: 0.55, env: { attack: 0.001, release: 0.8 }, len: () => 3.2,
        *render(out, sr, f, rnd) {
            yield* metal(out, sr, { base: 260, t60: 3, hp: 3200, peak: 7000, tone: 0.35, noise: 0.65, attack: 0.002 }, rnd);
        },
    },
    swell: {
        kind: 'perc', family: 'drum', roots: [84], gain: 0.5, env: { attack: 0.001, release: 0.1 }, len: () => 2.0,
        *render(out, sr, f, rnd) {
            // a suspended-cymbal roll heard backwards: rises into the next downbeat
            yield* metal(out, sr, { base: 240, t60: 2.6, hp: 2600, peak: 6500, tone: 0.3, noise: 0.7, attack: 0.002 }, rnd);
            out.reverse();
        },
    },
    anvil: {
        kind: 'perc', family: 'mallet', roots: [84], gain: 0.6, env: { attack: 0.001, release: 0.4 }, len: () => 1.4,
        *render(out, sr, f, rnd) {
            yield* modal(out, sr, 1046, [[1, 1, 1.2], [2.31, 0.7, 0.8], [3.68, 0.5, 0.5], [4.95, 0.35, 0.3], [6.72, 0.2, 0.18]], { mallet: 0.6, malletLp: 7000, malletDecay: 0.0015 }, rnd);
        },
    },
});

export const INSTRUMENT_IDS = Object.freeze(Object.keys(INSTRUMENTS));

/** Root sample nearest to `midi` for a pitched instrument (or its only root). */
export function nearestRoot(id, midi) {
    const def = INSTRUMENTS[id];
    if (!def) return null;
    let best = def.roots[0];
    for (const r of def.roots) if (Math.abs(r - midi) < Math.abs(best - midi)) best = r;
    return best;
}

/** Crossfade length (s) at the end of a sustain loop. */
const LOOP_X = 0.3;

/**
 * Loop start, within two periods after the nominal one, whose lead-in matches the end of the sample
 * best: the crossfade then joins waves that are in phase instead of dipping. Coarse scan, then exact.
 */
function* bestLoopStart(out, sr, loop, f0) {
    const n = out.length;
    const base = Math.round(loop[0] * sr);
    const X = Math.min(base - 1, Math.round(sr * LOOP_X));
    const span = Math.ceil(sr / f0) * 2;
    const match = (at, stride) => {
        let c = 0;
        let ea = 1e-12;
        let eb = 1e-12;
        for (let i = 0; i < X; i += stride) {
            const a = out[n - X + i];
            const b = out[at - X + i];
            c += a * b;
            ea += a * a;
            eb += b * b;
        }
        return c / Math.sqrt(ea * eb);
    };
    let at = base;
    let best = -2;
    for (let d = 0; d < span; d += 2) {
        const c = match(base + d, 7);
        if (c > best) {
            best = c;
            at = base + d;
        }
        if ((d & 63) === 0) yield;
    }
    best = -2;
    let start = at;
    for (let s = Math.max(base, at - 2); s <= at + 2; s++) {
        const c = match(s, 1);
        if (c > best) {
            best = c;
            start = s;
        }
    }
    yield;
    return { start, X, match: Math.max(0, best) };
}

/**
 * Renders one sample: a generator that yields while working and returns
 * { id, root, rr, sr, data: Float32Array, loopStart, loopEnd (samples, or 0), loud (RMS of the body) }.
 */
export function* renderGen(id, root, rr = 0, sr = SYNTH_SR) {
    const def = INSTRUMENTS[id];
    if (!def) throw new Error(`unknown instrument ${id}`);
    const rnd = mulberry32(hashSeed(`${id}:${root}:${rr}`));
    const loop = def.loop ?? null;
    const len = Math.max(64, Math.round((loop ? loop[1] : def.len(root)) * sr));
    const out = new Float32Array(len);
    yield* def.render(out, sr, midiToFreq(root), rnd, root);
    yield;
    const seam = loop ? yield* bestLoopStart(out, sr, loop, midiToFreq(root)) : null;
    yield* finish(out, sr, seam, def.kind === 'perc' && id === 'swell');
    let loopStart = 0;
    let loopEnd = 0;
    if (loop) {
        loopStart = seam.start;
        loopEnd = len;
    }
    // Loudness of the part a note mostly plays: the sustain loop, or the first quarter second from the
    // loudest sample.
    let a = 0;
    if (loop) {
        a = loopStart;
    } else {
        let pk = 0;
        for (let i = 0; i < len; i++) {
            if (Math.abs(out[i]) > Math.abs(out[pk])) pk = i;
            if ((i & YIELD_MASK) === 0) yield;
        }
        a = Math.max(0, pk - Math.round(sr * 0.005));
    }
    const b = loop ? loopEnd : Math.min(len, a + Math.round(sr * 0.25));
    let sum = 0;
    for (let i = a; i < b; i++) {
        sum += out[i] * out[i];
        if ((i & YIELD_MASK) === 0) yield;
    }
    const loud = Math.sqrt(sum / Math.max(1, b - a)) || 1e-3;
    return { id, root, rr, sr, data: out, loopStart, loopEnd, loud };
}

/** Clean-up pass: DC block, click-free edges, sustain-loop crossfade, peak normalise to 0.9. */
function* finish(out, sr, seam, keepTail) {
    const n = out.length;
    // DC blocker (~10 Hz)
    const R = 1 - (TAU * 10) / sr;
    let x1 = 0;
    let y1 = 0;
    for (let i = 0; i < n; i++) {
        const x = out[i];
        const y = x - x1 + R * y1;
        x1 = x;
        y1 = y;
        out[i] = y;
        if ((i & YIELD_MASK) === 0) yield;
    }
    // edges: 1.5 ms fade-in; 20 ms fade-out (non-looped) so a sample never ends on a step
    const fin = Math.min(n >> 2, Math.round(sr * 0.0015));
    for (let i = 0; i < fin; i++) out[i] *= i / fin;
    if (!seam) {
        const fout = Math.min(n >> 2, Math.round(sr * (keepTail ? 0.004 : 0.02)));
        for (let i = 0; i < fout; i++) out[n - 1 - i] *= i / fout;
    } else {
        // Crossfade the loop end into the audio just before the loop start. Equal power for unrelated
        // waves, equal gain for matching ones: divided by the level the pair adds up to.
        const { start, X, match } = seam;
        for (let i = 0; i < X; i++) {
            const k = (i + 1) / X;
            const a = n - X + i;
            const b = start - X + i;
            const ga = Math.cos((k * Math.PI) / 2);
            const gb = Math.sin((k * Math.PI) / 2);
            out[a] = (out[a] * ga + out[b] * gb) / Math.sqrt(1 + 2 * match * ga * gb);
        }
    }
    let peak = 1e-9;
    for (let i = 0; i < n; i++) {
        const v = Math.abs(out[i]);
        if (v > peak) peak = v;
        if ((i & YIELD_MASK) === 0) yield;
    }
    const g = 0.9 / peak;
    for (let i = 0; i < n; i++) {
        out[i] *= g;
        if ((i & YIELD_MASK) === 0) yield;
    }
}

/** Runs a render to completion (Node tests and the offline renderer). */
export function renderSync(id, root, rr = 0, sr = SYNTH_SR) {
    const gen = renderGen(id, root, rr, sr);
    for (;;) {
        const r = gen.next();
        if (r.done) return r.value;
    }
}

/** Every (id, root, rr) a full bank holds, in table order. */
export function sampleKeys(ids = INSTRUMENT_IDS) {
    const keys = [];
    for (const id of ids) {
        const def = INSTRUMENTS[id];
        if (!def) continue;
        for (const root of def.roots) for (let rr = 0; rr < (def.rr ?? 1); rr++) keys.push({ id, root, rr });
    }
    return keys;
}
