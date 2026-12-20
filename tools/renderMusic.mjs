#!/usr/bin/env node
/**
 * Offline render of the adaptive score to WAV (Node, no dependencies, not used by the game).
 *
 * A pure mixer over the same planner (musicComposer.js) and instrument samples (musicSynth.js) the
 * browser uses: same envelopes, loudness matching, layer gains and pans; a Freeverb-style reverb and
 * a soft compressor stand in for the browser's convolver and DynamicsCompressor. Files are peak
 * normalised to -1 dBFS so they can be compared by ear.
 *
 *   node tools/renderMusic.mjs                       every scene at T1, T3, T5 (45 s each), stingers, journey
 *   node tools/renderMusic.mjs --out=dir --seconds=30 --scenes=day,battle --eras=2,6 --seed=7
 *   node tools/renderMusic.mjs --only=journey        just the scene-transition tour
 *
 * Output goes to tools/out/music/ unless --out is given (the folder is gitignored).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Composer, SCENE_IDS, SCENES, LAYER_MIX, planStinger, STINGER_KINDS } from '../js/musicComposer.js';
import { INSTRUMENTS, renderSync, SYNTH_SR, mulberry32, hashSeed } from '../js/musicSynth.js';
import { LOUD_TARGET, noteAttack } from '../js/audioMusic.js';

const SR = 44100;
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
}));
const OUT = args.out ?? join(dirname(fileURLToPath(import.meta.url)), 'out', 'music');
const SECONDS = Number(args.seconds ?? 45);
const SEED = Number(args.seed ?? 20261220);

/** Seeded [0, 1) generator (seeds are hashed, so nearby seeds give unrelated streams). */
const lcg = (seed) => mulberry32(hashSeed(String(seed)));

// ------------------------------------------------------------------------------------------------
// Samples
// ------------------------------------------------------------------------------------------------

const cache = new Map();
function sample(id, midi, rr) {
    const def = INSTRUMENTS[id];
    let root = def.roots[0];
    for (const r of def.roots) if (Math.abs(r - midi) < Math.abs(root - midi)) root = r;
    const k = `${id}:${root}:${rr % (def.rr ?? 1)}`;
    if (!cache.has(k)) cache.set(k, renderSync(id, root, rr % (def.rr ?? 1)));
    return cache.get(k);
}

// ------------------------------------------------------------------------------------------------
// Mixer
// ------------------------------------------------------------------------------------------------

class Bus {
    constructor(seconds) {
        const n = Math.ceil(seconds * SR) + SR * 4;
        this.n = n;
        this.L = new Float32Array(n);
        this.R = new Float32Array(n);
        this.revL = new Float32Array(n);
        this.revR = new Float32Array(n);
    }
}

const panGains = (p) => {
    const x = ((Math.max(-1, Math.min(1, p)) + 1) * Math.PI) / 4;
    return [Math.cos(x), Math.sin(x)];
};

/**
 * Mixes one note into `bus` at `t0` seconds, as MusicDirector._note does in the browser.
 * gainAt(t): deck fade / duck curve at absolute time t (seconds).
 */
function mixNote(bus, ev, t0, beatSec, rnd, gainAt = null) {
    const def = INSTRUMENTS[ev.inst];
    if (!def) return;
    const rr = def.rr ? Math.floor(rnd() * def.rr) : 0;
    const s = sample(ev.inst, ev.midi, rr);
    const mix = LAYER_MIX[ev.layer] ?? LAYER_MIX.lead;
    let semis = ev.midi - s.root;
    if (def.kind === 'perc') semis = Math.max(-7, Math.min(7, semis)) + (rnd() - 0.5) * 0.3;
    const rate = Math.pow(2, semis / 12) * (SYNTH_SR / SR);
    const peak = Math.max(0, Math.min(1, ev.vel)) * mix.gain * def.gain * Math.min(6, LOUD_TARGET / s.loud);
    const env = def.env;
    const dur = Math.max(0.03, ev.d * beatSec);
    const attack = noteAttack(env.attack, dur);
    const off = Math.max(attack + 0.02, dur);
    const tau = env.release / 4;
    const loop = Boolean(def.loop);
    const natural = s.data.length / SYNTH_SR / (rate * (SR / SYNTH_SR));
    const end = loop ? off + env.release * 1.3 : Math.min(natural, off + env.release * 1.3);
    const pan = ev.pan ?? mix.pan;
    const [gl, gr] = mix.wide ? panGains(-0.5) : panGains(pan);
    const [wl, wr] = panGains(0.5);
    const haas = Math.round(0.013 * SR);
    const i0 = Math.round(t0 * SR);
    const len = Math.round(end * SR);
    const d = s.data;
    const ls = s.loopStart;
    const le = s.loopEnd || d.length;
    const loopLen = le - ls;
    let pos = 0;
    for (let i = 0; i < len; i++) {
        const idx = i0 + i;
        if (idx >= bus.n - haas) break;
        const t = i / SR;
        let e = t < attack ? t / attack : 1;
        if (t > off) e *= Math.exp(-(t - off) / tau);
        let p = pos;
        if (loop && p >= le - 1) p = ls + ((p - ls) % (loopLen - 1));
        const k = Math.floor(p);
        if (k + 1 >= d.length) break;
        const x = (d[k] + (d[k + 1] - d[k]) * (p - k)) * e * peak * (gainAt ? gainAt((idx) / SR) : 1);
        pos += rate;
        if (loop && pos >= le - 1) pos = ls + ((pos - ls) % (loopLen - 1));
        bus.L[idx] += x * gl;
        bus.R[idx] += x * gr;
        if (mix.wide) {
            // Haas width: the dry copy sits left, a 13 ms copy right (as the browser deck does)
            bus.L[idx + haas] += x * wl;
            bus.R[idx + haas] += x * wr;
        }
        bus.revL[idx] += x * mix.reverb * 0.7;
        bus.revR[idx] += x * mix.reverb * 0.7;
    }
}

/** Freeverb-style stereo reverb of the send buffers, added into L / R. */
function reverb(bus, wet = 0.5) {
    const combT = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const apT = [556, 441, 341, 225];
    const room = 0.86;
    const damp = 0.35;
    for (const [inp, out, spread] of [[bus.revL, bus.L, 0], [bus.revR, bus.R, 23]]) {
        const combs = combT.map((t) => ({ buf: new Float32Array(t + spread), i: 0, store: 0 }));
        const aps = apT.map((t) => ({ buf: new Float32Array(t + spread), i: 0 }));
        const pre = Math.round(0.022 * SR);
        for (let n = 0; n < bus.n; n++) {
            const x = (n >= pre ? inp[n - pre] : 0) * 0.015;
            let y = 0;
            for (const c of combs) {
                const o = c.buf[c.i];
                c.store = o * (1 - damp) + c.store * damp;
                c.buf[c.i] = x + c.store * room;
                if (++c.i >= c.buf.length) c.i = 0;
                y += o;
            }
            for (const a of aps) {
                const b = a.buf[a.i];
                a.buf[a.i] = y + b * 0.5;
                y = b - y;
                if (++a.i >= a.buf.length) a.i = 0;
            }
            out[n] += y * wet * 3;
        }
    }
}

/** Soft compressor (threshold -20 dB, 3:1, 15 / 300 ms) + makeup, then peak-normalise to -1 dBFS. */
function master(bus) {
    const th = Math.pow(10, -20 / 20);
    const atk = Math.exp(-1 / (0.015 * SR));
    const rel = Math.exp(-1 / (0.3 * SR));
    let envl = 0;
    for (let i = 0; i < bus.n; i++) {
        const lvl = Math.max(Math.abs(bus.L[i]), Math.abs(bus.R[i]));
        envl = lvl > envl ? atk * envl + (1 - atk) * lvl : rel * envl + (1 - rel) * lvl;
        const g = envl > th ? Math.pow(envl / th, 1 / 3 - 1) : 1;
        bus.L[i] *= g * 1.35;
        bus.R[i] *= g * 1.35;
    }
    let peak = 1e-9;
    for (let i = 0; i < bus.n; i++) peak = Math.max(peak, Math.abs(bus.L[i]), Math.abs(bus.R[i]));
    const g = 0.89 / peak;
    for (let i = 0; i < bus.n; i++) {
        bus.L[i] *= g;
        bus.R[i] *= g;
    }
}

function writeWav(path, bus, seconds) {
    const n = Math.min(bus.n, Math.ceil(seconds * SR));
    const fade = Math.round(SR * 1.5);
    const buf = Buffer.alloc(44 + n * 4);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + n * 4, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(2, 22);
    buf.writeUInt32LE(SR, 24);
    buf.writeUInt32LE(SR * 4, 28);
    buf.writeUInt16LE(4, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) {
        const f = i > n - fade ? (n - i) / fade : 1;
        for (const [c, ch] of [[0, bus.L], [1, bus.R]]) {
            const dither = (Math.random() - Math.random()) / 32768;
            const v = Math.max(-1, Math.min(1, ch[i] * f + dither));
            buf.writeInt16LE(Math.round(v * 32767), 44 + i * 4 + c * 2);
        }
    }
    writeFileSync(path, buf);
}

// ------------------------------------------------------------------------------------------------
// Renders
// ------------------------------------------------------------------------------------------------

/** One scene for `seconds`: returns a log of what played. */
function renderScene(scene, era, race, seconds, seed) {
    const bus = new Bus(seconds);
    const rnd = lcg(seed ^ 0x9e3779b9);
    const c = new Composer({ scene, era, race, rng: lcg(seed) });
    let t = 0.2;
    const log = new Set();
    while (t < seconds) {
        const bar = c.nextBar();
        const beatSec = 60 / bar.bpm;
        for (const ev of bar.events) mixNote(bus, ev, t + ev.t * beatSec + rnd() * 0.006, beatSec, rnd);
        log.add(`${bar.info.section}`);
        t += bar.beats * beatSec;
    }
    reverb(bus);
    master(bus);
    const k = c.song.key;
    return { bus, info: `${c.song.bpm} bpm ${c.song.meter}/4 ${k.mode} on ${['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][k.tonic]}, sections ${[...log].join(' ')}, lead ${c.song.arr.lead}, arp ${c.song.arr.arp}, pad ${c.song.arr.pad}` };
}

/**
 * A tour through several scenes with the director's transitions (fill bar + tempo glide + 3 s
 * crossfade; urgent scenes cut in on the next bar with a 1.4 s fade) and stingers ducking the score.
 */
function renderJourney(plan, stingers, era, race, seed) {
    const seconds = plan[plan.length - 1].at + 40;
    const bus = new Bus(seconds);
    const rnd = lcg(seed);
    const segs = [];
    const ducks = stingers.map((s) => ({ ...s, t0: Infinity, dur: 0, done: false }));
    const duckAt = (t) => {
        let g = 1;
        for (const d of ducks) {
            if (!d.done || t < d.t0 - 0.15) continue;
            if (t < d.t0 + d.dur * 0.85) g = Math.min(g, 0.28 + 0.72 * Math.exp(-(t - d.t0 + 0.15) / 0.08));
            else g = Math.min(g, 1 - 0.72 * Math.exp(-(t - (d.t0 + d.dur * 0.85)) / 0.9));
        }
        return g;
    };
    const fadeOf = (seg) => (t) => {
        let g = 1;
        if (t < seg.start + seg.fadeIn) g = Math.max(0, (t - seg.start) / seg.fadeIn);
        if (seg.end !== null && t > seg.end) g *= Math.max(0, 1 - (t - seg.end) / seg.fadeOut);
        return g * duckAt(t);
    };
    let cur = { scene: plan[0].scene, comp: new Composer({ scene: plan[0].scene, era, race, rng: lcg(seed + 1) }), start: 0, fadeIn: 0.4, end: null, fadeOut: 3 };
    segs.push(cur);
    let t = 0.2;
    let pi = 1;
    let armed = null;
    const log = [];
    while (t < seconds - 2) {
        let fill = null;
        if (armed) {
            cur.end = t;
            cur.fadeOut = 3;
            armed.start = t;
            armed.fadeIn = 2.4;
            cur = armed;
            segs.push(cur);
            armed = null;
            log.push(`${t.toFixed(1)}s -> ${cur.scene}`);
        } else if (pi < plan.length && t >= plan[pi].at) {
            const scene = plan[pi++].scene;
            const comp = new Composer({ scene, era, race, key: { ...cur.comp.key }, rng: lcg(seed + pi * 13) });
            const next = { scene, comp, start: t, fadeIn: 1.1, end: null, fadeOut: 1.4 };
            if (scene === 'battle' || scene === 'cataclysm') {
                cur.end = t;
                cur.fadeOut = 1.4;
                cur = next;
                segs.push(cur);
                log.push(`${t.toFixed(1)}s => ${scene} (urgent)`);
                mixNote(bus, { t: 0, d: 1, inst: era >= 3 ? 'timpani' : 'taiko', midi: era >= 3 ? 41 : 36, vel: 0.9, layer: 'stinger' }, t, 0.5, rnd);
            } else {
                armed = next;
                fill = { fill: true, bpm: Math.round((cur.comp.bpm + comp.bpm) / 2) };
            }
        }
        const seg = cur;
        const bar = seg.comp.nextBar(fill ?? {});
        const beatSec = 60 / bar.bpm;
        const g = fadeOf(seg);
        for (const ev of bar.events) mixNote(bus, ev, t + ev.t * beatSec + rnd() * 0.006, beatSec, rnd, g);
        if (fill && era >= 3 && bar.beats * beatSec >= 2.05) {
            mixNote(bus, { t: 0, d: 2 / beatSec, inst: 'swell', midi: 84, vel: 0.45, layer: 'fx' }, t + bar.beats * beatSec - 2, beatSec, rnd, g);
        }
        // stingers that fall in this bar land on its next beat
        for (const s of ducks) {
            if (s.done || s.at >= t + bar.beats * beatSec) continue;
            const k = Math.max(0, Math.ceil((s.at - t) / beatSec));
            const st = planStinger(s.kind, { key: seg.comp.key, era }, rnd);
            s.t0 = t + k * beatSec;
            s.dur = (st.beats * 60) / st.bpm;
            s.done = true;
            for (const ev of st.events) mixNote(bus, ev, s.t0 + (ev.t * 60) / st.bpm, 60 / st.bpm, rnd);
            log.push(`${s.t0.toFixed(1)}s stinger ${s.kind}`);
        }
        t += bar.beats * beatSec;
    }
    reverb(bus);
    master(bus);
    return { bus, seconds, log };
}

function renderStingers(era, seed) {
    const gap = 9;
    const seconds = STINGER_KINDS.length * gap + 2;
    const bus = new Bus(seconds);
    const rnd = lcg(seed);
    STINGER_KINDS.forEach((kind, i) => {
        const st = planStinger(kind, { key: { tonic: 2, mode: 'ionian' }, era }, rnd);
        for (const ev of st.events) mixNote(bus, ev, 0.3 + i * gap + (ev.t * 60) / st.bpm, 60 / st.bpm, rnd);
    });
    reverb(bus);
    master(bus);
    return { bus, seconds };
}

// ------------------------------------------------------------------------------------------------

const RACE_FOR = { title: 'human', dawn: 'elf', day: 'human', night: 'elf', winter: 'dwarf', sea: 'human', festival: 'human', tension: 'dwarf', battle: 'orc', mourning: 'human', cataclysm: 'orc' };
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const only = args.only;
const scenes = args.scenes ? args.scenes.split(',') : SCENE_IDS;
const eras = (args.eras ?? '1,3,5').split(',').map(Number);
const lines = [];

if (!only || only === 'scenes') {
    let i = 0;
    for (const scene of scenes) {
        if (!SCENES[scene]) continue;
        for (const era of scene === 'title' ? [4] : eras) {
            const race = args.race ?? RACE_FOR[scene] ?? 'human';
            const name = `${scene}-T${era}-${race}.wav`;
            const r = renderScene(scene, era, race, SECONDS, SEED + i++ * 101);
            writeWav(join(OUT, name), r.bus, SECONDS);
            lines.push(`${name}: ${r.info}`);
            console.log(`${name}  ${r.info}`);
        }
    }
}
if (!only || only === 'races') {
    for (const race of ['human', 'elf', 'dwarf', 'orc']) {
        const name = `race-day-T3-${race}.wav`;
        const r = renderScene('day', 3, race, 30, SEED + race.length * 7);
        writeWav(join(OUT, name), r.bus, 30);
        lines.push(`${name}: ${r.info}`);
        console.log(`${name}  ${r.info}`);
    }
    const name = 'era-T6-day-elf.wav';
    const r = renderScene('day', 6, 'elf', 30, SEED + 66);
    writeWav(join(OUT, name), r.bus, 30);
    console.log(`${name}  ${r.info}`);
    lines.push(`${name}: ${r.info}`);
}
if (!only || only === 'stingers') {
    for (const era of [2, 4, 6]) {
        const r = renderStingers(era, SEED + era);
        const name = `stingers-T${era}.wav`;
        writeWav(join(OUT, name), r.bus, r.seconds);
        lines.push(`${name}: ${STINGER_KINDS.join(', ')} (9 s apart)`);
        console.log(name);
    }
}
if (!only || only === 'journey') {
    const plan = [
        { scene: 'dawn', at: 0 }, { scene: 'day', at: 30 }, { scene: 'battle', at: 75 }, { scene: 'tension', at: 115 },
        { scene: 'mourning', at: 145 }, { scene: 'night', at: 180 }, { scene: 'festival', at: 215 },
    ];
    const stingers = [{ kind: 'war', at: 70 }, { kind: 'conquest', at: 108 }, { kind: 'funeral', at: 140 }, { kind: 'era', at: 205 }];
    const r = renderJourney(plan, stingers, 4, 'human', SEED + 5);
    writeWav(join(OUT, 'journey-T4-human.wav'), r.bus, r.seconds);
    lines.push(`journey-T4-human.wav: ${r.log.join('; ')}`);
    console.log('journey-T4-human.wav', r.log.join('; '));
}
writeFileSync(join(OUT, 'README.txt'), `Rendered ${new Date().toISOString()} by tools/renderMusic.mjs (seed ${SEED})\n\n${lines.join('\n')}\n`);
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${OUT}`);
