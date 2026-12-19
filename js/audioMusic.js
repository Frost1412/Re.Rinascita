/**
 * Adaptive procedural music for RE.Rinascita (no assets).
 *
 * The pure half (MOODS, pickMood, planStep, stepDuration) decides what plays; MusicDirector turns that
 * into Web Audio voices with a lookahead scheduler on the audio clock ("a tale of two clocks"): a
 * 25 ms timer schedules every step whose start falls inside the next 150 ms, so timing never depends
 * on setInterval jitter or on the main thread being busy.
 *
 * Moods: calm (day lo-fi), night (sparse, darker, bell lead) and war (minor, driving drums, brass).
 * A mood change waits for a bar line and holds for a while so the music never flickers.
 */

const N = (semi) => 261.63 * Math.pow(2, semi / 12); // semitones from C4

export const MOODS = Object.freeze({
    calm: Object.freeze({
        bpm: 72,
        swing: 0.1,
        cutoff: 1050,
        // Fmaj7 -> Em7 -> Dm7 -> Cmaj7
        chords: [
            { bass: N(-19), notes: [N(-7), N(-3), N(0), N(4)] },
            { bass: N(-20), notes: [N(-8), N(-5), N(-1), N(2)] },
            { bass: N(-22), notes: [N(-10), N(-7), N(-3), N(0)] },
            { bass: N(-24), notes: [N(-12), N(-8), N(-5), N(-1)] },
        ],
        // C major pentatonic, C5..A5 (+ D6)
        scale: [N(12), N(14), N(16), N(19), N(21), N(24), N(26)],
        melody: 0.36,
        lead: 'triangle',
        drums: 'lofi',
    }),
    night: Object.freeze({
        bpm: 62,
        swing: 0.06,
        cutoff: 720,
        // Am7 -> Fmaj7 -> Cmaj7 -> Em7
        chords: [
            { bass: N(-27), notes: [N(-3), N(0), N(4), N(7)] },
            { bass: N(-31), notes: [N(-7), N(-3), N(0), N(4)] },
            { bass: N(-24), notes: [N(-12), N(-8), N(-5), N(-1)] },
            { bass: N(-32), notes: [N(-8), N(-5), N(-1), N(2)] },
        ],
        // A minor pentatonic, A4..C6
        scale: [N(9), N(12), N(14), N(16), N(19), N(21), N(24)],
        melody: 0.22,
        lead: 'bell',
        drums: 'soft',
    }),
    war: Object.freeze({
        bpm: 96,
        swing: 0,
        cutoff: 1500,
        // Dm -> Bb -> C -> A (i - VI - VII - V)
        chords: [
            { bass: N(-22), notes: [N(-10), N(-7), N(-3), N(2)] },
            { bass: N(-26), notes: [N(-14), N(-10), N(-7), N(-2)] },
            { bass: N(-24), notes: [N(-12), N(-8), N(-5), N(0)] },
            { bass: N(-27), notes: [N(-15), N(-11), N(-8), N(-3)] },
        ],
        // D minor pentatonic, D5..D6
        scale: [N(14), N(17), N(19), N(21), N(24), N(26)],
        melody: 0.44,
        lead: 'square',
        drums: 'war',
    }),
});

/** Seconds a mood must have held before the director leaves it (war is entered quickly). */
export const MOOD_HOLD = Object.freeze({ toWar: 3, fromWar: 18, other: 14 });

/**
 * Chooses the next mood. state: { war, night }; current: mood id; heldSec: seconds in `current`.
 */
export function pickMood(state, current = 'calm', heldSec = Infinity) {
    const want = state?.war ? 'war' : state?.night ? 'night' : 'calm';
    if (want === current) return current;
    const hold = want === 'war' ? MOOD_HOLD.toWar : current === 'war' ? MOOD_HOLD.fromWar : MOOD_HOLD.other;
    return heldSec >= hold ? want : current;
}

/** Length in seconds of eighth-note `step` of `mood` (odd eighths are delayed by the swing). */
export function stepDuration(mood, step) {
    const m = MOODS[mood] ?? MOODS.calm;
    const eighth = 30 / m.bpm;
    return eighth * (step % 2 === 0 ? 1 + m.swing : 1 - m.swing);
}

const DRUMS = Object.freeze({
    lofi: { kick: [0, 5], snare: [2, 6], hat: [1, 3, 5, 7] },
    soft: { kick: [0], snare: [], hat: [3, 7] },
    war: { kick: [0, 2, 4, 6], snare: [2, 6], hat: [0, 1, 2, 3, 4, 5, 6, 7] },
});

/**
 * Plans the voices of one eighth-note step. 32 steps = 4 bars = one pass of the chord loop.
 * rnd: () => [0, 1). mel: mutable melody state { idx, hold }. Returns an array of voice events.
 */
export function planStep(mood, step, rnd = Math.random, mel = { idx: 2, hold: 0 }) {
    const m = MOODS[mood] ?? MOODS.calm;
    const s = ((step % 32) + 32) % 32;
    const bar = Math.floor(s / 8);
    const beat = s % 8;
    const chord = m.chords[bar];
    const out = [];

    if (beat === 0) {
        out.push({ kind: 'chord', notes: chord.notes, steps: 8 });
        out.push({ kind: 'bass', f: chord.bass, steps: mood === 'war' ? 2 : 4 });
        if (mood === 'war') out.push({ kind: 'brass', notes: chord.notes.slice(0, 3), steps: 6 });
    }
    if (beat === 4 && mood !== 'night') out.push({ kind: 'bass', f: chord.bass, steps: 3 });
    if (mood === 'war' && (beat === 2 || beat === 6)) out.push({ kind: 'bass', f: chord.bass * 2, steps: 1 });

    const kit = DRUMS[m.drums];
    if (kit.kick.includes(beat)) out.push({ kind: 'kick', accent: beat === 0 });
    if (kit.snare.includes(beat)) out.push({ kind: 'snare' });
    if (kit.hat.includes(beat)) out.push({ kind: 'hat', accent: beat % 2 === 0 });
    if (mood === 'war' && bar === 3 && beat >= 5) out.push({ kind: 'tom', f: 150 - (beat - 5) * 22 });

    // Generative lead: a random walk on the pentatonic scale, denser on strong eighths, resting
    // through the end of each 4-bar phrase so it breathes.
    if (mel.hold > 0) {
        mel.hold--;
    } else {
        const strong = beat % 2 === 0;
        const phraseEnd = bar === 3 && beat >= 6;
        const p = phraseEnd ? 0 : m.melody * (strong ? 1.25 : 0.6);
        if (rnd() < p) {
            const r = rnd();
            const move = r < 0.3 ? -1 : r < 0.6 ? 1 : r < 0.75 ? -2 : r < 0.9 ? 2 : 0;
            mel.idx = Math.max(0, Math.min(m.scale.length - 1, mel.idx + move));
            const steps = rnd() < 0.35 ? 2 : 1;
            mel.hold = steps - 1;
            out.push({ kind: 'lead', f: m.scale[mel.idx], steps, voice: m.lead });
        }
    }
    return out;
}

export class MusicDirector {
    /** @param {import('./audio.js').AudioEngine} engine */
    constructor(engine) {
        this.engine = engine;
        this.mood = 'calm';
        this.pendingMood = 'calm';
        this.moodHeld = 0;
        this.step = 0;
        this.nextTime = 0;
        this.timer = null;
        this.mel = { idx: 2, hold: 0 };
        this.nodes = null;
    }

    get running() {
        return this.timer !== null;
    }

    _ensureNodes() {
        if (this.nodes) return this.nodes;
        const e = this.engine;
        const ctx = e.ctx;
        // music bus <- toneFilter <- [dry voices]; lead also feeds a feedback echo
        const tone = ctx.createBiquadFilter();
        tone.type = 'lowpass';
        tone.frequency.value = MOODS.calm.cutoff * 2.2;
        tone.Q.value = 0.4;
        tone.connect(e.musicBus);

        const delay = ctx.createDelay(1.5);
        delay.delayTime.value = (30 / MOODS.calm.bpm) * 3;
        const fb = ctx.createGain();
        fb.gain.value = 0.3;
        const wet = ctx.createGain();
        wet.gain.value = 0.24;
        const damp = ctx.createBiquadFilter();
        damp.type = 'lowpass';
        damp.frequency.value = 2200;
        delay.connect(damp);
        damp.connect(fb);
        fb.connect(delay);
        damp.connect(wet);
        wet.connect(e.musicBus);

        // Tape hiss bed under the loop: lo-fi warmth, very low.
        const hiss = ctx.createBufferSource();
        hiss.buffer = e.noiseBuffer;
        hiss.loop = true;
        const hissF = ctx.createBiquadFilter();
        hissF.type = 'highpass';
        hissF.frequency.value = 5200;
        const hissG = ctx.createGain();
        hissG.gain.value = 0;
        hiss.connect(hissF);
        hissF.connect(hissG);
        hissG.connect(e.musicBus);
        hiss.start();

        this.nodes = { tone, delay, hissG };
        return this.nodes;
    }

    start() {
        const e = this.engine;
        if (this.timer !== null || !e.ctx) return;
        const n = this._ensureNodes();
        n.hissG.gain.setTargetAtTime(0.012, e.ctx.currentTime, 0.4);
        this.nextTime = e.ctx.currentTime + 0.08;
        this.timer = setInterval(() => this._tick(), 25);
        this._tick();
    }

    stop() {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.nodes && this.engine.ctx) this.nodes.hissG.gain.setTargetAtTime(0, this.engine.ctx.currentTime, 0.2);
    }

    /** Feeds the game state (called each frame with the frame dt). */
    update(dt, state) {
        this.moodHeld += dt;
        const next = pickMood(state, this.mood, this.moodHeld);
        this.pendingMood = next;
    }

    _tick() {
        const e = this.engine;
        const ctx = e.ctx;
        if (!ctx || ctx.state !== 'running') return;
        // Woken late (tab was hidden / main thread blocked): skip the missed steps instead of a burst.
        if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05;
        while (this.nextTime < ctx.currentTime + 0.15) {
            const s = this.step % 32;
            // Mood changes land on a bar line (war on any bar, others on the phrase start).
            if (this.pendingMood !== this.mood && (s === 0 || (this.pendingMood === 'war' && s % 8 === 0))) {
                this._setMood(this.pendingMood, this.nextTime);
            }
            if (!e.bgmMuted) {
                try {
                    this._play(planStep(this.mood, this.step, Math.random, this.mel), this.nextTime);
                } catch {
                    // a failed voice drops this step only; the clock below still advances
                }
            }
            this.nextTime += stepDuration(this.mood, this.step);
            this.step++;
        }
    }

    _setMood(mood, t) {
        this.mood = mood;
        this.moodHeld = 0;
        this.step = 0;
        const m = MOODS[mood];
        const n = this._ensureNodes();
        n.tone.frequency.setTargetAtTime(m.cutoff * 2.2, t, 0.6);
        n.delay.delayTime.setTargetAtTime((30 / m.bpm) * 3, t, 0.3);
        this.mel.idx = Math.floor(m.scale.length / 2);
        this.mel.hold = 0;
    }

    _play(events, t) {
        const eighth = 30 / (MOODS[this.mood] ?? MOODS.calm).bpm;
        for (const ev of events) {
            const dur = (ev.steps ?? 1) * eighth;
            switch (ev.kind) {
                case 'chord': this._pad(ev.notes, t, dur * 1.1); break;
                case 'bass': this._bass(ev.f, t, Math.max(0.25, dur)); break;
                case 'brass': this._brass(ev.notes, t, dur); break;
                case 'kick': this._kick(t, ev.accent); break;
                case 'snare': this._snare(t); break;
                case 'hat': this._hat(t, ev.accent); break;
                case 'tom': this._tom(t, ev.f); break;
                case 'lead': this._lead(ev.f, t, dur, ev.voice); break;
                default: break;
            }
        }
    }

    _env(g, t, peak, attack, dur) {
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(peak, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.02, dur));
    }

    _pad(freqs, t, dur) {
        const ctx = this.engine.ctx;
        const dest = this.nodes.tone;
        const night = this.mood === 'night';
        for (let i = 0; i < freqs.length; i++) {
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            o.type = i % 2 === 0 ? 'triangle' : 'sine';
            o.frequency.setValueAtTime(freqs[i], t);
            o.detune.setValueAtTime((Math.random() - 0.5) * 9, t);
            this._env(g, t, night ? 0.06 : 0.075, night ? 0.35 : 0.09, dur);
            o.connect(g);
            g.connect(dest);
            o.start(t);
            o.stop(t + dur + 0.05);
        }
    }

    _bass(f, t, dur) {
        const ctx = this.engine.ctx;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, t);
        this._env(g, t, this.mood === 'war' ? 0.2 : 0.16, 0.02, dur);
        o.connect(g);
        g.connect(this.nodes.tone);
        o.start(t);
        o.stop(t + dur + 0.05);
    }

    _brass(freqs, t, dur) {
        const ctx = this.engine.ctx;
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(380, t);
        f.frequency.linearRampToValueAtTime(1100, t + 0.18);
        f.frequency.exponentialRampToValueAtTime(500, t + dur);
        f.connect(this.nodes.tone);
        for (const fr of freqs) {
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            o.type = 'sawtooth';
            o.frequency.setValueAtTime(fr, t);
            o.detune.setValueAtTime((Math.random() - 0.5) * 12, t);
            this._env(g, t, 0.032, 0.12, dur);
            o.connect(g);
            g.connect(f);
            o.start(t);
            o.stop(t + dur + 0.05);
        }
    }

    _kick(t, accent) {
        const ctx = this.engine.ctx;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(this.mood === 'war' ? 120 : 105, t);
        o.frequency.exponentialRampToValueAtTime(38, t + 0.14);
        const peak = (this.mood === 'night' ? 0.14 : 0.24) * (accent ? 1 : 0.82);
        g.gain.setValueAtTime(peak, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        o.connect(g);
        g.connect(this.nodes.tone);
        o.start(t);
        o.stop(t + 0.22);
    }

    _noiseHit(t, type, freq, peak, dur, q = 0.8) {
        const e = this.engine;
        if (!e.noiseBuffer) return;
        const ctx = e.ctx;
        const src = ctx.createBufferSource();
        src.buffer = e.noiseBuffer;
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.setValueAtTime(freq, t);
        f.Q.value = q;
        const g = ctx.createGain();
        g.gain.setValueAtTime(peak, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f);
        f.connect(g);
        g.connect(this.nodes.tone);
        src.start(t, Math.random() * 0.9);
        src.stop(t + dur + 0.02);
    }

    _snare(t) {
        this._noiseHit(t, 'bandpass', this.mood === 'war' ? 1500 : 1100, this.mood === 'war' ? 0.11 : 0.075, this.mood === 'war' ? 0.16 : 0.11);
    }

    _hat(t, accent) {
        const peak = this.mood === 'night' ? 0.014 : this.mood === 'war' ? (accent ? 0.03 : 0.018) : 0.025;
        this._noiseHit(t, 'highpass', 6500, peak, 0.045);
    }

    _tom(t, f) {
        const ctx = this.engine.ctx;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, t);
        o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.18);
        g.gain.setValueAtTime(0.18, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g);
        g.connect(this.nodes.tone);
        o.start(t);
        o.stop(t + 0.24);
    }

    _lead(f, t, dur, voice) {
        const e = this.engine;
        const ctx = e.ctx;
        const g = ctx.createGain();
        const f1 = ctx.createBiquadFilter();
        f1.type = 'lowpass';
        f1.frequency.value = voice === 'square' ? 1800 : 3200;
        g.connect(f1);
        f1.connect(this.nodes.tone);
        f1.connect(this.nodes.delay);
        const o = ctx.createOscillator();
        o.type = voice === 'bell' ? 'sine' : voice;
        o.frequency.setValueAtTime(f, t);
        o.connect(g);
        o.start(t); // start before any stop(): stop() on an unstarted source throws InvalidStateError
        if (voice === 'bell') {
            // bell: fast attack, long ring, an inharmonic partial on top
            const o2 = ctx.createOscillator();
            const g2 = ctx.createGain();
            o2.type = 'sine';
            o2.frequency.setValueAtTime(f * 2.76, t);
            g2.gain.setValueAtTime(0.3, t);
            g2.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
            o2.connect(g2);
            g2.connect(g);
            o2.start(t);
            o2.stop(t + 0.45);
            this._env(g, t, 0.05, 0.005, dur + 0.9);
            o.stop(t + dur + 0.95);
        } else {
            this._env(g, t, voice === 'square' ? 0.03 : 0.055, 0.015, dur * 0.95 + 0.12);
            o.stop(t + dur + 0.2);
        }
    }
}
