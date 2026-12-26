// Adaptive score (js/musicComposer.js, js/musicSynth.js, js/musicState.js, js/audioMusic.js):
// planning for every scene x era x race, key / mode, progressions, phrase structure, voice leading,
// determinism, scene hysteresis, stingers, instrument renders, the game-state sampler, and the director
// driven through a fake AudioContext (scene changes, stingers, the SFX / stinger tune arbiter).
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
    Composer, SceneSelector, desiredScene, SCENES, SCENE_IDS, SCENE_RULES, RACE_IDS, MODES, PROGRESSIONS,
    triadQuality, inKey, degToMidi, midiToDeg, arrange, eraAllows, planStinger, STINGER_KINDS, STINGER_EVENTS,
    PULSE_EVENTS, MAX_ONSETS_PER_STEP, LAYER_MIX,
} from '../js/musicComposer.js';
import { INSTRUMENTS, renderSync, sampleKeys, SYNTH_SR } from '../js/musicSynth.js';
import { MusicStateTracker } from '../js/musicState.js';
import { dawnAt, darknessAt, DAY_CYCLE_TICKS, NOON_TICK } from '../js/dayClock.js';
import { MusicDirector } from '../js/audioMusic.js';
import { AudioEngine, TUNE_TAKEOVER_MS } from '../js/audio.js';
import { World } from '../js/world.js';
import { TileType } from '../js/config.js';

/** Deterministic [0, 1) generator. */
function lcg(seed = 7) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** A Web Audio stand-in with a hand-driven clock: enough for MusicDirector and AudioEngine._sfx. */
function fakeAudioContext() {
    const ctx = { currentTime: 0, sampleRate: 48000, state: 'running', destination: { connect() {} }, sources: [] };
    const param = (v) => ({
        value: v,
        events: [],
        setValueAtTime(x, t) { this.events.push(['set', x, t]); },
        linearRampToValueAtTime(x, t) { this.events.push(['ramp', x, t]); },
        exponentialRampToValueAtTime(x, t) { this.events.push(['exp', x, t]); },
        setTargetAtTime(x, t, c) { this.events.push(['target', x, t, c]); },
        cancelScheduledValues(t) { this.events.push(['cancel', t]); },
        cancelAndHoldAtTime(t) { this.events.push(['hold', t]); },
    });
    const node = (extra = {}) => ({ connect: (n) => n, disconnect() {}, ...extra });
    Object.assign(ctx, {
        createGain: () => node({ gain: param(1) }),
        createStereoPanner: () => node({ pan: param(0) }),
        createDelay: () => node({ delayTime: param(0) }),
        createConvolver: () => node({ buffer: null }),
        createDynamicsCompressor: () => node({ threshold: param(0), knee: param(0), ratio: param(1), attack: param(0), release: param(0) }),
        createAnalyser: () => node({ fftSize: 512, getFloatTimeDomainData(a) { a.fill(0); } }),
        createBuffer: (ch, length, sampleRate) => {
            const data = Array.from({ length: ch }, () => new Float32Array(length));
            return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (src, c) => data[c].set(src) };
        },
        createBufferSource: () => {
            const src = node({
                buffer: null, playbackRate: param(1), loop: false, loopStart: 0, loopEnd: 0, startAt: null, stopAt: Infinity, onended: null,
                start(t = ctx.currentTime) { this.startAt = t; },
                stop(t = ctx.currentTime) { this.stopAt = t; }, // the last call wins, as in Web Audio
            });
            ctx.sources.push(src);
            return src;
        },
    });
    return ctx;
}

/** An AudioEngine on the fake context; its director is driven by the test (no timers). */
function fakeEngine() {
    const a = new AudioEngine();
    const ctx = fakeAudioContext();
    a.ctx = ctx;
    a.muted = false;
    a.bgmMuted = false;
    for (const k of ['masterGain', 'sfxBus', 'ambBus', 'musicBus', 'reverbSend']) a[k] = ctx.createGain();
    a.sfx.ctx = ctx;
    a.sfx.mode = 'idle';
    a.sfx.ready = () => true;
    a.sfx.pick = () => ctx.createBuffer(1, 32, 32000);
    const d = a.music;
    d._kickIdle = () => {}; // samples render when the test pumps the bank
    return { a, ctx, d };
}

/** Renders queued samples until `cond()` (or everything when it never holds). */
function renderUntil(d, cond = () => false) {
    const t0 = Date.now();
    while (!cond() && d.bank.pending > 0 && Date.now() - t0 < 60000) d.bank.pump(50);
}

/** Advances the audio clock by `sec`, ticking the scheduler every 25 ms; `each` runs after each tick. */
function advance(ctx, d, sec, each = null) {
    for (let t = 0; t < sec - 1e-9; t += 0.025) {
        ctx.currentTime += 0.025;
        d._tick();
        if (each && each() === true) return true;
    }
    return false;
}

const PITCHED_LAYERS = new Set(['pad', 'pad2', 'drone', 'bass', 'arp', 'lead', 'counter']);

function bars(c, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(c.nextBar());
    return out;
}

export default function register(register0) {
    // The director composes with Math.random: seeded here, so that no run of the suite depends on luck.
    const seed = Number(globalThis.process?.env?.MUSIC_SEED ?? 20261226);
    const test = (name, fn) => register0(name, () => {
        const random = Math.random;
        Math.random = lcg(seed);
        try {
            return fn();
        } finally {
            Math.random = random;
        }
    });
    test('Music theory: degrees map into the key and back, triad qualities match the modes', () => {
        const key = { tonic: 2, mode: 'dorian' };
        for (let d = -10; d <= 14; d++) {
            const m = degToMidi(key, d);
            assert.ok(inKey(key, m), `deg ${d}`);
            assert.equal(midiToDeg(key, m), d);
        }
        assert.equal(triadQuality('ionian', 0), 'maj');
        assert.equal(triadQuality('ionian', 6), 'dim');
        assert.equal(triadQuality('harmonicMinor', 4), 'maj', 'harmonic minor has a major V');
        assert.equal(triadQuality('lydian', 1), 'maj', 'lydian II');
    });

    test('Music progressions: every chord is a major/minor triad of its mode and each has a tonic', () => {
        for (const [mode, list] of Object.entries(PROGRESSIONS)) {
            assert.ok(MODES[mode], mode);
            assert.ok(list.length >= 4, `${mode} has a bank`);
            for (const p of list) {
                assert.equal(p.length, 4);
                assert.ok(p.includes(0), `${mode} ${p} visits the tonic`);
                for (const d of p) assert.ok(['maj', 'min'].includes(triadQuality(mode, d)), `${mode} ${p}: ${d} is ${triadQuality(mode, d)}`);
            }
            assert.equal(new Set(list.map(String)).size, list.length, `${mode}: no duplicate progressions`);
        }
    });

    test('Music composer: every scene x era x race plans 64 bars; notes in key, era instruments, bounded voices', () => {
        let seed = 1;
        let events = 0;
        for (const scene of SCENE_IDS) {
            for (let era = 1; era <= 6; era++) {
                for (const race of RACE_IDS) {
                    const c = new Composer({ scene, era, race, rng: lcg(seed++) });
                    for (const bar of bars(c, 64)) {
                        assert.ok(bar.beats === 3 || bar.beats === 4);
                        assert.ok(bar.bpm >= 45 && bar.bpm <= 150, `${scene} bpm ${bar.bpm}`);
                        const onsets = new Map();
                        for (const e of bar.events) {
                            events++;
                            const def = INSTRUMENTS[e.inst];
                            assert.ok(def, `${scene}/${era}/${race}: unknown instrument ${e.inst}`);
                            assert.ok(eraAllows(bar.info.era, e.inst), `${scene}/${bar.info.era}/${race}: ${e.inst} is anachronistic`);
                            assert.ok(Number.isFinite(e.t) && e.t >= 0 && e.t < bar.beats + 1e-6, `t ${e.t}`);
                            assert.ok(e.d > 0 && Number.isFinite(e.d), `d ${e.d}`);
                            assert.ok(e.vel > 0 && e.vel <= 1, `vel ${e.vel}`);
                            assert.ok(LAYER_MIX[e.layer], `layer ${e.layer}`);
                            assert.ok(Number.isInteger(e.midi) && e.midi >= 20 && e.midi <= 110, `midi ${e.midi}`);
                            if (PITCHED_LAYERS.has(e.layer)) {
                                assert.ok(!e.chroma, 'the score itself has no chromatic notes');
                                assert.ok(inKey(bar.info.key, e.midi), `${scene}/${era}/${race} ${e.layer} ${e.inst} ${e.midi} not in ${JSON.stringify(bar.info.key)}`);
                                assert.ok(e.midi >= def.range[0] && e.midi <= def.range[1], `${e.inst} ${e.midi} out of range`);
                            }
                            const s = Math.round(e.t * 4);
                            onsets.set(s, (onsets.get(s) ?? 0) + 1);
                        }
                        for (const v of onsets.values()) assert.ok(v <= MAX_ONSETS_PER_STEP, `${scene}: ${v} onsets in one step`);
                    }
                }
            }
        }
        assert.ok(events > 100000, `events planned: ${events}`);
    });

    test('Music composer: songs have sections, 8-bar phrases with forms, and no two consecutive phrases alike', () => {
        for (const scene of SCENE_IDS) {
            for (let seed = 1; seed <= 6; seed++) {
                const c = new Composer({ scene, era: 1 + (seed % 6), race: RACE_IDS[seed % RACE_IDS.length], rng: lcg(seed * 31) });
                const seen = [];
                let prevSig = null;
                let lastPhraseStart = -1;
                for (let i = 0; i < 160; i++) {
                    const bar = c.nextBar();
                    const info = bar.info;
                    if (info.barInPhrase === 0) {
                        const sig = c.phrase.sig;
                        assert.notEqual(sig, prevSig, `${scene} seed ${seed}: phrase repeated verbatim at bar ${i}`);
                        prevSig = sig;
                        lastPhraseStart = i;
                        if (['A', 'A2', 'B', 'B2', 'bridge'].includes(info.section)) {
                            assert.equal(info.phraseBars, 8, `${scene} ${info.section} phrase is 8 bars`);
                            assert.match(info.form, /^[ABC]{4}$/);
                            assert.ok(c.phrase.melody.length > 0, 'melody sections have a melody');
                        }
                    }
                    seen.push(info.section);
                }
                assert.ok(lastPhraseStart > 0);
                assert.ok(seen.includes('intro') && seen.includes('A'), `${scene}: intro and A`);
                assert.ok(seen.some((s) => s === 'B' || s === 'B2' || s === 'bridge' || s === 'A2'), `${scene}: a contrasting section`);
            }
        }
    });

    test('Music composer: melody lands on chord tones on strong beats and cadences end on the tonic', () => {
        const c = new Composer({ scene: 'day', era: 3, race: 'human', rng: lcg(5) });
        let strong = 0;
        let consonant = 0;
        let cadences = 0;
        for (let i = 0; i < 400; i++) {
            c.nextBar();
            const ph = c.phrase;
            if (c.barInPhrase !== 1 || !ph.melody.length) continue;
            const meter = c.song.meter;
            for (const n of ph.melody) {
                if (n.t % (meter === 4 ? 2 : 3) !== 0) continue;
                strong++;
                let chord = ph.chords[0];
                for (const x of ph.chords) if (x.start <= n.t) chord = x;
                const r = (((n.deg - chord.deg) % 7) + 7) % 7;
                if (r === 0 || r === 2 || r === 4 || (chord.seventh && r === 6)) consonant++;
            }
            if (ph.lastOfSection) {
                const last = ph.melody[ph.melody.length - 1];
                assert.equal((((last.deg % 7) + 7) % 7), 0, 'a section ends its melody on the tonic');
                assert.equal(ph.chords[ph.chords.length - 1].deg, 0, 'and its harmony on I');
                cadences++;
            }
        }
        assert.ok(strong > 100 && consonant / strong > 0.97, `strong-beat chord tones ${consonant}/${strong}`);
        assert.ok(cadences >= 4, `cadences ${cadences}`);
    });

    test('Music composer: pad chords are voice-led (small motion between chords)', () => {
        for (const scene of ['day', 'night', 'battle', 'mourning']) {
            const c = new Composer({ scene, era: 4, race: 'human', rng: lcg(9) });
            let prev = null;
            let moves = 0;
            let total = 0;
            for (let i = 0; i < 200; i++) {
                const bar = c.nextBar();
                const pad = bar.events.filter((e) => e.layer === 'pad' && e.t < 0.1);
                if (pad.length < 3) continue;
                const v = pad.map((e) => e.midi).sort((a, b) => a - b);
                if (prev) {
                    for (const n of v) total += Math.min(...prev.map((p) => Math.abs(p - n)));
                    moves += v.length;
                }
                prev = v;
            }
            assert.ok(moves > 50, `${scene} chords ${moves}`);
            assert.ok(total / moves <= 2.6, `${scene}: average voice motion ${(total / moves).toFixed(2)} semitones`);
        }
    });

    test('Music composer: deterministic with a seeded rng, different seeds differ', () => {
        const a = new Composer({ scene: 'festival', era: 3, race: 'dwarf', rng: lcg(77) });
        const b = new Composer({ scene: 'festival', era: 3, race: 'dwarf', rng: lcg(77) });
        const c = new Composer({ scene: 'festival', era: 3, race: 'dwarf', rng: lcg(78) });
        const A = JSON.stringify(bars(a, 80));
        assert.equal(A, JSON.stringify(bars(b, 80)));
        assert.notEqual(A, JSON.stringify(bars(c, 80)));
    });

    test('Music composer: variety over time (songs, progressions, keys, intensities, breaths)', () => {
        const c = new Composer({ scene: 'day', era: 3, race: 'human', rng: lcg(11) });
        const songs = new Set();
        const progs = new Set();
        const keys = new Set();
        const tempos = new Set();
        const intens = new Set();
        let quiet = 0;
        for (let i = 0; i < 320; i++) {
            const bar = c.nextBar();
            songs.add(bar.info.song);
            progs.add(c.section.prog.join(''));
            keys.add(`${bar.info.key.tonic}${bar.info.key.mode}`);
            tempos.add(bar.bpm);
            intens.add(bar.info.intensity);
            if (bar.events.length <= 2) quiet++;
        }
        assert.ok(songs.size >= 3, `songs ${songs.size}`);
        assert.ok(progs.size >= 4, `progressions ${progs.size}`);
        assert.ok(keys.size >= 2, `keys ${keys.size}`);
        assert.ok(tempos.size >= 2, `tempi ${tempos.size}`);
        assert.ok(intens.size >= 3, `intensity levels ${[...intens]}`);
        assert.ok(quiet >= 3, `breathing bars ${quiet}`);
    });

    test('Music composer: consecutive songs change the band', () => {
        let same = 0;
        let pairs = 0;
        for (const scene of ['day', 'night', 'battle', 'festival']) {
            const c = new Composer({ scene, era: 5, race: 'human', rng: lcg(scene.length * 13) });
            let prev = c.song;
            for (let i = 0; i < 600; i++) {
                c.nextBar();
                if (c.song === prev) continue;
                pairs++;
                if (c.song.arr.lead === prev.arr.lead && c.song.arr.arp === prev.arr.arp) same++;
                prev = c.song;
            }
        }
        assert.ok(pairs >= 12, `songs ${pairs}`);
        assert.ok(same / pairs < 0.25, `same lead and arp in ${same}/${pairs} consecutive songs`);
    });

    test('Music composer: intensity layers and the game bias / cap / override', () => {
        const c = new Composer({ scene: 'battle', era: 5, race: 'orc', rng: lcg(3) });
        c.setIntensity(0, 3, 0);
        const calm = bars(c, 16).filter((b) => b.info.intensity === 0);
        assert.ok(calm.length > 10, 'override 0 holds');
        for (const b of calm) assert.ok(!b.events.some((e) => e.layer === 'drums' || e.layer === 'lead'), 'intensity 0: no drums or lead');
        c.setIntensity(0, 3, 3);
        const full = bars(c, 16).filter((b) => b.info.intensity === 3);
        assert.ok(full.some((b) => b.events.some((e) => e.layer === 'drums')) && full.some((b) => b.events.some((e) => e.layer === 'bass')));
        c.setIntensity(2, 1, null);
        for (const b of bars(c, 16)) assert.ok(b.info.intensity <= 1, 'cap (paused) holds');
    });

    test('Music arrange: era palettes never use instruments from a later era; races colour the band', () => {
        for (const scene of SCENE_IDS) {
            for (let era = 1; era <= 6; era++) {
                for (const race of RACE_IDS) {
                    const a = arrange(scene, era, race, lcg(era * 7 + race.length));
                    for (const id of [a.lead, a.counter, a.arp, a.bass, a.pad, a.pad2, a.drone, ...Object.values(a.kit)]) {
                        if (!id) continue;
                        assert.ok(INSTRUMENTS[id], id);
                        assert.ok(eraAllows(era, id), `${scene} T${era} ${race}: ${id}`);
                    }
                }
            }
        }
        assert.ok(!eraAllows(1, 'synthPad') && eraAllows(6, 'synthPad') && eraAllows(6, 'flute'));
        // races colour the band without owning it: elves lean to harp / celesta, dwarves and orcs to brass
        const count = (race, role, ids, era = 4) => {
            const rng = lcg(race.length * 977);
            let n = 0;
            for (let i = 0; i < 400; i++) if (ids.includes(arrange('day', era, race, rng)[role])) n++;
            return n;
        };
        assert.ok(count('elf', 'lead', ['harp', 'celesta']) > count('human', 'lead', ['harp', 'celesta']) + 40, 'elf leads');
        assert.ok(count('dwarf', 'lead', ['brass']) > count('elf', 'lead', ['brass']) + 40, 'dwarf brass');
        assert.ok(count('orc', 'lead', ['ocarina', 'brass']) > count('human', 'lead', ['ocarina', 'brass']) + 40, 'orc leads');
        // no instrument monopolises a role once the era offers alternatives
        for (const race of ['human', 'elf', 'dwarf', 'orc']) {
            for (const era of [3, 4, 5, 6]) {
                const tally = {};
                const rng = lcg(era * 31 + race.length);
                for (const scene of SCENE_IDS) for (let i = 0; i < 60; i++) {
                    const l = arrange(scene, era, race, rng).lead;
                    tally[l] = (tally[l] ?? 0) + 1;
                }
                const top = Math.max(...Object.values(tally)) / (60 * SCENE_IDS.length);
                assert.ok(top < 0.5 && Object.keys(tally).length >= 5, `T${era} ${race}: leads ${JSON.stringify(tally)}`);
            }
        }
        let orcTaiko = 0;
        for (let i = 0; i < 40; i++) if (arrange('day', 3, 'orc', lcg(i)).kit.low === 'taiko') orcTaiko++;
        assert.equal(orcTaiko, 40);
    });

    test('Music race flavour: modes and tempo follow the race', () => {
        const modes = (scene, race) => {
            const set = new Set();
            for (let s = 0; s < 30; s++) set.add(new Composer({ scene, era: 3, race, rng: lcg(s) }).key.mode);
            return set;
        };
        for (const m of modes('day', 'elf')) assert.ok(['lydian', 'ionian'].includes(m), `elf day ${m}`);
        for (const m of modes('battle', 'orc')) assert.ok(['phrygian', 'harmonicMinor'].includes(m), `orc battle ${m}`);
        for (const m of modes('day', 'dwarf')) assert.ok(['mixolydian', 'dorian'].includes(m), `dwarf day ${m}`);
        const bpm = (race) => {
            let sum = 0;
            for (let s = 0; s < 30; s++) sum += new Composer({ scene: 'battle', era: 3, race, rng: lcg(s) }).bpm;
            return sum / 30;
        };
        assert.ok(bpm('orc') > bpm('elf') + 5, 'orcs fight faster');
    });

    test('Music SceneSelector: urgent scenes cut in, calm ones wait, and nothing flickers', () => {
        const sel = new SceneSelector('day');
        const step = (sec, state) => {
            let s;
            for (let t = 0; t < sec; t += 0.25) s = sel.update(0.25, state);
            return s;
        };
        // night flickering around its threshold every second never settles in, then flips once
        let switches = 0;
        let last = sel.scene;
        for (let i = 0; i < 120; i++) {
            const s = step(1, { night: i % 2 ? 0.55 : 0.1 });
            if (s !== last) switches++;
            last = s;
        }
        assert.equal(switches, 0, 'a flickering signal is never confirmed');
        assert.equal(step(6, { night: 0.7 }), 'night');
        assert.equal(step(2, { night: 0.3 }), 'night', 'hysteresis: night holds above its off threshold');
        // a battle cuts in fast even before the hold time is up
        const s1 = new SceneSelector('night');
        assert.equal(s1.update(0.5, { battle: 0.8, night: 1 }), 'night');
        let s = 'night';
        for (let t = 0; t < 1.5; t += 0.25) s = s1.update(0.25, { battle: 0.8, night: 1 });
        assert.equal(s, 'battle', 'battle enters within ~1.5 s');
        // and lingers after the fighting stops
        for (let t = 0; t < 10; t += 0.25) s = s1.update(0.25, { battle: 0, night: 1 });
        assert.equal(s, 'battle', 'battle holds');
        for (let t = 0; t < 12; t += 0.25) s = s1.update(0.25, { battle: 0, night: 1 });
        assert.equal(s, 'night', 'then returns');
        // title: immediate in and out; cataclysm outranks battle
        const s2 = new SceneSelector('day');
        assert.equal(s2.update(0.1, { title: true }), 'title');
        assert.equal(s2.update(0.6, { title: false }), 'day');
        assert.equal(desiredScene({ battle: 1, cataclysm: 1 }, 'day'), 'cataclysm');
        assert.equal(desiredScene({ water: 0.9 }, 'day'), 'sea');
        assert.equal(desiredScene({ water: 0.7 }, 'sea'), 'sea', 'sea hysteresis');
        assert.equal(desiredScene({ water: 0.7 }, 'day'), 'day');
        for (const r of SCENE_RULES) assert.ok(SCENES[r.scene], r.scene);
        assert.equal(SCENE_RULES.length, SCENE_IDS.length, 'every scene has a rule');
        // forced scene (dev page)
        s2.force('winter');
        assert.equal(s2.update(1, { battle: 1 }), 'winter');
        s2.force(null);
    });

    test('Music stingers: every kind plans a short phrase in key (chromatic notes flagged), mapped events exist', () => {
        for (const kind of STINGER_KINDS) {
            for (let era = 1; era <= 6; era++) {
                const p = planStinger(kind, { key: { tonic: 7, mode: 'dorian' }, era }, lcg(era));
                assert.ok(p.events.length >= 5, `${kind} T${era}`);
                const sec = (p.beats * 60) / p.bpm;
                assert.ok(sec >= 2 && sec <= 9, `${kind} lasts ${sec.toFixed(1)} s`);
                for (const e of p.events) {
                    const def = INSTRUMENTS[e.inst];
                    assert.ok(def, e.inst);
                    assert.ok(eraAllows(era, e.inst) || e.inst === 'choir' || e.inst === 'choirOo', `${kind} T${era} uses ${e.inst}`);
                    if (def.kind === 'pitched' && def.family !== 'drum') assert.ok(e.chroma || inKey(p.key, e.midi), `${kind}: ${e.inst} ${e.midi} out of key`);
                }
            }
        }
        assert.ok(planStinger('conquest', { era: 4 }).events.some((e) => e.chroma), 'the Picardy third is flagged');
        const src = readdirSync(new URL('../js/', import.meta.url))
            .filter((f) => f.endsWith('.js'))
            .map((f) => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'))
            .join('\n');
        for (const key of [...Object.keys(STINGER_EVENTS), ...Object.keys(PULSE_EVENTS)]) {
            const logged = src.includes(`'${key}'`) || (key.startsWith('event.war') && src.includes("WAR_REASON_EVENTS"));
            assert.ok(logged, `${key} is logged somewhere`);
        }
        for (const kind of Object.values(STINGER_EVENTS)) assert.ok(STINGER_KINDS.includes(kind), kind);
    });

    test('Music instruments: every sample renders finite, peak <= 1, click-free edges and loop seams', () => {
        for (const { id, root, rr } of sampleKeys()) {
            const s = renderSync(id, root, rr);
            const d = s.data;
            assert.equal(s.sr, SYNTH_SR);
            let peak = 0;
            let maxStep = 0;
            for (let i = 0; i < d.length; i++) {
                assert.ok(Number.isFinite(d[i]), `${id}:${root} NaN at ${i}`);
                peak = Math.max(peak, Math.abs(d[i]));
                if (i) maxStep = Math.max(maxStep, Math.abs(d[i] - d[i - 1]));
            }
            assert.ok(peak <= 1 && peak > 0.5, `${id}:${root} peak ${peak}`);
            assert.ok(Math.abs(d[0]) < 1e-3, `${id}:${root} starts at 0`);
            assert.ok(s.loud > 0.01 && s.loud < 1, `${id}:${root} loudness ${s.loud}`);
            const def = INSTRUMENTS[id];
            if (def.loop) {
                // the loop wraps from the last sample back to loopStart: the jump must look like any other step
                const jump = Math.abs(d[s.loopStart] - d[s.loopEnd - 1]);
                assert.ok(Math.abs(d[s.loopEnd - 1] - d[s.loopStart - 1]) < 1e-3, `${id}:${root} seam`);
                assert.ok(jump <= maxStep + 1e-6, `${id}:${root} loop jump ${jump} vs max step ${maxStep}`);
            } else {
                assert.ok(Math.abs(d[d.length - 1]) < 1e-3, `${id}:${root} ends at 0`);
            }
        }
        // deterministic: the same sample renders bit-identical
        const a = renderSync('lute', 64).data;
        const b = renderSync('lute', 64).data;
        assert.deepEqual(a.slice(1000, 1100), b.slice(1000, 1100));
        // KS tuning: the harp repeats after 40 periods of its pitch, within 10 cents
        const L = renderSync('harp', 60).data;
        const lag0 = (40 * SYNTH_SR) / 261.63;
        const at = Math.round(SYNTH_SR * 0.3);
        let best = -Infinity;
        let lag = 0;
        for (let k = Math.round(lag0 * 0.985); k <= lag0 * 1.015; k++) {
            let c = 0;
            for (let i = 0; i < 6000; i++) c += L[at + i] * L[at + i + k];
            if (c > best) {
                best = c;
                lag = k;
            }
        }
        const cents = 1200 * Math.log2(lag0 / lag);
        assert.ok(Math.abs(cents) < 10, `harp C4 is off by ${cents.toFixed(1)} cents`);
        // and it is a string, not a sine: overtones still sound a third of a second in
        let low = 0;
        let edge = 0;
        for (let i = 1; i < 6000; i++) {
            low += L[at + i] ** 2;
            edge += (L[at + i] - L[at + i - 1]) ** 2;
        }
        const w0 = (2 * Math.PI * 261.63) / SYNTH_SR;
        assert.ok(edge / low > 1.5 * w0 * w0, 'harp C4 has decayed to a bare sine');
    });

    test('Music state: view sampling of sea, winter, era / race, war, fights, plague and cataclysm', () => {
        const w = new World(40, 30, 16);
        for (let y = 0; y < 30; y++) for (let x = 0; x < 40; x++) w.getTile(x, y).type = x < 20 ? TileType.DEEP_WATER : TileType.GRASS;
        const tr = new MusicStateTracker();
        const sea = { left: 0, top: 0, right: 300, bottom: 400 };
        const land = { left: 340, top: 0, right: 620, bottom: 400 };
        const mk = (race, x, y, tech, pop, war = false, extra = {}) => ({ race, centerX: x, centerY: y, techLevel: tech, population: pop, isAtWar: () => war, stability: 75, resources: { food: 99 }, ...extra });
        const ai = { villages: [mk('elf', 30, 10, 4, 20), mk('orc', 2, 28, 2, 5)], entities: [] };
        let s = tr.update(w, ai, sea, { elapsed: 0 });
        assert.equal(s.water, 1);
        s = tr.update(w, ai, land, { elapsed: 1 });
        assert.equal(s.water, 0);
        assert.equal(s.race, 'elf');
        assert.equal(s.era, 4);
        assert.equal(s.war, 0);
        ai.villages[0].isAtWar = () => true;
        assert.ok(tr.update(w, ai, land, { elapsed: 2 }).war >= 0.65, 'a realm in view at war');
        // fighters trading blows in view
        const fighter = (x) => ({ x, y: 10, race: 'human', raceDef: { isCivilized: true }, isAlive: () => true, attackCooldown: 0.5, state: 'defend', target: { kind: 'entity' } });
        ai.entities = Array.from({ length: 12 }, (_, i) => fighter(24 + (i % 6)));
        assert.equal(tr.update(w, ai, land, { elapsed: 3 }).battle, 1);
        // plague
        ai.entities = Array.from({ length: 6 }, (_, i) => ({ ...fighter(25 + i), attackCooldown: 0, infected: true }));
        assert.ok(tr.update(w, ai, land, { elapsed: 4 }).mourning >= 0.5);
        // a cataclysm power used a moment ago, fading over 30 s
        assert.ok(tr.update(w, ai, land, { elapsed: 10, cataclysmAt: 9 }).cataclysm > 0.9);
        assert.equal(tr.update(w, ai, land, { elapsed: 60, cataclysmAt: 9 }).cataclysm, 0);
        // no villages at all: the wild, tier 1
        s = tr.update(w, { villages: [], entities: [] }, land, { elapsed: 61, title: true, paused: true });
        assert.equal(s.race, 'wild');
        assert.equal(s.era, 1);
        assert.ok(s.title && s.paused);
        // dawn follows the night
        let peak = 0;
        for (let t = 0; t < DAY_CYCLE_TICKS; t += 5) peak = Math.max(peak, dawnAt(t));
        assert.equal(peak, 1);
        assert.equal(dawnAt(NOON_TICK), 0, 'midday is not dawn');
        const light = Array.from({ length: DAY_CYCLE_TICKS }, (_, t) => t).find((t) => dawnAt(t + NOON_TICK) > 0) + NOON_TICK;
        assert.ok(darknessAt(light) > 0 && darknessAt(light) < 0.6 && darknessAt(light + 150) < darknessAt(light), 'dawn starts as the night lifts');
    });

    test('Music director headless: state, events and stingers never throw without an AudioContext', () => {
        const d = new MusicDirector({ ctx: null, musicBus: null, bgmMuted: false });
        assert.doesNotThrow(() => d.update(0.25, { night: 1, era: 3, race: 'human' }));
        for (let i = 0; i < 100; i++) d.update(0.25, { night: 1, era: 3, race: 'human' });
        assert.equal(d.selector.scene, 'night');
        // placed events by their tile (market day), unplaced ones by the names in their text
        const view = { x: 24, y: 24, halfW: 200, halfH: 120, tileSize: 16 };
        assert.equal(d.onWorldEvent({ textKey: 'event.marketDay', payload: 'Ashby', x: 1, y: 1 }, view), false);
        assert.ok(d.pulses.festival > 0.3, 'a market day in view pulses the festival signal');
        d.pulses.festival = 0;
        d.onWorldEvent({ textKey: 'event.marketDay', payload: 'Ashby', x: 400, y: 400 }, view);
        d.onWorldEvent({ textKey: 'event.festival', payload: 'Ashby (summer)', x: null, y: null }, view);
        assert.equal(d.pulses.festival, 0, 'far, or unplaced and naming no town in view');
        assert.equal(d.stinger('era'), false, 'no context: nothing plays');
        assert.equal(d.stinger('bogus'), false);
        assert.doesNotThrow(() => d.start());
        assert.equal(d.running, false);
        // the title theme keeps one palette whatever world runs behind it; the dev override wins
        assert.deepEqual({ ...d._context('title') }, { era: 4, race: 'human' });
        assert.equal(d._context('night').era, 3);
        d.forceContext({ era: 6, race: 'elf' });
        assert.deepEqual({ ...d._context('title') }, { era: 6, race: 'elf' });
        d.forceContext(null);
        const a = new AudioEngine();
        assert.equal(typeof a.musicStinger, 'function');
        assert.equal(a.musicStinger('war'), false);
        assert.doesNotThrow(() => a.onWorldEvent({ textKey: 'event.stateFuneral', x: 0, y: 0 }));
        assert.ok(a.music.pulses.mourning > 0);
    });

    test('Music events without a tile: near only when they name a town or realm in view, or by a power\'s (x,y)', () => {
        const d = new MusicDirector({ ctx: null, musicBus: null, bgmMuted: false });
        const stung = [];
        d.stinger = (k) => stung.push(k) && false;
        d.update(0.1, { era: 3, race: 'human', nearNames: new Set(['Moonglade', 'Kingdom of Ash']) });
        const view = { x: 100, y: 100, halfW: 300, halfH: 200, tileSize: 16 };
        const ev = (textKey, payload) => d.onWorldEvent({ textKey, payload, x: null, y: null }, view);
        // payload formats as logged by simulationAI.js / village.js / godPowers.js
        ev('event.festival', 'Grimmaw (autumn)');
        ev('event.festival', 'Moongladeville (spring)');
        ev('event.succession', 'Grimmaw: Torus (5.1)');
        assert.equal(d.pulses.festival, 0, 'a festival elsewhere (or a longer name) is not near');
        assert.deepEqual(stung, [], 'nor does a far succession call a stinger');
        ev('event.marriage', 'Zanok ♥ Koris (Moonglade)');
        assert.ok(d.pulses.festival > 0 && d.pulses.festival < 0.1, 'a wedding in view only tints the festival signal');
        for (let i = 0; i < 30; i++) ev('event.marriage', 'Zanok ♥ Koris (Moonglade)');
        assert.ok(d.pulses.festival < 0.1, 'pulses do not add up: thirty weddings are not a festival');
        ev('event.festival', 'Moonglade (autumn)');
        assert.ok(d.pulses.festival >= 0.6, 'a festival in a town in view starts the festival scene');
        ev('event.succession', 'Moonglade: Halra (6.2)');
        assert.deepEqual(stung, ['coronation']);
        ev('event.peace', 'Kingdom of Ash ↔ Kingdom of Oak');
        assert.deepEqual(stung, ['coronation', 'peace'], 'peace between realms, one of them in view');
        ev('event.nuke', '(90,90)');
        assert.equal(d.pulses.cataclysm, 0, 'a nuke far away (tile in its text) is not near');
        ev('event.nuke', '(8,7)');
        assert.equal(d.pulses.cataclysm, 1);
        assert.deepEqual(stung, ['coronation', 'peace', 'disaster', 'disaster'], 'disasters are heard everywhere');
        ev('event.war', 'All Realms');
        assert.equal(stung.length, 4, 'an unplaced event naming nothing in view is not near');
        assert.ok(!('event.rulerDied' in STINGER_EVENTS), 'a minor ruler\'s death has no stinger (rulers change every few minutes)');
    });

    test('Music state: near names, and only mythic bosses (not ambient sea serpents) mean cataclysm', () => {
        const w = new World(60, 30, 16);
        for (let y = 0; y < 30; y++) for (let x = 0; x < 60; x++) w.getTile(x, y).type = TileType.DEEP_WATER;
        const tr = new MusicStateTracker();
        const view = { left: 0, top: 0, right: 320, bottom: 320 };
        const town = (name, kingdomName, x, y) => ({ name, kingdomName, race: 'human', centerX: x, centerY: y, techLevel: 2, population: 9, isAtWar: () => false, stability: 70, resources: { food: 99 } });
        const ai = { villages: [town('Moonglade', 'Kingdom of Ash', 5, 5), town('Farhold', 'Kingdom of Oak', 58, 28)], entities: [] };
        const beast = (race) => ({ race, x: 8, y: 8, raceDef: { isCivilized: false }, isAlive: () => true, attackCooldown: 0 });
        ai.entities = [beast('sea_serpent'), beast('sea_serpent'), beast('reef_shark')];
        let s = tr.update(w, ai, view, { elapsed: 1 });
        assert.deepEqual([...s.nearNames].sort(), ['Kingdom of Ash', 'Moonglade']);
        assert.equal(s.cataclysm, 0, 'ambient ocean fauna is not a cataclysm');
        ai.entities.push(beast('kraken'));
        assert.equal(tr.update(w, ai, view, { elapsed: 2 }).cataclysm, 0.8);
        ai.villages.length = 0;
        assert.equal(tr.update(w, ai, view, { elapsed: 3 }).nearNames.size, 0, 'names are refreshed every sample');
    });

    test('Music director on a fake AudioContext: bars, calm change with fill bar, urgent cut on the beat, quick double cut', () => {
        const { ctx, d } = fakeEngine();
        const state = { era: 3, race: 'human' };
        d.forceScene('day');
        d.update(0.1, state);
        d.start();
        clearInterval(d.timer);
        d.timer = 1; // the test drives the scheduler
        renderUntil(d, () => d._ready(d.active.composer));
        advance(ctx, d, 4);
        assert.equal(d.active.scene, 'day');
        const playing = ctx.sources.filter((s) => s.startAt !== null && s.stopAt > s.startAt).length;
        assert.ok(playing >= 4, `notes scheduled: ${playing}`);
        assert.ok(d.lastBar && d.nextBarTime > ctx.currentTime, 'the next bar is planned ahead');

        // calm change: one fill bar of the old scene (tempo glide), then the swap on a bar line
        d.forceScene('night');
        d.update(0.1, state);
        let armedSeen = false;
        const swapped = advance(ctx, d, 30, () => {
            if (d.armed) {
                armedSeen = true;
                renderUntil(d, () => d._ready(d.armed.composer));
            }
            return d.active.scene === 'night';
        });
        assert.ok(swapped && armedSeen, 'night armed, then swapped in');
        assert.ok(Math.abs(d.lastBar.t - ctx.currentTime) < 0.35, 'the swap is planned on a bar line just ahead');
        const nightDeck = d.active.deck;
        renderUntil(d, () => d._ready(d.active.composer));
        advance(ctx, d, 3);
        const beat = d.lastBar.beatSec;
        const nightVoices = d._live.filter((v) => v.deck === nightDeck);
        assert.ok(nightVoices.length > 0);

        // urgent change: battle cuts in on the next beat; night notes after the cut never sound
        d.forceScene('battle');
        d.update(0.1, state);
        const asked = ctx.currentTime;
        advance(ctx, d, 6, () => d.active.scene === 'battle');
        const cut = d.lastBar.t;
        assert.equal(d.active.scene, 'battle');
        assert.ok(cut - asked <= beat + 0.4, `cut ${(cut - asked).toFixed(2)} s after the request (beat ${beat.toFixed(2)} s)`);
        for (const v of nightVoices) if (v.t0 >= cut + 0.002) assert.ok(v.src.stopAt <= v.t0, 'a cancelled night note never starts');

        // a second urgent cut within a second reuses the night deck: its old notes must not come back up
        advance(ctx, d, 0.5);
        d.forceScene('cataclysm');
        d.update(0.1, state);
        advance(ctx, d, 4, () => d.active.scene === 'cataclysm');
        assert.equal(d.active.scene, 'cataclysm');
        assert.equal(d.active.deck, nightDeck, 'decks alternate');
        const cut2 = d.lastBar.t;
        for (const v of nightVoices) assert.ok(v.src.stopAt <= Math.max(v.t0, cut2 + 0.1), 'every night voice is stopped by the second cut');
        d.stop();
    });

    test('Music director: a band is ready only when every pitch of its pad, bass and lead is rendered, and then no note is lost', () => {
        for (let k = 0; k < 24; k++) {
            const { ctx, d } = fakeEngine();
            const scene = ['day', 'night', 'winter', 'sea', 'mourning', 'festival'][k % 6];
            const comp = new Composer({ scene, era: 1 + (k % 6), race: ['human', 'elf', 'dwarf', 'orc'][k % 4], rng: lcg(k + 1) });
            const { pad, bass, lead } = comp.song.arr;
            const zones = [...new Set([pad, bass, lead])].flatMap((id) => INSTRUMENTS[id].roots.map((root) => [id, root]));
            const store = ([id, root]) => d.bank.ready.set(`${id}:${root}:0`, { buffer: ctx.createBuffer(1, 32000, 32000), root, loud: 0.1, loopStart: 0, loopEnd: 1 });
            for (const z of zones.slice(1)) store(z);
            assert.equal(d._ready(comp), false, `${scene}: ${zones[0].join(' at ')} is still missing`);
            store(zones[0]);
            assert.equal(d._ready(comp), true);
            const band = comp.song.arr;
            for (let i = 0; i < 8 && comp.song.arr === band; i++) {
                const bar = comp.nextBar();
                d.voiceEnds.length = 0;
                for (const ev of bar.events) {
                    if (['pad', 'bass', 'lead'].includes(ev.layer) && [pad, bass, lead].includes(ev.inst)) assert.ok(d.bank.get(ev.inst, ev.midi), `${scene}: ${ev.inst} ${ev.midi} sounds`);
                }
            }
        }
    });

    test('Music through the day: night falls on the same song, re-orchestrated at a section line; other scenes start their own', () => {
        const c = new Composer({ scene: 'day', era: 3, race: 'human', rng: lcg(5) });
        for (let i = 0; i < 3; i++) c.nextBar();
        const song = c.song;
        const key = { ...song.key };
        const section = c.section;
        c.setScene('night');
        while (c.section === section) {
            assert.equal(c.scene, 'day', 'not in the middle of a section');
            c.nextBar();
        }
        assert.equal(c.scene, 'night');
        assert.equal(c.song, song, 'the song goes on');
        assert.deepEqual(c.song.key, key);
        for (let i = 0; i < 80; i++) for (const e of c.nextBar().events) assert.ok(e.midi > 0 && Number.isFinite(e.vel), e.inst);
        c.setScene('day');
        c.setScene('night');
        assert.equal(c._pendingScene, null, 'asking for the scene already playing changes nothing');

        const { ctx, d } = fakeEngine();
        d.update(0.1, { era: 3, race: 'human' });
        d.start();
        clearInterval(d.timer);
        d.timer = 1;
        renderUntil(d, () => d._ready(d.active.composer));
        advance(ctx, d, 2);
        const comp = d.active.composer;
        for (let i = 0; i < 30; i++) d.update(1, { era: 3, race: 'human', night: 1 });
        advance(ctx, d, 6);
        assert.equal(d.active.scene, 'night');
        assert.equal(d.active.composer, comp, 'same composer, same song');
        for (let i = 0; i < 30; i++) d.update(1, { era: 3, race: 'human' });
        advance(ctx, d, 6);
        assert.equal(d.active.scene, 'night', 'no second change within 45 s, however fast the days go by');
        d.stop();
    });

    test('Music stingers on a fake AudioContext: ready gate, muted music, stronger cuts weaker, tune arbiter both ways', () => {
        const { a, ctx, d } = fakeEngine();
        d.forceScene('day');
        d.update(0.1, { era: 3, race: 'human' });
        d.start();
        clearInterval(d.timer);
        d.timer = 1;
        renderUntil(d, () => d._ready(d.active.composer));
        advance(ctx, d, 1);
        const reset = () => {
            d._lastStinger = { t: -Infinity, kind: null, prio: 0 };
            d._lastKind.clear();
            a._tune = { at: -Infinity, by: null, src: null, voice: null };
            a._lastPlay.clear();
        };
        // the tune must be rendered: no silent, score-ducking stinger
        const has = d.bank.has.bind(d.bank);
        d.bank.has = () => false;
        assert.equal(d.stinger('war'), false, 'not rendered yet: no stinger');
        d.bank.has = has;
        assert.ok(d.bank.pending > 0, 'its instruments are queued');
        renderUntil(d);
        assert.equal(d.stinger('war'), true);
        const duck = d.nodes.stDuck.gain.events.find((e) => e[0] === 'target' && e[1] === 0.28);
        assert.ok(duck, 'the score ducks under the stinger');

        // a stronger stinger cuts the one still sounding
        reset();
        assert.equal(d.stinger('era'), true);
        const eraVoices = [...d._stingerVoices];
        assert.ok(eraVoices.length > 3);
        advance(ctx, d, 1);
        assert.equal(d.stinger('founded'), false, 'a weaker one waits');
        assert.equal(d.stinger('age'), true, 'a stronger one cuts in');
        const at = ctx.currentTime;
        for (const v of eraVoices) assert.ok(v.src.stopAt <= Math.max(v.t0, at + 0.1), 'the era stinger is faded out');

        // arbiter, stinger first: the fanfare SFX of the same moment is dropped
        reset();
        assert.equal(d.stinger('peace'), true);
        assert.equal(a._sfx('peace'), false, 'no fixed-key fanfare over the stinger');
        assert.equal(a._sfx('coins'), true, 'plain SFX are untouched');

        // fanfare first, in the same breath (the sim plays it, then logs the event): the stinger takes over
        reset();
        assert.equal(a._sfx('peace'), true);
        const fanfare = ctx.sources[ctx.sources.length - 1];
        const peace = { textKey: 'event.peaceWhite', payload: 'Kingdom of Ash ↔ Kingdom of Oak', x: null, y: null };
        a.onWorldEvent(peace);
        assert.equal(a._tune.by, 'sfx', 'realms far away: no stinger, the fanfare stays');
        d.update(0.1, { era: 3, race: 'human', nearNames: new Set(['Kingdom of Oak']) });
        a.onWorldEvent(peace);
        assert.equal(a._tune.by, 'stinger');
        assert.ok(fanfare.stopAt <= fanfare.startAt, 'the unheard fanfare is stopped before it sounds');

        // fanfare already heard: the stinger is skipped and the fanfare plays on
        reset();
        assert.equal(a._sfx('village'), true);
        const heard = ctx.sources[ctx.sources.length - 1];
        a._tune.at -= TUNE_TAKEOVER_MS + 60;
        assert.equal(d.stinger('founded'), false);
        assert.equal(heard.stopAt, Infinity);

        // silent buses never take the moment: SFX at zero lets the stinger play...
        reset();
        a.setVolume('sfx', 0);
        assert.equal(a._sfx('peace'), true);
        assert.equal(d.stinger('peace'), true);
        a.setVolume('sfx', 1);
        // ...and music at zero (not muted) plays no stinger, so the fanfare carries the moment
        reset();
        a.setVolume('music', 0);
        assert.equal(d.stinger('peace'), false);
        assert.equal(a._sfx('peace'), true);
        a.setVolume('music', 0.8);
        d.stop();
    });

    test('Music director prefetches the game\'s palette behind the title theme, and again for a new era', () => {
        const { ctx, d } = fakeEngine();
        d.forceScene('title');
        d.update(0.1, { era: 2, race: 'orc' });
        d.start();
        clearInterval(d.timer);
        d.timer = 1;
        renderUntil(d, () => d._ready(d.active.composer));
        advance(ctx, d, 1);
        const fetched = (id) => d.bank.has(id) || [...d.bank.queued.keys()].some((k) => k.startsWith(`${id}:`));
        assert.deepEqual({ ...d._context() }, { era: 4, race: 'human' }, 'the title plays its own palette');
        assert.ok(fetched('taiko') && !fetched('synthLead'), 'T2 orc (the game behind the title) is fetched, T6 not yet');
        d.update(0.1, { era: 6, race: 'elf' });
        advance(ctx, d, 4);
        assert.equal(d.active.scene, 'title');
        assert.ok(fetched('synthLead'), 'a new era in the game is fetched while the title still plays');
        d.stop();
    });
}
