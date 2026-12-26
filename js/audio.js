/**
 * Zero-asset procedural Web Audio engine for RE.Rinascita.
 *
 * Mix chain:  sfx ─┐
 *             amb ─┼─► limiter (DynamicsCompressor) ─► master ─► speakers
 *           music ─┤
 *    reverb return ┘   (convolver fed by per-voice sends; impulse generated, no asset)
 *
 * - SFX are sound-designed samples: js/sfxBank.js renders every cue (layered modal / formant /
 *   physical-model synthesis, 2-6 variants each) with js/audioDsp.js; js/sfxCache.js warms them into
 *   AudioBuffers in a Worker once the context exists. Each play picks a fresh variant at a slightly
 *   random playback rate, so repeats never sound mechanical.
 * - Spatial SFX: `audio.at(wx, wy).playHit()` pans and attenuates a sound by its place relative to the
 *   camera (setListener), and culls it when far off-screen. Sounds without a position stay centred.
 * - Voice budget with priorities (SFX_ROUTE: rate limit, priority and reverb send per cue).
 * - Event director: World.logEvent → onWorldEvent → a cue for big moments (new age, tech tier,
 *   coronation, rebellion…), only for events that have no direct sound call.
 * - Adaptive music (audioMusic.js) and living ambience beds (audioAmbience.js).
 * - Volume levels (master / sfx / music / ambience) persisted; M / B mute toggles kept.
 * - The context is suspended while the tab is hidden.
 */

import { MusicDirector } from './audioMusic.js?v=3.1';
import { AmbienceBeds, sampleView, bedTargets } from './audioAmbience.js?v=2.0';
import { SFX_CUES } from './sfxBank.js';
import { SfxCache } from './sfxCache.js';

const SFX_MUTE_KEY = 're_rinascita_muted';
const BGM_MUTE_KEY = 're_rinascita_bgm_muted';
export const VOLUME_KEY = 're_rinascita_volumes';

export const DEFAULT_VOLUMES = Object.freeze({ master: 0.8, sfx: 0.8, music: 0.6, ambience: 0.7 });
/** Bus gain at 100 % of each slider, balanced on measured loudness: the score sits under the world. */
const BUS_BASE = Object.freeze({ sfx: 1, music: 0.36, ambience: 1.5 });

/** Level into the limiter (about +5 dB). */
const MIX_GAIN = 1.8;

/** Voice priorities: chatter (hits, calls) < normal (powers, buildings) < event / UI. */
export const PRIORITY = Object.freeze({ CHATTER: 0, NORMAL: 1, EVENT: 2 });

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Gain and stereo pan of a sound at world pixel (wx, wy) for a listener view
 * { x, y, halfW, halfH, zoom } (camera centre and half extents in world pixels).
 * On screen: full level with a gentle edge roll-off; off screen it fades out by 2.5 half-views.
 * opts.floor keeps important cues audible from anywhere (still panned).
 */
export function spatialMix(wx, wy, view, opts = {}) {
    if (!view || !(view.halfW > 0) || !(view.halfH > 0)) return { gain: 1, pan: 0 };
    const nx = (wx - view.x) / view.halfW;
    const ny = (wy - view.y) / view.halfH;
    const e = Math.max(Math.abs(nx), Math.abs(ny));
    let gain = e <= 1 ? 1 - 0.2 * e : 0.8 * Math.pow(Math.max(0, 1 - (e - 1) / 1.5), 2);
    // Zoomed out, the world reads as a map: small sounds recede.
    const zoom = view.zoom ?? 1;
    gain *= clamp(0.5 + 0.5 * (zoom / 1.1), 0.5, 1);
    if (opts.floor) gain = Math.max(gain, opts.floor);
    return { gain, pan: clamp(nx * 0.7, -0.85, 0.85) };
}

/** Concurrent voice limiter. Lower priorities get a smaller share so events always find room. */
export class VoiceBudget {
    constructor(max = 28) {
        this.max = max;
        this.ends = [];
    }

    get active() {
        return this.ends.length;
    }

    admit(now, dur, priority = PRIORITY.NORMAL) {
        let w = 0;
        for (let i = 0; i < this.ends.length; i++) if (this.ends[i] > now) this.ends[w++] = this.ends[i];
        this.ends.length = w;
        const limit = priority >= PRIORITY.EVENT ? this.max + 8 : priority === PRIORITY.NORMAL ? this.max : Math.floor(this.max * 0.6);
        if (this.ends.length >= limit) return false;
        this.ends.push(now + dur);
        return true;
    }
}

/**
 * World event → cue. Only events that have no direct sound call at their source (checked against
 * every logEvent site), so nothing plays twice. global: heard everywhere, unpanned; floor: minimum
 * gain when off-screen.
 */
/**
 * SFX that are tunes in a fixed key (SFX_ROUTE keys). One of these and a music stinger (a phrase in the
 * score's key) at the same moment would clash, so the AudioEngine tune arbiter lets only one play:
 * - a stinger first: a fanfare within TUNE_WINDOW_MS is skipped;
 * - a fanfare first, a stinger within TUNE_TAKEOVER_MS (the same call stack: the sim plays the
 *   fanfare and logs the event in one go, before the fanfare has made a sound): the fanfare is
 *   stopped and the stinger plays, since it is in key with the music and ducks it;
 * - a fanfare first, a stinger later in the window: the fanfare is already heard, the stinger is
 *   skipped (cutting a sound the player has started to hear would be worse than either).
 * A fanfare or stinger that cannot be heard (its bus at zero) never takes the moment.
 */
export const FANFARE_SFX = new Set(['era', 'techUp', 'coronation', 'peace', 'funeral', 'village', 'warhorn']);
export const TUNE_WINDOW_MS = 300;
export const TUNE_TAKEOVER_MS = 40;
const AUDIBLE_BUS = 0.02;

export const EVENT_CUES = Object.freeze({
    'event.age': { cue: 'playEraAscension', global: true },
    'event.seasonCycle': { cue: 'playSeasonShift', global: true },
    'event.tech': { cue: 'playTechUp', floor: 0.25 },
    'event.government': { cue: 'playCoronation', floor: 0.3 },
    'event.reform': { cue: 'playCoronation', floor: 0.3 },
    'event.dynasticClaim': { cue: 'playCoronation', floor: 0.2 },
    'event.governor': { cue: 'playProclaim' },
    'event.relic': { cue: 'playRelic', floor: 0.2 },
    'event.rebellion': { cue: 'playRebellion', floor: 0.3 },
    'event.uprising': { cue: 'playRebellion', floor: 0.3 },
    'event.betrayal': { cue: 'playBetrayal', floor: 0.3 },
    'event.callToArms': { cue: 'playWarDrums', floor: 0.2 },
    'event.tacticLaunch': { cue: 'playWarDrums' },
    'event.raidLaunch': { cue: 'playWarDrums' },
    'event.navalAssault': { cue: 'playCannonFire' },
    'event.monsterDefense': { cue: 'playWarDrums' },
    'event.confederation': { cue: 'playPeaceTreaty', floor: 0.25 },
    'event.feudEnded': { cue: 'playPeaceTreaty' },
    'event.allianceLapsed': { cue: 'playDecline' },
    'event.treatyExpired': { cue: 'playDecline' },
    'event.peaceRejected': { cue: 'playRefused' },
    'event.treatyRefused': { cue: 'playRefused' },
    'event.tributeDefault': { cue: 'playRefused' },
    'event.tribute': { cue: 'playCoins' },
    'event.tributePaid': { cue: 'playCoins' },
    'event.caravan': { cue: 'playCoins' },
    'event.marketDay': { cue: 'playFestival' },
    'event.festival': { cue: 'playFestival' },
    'event.marriage': { cue: 'playWedding' },
    'event.birth': { cue: 'playBirth' },
    'event.boats': { cue: 'playShipBell' },
    'event.expedition': { cue: 'playShipBell' },
    'event.canal': { cue: 'playConstruct' },
    'event.mountainPass': { cue: 'playConstruct' },
    'event.defenseDoctrine': { cue: 'playAnvilStrike' },
    'event.oreVein': { cue: 'playMine' },
    'event.exodus': { cue: 'playDecline' },
    'event.emigration': { cue: 'playDecline' },
    'event.protest': { cue: 'playCrowd' },
    'event.ruin': { cue: 'playCollapse', floor: 0.15 },
    'event.shipwreck': { cue: 'playSplash' },
    'event.nuke': null, // played directly by the power
});

export class AudioEngine {
    constructor() {
        this.ctx = null;
        this.sfxBus = null;
        this.ambBus = null;
        this.musicBus = null;
        this.noiseBuffer = null;

        this.muted = false;
        this.bgmMuted = false;
        this.volumes = { ...DEFAULT_VOLUMES };

        this.view = null; // listener: { x, y, halfW, halfH, zoom, tileSize }
        this.budget = new VoiceBudget(28);
        this.sfx = new SfxCache(); // rendered SFX samples (warmed in a Worker once unlocked)
        this.music = new MusicDirector(this);
        this.ambience = new AmbienceBeds(this);

        this._lastPlay = new Map();
        this._tune = { at: -Infinity, by: null, src: null, voice: null }; // last tune (FANFARE_SFX)
        this._pos = null;
        this._posBuf = { x: 0, y: 0, opts: null, t: 0 };
        this._voice = null;
        this._jitter = 1;
        this._ambientTimer = 0;
        this._envTimer = 0;
        this._env = {};
        this._bedTargets = { ocean: 0, wind: 0, fire: 0, rain: 0, birds: 0, crickets: 0 };
        this._townTimer = 1;
        this._gestureResume = null;

        try {
            this.muted = localStorage.getItem(SFX_MUTE_KEY) === '1';
            this.bgmMuted = localStorage.getItem(BGM_MUTE_KEY) === '1';
            const saved = JSON.parse(localStorage.getItem(VOLUME_KEY) || 'null');
            if (saved && typeof saved === 'object') {
                for (const k of Object.keys(DEFAULT_VOLUMES)) {
                    if (Number.isFinite(saved[k])) this.volumes[k] = clamp(saved[k], 0, 1);
                }
            }
        } catch {
            // ignore storage errors (private mode, Node)
        }
    }

    /** Back-compat aliases for callers of the old two-bus engine. */
    get sfxGain() {
        return this.sfxBus;
    }

    get bgmGain() {
        return this.musicBus;
    }

    /** Attaches one-time gesture listeners to unlock Web Audio & start BGM automatically. */
    attachAutoUnlock() {
        if (typeof window === 'undefined') return;
        const handler = () => {
            this.unlock();
            this.startBgm();
        };
        window.addEventListener('pointerdown', handler, { once: true, passive: true });
        window.addEventListener('keydown', handler, { once: true, passive: true });
    }

    /** Lazily creates and resumes the AudioContext (call from a user gesture). */
    unlock() {
        if (typeof window === 'undefined') return false;
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return false;
            const ctx = new AudioCtx();
            this.ctx = ctx;

            this.limiter = ctx.createDynamicsCompressor();
            // A peak limiter, not a compressor: loud moments stay louder than quiet ones.
            this.limiter.threshold.value = -3;
            this.limiter.knee.value = 2;
            this.limiter.ratio.value = 20;
            this.limiter.attack.value = 0.004;
            this.limiter.release.value = 0.22;
            this.masterGain = ctx.createGain();
            this.mixGain = ctx.createGain();
            this.mixGain.gain.value = MIX_GAIN;
            this.mixGain.connect(this.limiter);
            this.limiter.connect(this.masterGain);
            this.masterGain.connect(ctx.destination);

            this.sfxBus = ctx.createGain();
            this.ambBus = ctx.createGain();
            this.musicBus = ctx.createGain();
            this.sfxBus.connect(this.mixGain);
            this.ambBus.connect(this.mixGain);
            this.musicBus.connect(this.mixGain);

            this._buildBuffers();
            this.reverbSend = ctx.createGain();
            const conv = ctx.createConvolver();
            conv.buffer = this._impulse(1.9, 3.1);
            const ret = ctx.createGain();
            ret.gain.value = 0.8;
            this.reverbSend.connect(conv);
            conv.connect(ret);
            // Route reverb return through sfxBus so Effects=0 and SFX mute silence both dry audio and tail
            ret.connect(this.sfxBus);

            this._applyGains(true);
            this.sfx.start(ctx);

            if (typeof document !== 'undefined') {
                document.addEventListener('visibilitychange', () => this._onVisibility());
            }
        }
        if (this.ctx.state === 'suspended' && !(typeof document !== 'undefined' && document.hidden)) {
            this.ctx.resume().catch(() => {});
        }
        return true;
    }

    _onVisibility() {
        if (!this.ctx) return;
        if (document.hidden) {
            if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
            return;
        }
        // Back in view: resume whatever stopped it (our suspend, a Safari 'interrupted' call or Siri,
        // a resume still pending when the tab was hidden). If the browser still refuses without a
        // gesture, the next pointer/key press resumes it.
        if (this.ctx.state === 'running' || this.ctx.state === 'closed') return;
        this.ctx.resume().catch(() => {});
        if (typeof window !== 'undefined' && !this._gestureResume) {
            const onGesture = () => {
                window.removeEventListener('pointerdown', onGesture);
                window.removeEventListener('keydown', onGesture);
                this._gestureResume = null;
                if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
            };
            this._gestureResume = onGesture;
            window.addEventListener('pointerdown', onGesture, { passive: true });
            window.addEventListener('keydown', onGesture, { passive: true });
        }
    }

    // =========================================================================
    // Levels
    // =========================================================================
    getVolume(channel) {
        return this.volumes[channel] ?? 0;
    }

    /** Sets a level 0..1 for 'master' | 'sfx' | 'music' | 'ambience' and saves it. */
    setVolume(channel, value) {
        if (!(channel in DEFAULT_VOLUMES)) return;
        this.volumes[channel] = clamp(Number(value) || 0, 0, 1);
        this._applyGains();
        try {
            localStorage.setItem(VOLUME_KEY, JSON.stringify(this.volumes));
        } catch {
            // ignore
        }
    }

    /** Effective bus gains for the current levels and mute state (pure; used by _applyGains and tests). */
    busGains() {
        const v = this.volumes;
        return {
            master: v.master,
            sfx: this.muted ? 0 : BUS_BASE.sfx * v.sfx,
            ambience: this.muted ? 0 : BUS_BASE.ambience * v.ambience,
            music: this.bgmMuted ? 0 : BUS_BASE.music * v.music,
        };
    }

    _applyGains(instant = false) {
        if (!this.ctx) return;
        const g = this.busGains();
        const t = this.ctx.currentTime;
        const set = (node, val) => {
            if (instant) node.gain.value = val;
            else node.gain.setTargetAtTime(val, t, 0.08);
        };
        set(this.masterGain, g.master);
        set(this.sfxBus, g.sfx);
        set(this.ambBus, g.ambience);
        set(this.musicBus, g.music);
    }

    toggleMute() {
        this.muted = !this.muted;
        this._applyGains();
        try {
            localStorage.setItem(SFX_MUTE_KEY, this.muted ? '1' : '0');
        } catch {
            // ignore
        }
        if (!this.muted) {
            this.unlock();
            this.playClick();
        }
        return this.muted;
    }

    toggleBgm() {
        this.bgmMuted = !this.bgmMuted;
        if (!this.bgmMuted) {
            this.unlock();
            this.startBgm();
        }
        this._applyGains();
        try {
            localStorage.setItem(BGM_MUTE_KEY, this.bgmMuted ? '1' : '0');
        } catch {
            // ignore
        }
        return this.bgmMuted;
    }

    // =========================================================================
    // Music
    // =========================================================================
    startBgm() {
        if (!this.unlock() || !this.ctx) return;
        this.music.start();
    }

    stopBgm() {
        this.music.stop();
    }

    /** Back-compat: true while the music scheduler runs. */
    get _bgmTimer() {
        return this.music.running ? 1 : null;
    }

    // =========================================================================
    // Listener & positional helpers
    // =========================================================================
    /** Camera view each frame: { x, y, halfW, halfH, zoom, tileSize } in world pixels. */
    setListener(view) {
        this.view = view;
    }

    /**
     * Places the next play call at world pixel (wx, wy). opts.floor: minimum gain off-screen.
     * Usage: audio.at(x, y).playHit(). The position expires if no play call follows soon.
     */
    at(wx, wy, opts = null) {
        if (Number.isFinite(wx) && Number.isFinite(wy)) {
            // One reused record (combat calls this hundreds of times a second at 5x speed)
            const p = this._posBuf;
            p.x = wx;
            p.y = wy;
            p.opts = opts;
            p.t = nowMs();
            this._pos = p;
        }
        return this;
    }

    /** Places the next play call at tile (tx, ty) (tile centre). */
    atTile(tx, ty, opts = null) {
        const ts = this.view?.tileSize ?? 16;
        return this.at((tx + 0.5) * ts, (ty + 0.5) * ts, opts);
    }

    /** Plays the cue of a world event (World.logEvent hook). Returns true when a cue was attempted. */
    onWorldEvent(entry) {
        this.music.onWorldEvent(entry, this.view); // score: scene pulses + stingers (music bus)
        const c = entry ? EVENT_CUES[entry.textKey] : null;
        if (!c || typeof this[c.cue] !== 'function') return false;
        // a fanfare cue right after a stinger for this moment is dropped by the tune arbiter (_sfx)
        if (!c.global && Number.isFinite(entry.x) && Number.isFinite(entry.y)) {
            this.atTile(entry.x, entry.y, c.floor ? { floor: c.floor } : null);
        } else if (!c.global) {
            this._pos = null; // no place given: centred, like before
        }
        this[c.cue]();
        return true;
    }

    // =========================================================================
    // Core voice helpers
    // =========================================================================
    /**
     * Gate for every SFX: mute, unlocked context, per-key rate limit, spatial cull, voice budget.
     * On success sets up this._voice (gain + pan + reverb send) that the sample source connects to.
     * dur: how long the voice holds a budget slot (seconds; default opts.dur or 0.5).
     */
    _canPlay(key, minGapMs = 60, opts = {}, dur = 0) {
        const pos = this._pos;
        this._pos = null;
        const isAmb = opts.bus === 'ambience';
        const bus = isAmb ? this.ambBus : this.sfxBus;
        if (this.muted || !this.ctx || !bus || this.ctx.state !== 'running') return false;
        if (isAmb && this.volumes.ambience <= 0) return false;
        const now = nowMs();
        const prev = this._lastPlay.get(key) ?? -Infinity;
        if (now - prev < minGapMs) return false;

        let mix = { gain: 1, pan: 0 };
        // UI sounds are never placed: a stray at() with no play after it must not pan or mute a click
        if (pos && !opts.ui && now - pos.t < 50) {
            mix = spatialMix(pos.x, pos.y, this.view, pos.opts ?? {});
            if (mix.gain < 0.03) return false; // far off-screen: don't spend a voice (nor the rate slot)
        }
        const priority = opts.priority ?? PRIORITY.NORMAL;
        if (!this.budget.admit(this.ctx.currentTime, dur || opts.dur || 0.5, priority)) return false;
        this._lastPlay.set(key, now);

        const ctx = this.ctx;
        const g = ctx.createGain();
        g.gain.value = mix.gain;
        let out = g;
        if (Math.abs(mix.pan) > 0.02 && ctx.createStereoPanner) {
            const p = ctx.createStereoPanner();
            p.pan.value = mix.pan;
            g.connect(p);
            out = p;
        }
        out.connect(bus);
        if (opts.reverb && !isAmb) {
            const s = ctx.createGain();
            s.gain.value = opts.reverb;
            out.connect(s);
            s.connect(this.reverbSend);
        }
        this._voice = g;
        this._voiceBus = bus;
        this._jitter = opts.ui ? 1 : 0.96 + Math.random() * 0.08;
        return true;
    }

    /**
     * Plays a cue of the SFX bank (js/sfxBank.js) through the voice chain: a random rendered variant
     * (never the last one twice), a small random playback-rate offset per category, spatial gain and
     * pan, reverb send and voice budget. route: a SFX_ROUTE key (rate limit, priority, send); gain
     * scales the voice. Returns true when it plays.
     */
    _sfx(id, route = id, gain = 1) {
        const r = SFX_ROUTE[route];
        if (!r || !this.ctx || this.muted || this.ctx.state !== 'running') {
            this._pos = null;
            return false;
        }
        if (!this.sfx.ready(id)) {
            // not rendered yet (first seconds after unlock): ask the worker for it, skip this one
            this._pos = null;
            this.sfx.want(id);
            return false;
        }
        const info = SFX_CUES[id];
        const fanfare = FANFARE_SFX.has(route);
        if (fanfare && this._tune.by === 'stinger' && nowMs() - this._tune.at < TUNE_WINDOW_MS) {
            this._pos = null; // the score's stinger carries this moment
            return false;
        }
        if (!this._canPlay(route, r.gap, r, info.dur)) return false;
        const buf = this.sfx.pick(id);
        if (!buf) {
            this._voice.disconnect();
            return false;
        }
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const pv = r.ui ? 0 : info.pitchVar;
        if (pv > 0) src.playbackRate.value = 1 + (Math.random() * 2 - 1) * pv;
        this._voice.gain.value *= info.mix * gain; // buffers are normalised hot; mix sets the in-game level
        src.connect(this._voice);
        src.start(this.ctx.currentTime);
        if (fanfare && this.busGains().sfx >= AUDIBLE_BUS) this._tune = { at: nowMs(), by: 'sfx', src, voice: this._voice };
        return true;
    }

    /**
     * Tune arbiter (see FANFARE_SFX), asked by the music director right before a stinger plays.
     * Returns false when a fanfare already heard owns this moment; stops a fanfare started in the
     * same breath (not audible yet) and returns true otherwise, recording the stinger.
     */
    claimTuneForStinger() {
        const t = nowMs();
        const last = this._tune;
        if (last.by === 'sfx' && t - last.at < TUNE_WINDOW_MS) {
            if (t - last.at > TUNE_TAKEOVER_MS) return false;
            try {
                last.src.stop();
                last.voice.disconnect();
            } catch {
                // already ended
            }
        }
        this._tune = { at: t, by: 'stinger', src: null, voice: null };
        return true;
    }

    _buildBuffers() {
        const ctx = this.ctx;
        const sr = ctx.sampleRate;
        const len = Math.floor(sr * 2);
        const white = ctx.createBuffer(1, len, sr);
        const w = white.getChannelData(0);
        for (let i = 0; i < len; i++) w[i] = Math.random() * 2 - 1;
        this.noiseBuffer = white;
    }

    /** Stereo decaying-noise impulse response for the convolution reverb. */
    _impulse(seconds, decay) {
        const ctx = this.ctx;
        const len = Math.floor(ctx.sampleRate * seconds);
        const buf = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
            const d = buf.getChannelData(c);
            // 12 ms before the room answers, then a tail that darkens as it dies away
            let lp = 0;
            for (let i = Math.round(ctx.sampleRate * 0.012); i < len; i++) {
                lp += (0.06 + 0.5 * Math.exp(-i / ctx.sampleRate / 0.25)) * (Math.random() * 2 - 1 - lp);
                d[i] = lp * Math.pow(1 - i / len, decay);
            }
        }
        return buf;
    }

    /**
     * Oscillator voice with a click-free envelope into the current voice. The SFX themselves are
     * rendered samples now; this and _noise / _sweep stay for modules that build sounds live.
     */
    _tone(f0, f1, dur, type = 'triangle', vol = 0.2, delay = 0) {
        const ctx = this.ctx;
        const dest = this._voice;
        if (!ctx || !dest) return;
        const t = ctx.currentTime + delay;
        const j = this._jitter;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f0 * j, t);
        if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * j), t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + Math.min(0.008, dur * 0.2));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g);
        g.connect(dest);
        o.start(t);
        o.stop(t + dur + 0.02);
    }

    /** Filtered noise voice (random offset into the buffer so repeats differ). */
    _noise(dur, freq = 800, type = 'lowpass', vol = 0.24, delay = 0, q = 1) {
        const ctx = this.ctx;
        const dest = this._voice;
        if (!ctx || !dest || !this.noiseBuffer) return;
        const t = ctx.currentTime + delay;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.setValueAtTime(freq * this._jitter, t);
        f.Q.value = q;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + Math.min(0.006, dur * 0.15));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f);
        f.connect(g);
        g.connect(dest);
        src.start(t, Math.random() * 1.2);
        src.stop(t + dur + 0.02);
    }

    /** Noise whose filter sweeps from f0 to f1 (whooshes, falls, risers). */
    _sweep(dur, f0, f1, type = 'bandpass', vol = 0.1, delay = 0, q = 1.2) {
        const ctx = this.ctx;
        const dest = this._voice;
        if (!ctx || !dest || !this.noiseBuffer) return;
        const t = ctx.currentTime + delay;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.Q.value = q;
        f.frequency.setValueAtTime(f0, t);
        f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + dur * 0.3);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f);
        f.connect(g);
        g.connect(dest);
        src.start(t, Math.random() * 0.6);
        src.stop(t + dur + 0.02);
    }

    // =========================================================================
    // UI
    // =========================================================================
    playClick() {
        this._sfx('click');
    }

    playTabChime(domain = 'realms') {
        this._sfx(TAB_DOMAINS.has(domain) ? `tab.${domain}` : 'tab.realms', 'tab');
    }

    playRerollDice() {
        this._sfx('dice');
    }

    playPresetSelect() {
        this._sfx('preset');
    }

    playSaveChime() {
        this._sfx('save');
    }

    playLoadWhoosh() {
        this._sfx('load');
    }

    // =========================================================================
    // Tools & god powers
    // =========================================================================
    playPaint() {
        this._sfx('paint');
    }

    /** Creature voice for a spawned race (delegates; each call carries its own rate limit). */
    playSpawn(raceId) {
        const voice = CREATURE_VOICE[raceId];
        if (voice) return this[voice]();
        this._sfx('spawn');
    }

    playRain(isAcid = false) {
        const p = this._pos;
        const px = p?.x;
        const py = p?.y;
        const popts = p?.opts ?? null;
        if (!this._sfx('rain')) return;
        if (isAcid) {
            if (p) this.at(px, py, popts); // the sizzle comes from the same place as the rain
            this.playAcidSizzle();
        }
    }

    playFire() {
        this._sfx('fire');
    }

    playLightning() {
        this._sfx('lightning');
    }

    /** scale ~0.5..2: picks the small / medium / large render, then fine-tunes the level. */
    playExplosion(scale = 1.0) {
        const s = Number.isFinite(scale) ? scale : 1;
        const tier = s < 1 ? 's' : s < 1.45 ? 'm' : 'l';
        const nominal = tier === 's' ? 0.8 : tier === 'm' ? 1.2 : 1.7;
        this._sfx(`explosion.${tier}`, 'explosion', clamp(s / nominal, 0.6, 1.15));
    }

    playEarthquake() {
        this._sfx('quake');
    }

    playHeal() {
        this._sfx('heal');
    }

    playPlague() {
        this._sfx('plague');
    }

    playMeteorFall() {
        this._sfx('meteor');
    }

    playAcidSizzle() {
        this._sfx('acid');
    }

    playSolarNova() {
        this._sfx('nova');
    }

    playUfoHum() {
        this._sfx('ufo');
    }

    playCrabzillaRoar() {
        this._sfx('crabzilla');
    }

    playGolemStomp() {
        this._sfx('golem');
    }

    playPhoenixRebirth() {
        this._sfx('phoenixRebirth');
    }

    // =========================================================================
    // Creatures
    // =========================================================================
    playSheep() {
        this._sfx('sheep');
    }

    playWolf() {
        this._sfx('wolf');
    }

    playDemon() {
        this._sfx('demon');
    }

    playChicken() {
        this._sfx('chicken');
    }

    playBear() {
        this._sfx('bear');
    }

    playDeer() {
        this._sfx('deer');
    }

    playBoar() {
        this._sfx('boar');
    }

    playFox() {
        this._sfx('fox');
    }

    playPenguin() {
        this._sfx('penguin');
    }

    playSlime() {
        this._sfx('slime');
    }

    playDragon() {
        this._sfx('dragon');
    }

    playPhoenix() {
        this._sfx('phoenix');
    }

    playKraken() {
        this._sfx('kraken');
    }

    playMagicChime() {
        this._sfx('magicChime');
    }

    // =========================================================================
    // Work, combat & civilisation
    // =========================================================================
    playHit() {
        this._sfx('hit');
    }

    playSwordClash() {
        this._sfx('sword');
    }

    /** Bow release, arrow flight and impact (callers place it at the target). */
    playBow() {
        this._sfx('bow');
    }

    playCannonFire() {
        this._sfx('cannon');
    }

    playPlasmaZap() {
        this._sfx('plasma');
    }

    playPoisonHiss() {
        this._sfx('poison');
    }

    playFrostShatter() {
        this._sfx('frost');
    }

    playChop() {
        this._sfx('chop');
    }

    playMine() {
        this._sfx('mine');
    }

    playAnvilStrike() {
        this._sfx('anvil');
    }

    playBuildingDone() {
        this._sfx('build');
    }

    playConstruct() {
        this._sfx('construct');
    }

    /** A carpenter at work somewhere in town. */
    playHammering() {
        this._sfx('hammering');
    }

    // =========================================================================
    // Folk: people talking and laughing (js/social.js, _townLife)
    // =========================================================================
    playChatter(gender = 'm', isChild = false) {
        this._sfx(`chatter.${isChild ? 'child' : gender === 'f' ? 'woman' : 'man'}`, 'chatter');
    }

    playLaugh(gender = 'm') {
        this._sfx(`laugh.${gender === 'f' ? 'woman' : 'man'}`, 'laugh');
    }

    playChildLaugh() {
        this._sfx('laugh.child', 'laugh');
    }

    playCollapse() {
        this._sfx('collapse');
    }

    playSplash() {
        this._sfx('splash');
    }

    playVillageFounded() {
        this._sfx('village');
    }

    // =========================================================================
    // Ambience one-shots (routed through ambBus)
    // =========================================================================
    playAmbientWaves() {
        this._sfx('waves');
    }

    playBirds(level = 1) {
        if (this._sfx('birds', 'birds', 0.5 + 0.5 * level)) this._panRandom(0.8);
    }

    playCricket(level = 1) {
        if (this._sfx('cricket', 'cricket', 0.4 + 0.6 * level)) this._panRandom(0.9);
    }

    playCrackle(level = 1) {
        if (this._sfx('crackle', 'crackle', 0.4 + 0.6 * level)) this._panRandom(0.6);
    }

    playWind() {
        this._sfx('wind');
    }

    /** Re-routes the current voice through a random stereo position (scattered ambience). */
    _panRandom(width) {
        const ctx = this.ctx;
        if (!ctx?.createStereoPanner || !this._voice) return;
        const g = this._voice;
        g.disconnect();
        const p = ctx.createStereoPanner();
        p.pan.value = (Math.random() * 2 - 1) * width;
        g.connect(p);
        p.connect(this._voiceBus || this.sfxBus);
    }

    // =========================================================================
    // Politics, war & world moments
    // =========================================================================
    playCoronation() {
        this._sfx('coronation');
    }

    playProclaim() {
        this._sfx('proclaim');
    }

    playRoyalFuneral() {
        this._sfx('funeral');
    }

    playWarHorn() {
        this._sfx('warhorn');
    }

    playWarDrums() {
        this._sfx('wardrums');
    }

    playPeaceTreaty() {
        this._sfx('peace');
    }

    playCoupAlarm() {
        this._sfx('coup');
    }

    playRebellion() {
        this._sfx('rebellion');
    }

    playBetrayal() {
        this._sfx('betrayal');
    }

    playRefused() {
        this._sfx('refused');
    }

    playDecline() {
        this._sfx('decline');
    }

    playCoins() {
        this._sfx('coins');
    }

    playTradeBell() {
        this._sfx('tradeBell');
    }

    playShipBell() {
        this._sfx('shipBell');
    }

    playFestival() {
        this._sfx('festival');
    }

    playWedding() {
        this._sfx('wedding');
    }

    playBirth() {
        this._sfx('birth');
    }

    playCrowd() {
        this._sfx('crowd');
    }

    playRelic() {
        this._sfx('relic');
    }

    playScoutReport() {
        this._sfx('scout');
    }

    playTechUp() {
        this._sfx('techUp');
    }

    playEraAscension() {
        this._sfx('era');
    }

    playSeasonShift() {
        this._sfx('season');
    }

    // =========================================================================
    // Living world (called every frame by the engine)
    // =========================================================================
    /**
     * Ambience: beds follow the view (water, high ground, winter, fires); wildlife calls come only from
     * creatures in view and stop while paused. opts: { night 0..1, paused, bounds }.
     */
    updateAmbience(dt, world, ai, opts = {}) {
        if (!this.ctx || this.ctx.state !== 'running') return;
        if (this.muted) {
            this.ambience.silence();
            return;
        }
        const bounds = opts.bounds ?? (this.view ? {
            left: this.view.x - this.view.halfW, right: this.view.x + this.view.halfW,
            top: this.view.y - this.view.halfH, bottom: this.view.y + this.view.halfH,
        } : null);

        this._envTimer -= dt;
        if (this._envTimer <= 0 && world) {
            this._envTimer = 0.5;
            sampleView(world, bounds, this._env);
            this._bedTargets = bedTargets(this._env, { night: opts.night ?? 0, zoom: this.view?.zoom ?? 1, rain: opts.rain ?? 0 });
        }
        this.ambience.update(dt, this._bedTargets, Boolean(opts.paused));

        if (opts.paused || !ai || !bounds) return;
        this._townLife(dt, world, ai, bounds, opts.night ?? 0);
        this._ambientTimer += dt;
        if (this._ambientTimer < 1.6) return;
        this._ambientTimer = 0;
        this._creatureCall(world, ai, bounds);
    }

    /**
     * The hum of a settlement: talk, children and hammers from the people in view, more often the
     * more of them there are, quiet at night and from high above.
     */
    _townLife(dt, world, ai, bounds, night) {
        this._townTimer -= dt;
        if (this._townTimer > 0) return;
        const list = ai.entities;
        const n = list?.length ?? 0;
        const ts = world.tileSize;
        let seen = 0;
        let who = null;
        const tries = Math.min(TOWN_SAMPLES, n);
        const first = n ? Math.floor(Math.random() * n) : 0;
        const stride = Math.max(1, Math.floor(n / TOWN_SAMPLES));
        for (let i = 0; i < tries; i++) {
            const e = list[(first + i * stride) % n];
            if (!e?.raceDef?.isCivilized || e.memory?.indoors) continue;
            const wx = e.x * ts;
            const wy = e.y * ts;
            if (wx < bounds.left || wx > bounds.right || wy < bounds.top || wy > bounds.bottom) continue;
            seen++;
            if (Math.random() * seen < 1) who = e; // each of those in view equally likely
        }
        const people = seen * Math.max(1, n / TOWN_SAMPLES);
        const awake = 1 - 0.75 * night;
        this._townTimer = who ? (1.2 + Math.random() * 2.4) / (awake * Math.min(1, 0.25 + people / 24)) : 1.5;
        if (!who || (this.view?.zoom ?? 1) < 0.5) return;
        this.at(who.x * ts, who.y * ts);
        if (who.isChild?.()) this.playChildLaugh();
        else if (night < 0.4 && (who.state === 'build' || Math.random() < 0.3)) this.playHammering();
        else this.playChatter(who.gender);
    }

    /** One call from a random creature or worker in view (positional). */
    _creatureCall(world, ai, bounds) {
        const list = ai.entities;
        if (!list || list.length === 0) return;
        const ts = world.tileSize;
        for (let tries = 0; tries < 24; tries++) {
            const e = list[Math.floor(Math.random() * list.length)];
            if (!e || (e.isAlive && !e.isAlive())) continue;
            const wx = e.x * ts;
            const wy = e.y * ts;
            if (wx < bounds.left || wx > bounds.right || wy < bounds.top || wy > bounds.bottom) continue;
            const voice = CREATURE_VOICE[e.race];
            if (voice) {
                this.at(wx, wy)[voice]();
                return;
            }
            if (e.state === 'gather') {
                const t = world.getTile(Math.floor(e.x), Math.floor(e.y));
                if (t?.type === 'forest') this.at(wx, wy).playChop();
                else if (t?.type === 'mountain') this.at(wx, wy).playMine();
                return;
            }
        }
    }

    /** Music scene from the game state (see MusicStateTracker in musicState.js). */
    updateMusic(dt, state) {
        this.music.update(dt, state);
    }

    /** A short composed phrase on the music bus for a big moment (rate-limited by the director). */
    musicStinger(kind) {
        return this.music.stinger(kind);
    }
}

const CREATURE_VOICE = Object.freeze({
    sheep: 'playSheep',
    wolf: 'playWolf',
    direwolf: 'playWolf',
    demon: 'playDemon',
    chicken: 'playChicken',
    bear: 'playBear',
    yeti: 'playBear',
    boar: 'playBoar',
    fox: 'playFox',
    deer: 'playDeer',
    rabbit: 'playDeer',
    penguin: 'playPenguin',
    slime: 'playSlime',
    dragon: 'playDragon',
    hydra: 'playDragon',
    frostwyrm: 'playDragon',
    phoenix: 'playPhoenix',
    griffin: 'playPhoenix',
    kraken: 'playKraken',
    unicorn: 'playMagicChime',
    wisp: 'playMagicChime',
    golem: 'playGolemStomp',
});

/** People looked at per town-life tick. */
const TOWN_SAMPLES = 60;

const TAB_DOMAINS = new Set(['genesis', 'flora', 'fauna', 'myths', 'cataclysm', 'realms']);

const UI = PRIORITY.EVENT;
const CHAT = PRIORITY.CHATTER;
const NORM = PRIORITY.NORMAL;
const EVT = PRIORITY.EVENT;

/**
 * Playback routing per SFX: gap = per-key rate limit (ms), priority in the voice budget, reverb
 * send level, ui = never placed / never pitch-shifted. Keys are SFX bank cue ids, except the shared
 * 'tab' (six domain chimes) and 'explosion' (three size tiers).
 */
export const SFX_ROUTE = Object.freeze({
    click: { gap: 35, priority: UI, ui: true },
    tab: { gap: 80, priority: UI, ui: true },
    dice: { gap: 180, priority: UI, ui: true },
    preset: { gap: 120, priority: UI, ui: true },
    save: { gap: 200, priority: UI, ui: true, reverb: 0.2 },
    load: { gap: 200, priority: UI, ui: true, reverb: 0.2 },

    paint: { gap: 75, priority: NORM },
    spawn: { gap: 70, priority: NORM },
    rain: { gap: 110, priority: NORM },
    fire: { gap: 95, priority: NORM },
    lightning: { gap: 140, priority: EVT, reverb: 0.45 },
    explosion: { gap: 120, priority: EVT, reverb: 0.35 },
    quake: { gap: 600, priority: NORM, reverb: 0.2 },
    heal: { gap: 250, priority: NORM, reverb: 0.4 },
    plague: { gap: 250, priority: NORM, reverb: 0.15 },
    meteor: { gap: 500, priority: EVT },
    acid: { gap: 220, priority: NORM },
    nova: { gap: 1000, priority: EVT, reverb: 0.6 },
    ufo: { gap: 1100, priority: NORM, reverb: 0.3 },
    crabzilla: { gap: 1400, priority: EVT, reverb: 0.4 },
    golem: { gap: 500, priority: NORM, reverb: 0.15 },
    phoenixRebirth: { gap: 1400, priority: EVT, reverb: 0.5 },

    sheep: { gap: 650, priority: CHAT },
    wolf: { gap: 900, priority: CHAT, reverb: 0.35 },
    demon: { gap: 800, priority: CHAT, reverb: 0.3 },
    chicken: { gap: 850, priority: CHAT },
    bear: { gap: 1100, priority: CHAT, reverb: 0.15 },
    deer: { gap: 1100, priority: CHAT },
    boar: { gap: 950, priority: CHAT },
    fox: { gap: 1000, priority: CHAT },
    penguin: { gap: 950, priority: CHAT },
    slime: { gap: 700, priority: CHAT },
    dragon: { gap: 1400, priority: NORM, reverb: 0.4 },
    phoenix: { gap: 1400, priority: NORM, reverb: 0.3 },
    kraken: { gap: 1800, priority: NORM, reverb: 0.3 },
    magicChime: { gap: 1000, priority: NORM, reverb: 0.4 },

    hit: { gap: 90, priority: CHAT, reverb: 0.1 },
    sword: { gap: 110, priority: CHAT, reverb: 0.12 },
    bow: { gap: 110, priority: CHAT, reverb: 0.1 },
    cannon: { gap: 260, priority: NORM, reverb: 0.3 },
    plasma: { gap: 160, priority: CHAT },
    poison: { gap: 420, priority: CHAT },
    frost: { gap: 360, priority: CHAT, reverb: 0.2 },
    chop: { gap: 420, priority: CHAT, reverb: 0.14 },
    mine: { gap: 480, priority: CHAT, reverb: 0.15 },
    anvil: { gap: 380, priority: NORM, reverb: 0.15 },
    build: { gap: 300, priority: NORM, reverb: 0.15 },
    construct: { gap: 700, priority: NORM, reverb: 0.14 },
    hammering: { gap: 1800, priority: CHAT, reverb: 0.2 },
    chatter: { gap: 700, priority: CHAT, reverb: 0.1 },
    laugh: { gap: 1100, priority: CHAT, reverb: 0.14 },
    collapse: { gap: 600, priority: EVT, reverb: 0.3 },
    splash: { gap: 400, priority: NORM },
    village: { gap: 800, priority: EVT, reverb: 0.35 },

    waves: { gap: 3200, priority: CHAT, bus: 'ambience' },
    birds: { gap: 900, priority: CHAT, bus: 'ambience' },
    cricket: { gap: 250, priority: CHAT, bus: 'ambience' },
    crackle: { gap: 40, priority: CHAT, bus: 'ambience' },
    wind: { gap: 3800, priority: CHAT, bus: 'ambience' },

    coronation: { gap: 900, priority: EVT, reverb: 0.45 },
    proclaim: { gap: 900, priority: NORM, reverb: 0.3 },
    funeral: { gap: 1200, priority: EVT, reverb: 0.5 },
    warhorn: { gap: 1400, priority: EVT, reverb: 0.45 },
    wardrums: { gap: 1200, priority: NORM, reverb: 0.3 },
    peace: { gap: 1000, priority: EVT, reverb: 0.45 },
    coup: { gap: 1200, priority: EVT, reverb: 0.25 },
    rebellion: { gap: 1200, priority: EVT, reverb: 0.3 },
    betrayal: { gap: 1200, priority: EVT, reverb: 0.45 },
    refused: { gap: 900, priority: NORM, reverb: 0.15 },
    decline: { gap: 1000, priority: NORM, reverb: 0.3 },
    coins: { gap: 700, priority: NORM },
    tradeBell: { gap: 900, priority: NORM, reverb: 0.3 },
    shipBell: { gap: 1200, priority: NORM, reverb: 0.4 },
    festival: { gap: 1500, priority: NORM, reverb: 0.3 },
    wedding: { gap: 1500, priority: NORM, reverb: 0.45 },
    birth: { gap: 1500, priority: CHAT, reverb: 0.3 },
    crowd: { gap: 1500, priority: NORM },
    relic: { gap: 1200, priority: EVT, reverb: 0.5 },
    scout: { gap: 600, priority: NORM },
    techUp: { gap: 900, priority: EVT, reverb: 0.45 },
    era: { gap: 1200, priority: EVT, reverb: 0.6 },
    season: { gap: 1500, priority: EVT, reverb: 0.5 },
});

function nowMs() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
