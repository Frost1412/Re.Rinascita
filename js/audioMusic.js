/**
 * Adaptive procedural score for RE.Rinascita: a sampler + scheduler on the Web Audio clock.
 *
 *   musicSynth.js     renders instrument samples (Karplus-Strong, modal, formant, FM, polyBLEP...)
 *   musicComposer.js  plans bars (sections, progressions, motifs, grooves) and picks the scene
 *   audioMusic.js     this file: renders samples lazily in idle slices, schedules each planned bar on
 *                     the audio clock, crossfades scenes at bar lines, plays stingers, mixes the bus
 *
 * Mix:  deck A ┐                                  ┌─► compressor ─► makeup ─► engine.musicBus
 *       deck B ┼─► stinger duck ─► SFX duck ──────┤
 *     stinger ─┼──────────────────────────────────┤
 *  reverb send ┴─► convolver (generated hall) ────┘
 * Each deck holds one bus per layer (pad, bass, lead, arp... with pan, Haas width, reverb send);
 * a scene change fades the old deck out while the new one fades in over 1.5-4 s.
 *
 * Uses Math.random only and never touches simulation state.
 */

import { SYNTH_SR, INSTRUMENTS, renderGen } from './musicSynth.js';
import {
    DAY_SCENES,
    Composer, SceneSelector, SCENES, LAYER_MIX, planStinger, STINGER_EVENTS, PULSE_EVENTS, GLOBAL_STINGERS,
    STINGER_PRIORITY, STINGER_KINDS, arrangeCandidates, sceneFamily,
} from './musicComposer.js';

const TICK_MS = 25;
const LOOKAHEAD = 0.3; // plan a bar once its start is this close (s)
const HIDDEN_LOOKAHEAD = 1.6;
const SLICE_MS = 3.5; // longest render slice per idle callback
/** Samples are matched to this RMS before the mix gains (shared with tools/renderMusic.mjs). */
export const LOUD_TARGET = 0.2;
const MAX_VOICES = 72;
const URGENT = new Set(['battle', 'cataclysm', 'title']);
const STINGER_GAP = 45; // s between any two stingers (a stronger one may cut in): big moments stay rare
const STINGER_SAME_GAP = 90; // s between two of one kind
const PULSE_HALF_LIFE = 30; // s
const ARM_WAIT_BARS = 3; // a calm scene change waits at most this many extra bars for its samples
/** Least seconds between two re-orchestrations as the day turns (nights are short at 5x). */
const DAY_REDRESS_MIN = 45;
const AUDIBLE = 0.02; // music bus gain below this counts as muted

/** Attack of a note: the instrument's, shortened for short notes (string ostinati, staccato). */
export const noteAttack = (attack, durSec) => Math.min(attack, Math.max(0.005, durSec * 0.35));

/** The title theme's palette: a mid-era (T4) human band, whatever random world runs behind it. */
const TITLE_CONTEXT = Object.freeze({ era: 4, race: 'human' });

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Lazily rendered instrument samples as AudioBuffers. request() queues every root of an instrument;
 * pump() renders for at most `budgetMs` (generators yield every 1024 samples).
 */
export class SampleBank {
    constructor() {
        this.ctx = null;
        this.ready = new Map(); // `${id}:${root}:${rr}` -> { buffer, root, loopStart, loopEnd, loud }
        this.queued = new Map(); // key -> priority
        this.job = null;
        this.jobs = []; // extra jobs (reverb impulse): { gen, prio }
        this.stats = { renders: 0, renderMs: 0, slices: 0, maxSliceMs: 0, bytes: 0 };
    }

    has(id) {
        const def = INSTRUMENTS[id];
        return Boolean(def && def.roots.some((r) => this.ready.has(`${id}:${r}:0`)));
    }

    /** Every pitch zone is rendered: any note written for the instrument will sound (get() drops far ones). */
    hasAll(id) {
        const def = INSTRUMENTS[id];
        return Boolean(def && def.roots.every((r) => this.ready.has(`${id}:${r}:0`)));
    }

    /** Queues every root (and round-robin) of an instrument at a priority (lower = sooner). */
    request(id, prio = 2) {
        const def = INSTRUMENTS[id];
        if (!def) return;
        for (const root of def.roots) {
            for (let rr = 0; rr < (def.rr ?? 1); rr++) {
                const k = `${id}:${root}:${rr}`;
                if (this.ready.has(k) || this.job?.key === k) continue;
                const p = this.queued.get(k);
                if (p === undefined || prio < p) this.queued.set(k, prio + (rr ? 0.5 : 0));
            }
        }
    }

    /** Nearest rendered root of `id` for a note (round-robin variant `rr` when it exists). */
    get(id, midi, rr = 0) {
        const def = INSTRUMENTS[id];
        if (!def) return null;
        let best = null;
        let bestD = Infinity;
        for (const root of def.roots) {
            const s = this.ready.get(`${id}:${root}:${rr % (def.rr ?? 1)}`) ?? this.ready.get(`${id}:${root}:0`);
            if (!s) continue;
            const d = Math.abs(root - midi);
            if (d < bestD) {
                bestD = d;
                best = s;
            }
        }
        return best && (def.kind === 'perc' || bestD <= 14) ? best : null;
    }

    get pending() {
        return this.queued.size + (this.job ? 1 : 0) + this.jobs.length;
    }

    /** Renders for up to budgetMs. Returns true while work remains. */
    pump(budgetMs) {
        if (!this.ctx) return false;
        const t0 = now();
        while (now() - t0 < budgetMs) {
            if (!this.job) {
                if (this.jobs.length) {
                    this.jobs.sort((a, b) => a.prio - b.prio);
                    const j = this.jobs.shift();
                    this.job = { gen: j.gen, key: null, t0: now(), ms: 0 };
                } else {
                    let bestK = null;
                    let bestP = Infinity;
                    for (const [k, p] of this.queued) {
                        if (p < bestP) {
                            bestP = p;
                            bestK = k;
                        }
                    }
                    if (!bestK) break;
                    this.queued.delete(bestK);
                    const [id, root, rr] = bestK.split(':');
                    this.job = { gen: renderGen(id, Number(root), Number(rr), SYNTH_SR), key: bestK, ms: 0 };
                }
            }
            const s0 = now();
            let r;
            do {
                r = this.job.gen.next();
            } while (!r.done && now() - t0 < budgetMs);
            this.job.ms += now() - s0;
            if (r.done) {
                const job = this.job;
                this.job = null;
                if (job.key && r.value) this._store(job.key, r.value, job.ms);
            }
        }
        const dt = now() - t0;
        this.stats.slices++;
        if (dt > this.stats.maxSliceMs) this.stats.maxSliceMs = dt;
        return this.pending > 0;
    }

    _store(key, s, ms) {
        const buf = this.ctx.createBuffer(1, s.data.length, s.sr);
        buf.copyToChannel(s.data, 0);
        this.ready.set(key, {
            buffer: buf,
            root: s.root,
            loopStart: s.loopStart / s.sr,
            loopEnd: s.loopEnd / s.sr,
            loud: s.loud,
        });
        this.stats.renders++;
        this.stats.renderMs += ms;
        this.stats.bytes += s.data.length * 4;
    }
}

/** Stereo hall impulse (generator: fills the buffer in slices). Pre-delay, diffuse tail, dark decay. */
function* hallImpulse(buffer, seconds = 2.8) {
    const sr = buffer.sampleRate;
    const n = buffer.length;
    const pre = Math.round(sr * 0.022);
    for (let c = 0; c < 2; c++) {
        const d = buffer.getChannelData(c);
        let lp = 0;
        for (let i = 0; i < n; i++) {
            const t = i / sr;
            if (i < pre) {
                d[i] = 0;
                continue;
            }
            // decay and darkening tail (one-pole low-pass whose coefficient closes with time)
            const env = Math.pow(1 - (i - pre) / (n - pre), 2.2) * Math.exp(-t * 1.1);
            const a = 0.05 + 0.4 * Math.exp(-t / 0.5);
            lp += a * (Math.random() * 2 - 1 - lp);
            // a few early reflections
            const er = i - pre < sr * 0.08 && Math.random() < 0.004 ? (Math.random() - 0.5) * 3 : 0;
            d[i] = (lp + er) * env;
            if ((i & 4095) === 0) yield;
        }
    }
}

export class MusicDirector {
    /** @param {import('./audio.js').AudioEngine} engine */
    constructor(engine) {
        this.engine = engine;
        this.bank = new SampleBank();
        this.selector = new SceneSelector('day');
        this.timer = null;
        this.nodes = null;
        this.decks = null;
        this.active = null; // { scene, composer, deck }
        this.armed = null; // next { scene, composer, deck } waiting for the bar line
        this.nextBarTime = 0;
        this.lastBar = null;
        this._live = []; // deck notes still sounding or scheduled: { src, g, t0, end, deck }
        this._stingerVoices = []; // notes of the stinger now playing (a stronger one cuts them)
        this._stingerEnd = 0; // audio time the current stinger ends
        this._armWait = 0;
        this._prefetchKeys = new Set();
        this.voiceEnds = [];
        this.waitUntil = 0;
        this.state = { era: 1, race: 'wild' };
        this.pulses = { festival: 0, mourning: 0, cataclysm: 0, war: 0 };
        this._merged = {};
        this._ctxOverride = null;
        this._intensityOverride = null;
        this._lastStinger = { t: -Infinity, kind: null, prio: 0 };
        this._lastKind = new Map();
        this._idleHandle = null;
        this._duckTimer = 0;
        this._sfxLevel = 0;
        this.log = [];
    }

    get running() {
        return this.timer !== null;
    }

    /** Back-compat with the 2026-12-19 director (dev tools read `mood`). */
    get mood() {
        return this.active?.scene ?? this.selector.scene;
    }

    // ------------------------------------------------------------------------------------------
    // Nodes
    // ------------------------------------------------------------------------------------------

    _ensureNodes() {
        if (this.nodes) return this.nodes;
        const e = this.engine;
        const ctx = e.ctx;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 12;
        comp.ratio.value = 2;
        comp.attack.value = 0.03;
        comp.release.value = 0.3;
        const makeup = ctx.createGain();
        makeup.gain.value = 1; // the browser's compressor already adds its own make-up gain
        comp.connect(makeup);
        makeup.connect(e.musicBus);

        const sfxDuck = ctx.createGain();
        sfxDuck.connect(comp);
        const stDuck = ctx.createGain();
        stDuck.connect(sfxDuck);
        const sum = ctx.createGain(); // both decks
        sum.connect(stDuck);
        const wetDuck = ctx.createGain(); // deck reverb sends follow the stinger duck too
        const reverbIn = ctx.createGain();
        wetDuck.connect(reverbIn);
        const conv = ctx.createConvolver();
        const ret = ctx.createGain();
        ret.gain.value = 0.85;
        reverbIn.connect(conv);
        conv.connect(ret);
        ret.connect(sfxDuck);

        const stinger = ctx.createGain();
        stinger.connect(sfxDuck);
        const stingerRev = ctx.createGain();
        stingerRev.gain.value = LAYER_MIX.stinger.reverb;
        stinger.connect(stingerRev);
        stingerRev.connect(reverbIn);

        // passive tap on the SFX bus: very loud effects duck the music a little
        let analyser = null;
        if (e.sfxBus && ctx.createAnalyser) {
            analyser = ctx.createAnalyser();
            analyser.fftSize = 512;
            const sink = ctx.createGain();
            sink.gain.value = 0;
            e.sfxBus.connect(analyser);
            analyser.connect(sink);
            sink.connect(comp);
        }
        this.nodes = { comp, makeup, sfxDuck, stDuck, sum, wetDuck, reverbIn, conv, ret, stinger, analyser, tap: analyser ? new Float32Array(analyser.fftSize) : null };
        this.decks = [this._makeDeck(), this._makeDeck()];
        this.bank.ctx = ctx;
        // the hall impulse is generated in idle slices like the samples
        const ir = ctx.createBuffer(2, Math.round(ctx.sampleRate * 2.8), ctx.sampleRate);
        const gen = hallImpulse(ir, 2.8);
        const self = this;
        this.bank.jobs.push({
            prio: -1,
            gen: (function* () {
                yield* gen;
                const t0 = now();
                self.nodes.conv.buffer = ir; // the browser prepares the convolution here (not sliceable)
                self.bank.stats.irAssignMs = now() - t0;
            })(),
        });
        return this.nodes;
    }

    _makeDeck() {
        const ctx = this.engine.ctx;
        const n = this.nodes;
        const out = ctx.createGain();
        out.gain.value = 0;
        out.connect(n.sum);
        const rev = ctx.createGain();
        rev.gain.value = 0;
        rev.connect(n.wetDuck);
        const layers = {};
        for (const [name, m] of Object.entries(LAYER_MIX)) {
            if (name === 'stinger') continue;
            const g = ctx.createGain();
            if (m.wide) {
                // Haas width: the layer left, a 13 ms copy right
                const pl = ctx.createStereoPanner();
                const pr = ctx.createStereoPanner();
                pl.pan.value = -0.5;
                pr.pan.value = 0.5;
                const dl = ctx.createDelay(0.05);
                dl.delayTime.value = 0.013;
                g.connect(pl);
                g.connect(dl);
                dl.connect(pr);
                pl.connect(out);
                pr.connect(out);
            } else {
                const p = ctx.createStereoPanner();
                p.pan.value = m.pan;
                g.connect(p);
                p.connect(out);
            }
            const s = ctx.createGain();
            s.gain.value = m.reverb;
            g.connect(s);
            s.connect(rev);
            layers[name] = g;
        }
        return { out, rev, layers };
    }

    // ------------------------------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------------------------------

    start() {
        const e = this.engine;
        if (this.timer !== null || !e.ctx || !e.musicBus) return;
        this._ensureNodes();
        const t = e.ctx.currentTime;
        if (!this.active) {
            const scene = this.selector.scene;
            this.active = { scene, composer: this._newComposer(scene, null), deck: this.decks[0] };
            this._requestPalette(this.active.composer, 1);
        }
        this._fadeDeck(this.active.deck, 1, t, 0.4);
        this.nodes.stDuck.gain.setValueAtTime(1, t);
        this.nodes.wetDuck.gain.setValueAtTime(1, t);
        this.nextBarTime = 0;
        this.waitUntil = now() + 1500; // let the first instruments render (max 1.5 s)
        this.timer = setInterval(() => this._tick(), TICK_MS);
        this._kickIdle();
        this._tick();
    }

    stop() {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
        if (this.decks && this.engine.ctx) {
            const t = this.engine.ctx.currentTime;
            for (const d of this.decks) this._fadeDeck(d, 0, t, 0.3);
        }
        this.armed = null;
    }

    _newComposer(scene, key) {
        const ctxv = this._context(scene);
        return new Composer({ scene, era: ctxv.era, race: ctxv.race, key, rng: Math.random });
    }

    /**
     * Era / race the score is drawn from: the dev override, else the title theme's fixed palette while
     * the title is up (the world behind it is random), else the realm in view.
     */
    _context(scene = this.active?.scene) {
        if (this._ctxOverride) return this._ctxOverride;
        if (scene === 'title') return TITLE_CONTEXT;
        return this.state;
    }

    _fadeDeck(deck, to, t, sec) {
        for (const p of [deck.out.gain, deck.rev.gain]) {
            if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
            else {
                p.cancelScheduledValues(t);
                p.setValueAtTime(p.value, t);
            }
            p.linearRampToValueAtTime(to, t + sec);
        }
    }

    // ------------------------------------------------------------------------------------------
    // Idle rendering
    // ------------------------------------------------------------------------------------------

    _kickIdle() {
        if (this._idleHandle !== null || this.bank.pending === 0) return;
        const run = (deadline) => {
            this._idleHandle = null;
            const left = deadline?.timeRemaining ? deadline.timeRemaining() : SLICE_MS;
            const more = this.bank.pump(clamp(left - 0.5, 1.5, SLICE_MS));
            if (more) this._kickIdle();
        };
        if (typeof requestIdleCallback === 'function') {
            this._idleHandle = requestIdleCallback(run, { timeout: 120 });
        } else {
            this._idleHandle = setTimeout(() => run(null), 16);
        }
    }

    /** Queues the instruments a composer's current song uses (core roles first). */
    _requestPalette(composer, prio = 1) {
        const a = composer.song.arr;
        for (const id of [a.pad, a.bass, a.lead, a.arp]) this.bank.request(id, prio);
        for (const r of ['low', 'mid', 'high']) if (a.kit[r]) this.bank.request(a.kit[r], prio + 0.2);
        for (const id of [a.counter, a.pad2, a.drone, a.kit.perc, a.kit.crash, a.kit.timp, 'swell']) if (id) this.bank.request(id, prio + 1);
        this._kickIdle();
    }

    /**
     * Background prefetch for an era / race: every instrument a song or scene of that palette may
     * pick (arrangeCandidates), then the stinger instruments. Runs again whenever the palette in use
     * or the game's palette changes (title -> game, a new era in view, another race).
     */
    _prefetch(era, race) {
        const key = `${era}:${race}`;
        if (this._prefetchKeys.has(key)) return;
        this._prefetchKeys.add(key);
        const { core, extra } = arrangeCandidates(era, race);
        for (const id of core) this.bank.request(id, 4);
        for (const kind of STINGER_KINDS) {
            for (const ev of planStinger(kind, { era }, () => 0.5).events) this.bank.request(ev.inst, 4.5);
        }
        for (const id of extra) this.bank.request(id, 5);
        this._kickIdle();
    }

    /** True when a composer's core instruments (pad, bass, lead) are rendered. */
    _ready(composer) {
        const a = composer.song.arr;
        return this.bank.hasAll(a.pad) && this.bank.hasAll(a.bass) && this.bank.hasAll(a.lead);
    }

    // ------------------------------------------------------------------------------------------
    // Game state
    // ------------------------------------------------------------------------------------------

    /**
     * Game state (engine, a few times per second; called every frame with dt):
     * { title, paused, night, dawn, winter, water, era, race, war, battle, mourning, festival, cataclysm }.
     */
    update(dt, state) {
        if (state) this.state = state;
        const k = Math.pow(0.5, dt / PULSE_HALF_LIFE);
        const p = this.pulses;
        for (const key in p) p[key] *= k;
        const m = this._merged;
        const s = this.state;
        for (const key in s) m[key] = s[key];
        m.festival = Math.max(Number(s.festival) || 0, p.festival);
        m.mourning = Math.max(Number(s.mourning) || 0, p.mourning);
        m.cataclysm = Math.max(Number(s.cataclysm) || 0, p.cataclysm);
        m.war = Math.max(Number(s.war) || 0, p.war);
        this.selector.update(dt, m);
    }

    /** World event (World.logEvent via AudioEngine.onWorldEvent): scene pulses and stingers. */
    onWorldEvent(entry, view) {
        if (!entry?.textKey) return false;
        const pulse = PULSE_EVENTS[entry.textKey];
        const kind = STINGER_EVENTS[entry.textKey];
        if (!pulse && !kind) return false;
        const near = this._eventNear(entry, view);
        // a pulse is how strongly one event calls for its scene: frequent small events (weddings,
        // successions: years pass in seconds) must not stack up into a scene of their own
        if (pulse && near) for (const [k, v] of Object.entries(pulse)) this.pulses[k] = Math.max(this.pulses[k], v);
        if (kind && (near || GLOBAL_STINGERS.includes(kind))) return this.stinger(kind);
        return false;
    }

    /**
     * Is a world event in or near the view? Placed events go by their tile. Many are logged without
     * one (festivals, marriages, coups, successions, peace and war between realms): those count when
     * their text names a village or realm near the view (MusicStateTracker.nearNames), or by the
     * "(x,y)" tile a god power writes. Anything else unplaced is not near.
     */
    _eventNear(entry, view) {
        if (Number.isFinite(entry.x) && Number.isFinite(entry.y)) return isNear(entry.x, entry.y, view);
        const text = typeof entry.payload === 'string' ? entry.payload : '';
        const at = /^\((-?\d+),\s*(-?\d+)\)$/.exec(text);
        if (at) return isNear(Number(at[1]), Number(at[2]), view);
        return mentionsAny(text, this.state.nearNames);
    }

    // ------------------------------------------------------------------------------------------
    // Scheduler
    // ------------------------------------------------------------------------------------------

    _tick() {
        const e = this.engine;
        const ctx = e.ctx;
        if (!ctx || ctx.state !== 'running' || !this.active) return;
        const t = ctx.currentTime;
        if (this.nextBarTime === 0) {
            // first bar: wait (briefly) for the pad and bass samples
            const a = this.active.composer.song.arr;
            if (!(this.bank.hasAll(a.pad) && this.bank.hasAll(a.bass)) && now() < this.waitUntil) return;
            this.nextBarTime = t + 0.1;
        }
        // woken late (tab hidden, main thread stalled): skip ahead instead of a burst
        if (this.nextBarTime < t - 0.25) this.nextBarTime = t + 0.08;
        // an urgent scene (battle, cataclysm, title) cuts in on the next beat instead of waiting out the bar
        const want = this.selector.scene;
        if (want !== this.active.scene && URGENT.has(want) && this.lastBar) {
            const b = this.lastBar;
            const tb = b.t + Math.ceil((t + 0.05 - b.t) / b.beatSec) * b.beatSec;
            if (tb < this.nextBarTime - 0.05) this.nextBarTime = tb;
        }
        // hidden tabs run timers about once a second: plan further ahead there
        const ahead = typeof document !== 'undefined' && document.hidden ? HIDDEN_LOOKAHEAD : LOOKAHEAD;
        let guard = 0;
        while (this.nextBarTime < t + ahead && guard++ < 4) {
            try {
                this._planBar(this.nextBarTime);
            } catch (err) {
                // a failed bar is skipped; the clock still advances
                this.nextBarTime += 2;
                if (typeof console !== 'undefined') console.warn('[music] bar skipped:', err?.message ?? err);
            }
        }
        this._duckTimer += TICK_MS;
        if (this._duckTimer >= 100) {
            this._duckTimer = 0;
            this._sfxDuck(t);
        }
    }

    /** Plans one bar at audio time `t` (scene switches land on these bar lines). */
    _planBar(t) {
        const want = this.selector.scene;
        const nowT = this.engine.ctx.currentTime;
        if (this._live.length) this._live = this._live.filter((u) => u.end > nowT);
        let fillOpts = null;
        if (this.armed && this.armed.scene !== want && URGENT.has(want)) this.armed = null; // overtaken
        if (this.armed) {
            // the old scene plays on (a bar at a time) until the new band is rendered, then swaps
            if (this._ready(this.armed.composer) || ++this._armWait > ARM_WAIT_BARS) this._swapTo(this.armed, t, 3);
        } else if (want !== this.active.scene && !this.selector.forced && DAY_SCENES.has(want) && DAY_SCENES.has(this.active.scene)) {
            // day, dawn and night: the same song goes on and the band changes at a section line
            if (t - (this._dressedAt ?? -Infinity) >= DAY_REDRESS_MIN) {
                this._dressedAt = t;
                this._log(`scene ${this.active.scene} ~> ${want}`);
                this.active.scene = want;
                this.active.composer.setScene(want);
            }
        } else if (want !== this.active.scene) {
            const comp = this._newComposer(want, this.active.composer.key ? { ...this.active.composer.key } : null);
            const next = { scene: want, composer: comp, deck: this.decks[this.decks[0] === this.active.deck ? 1 : 0] };
            this._requestPalette(comp, 0.5);
            if (URGENT.has(want) || this.engine.bgmMuted) {
                this._cancelFrom(this.active.deck, t);
                this._swapTo(next, t, want === 'title' ? 2 : 1.4);
                if (want !== 'title') this._accent(t);
            } else {
                // one more bar of the old scene, with a fill and a tempo glide toward the new one
                this.armed = next;
                this._armWait = 0;
                fillOpts = { fill: true, bpm: Math.round((this.active.composer.bpm + comp.bpm) / 2) };
            }
        }
        const act = this.active;
        const comp = act.composer;
        const ctxv = this._context(act.scene);
        comp.setContext({ era: ctxv.era, race: ctxv.race });
        this._prefetch(ctxv.era, ctxv.race);
        const game = this._ctxOverride ?? this.state;
        this._prefetch(game.era ?? 1, game.race ?? 'wild');
        const { bias, cap } = this._intensityFromState();
        comp.setIntensity(bias, cap, this._intensityOverride);
        const arrBefore = comp.song.arr;
        const bar = comp.nextBar(fillOpts ?? {});
        if (comp.song.arr !== arrBefore) this._requestPalette(comp, 1);
        const beatSec = 60 / bar.bpm;
        if (!this.engine.bgmMuted) {
            this._pruneVoices(t);
            for (const ev of bar.events) this._note(ev, t, beatSec, act.deck);
            if (fillOpts) this._transitionSwell(t, bar.beats * beatSec, beatSec, act.deck);
        }
        this.lastBar = { t, beatSec, beats: bar.beats, info: bar.info, events: bar.events.length };
        this.nextBarTime = t + bar.beats * beatSec;
    }

    /** Cancels the notes of `deck` that would start at or after `t` (sustained notes just fade). */
    _cancelFrom(deck, t) {
        for (const u of this._live) if (u.deck === deck && u.t0 >= t - 0.002) stopVoice(u, 0);
    }

    /** Silences every note of `deck` from `t` on: unstarted ones never play, sounding ones fade fast. */
    _silenceDeck(deck, t) {
        for (const u of this._live) {
            if (u.deck !== deck) continue;
            if (u.t0 >= t - 0.002) stopVoice(u, 0);
            else fadeVoice(u, t);
        }
    }

    _swapTo(next, t, fadeSec) {
        const old = this.active;
        this.armed = null;
        // the deck coming in may still carry a scene that was fading out (two quick cuts): drop it
        if (!old || old.deck !== next.deck) this._silenceDeck(next.deck, t);
        if (old && old.deck !== next.deck) this._fadeDeck(old.deck, 0, t, fadeSec);
        this._fadeDeck(next.deck, 1, t, fadeSec * 0.8);
        this.active = next;
        this._log(`scene ${old?.scene ?? '-'} -> ${next.scene}`);
    }

    /** Game intensity on top of the section plan: big fights push up, a paused world calms down. */
    _intensityFromState() {
        const s = this._merged;
        const scene = this.active.scene;
        let bias = 0;
        let cap = 3;
        if (scene === 'battle' && (s.battle ?? 0) > 0.85) bias = 1;
        else if (scene === 'tension' && (s.war ?? 0) > 0.85) bias = 1;
        else if (scene === 'cataclysm' && (s.cataclysm ?? 0) > 0.9) bias = 1;
        else if ((scene === 'day' || scene === 'night') && (s.war ?? 0) > 0.3) bias = -1;
        if (s.paused) cap = 1;
        return { bias, cap };
    }

    _pruneVoices(t) {
        let w = 0;
        const a = this.voiceEnds;
        for (let i = 0; i < a.length; i++) if (a[i].end > t) a[w++] = a[i];
        a.length = w;
    }

    /**
     * One note: a pitched sample through an envelope into its layer bus (or `dest`). Returns the
     * voice { src, g, t0, end, deck } or null when it could not play.
     */
    _note(ev, barT, beatSec, deck, dest = null) {
        const def = INSTRUMENTS[ev.inst];
        if (!def) return null;
        const rr = def.rr ? Math.floor(Math.random() * def.rr) : 0;
        const smp = this.bank.get(ev.inst, ev.midi, rr);
        if (!smp) {
            this.bank.request(ev.inst, 1);
            this._kickIdle();
            return null;
        }
        const layer = ev.layer;
        const low = layer === 'pad2' || layer === 'drone' || layer === 'counter' || layer === 'fx';
        // notes are planned a bar ahead: only those sounding together with this one count
        const at = barT + ev.t * beatSec;
        let busy = 0;
        for (const v of this.voiceEnds) if (v.t0 <= at && v.end > at) busy++;
        if (busy >= MAX_VOICES - (low ? 16 : 0)) return null;
        const ctx = this.engine.ctx;
        const mix = LAYER_MIX[layer] ?? LAYER_MIX.lead;
        const out = dest ?? deck.layers[layer] ?? deck.layers.lead;
        // humanised timing: drums tight, melodic lines a little looser, pads strum
        const jit = layer === 'drums' ? 0.003 : layer === 'pad' || layer === 'pad2' ? 0.012 : 0.007;
        const t0 = Math.max(ctx.currentTime + 0.005, barT + ev.t * beatSec + Math.random() * jit);
        let semis = ev.midi - smp.root;
        if (def.kind === 'perc') semis = clamp(semis, -7, 7) + (Math.random() - 0.5) * 0.3;
        const rate = Math.pow(2, semis / 12);
        const src = ctx.createBufferSource();
        src.buffer = smp.buffer;
        src.playbackRate.value = rate;
        const g = ctx.createGain();
        const peak = clamp(ev.vel, 0, 1) * mix.gain * def.gain * Math.min(6, LOUD_TARGET / smp.loud);
        const env = def.env;
        const durSec = Math.max(0.03, ev.d * beatSec);
        // winds speak at once; a melody never fades in slower than 60 ms, or it lags the beat
        const tune = layer === 'lead' || layer === 'counter' || layer === 'arp';
        const attack = noteAttack(def.family === 'wind' ? 0.006 : tune ? Math.min(env.attack, 0.06) : env.attack, durSec);
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(peak, t0 + attack);
        let end;
        if (def.loop) {
            src.loop = true;
            src.loopStart = smp.loopStart;
            src.loopEnd = smp.loopEnd;
            const off = t0 + Math.max(attack + 0.02, durSec);
            g.gain.setValueAtTime(peak, off);
            g.gain.setTargetAtTime(0, off, env.release / 4);
            end = off + env.release * 1.3;
        } else {
            const natural = t0 + smp.buffer.duration / rate;
            const off = t0 + Math.max(attack + 0.02, durSec);
            if (off < natural) {
                g.gain.setValueAtTime(peak, off);
                g.gain.setTargetAtTime(0, off, env.release / 4);
                end = Math.min(natural, off + env.release * 1.3);
            } else {
                end = natural;
            }
        }
        src.connect(g);
        let last = g;
        if (ev.pan !== undefined && ctx.createStereoPanner) {
            const p = ctx.createStereoPanner();
            p.pan.value = clamp(ev.pan, -1, 1);
            g.connect(p);
            last = p;
        }
        last.connect(out);
        src.start(t0);
        src.stop(end + 0.02);
        const voice = { src, g, t0, end, deck };
        if (deck) this._live.push(voice);
        src.onended = () => {
            try {
                last.disconnect();
                if (last !== g) g.disconnect();
            } catch {
                // already gone
            }
        };
        this.voiceEnds.push({ t0, end });
        return voice;
    }

    /** A reverse-cymbal swell into the bar line where a scene changes (when the era has one). */
    _transitionSwell(barT, barSec, beatSec, deck) {
        if ((this._context().era ?? 1) < 3 || barSec < 2.05) return;
        this._note({ t: (barSec - 2) / beatSec, d: 2 / beatSec, inst: 'swell', midi: 84, vel: 0.45, layer: 'fx' }, barT, beatSec, deck);
    }

    /** A downbeat hit when an urgent scene cuts in. */
    _accent(t) {
        const era = this._context().era ?? 1;
        const inst = era >= 3 ? 'timpani' : 'taiko';
        const midi = inst === 'timpani' ? 41 : 36;
        this._note({ t: 0, d: 1, inst, midi, vel: 0.9, layer: 'stinger' }, t, 0.5, null, this.nodes.stinger);
        if (era >= 3) this._note({ t: 0, d: 2, inst: 'cymbal', midi: 84, vel: 0.5, layer: 'stinger' }, t, 0.5, null, this.nodes.stinger);
    }

    /** Very loud SFX (explosions, war horns) duck the music by up to ~4 dB. */
    _sfxDuck(t) {
        const n = this.nodes;
        if (!n?.analyser) return;
        n.analyser.getFloatTimeDomainData(n.tap);
        let sum = 0;
        for (let i = 0; i < n.tap.length; i++) sum += n.tap[i] * n.tap[i];
        const rms = Math.sqrt(sum / n.tap.length);
        this._sfxLevel = rms;
        const target = rms > 0.08 ? clamp(1 - (rms - 0.08) * 3, 0.62, 1) : 1;
        n.sfxDuck.gain.setTargetAtTime(target, t, target < n.sfxDuck.gain.value ? 0.04 : 0.5);
    }

    // ------------------------------------------------------------------------------------------
    // Stingers
    // ------------------------------------------------------------------------------------------

    /**
     * Plays a short composed phrase for a big moment (kinds: STINGER_KINDS), ducking the score
     * under it. Rate-limited; a stronger stinger may cut in during a weaker one's cooldown.
     * Returns true when it was scheduled.
     */
    stinger(kind, opts = {}) {
        const ctx = this.engine.ctx;
        if (!STINGER_KINDS.includes(kind)) return false;
        const sec = now() / 1000;
        const prio = STINGER_PRIORITY[kind] ?? 1;
        if (!opts.force) {
            const sinceAny = sec - this._lastStinger.t;
            if (sinceAny < STINGER_GAP && prio <= this._lastStinger.prio) return false;
            if (sec - (this._lastKind.get(kind) ?? -Infinity) < STINGER_SAME_GAP) return false;
        }
        if (!ctx || ctx.state !== 'running' || !this.nodes || !this.timer || this.engine.bgmMuted) return false;
        // music slider at zero: an unheard stinger must not take the moment from the SFX
        if ((this.engine.busGains?.().music ?? 1) < AUDIBLE) return false;
        if (!opts.force && (this.active?.scene === 'title' || this.state.title)) return false; // the world behind the title
        const key = this.active?.composer?.key ?? null;
        const era = this._context().era ?? 3;
        const plan = planStinger(kind, { key, era }, Math.random);
        // its tune must be ready: else the score would duck for a phrase with no melody in it
        for (const ev of plan.events) this.bank.request(ev.inst, 0.5);
        this._kickIdle();
        if (!this.bank.hasAll(stingerLead(plan))) return false;
        // one tune per moment: a fanfare SFX already sounding for it keeps it (AudioEngine arbiter)
        if (this.engine.claimTuneForStinger && !this.engine.claimTuneForStinger()) return false;
        // land on the next beat of the score when it is close, else right away
        let t = ctx.currentTime + 0.06;
        if (this.lastBar) {
            const b = this.lastBar;
            const k = Math.ceil((t - b.t) / b.beatSec);
            const tb = b.t + k * b.beatSec;
            if (tb - t < 0.5) t = tb;
        }
        const beatSec = 60 / plan.bpm;
        const dur = plan.beats * beatSec;
        const n = this.nodes;
        // a stronger stinger cuts the one still sounding
        if (this._stingerEnd > ctx.currentTime) for (const v of this._stingerVoices) fadeVoice(v, ctx.currentTime);
        const tDuck = Math.max(ctx.currentTime, t - 0.15);
        for (const p of [n.stDuck.gain, n.wetDuck.gain]) {
            if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(tDuck);
            else p.cancelScheduledValues(tDuck);
            p.setTargetAtTime(0.28, tDuck, 0.08);
            p.setTargetAtTime(1, t + dur * 0.85, 0.9);
        }
        this._stingerVoices = [];
        for (const ev of plan.events) {
            const v = this._note(ev, t, beatSec, null, n.stinger);
            if (v) this._stingerVoices.push(v);
        }
        this._stingerEnd = t + dur;
        this._lastStinger = { t: sec, kind, prio };
        this._lastKind.set(kind, sec);
        this._log(`stinger ${kind}`);
        return true;
    }

    // ------------------------------------------------------------------------------------------
    // Dev controls (tools/music-lab.html, console)
    // ------------------------------------------------------------------------------------------

    /** Forces a scene (null: follow the game). */
    forceScene(scene) {
        this.selector.force(scene && SCENES[scene] ? scene : null);
    }

    /** Forces the era / race palette (null: follow the game). */
    forceContext(c) {
        this._ctxOverride = c ? { era: clamp(Math.round(c.era ?? 3), 1, 6), race: c.race ?? 'wild' } : null;
    }

    /** Forces the intensity 0..3 (null: the section plan + game state). */
    forceIntensity(level) {
        this._intensityOverride = level === null || level === undefined ? null : clamp(Math.round(level), 0, 3);
    }

    /** Snapshot for the dev page and browser checks. */
    debug() {
        const c = this.active?.composer;
        return {
            running: this.running,
            scene: this.active?.scene ?? null,
            want: this.selector.scene,
            armed: this.armed?.scene ?? null,
            bar: this.lastBar?.info ?? null,
            bpm: c?.bpm ?? null,
            voices: this.voiceEnds.length,
            ready: this.bank.ready.size,
            pending: this.bank.pending,
            bank: { ...this.bank.stats },
            pulses: { ...this.pulses },
            sfxLevel: this._sfxLevel,
            reverb: Boolean(this.nodes?.conv?.buffer),
            log: this.log.slice(-8),
        };
    }

    _log(msg) {
        this.log.push(`${(now() / 1000).toFixed(1)} ${msg}`);
        if (this.log.length > 40) this.log.shift();
    }
}

/** True when tile (tx, ty) is in or near the listener view (no view yet: near). */
function isNear(tx, ty, view) {
    if (!view) return true;
    const ts = view.tileSize ?? 16;
    const dx = Math.abs((tx + 0.5) * ts - view.x);
    const dy = Math.abs((ty + 0.5) * ts - view.y);
    return dx <= view.halfW * 1.6 && dy <= view.halfH * 1.6;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/** True when `text` names one of `names` as a whole word (village / realm names in an event text). */
function mentionsAny(text, names) {
    if (!text || !names) return false;
    for (const name of names) {
        if (!name || name.length < 2) continue;
        let i = text.indexOf(name);
        while (i >= 0) {
            const before = i > 0 ? text[i - 1] : '';
            const after = text[i + name.length] ?? '';
            if (!WORD_CHAR.test(before) && !WORD_CHAR.test(after)) return true;
            i = text.indexOf(name, i + 1);
        }
    }
    return false;
}

/** The instrument carrying a stinger's tune: its most used pitched, non-drum instrument. */
function stingerLead(plan) {
    const count = new Map();
    for (const ev of plan.events) {
        const def = INSTRUMENTS[ev.inst];
        if (!def || def.kind !== 'pitched' || def.family === 'drum') continue;
        count.set(ev.inst, (count.get(ev.inst) ?? 0) + 1);
    }
    let best = plan.events[0]?.inst ?? null;
    let n = 0;
    for (const [id, c] of count) if (c > n) [best, n] = [id, c];
    return best;
}

/** Stops a voice at audio time `t` (0: now; a voice not started yet never sounds). */
function stopVoice(v, t) {
    try {
        v.src.stop(t);
    } catch {
        // already stopped
    }
}

/** Fades a sounding voice out over ~40 ms from `t`, then stops it. */
function fadeVoice(v, t) {
    const p = v.g.gain;
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
    else {
        p.cancelScheduledValues(t);
        p.setValueAtTime(p.value, t);
    }
    p.linearRampToValueAtTime(0, t + 0.04);
    stopVoice(v, t + 0.06);
}

export { sceneFamily };
