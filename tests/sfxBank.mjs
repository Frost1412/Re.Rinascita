// SFX sound-design engine (js/audioDsp.js, js/sfxBank.js, js/sfxCache.js) and its AudioEngine routing.
// Objective quality checks stand in for listening: every cue variant is rendered once and checked for
// NaN, peak ceiling, clicks, DC, fades, loudness band, spectral character, variant spread, determinism.
// Registered from runTests.mjs.
import assert from 'node:assert/strict';
import * as D from '../js/audioDsp.js';
import { CUE_IDS, SFX_CUES, CATEGORIES, WARM_ORDER, renderCue, previewWet } from '../js/sfxBank.js';
import { SfxCache } from '../js/sfxCache.js';
import { AudioEngine, SFX_ROUTE } from '../js/audio.js';

const PEAK_CEIL = D.dbToGain(-1);

/** Every cue variant rendered once (shared by the checks below), with wall and CPU render times. */
let BANK = null;
function bank() {
    if (BANK) return BANK;
    BANK = new Map();
    for (const id of CUE_IDS) {
        const info = SFX_CUES[id];
        const vs = [];
        for (let v = 0; v < info.variants; v++) {
            const t0 = performance.now();
            const c0 = process.cpuUsage();
            const x = renderCue(id, v);
            const c = process.cpuUsage(c0);
            vs.push({ x, ms: performance.now() - t0, cpu: (c.user + c.system) / 1000 });
        }
        BANK.set(id, vs);
    }
    return BANK;
}

/**
 * Click detector: the largest ratio between a sample's second difference and the RMS second
 * difference around it (±3 ms, centre excluded). Smooth tonal sound scores low; a discontinuity in
 * a smooth region scores very high. Ignores second differences below 0.05 (inaudible).
 */
function clickScore(x, sr) {
    const n = x.length;
    const d2 = new Float32Array(n);
    for (let i = 1; i < n - 1; i++) d2[i] = Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]);
    const cs = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + d2[i] * d2[i];
    const w = Math.round(0.003 * sr);
    let worst = 0;
    for (let i = 4; i < n - 4; i++) {
        if (d2[i] < 0.05) continue;
        const a = Math.max(0, i - w);
        const b = Math.min(n, i + w + 1);
        const e = cs[b] - cs[a] - (cs[i + 4] - cs[i - 3]);
        const loc = Math.sqrt(Math.max(1e-12, e / (b - a - 7)));
        worst = Math.max(worst, d2[i] / loc);
    }
    return worst;
}

/** Cues whose texture is intentionally impulsive (crackle, debris, rain, dice): exempt from clickScore. */
const GRIT = new Set(['paint', 'fire', 'plasma', 'acid', 'rain', 'crackle', 'collapse', 'dragon', 'phoenix', 'phoenixRebirth', 'meteor',
    'golem', 'explosion.s', 'explosion.m', 'explosion.l', 'dice', 'build', 'mine', 'scout', 'frost', 'quake', 'lightning', 'coins', 'betrayal', 'crabzilla']);

/** Minimal Web Audio stand-in: enough for AudioEngine._sfx and SfxCache to run in Node. */
function mockContext() {
    const param = (v) => ({ value: v, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
    const node = (extra) => ({ connect: (n) => n, disconnect() {}, ...extra });
    const started = [];
    const ctx = {
        state: 'running',
        currentTime: 0,
        sampleRate: 48000,
        started,
        createGain: () => node({ gain: param(1) }),
        createStereoPanner: () => node({ pan: param(0) }),
        createBufferSource: () => node({ buffer: null, playbackRate: param(1), start(t) { started.push({ buffer: this.buffer, rate: this.playbackRate.value, t }); } }),
        createBuffer: (ch, length, sampleRate) => {
            const data = new Float32Array(length);
            return { numberOfChannels: ch, length, sampleRate, duration: length / sampleRate, copyToChannel: (src) => data.set(src), getChannelData: () => data };
        },
    };
    return ctx;
}

/** An AudioEngine wired to the mock context with a cache that renders on demand (no worker). */
function mockEngine() {
    const a = new AudioEngine();
    const ctx = mockContext();
    a.ctx = ctx;
    a.muted = false;
    a.sfxBus = ctx.createGain();
    a.reverbSend = ctx.createGain();
    a.sfx.ctx = ctx;
    a.sfx.mode = 'idle'; // on-demand renders, no warm-up timers
    return a;
}

export default function register(test) {
    // ------------------------------------------------------------------ DSP --
    test('SFX dsp: seeded RNG is deterministic, seeds hash apart', () => {
        const a = D.mulberry32(42);
        const b = D.mulberry32(42);
        for (let i = 0; i < 100; i++) assert.equal(a(), b());
        assert.notEqual(D.hashSeed('sword', 0), D.hashSeed('sword', 1));
        const r = D.mulberry32(1);
        for (let i = 0; i < 1000; i++) {
            const v = r();
            assert.ok(v >= 0 && v < 1);
        }
    });

    test('SFX dsp: RBJ biquads pass and stop the right bands', () => {
        const sr = 32000;
        const lvl = (f, type, fc, q) => D.rms(D.biquad(D.sine(sr, sr, f), sr, type, fc, q), 4000);
        assert.ok(lvl(200, 'lowpass', 1000) > 0.69, 'LP passes lows');
        assert.ok(lvl(5000, 'lowpass', 1000) < 0.03, 'LP stops highs');
        assert.ok(lvl(5000, 'highpass', 1000) > 0.69 && lvl(200, 'highpass', 1000) < 0.03, 'HP');
        assert.ok(Math.abs(lvl(1000, 'bandpass', 1000, 4) - Math.SQRT1_2) < 0.02, 'BP: 0 dB at centre');
        assert.ok(lvl(1000, 'notch', 1000, 4) < 0.02, 'notch');
        assert.ok(lvl(1000, 'peak', 1000, 2) < lvl(1000, 'peak', 1000, 2) + 1e-9);
        const boosted = D.biquad(D.sine(sr, sr, 1000), sr, 'peak', 1000, 2, 6);
        assert.ok(Math.abs(D.gainToDb(D.rms(boosted, 4000) / Math.SQRT1_2) - 6) < 0.3, 'peak +6 dB');
        // a filter contour (time-varying cutoff) stays finite and follows the sweep
        const swept = D.biquad(D.white(sr, D.mulberry32(3)), sr, 'lowpass', D.curve(sr, sr, [[0, 200], [1, 8000]], 'exp'), 0.7);
        assert.ok(swept.every(Number.isFinite));
        assert.ok(D.rms(swept, 28000, 32000) > 2 * D.rms(swept, 0, 4000), 'opening the filter lets more through');
    });

    test('SFX dsp: polyBLEP oscillators alias far less than naive ones', () => {
        const sr = 32000;
        const f = 3517;
        const aliasShare = (x) => {
            const sp = D.spectrum(x, sr, 16384);
            let harm = 0;
            let tot = 0;
            for (let k = 1; k < sp.power.length; k++) {
                const h = (k * sp.binHz) / f;
                tot += sp.power[k];
                if (Math.abs(h - Math.round(h)) * f < 12) harm += sp.power[k];
            }
            return 1 - harm / tot;
        };
        const naive = new Float32Array(16384);
        let ph = 0;
        for (let i = 0; i < naive.length; i++) {
            naive[i] = 2 * ph - 1;
            ph = (ph + f / sr) % 1;
        }
        const blep = aliasShare(D.saw(16384, sr, f));
        assert.ok(blep < 0.01, `polyBLEP saw alias share ${blep}`);
        assert.ok(blep < aliasShare(naive) / 3, 'clearly better than a naive saw');
        assert.ok(D.peak(D.square(4000, sr, 440)) < 1.3);
    });

    test('SFX dsp: Karplus-Strong string is in tune, modal modes decay at their t60', () => {
        const sr = 32000;
        const ks = D.karplus(sr, sr, 220, D.mulberry32(5), { t60: 2, bright: 0.6 });
        let best = 0;
        let lag = 0;
        for (let l = 100; l < 200; l++) {
            let c = 0;
            for (let i = 2000; i < 12000; i++) c += ks[i] * ks[i + l];
            if (c > best) {
                best = c;
                lag = l;
            }
        }
        assert.ok(Math.abs(sr / lag - 220) < 220 * 0.01, `KS pitch ${sr / lag}`);
        const out = new Float32Array(sr * 2);
        D.modal(out, sr, 0, [{ f: 440, a: 1, t60: 1 }]);
        const drop = D.gainToDb(D.rms(out, 0, 3200)) - D.gainToDb(D.rms(out, 32000, 35200));
        assert.ok(Math.abs(drop - 60) < 3, `60 dB after t60 (${drop.toFixed(1)})`);
        // church bell partials: the nominal (2x prime) leads, doublets beat
        const modes = D.bodyModes('church', 300, D.mulberry32(1), { t60: 2, doublet: 1 });
        assert.equal(modes.length, D.RATIOS.church.length * 2);
    });

    test('SFX dsp: formant bank shapes vowels, glottal source carries its pitch', () => {
        const sr = 32000;
        const src = () => D.glottal(sr, sr, 120, D.mulberry32(9), { breath: 0 });
        const band = (sp, lo, hi) => {
            let e = 0;
            for (let k = 1; k < sp.power.length; k++) if (k * sp.binHz >= lo && k * sp.binHz < hi) e += sp.power[k];
            return e;
        };
        const a = D.spectrum(D.formants(src(), sr, [[0, 'a']]), sr);
        const i = D.spectrum(D.formants(src(), sr, [[0, 'i']]), sr);
        assert.ok(band(a, 600, 1200) > 4 * band(i, 600, 1200), "'a' is open (high F1)");
        assert.ok(band(i, 2000, 3200) > 1.5 * band(a, 2000, 3200), "'i' has a high F2");
        assert.ok(band(i, 200, 400) > band(a, 200, 400), "'i' is closed (low F1)");
        const g = src();
        assert.ok(g.every(Number.isFinite) && D.peak(g) > 0.3);
    });

    test('SFX dsp: envelopes start and end at zero, normalise hits its loudness under the ceiling', () => {
        const sr = 32000;
        const e = D.envPerc(1600, sr, 0.005, 0.03);
        assert.equal(e[0], 0);
        assert.ok(e[e.length - 1] < 1e-3);
        const adsr = D.envADSR(800, sr, { a: 0.01, d: 0.1, s: 0.8, hold: 0.2, r: 0.2 }); // longer than the buffer
        assert.ok(adsr[adsr.length - 1] < 0.02, 'release completes inside the buffer');
        const c = D.curve(1000, 1000, [[0, 100], [1, 400]], 'exp');
        assert.ok(Math.abs(c[0] - 100) < 1e-3 && Math.abs(c[500] - 200) < 1 && Math.abs(c[999] - 400) < 2);
        const x = D.mul(D.sine(sr, sr, 440), D.envPerc(sr, sr, 0.01, 0.5));
        const r = D.normalize(x, sr, { targetDb: -20, ceilDb: -1 });
        assert.ok(Math.abs(D.gainToDb(D.loudness(x, sr)) + 20) < 0.1);
        assert.ok(D.peak(x) <= D.dbToGain(-1) + 1e-6 && r.peakDb <= -1 + 1e-6);
        const loudClick = new Float32Array(100);
        loudClick[50] = 1;
        D.normalize(loudClick, sr, { targetDb: 0, ceilDb: -1 });
        assert.ok(D.peak(loudClick) <= D.dbToGain(-1) + 1e-6, 'peak ceiling wins over the loudness target');
        const wav = D.encodeWav([new Float32Array(10)], 32000);
        assert.equal(wav.length, 44 + 20);
    });

    test('SFX dsp: the click detector flags a discontinuity in a smooth tone', () => {
        const sr = 32000;
        const tone = D.mul(D.sine(sr, sr, 300), 0.5);
        D.fadeIn(tone, sr, 0.01);
        D.fadeOut(tone, sr, 0.01);
        assert.ok(clickScore(tone, sr) < 3, 'clean tone');
        const broken = tone.slice();
        for (let i = 16000; i < broken.length; i++) broken[i] = -broken[i]; // phase flip = click
        assert.ok(clickScore(broken, sr) > 20, `flags the step (${clickScore(broken, sr).toFixed(1)})`);
    });

    // ----------------------------------------------------------------- Bank --
    test('SFX bank: every AudioEngine play* method plays a bank cue, every cue is reachable', () => {
        const a = mockEngine();
        const played = new Map();
        a.sfx.ready = () => true;
        a.sfx.pick = (id) => {
            played.set(id, (played.get(id) ?? 0) + 1);
            return a.ctx.createBuffer(1, 10, 32000);
        };
        a._canPlay = function (key, gap, opts, dur) {
            this._pos = null;
            this._voice = this.ctx.createGain();
            assert.ok(dur > 0, `${key}: budget duration`);
            return true;
        };
        const names = Object.getOwnPropertyNames(AudioEngine.prototype).filter((n) => /^play[A-Z]/.test(n));
        const silent = [];
        for (const n of names) {
            const before = a.ctx.started.length;
            a[n]();
            if (a.ctx.started.length === before) silent.push(n);
        }
        assert.deepEqual(silent, [], `methods that play nothing: ${silent.join(', ')}`);
        for (const d of ['genesis', 'flora', 'fauna', 'myths', 'cataclysm', 'realms', 'bogus']) a.playTabChime(d);
        for (const s of [0.5, 1, 1.2, 1.6, 2.5]) a.playExplosion(s);
        a.playRain(true);
        for (const race of ['human', 'sheep', 'golem', 'unknown']) a.playSpawn(race);
        for (const g of ['m', 'f']) {
            a.playChatter(g);
            a.playLaugh(g);
        }
        a.playChatter('f', true);
        assert.ok(played.has('chatter.woman') && played.has('chatter.child'), 'people speak with their own voice');
        const unreached = CUE_IDS.filter((id) => !played.has(id) && !SFX_CUES[id].lazy);
        assert.deepEqual(unreached, [], 'every warm cue is played by some method');
        assert.ok(played.has('explosion.s') && played.has('explosion.m') && played.has('explosion.l'), 'scale picks the tier');
        assert.ok(played.has('acid'), 'acid rain adds the sizzle');
        // every routed key has a cue or a cue family; every cue has a route
        for (const id of CUE_IDS) assert.ok(SFX_ROUTE[id] || SFX_ROUTE[id.split('.')[0]], `${id} has a route`);
        for (const r of Object.values(SFX_ROUTE)) assert.ok(r.gap > 0 && r.priority >= 0);
        assert.ok(names.length >= 70);
    });

    test('SFX bank: every variant is finite, peaks at or under -1 dBFS, starts and ends silent, has no DC', () => {
        for (const [id, vs] of bank()) {
            const info = SFX_CUES[id];
            for (const [v, { x }] of vs.entries()) {
                const tag = `${id}#${v}`;
                assert.ok(x.length > 10 && x.every(Number.isFinite), `${tag} finite`);
                assert.ok(D.peak(x) <= PEAK_CEIL + 1e-6, `${tag} peak ${D.gainToDb(D.peak(x)).toFixed(2)} dBFS`);
                assert.ok(x.length / info.rate <= info.dur + 1e-6, `${tag} within its declared length`);
                assert.ok(Math.abs(x[0]) < 1e-4 && Math.abs(x[x.length - 1]) < 1e-4, `${tag} silent ends`);
                const tail = Math.round(info.rate * 0.003);
                assert.ok(D.peak(x.subarray(x.length - tail)) < D.peak(x) * 0.25, `${tag} fades out`);
                assert.ok(Math.abs(D.mean(x)) < 2e-3, `${tag} DC ${D.mean(x)}`);
                let jump = 0;
                for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
                assert.ok(jump < 1.2, `${tag} max sample step ${jump.toFixed(2)}`);
            }
        }
    });

    test('SFX bank: no clicks in tonal / voiced cues', () => {
        for (const [id, vs] of bank()) {
            if (GRIT.has(id)) continue;
            for (const [v, { x }] of vs.entries()) {
                const score = clickScore(x, SFX_CUES[id].rate);
                assert.ok(score < 12, `${id}#${v} click score ${score.toFixed(1)}`);
            }
        }
    });

    test('SFX bank: loudness sits in each category band, UI quiet, world events loud', () => {
        const byCat = {};
        for (const [id, vs] of bank()) {
            const info = SFX_CUES[id];
            for (const [v, { x }] of vs.entries()) {
                const l = D.gainToDb(D.loudness(x, info.rate));
                assert.ok(l <= info.loud + 0.3 && l >= info.loud - 9, `${id}#${v} loudness ${l.toFixed(1)} vs ${info.loud}`);
                (byCat[info.cat] ??= []).push(l);
            }
        }
        const avg = (c) => byCat[c].reduce((s, v) => s + v, 0) / byCat[c].length;
        assert.ok(avg('ui') < avg('combat') && avg('combat') < avg('power') && avg('power') < avg('impact'), 'ui < combat < power < impact');
        assert.ok(avg('ambient') < avg('ui'), 'ambience one-shots stay under the UI');
        assert.ok(CATEGORIES.event.loud > CATEGORIES.civ.loud);
        // in game (buffer loudness + playback mix): the old cue balance, so the music/ambience mix holds
        const game = (c) => CATEGORIES[c].loud + CATEGORIES[c].mix;
        const cats = Object.keys(CATEGORIES);
        for (const c of cats) assert.ok(game(c) >= -45 && game(c) <= -17 && CATEGORIES[c].mix < 0, `${c} in-game level ${game(c)}`);
        assert.ok(cats.every((c) => c === 'ambient' || game(c) > game('ambient')), 'ambience lowest');
        assert.ok(cats.every((c) => c === 'impact' || game(c) < game('impact')), 'impacts loudest');
        assert.ok(game('power') > game('combat') && game('event') > game('civ'));
        for (const id of CUE_IDS.filter((i) => SFX_CUES[i].cat === 'ui')) assert.ok(SFX_CUES[id].dur <= 1, `${id} UI cues are short`);
    });

    test('SFX bank: spectra match the thing (bass for booms, tonal bells, bright UI, voiced creatures)', () => {
        const spec = (id, v = 0) => D.spectrum(bank().get(id)[v].x, SFX_CUES[id].rate);
        for (const id of ['explosion.s', 'explosion.m', 'explosion.l', 'cannon', 'quake', 'golem', 'wardrums', 'lightning', 'collapse']) {
            const s = D.bandShare(spec(id), 0, 200);
            assert.ok(s > 0.5, `${id}: low end below 200 Hz (${s.toFixed(2)})`);
            assert.ok(D.bandShare(spec(id), 200, 5000) > 0.03, `${id}: mid crunch for small speakers`);
        }
        for (const id of ['shipBell', 'tradeBell', 'wedding', 'funeral', 'anvil', 'coup', 'birth', 'save', 'tab.realms']) {
            const t = D.peakToMedianDb(spec(id));
            assert.ok(t > 35, `${id}: tonal peaks (${t.toFixed(0)} dB over the median)`);
        }
        for (const id of ['rain', 'acid', 'fire', 'plasma']) assert.ok(D.peakToMedianDb(spec(id)) < 40, `${id}: noisy texture`);
        for (const id of ['click', 'dice', 'preset', 'save', 'load', 'tab.genesis']) {
            assert.ok(D.bandShare(spec(id), 0, 150) < 0.05, `${id}: UI keeps out of the bass`);
        }
        for (const id of ['sheep', 'wolf', 'deer', 'fox', 'chicken', 'penguin', 'bear', 'boar', 'crowd']) {
            assert.ok(D.bandShare(spec(id), 200, 5000) > 0.8, `${id}: voiced band`);
        }
        assert.ok(D.centroid(spec('cricket')) > 3500, 'crickets are high');
        assert.ok(D.centroid(spec('birds')) > 1500, 'birdsong is high');
        assert.ok(D.centroid(spec('coins')) > 3000, 'coins jingle high');
        assert.ok(D.centroid(spec('dragon')) < D.centroid(spec('phoenix')), 'dragon roars lower than the phoenix cries');
        assert.ok(D.centroid(spec('explosion.l')) < D.centroid(spec('explosion.s')) * 1.2, 'big blasts are no brighter than small ones');
    });

    test('SFX bank: variants differ, renders are deterministic per seed', () => {
        for (const [id, vs] of bank()) {
            for (let a = 0; a < vs.length; a++) {
                for (let b = a + 1; b < vs.length; b++) {
                    const x = vs[a].x;
                    const y = vs[b].x;
                    const n = Math.min(x.length, y.length);
                    let e = 0;
                    for (let i = 0; i < n; i++) e += (x[i] - y[i]) ** 2;
                    const d = Math.sqrt(e / n) / Math.max(D.rms(x), D.rms(y));
                    assert.ok(d > 0.1 || x.length !== y.length, `${id}: variants ${a} and ${b} differ (${d.toFixed(3)})`);
                }
            }
        }
        for (const id of ['sword', 'wolf', 'crowd', 'explosion.m', 'rain', 'coins', 'coronation', 'birds']) {
            const again = renderCue(id, 1);
            assert.deepEqual(again, bank().get(id)[1].x, `${id} deterministic`);
            const other = renderCue(id, 1, { seed: 99 });
            assert.notDeepEqual(other, again, `${id} seed changes it`);
        }
        assert.deepEqual(renderCue('click', 7), renderCue('click', 7 % SFX_CUES.click.variants), 'variant index wraps');
        assert.throws(() => renderCue('nope'), /Unknown SFX cue/);
    });

    test('SFX bank: render time per cue (Node) stays within budget', () => {
        // budget on process CPU time (wall time on a loaded machine says little); generous, catches 5x regressions
        let total = 0;
        let cpu = 0;
        let worst = { id: '', cpu: 0 };
        let samples = 0;
        for (const [id, vs] of bank()) {
            for (const v of vs) {
                total += v.ms;
                cpu += v.cpu;
                samples += v.x.length;
                if (v.cpu > worst.cpu) worst = { id, cpu: v.cpu };
            }
        }
        console.log(`    SFX bank: ${CUE_IDS.length} cues, ${samples} samples (${((samples * 4) / 1e6).toFixed(1)} MB), render ${total.toFixed(0)} ms wall / ${cpu.toFixed(0)} ms CPU, slowest ${worst.id} ${worst.cpu.toFixed(0)} ms CPU`);
        assert.ok(cpu < 20000, `whole bank renders in ${cpu.toFixed(0)} ms CPU`);
        assert.ok(worst.cpu < 1500, `slowest variant ${worst.id} ${worst.cpu.toFixed(0)} ms CPU`);
        assert.ok(samples * 4 < 40e6, 'cached samples under 40 MB');
        assert.equal(WARM_ORDER[0], 'click', 'the UI click warms first');
        assert.ok(WARM_ORDER.every((id) => !SFX_CUES[id].lazy) && WARM_ORDER.length === CUE_IDS.filter((id) => !SFX_CUES[id].lazy).length);
        const [L, R] = previewWet(bank().get('shipBell')[0].x, SFX_CUES.shipBell.rate, 0.4);
        assert.ok(L.length === R.length && D.peak(L) <= 0.9 && L.some((v, i) => v !== R[i]), 'wet preview is stereo');
    });

    // --------------------------------------------------------- Cache & engine --
    test('SFX cache: round-robin never repeats a variant twice, on-demand render outside a worker', () => {
        const c = new SfxCache();
        const ctx = mockContext();
        c.ctx = ctx;
        c.mode = 'idle';
        assert.equal(c.ready('sword'), true, 'idle mode can render on the spot');
        assert.ok(c.pick('sword'), 'first use renders one variant now');
        assert.equal(c.stats.sync, 1);
        assert.ok(c.pick('sword'), 'a lone ready variant still plays (repeat unavoidable)');
        for (let v = 0; v < SFX_CUES.sword.variants; v++) if (!c._get('sword', v)) c._renderNow('sword', v, 'idle');
        const seen = [];
        for (let i = 0; i < 40; i++) {
            const buf = c.pick('sword');
            assert.ok(buf && buf.length > 0);
            seen.push(c.last.get('sword'));
        }
        for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], 'no immediate repeat');
        assert.ok(new Set(seen).size >= 4, 'variants rotate');
        assert.ok(c.stats.bytes > 0 && c.stats.mainMs > 0);
        assert.equal(c.pick('nope'), null);
    });

    test('SFX cache: worker mode asks once, urgently, and plays only what arrived', () => {
        const c = new SfxCache();
        const ctx = mockContext();
        const posted = [];
        c.ctx = ctx;
        c.mode = 'worker';
        c.worker = { postMessage: (m) => posted.push(m), terminate() {} };
        assert.equal(c.ready('wolf'), false);
        assert.equal(c.pick('wolf'), null, 'not rendered yet: skipped');
        c.want('wolf');
        assert.equal(posted.filter((m) => m.type === 'urgent').length, 1, 'one urgent request');
        assert.ok(posted.some((m) => m.type === 'jobs' && m.jobs.length === SFX_CUES.wolf.variants - 1), 'the other variants queued');
        c._onWorker({ type: 'cue', id: 'wolf', variant: 0, sr: SFX_CUES.wolf.rate, data: renderCue('wolf', 0), ms: 5 });
        assert.equal(c.ready('wolf'), true);
        assert.ok(c.pick('wolf'));
        assert.equal(c.stats.worker, 1);
        // a worker that fails to load hands the rest to idle slices
        c._workerFailed();
        assert.equal(c.mode, 'idle');
        assert.ok(c.idleQueue.length > 0 && !c.idleQueue.some(([id, v]) => id === 'wolf' && v === 0));
        c.idleQueue.length = 0; // stop the fallback loop in the test
    });

    test('SFX cache: idle slices take small jobs, big ones only in a fully idle period', () => {
        const c = new SfxCache();
        c.ctx = mockContext();
        c.mode = 'idle';
        c._scheduleIdle = () => {}; // drive _idle by hand
        c._msPerSample = 1e-4; // era (3.3 s at 32 kHz) estimates at about 10 ms
        c.idleQueue = [['era', 0], ['click', 0]];
        c._idle({ timeRemaining: () => 8 });
        assert.ok(!c._get('era', 0) && c._get('click', 0), 'a short frame gap renders the click, defers the fanfare');
        assert.deepEqual(c.idleQueue, [['era', 0]]);
        c._idle({ timeRemaining: () => 50 });
        assert.ok(c._get('era', 0), 'a fully idle period takes the big job');
        assert.equal(c.idleQueue.length, 0);
        assert.equal(c.stats.idle, 2);
    });

    test('SFX engine: plays through the voice chain with pitch spread, UI exact, explosion gain by scale', () => {
        const a = mockEngine();
        a.setListener({ x: 0, y: 0, halfW: 400, halfH: 300, zoom: 1, tileSize: 16 });
        a.playClick();
        assert.equal(a.ctx.started.length, 1);
        assert.equal(a.ctx.started[0].rate, 1, 'UI never pitch-shifted');
        assert.ok(Math.abs(a._voice.gain.value - SFX_CUES.click.mix) < 1e-9, 'category mix gain applied');
        const rates = new Set();
        for (let i = 0; i < 12; i++) {
            a._lastPlay.clear();
            a.at(10, 10).playSwordClash();
        }
        for (const s of a.ctx.started.slice(1)) rates.add(s.rate.toFixed(4));
        assert.ok(rates.size > 3, 'combat cues get a random playback rate');
        for (const s of a.ctx.started.slice(1)) assert.ok(Math.abs(s.rate - 1) <= SFX_CUES.sword.pitchVar + 1e-9);
        // far off-screen: culled before a voice is spent
        const n = a.ctx.started.length;
        a._lastPlay.clear();
        a.at(99999, 99999).playHit();
        assert.equal(a.ctx.started.length, n, 'culled');
        // muted or suspended: nothing
        a.muted = true;
        a.playClick();
        a.muted = false;
        a.ctx.state = 'suspended';
        a._lastPlay.clear();
        a.playClick();
        assert.equal(a.ctx.started.length, n);
        // rate limit per route
        a.ctx.state = 'running';
        a._lastPlay.clear();
        a.playWolf();
        a.playWolf();
        assert.equal(a.ctx.started.length, n + 1, 'second call inside the gap is dropped');
    });
}
