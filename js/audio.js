/**
 * Zero-asset procedural Web Audio engine for RE.Rinascita.
 *
 * Mix chain:  sfx ─┐
 *             amb ─┼─► limiter (DynamicsCompressor) ─► master ─► speakers
 *           music ─┤
 *    reverb return ┘   (convolver fed by per-voice sends; impulse generated, no asset)
 *
 * - Spatial SFX: `audio.at(wx, wy).playHit()` pans and attenuates a sound by its place relative to the
 *   camera (setListener), and culls it when far off-screen. Sounds without a position stay centred.
 * - Voice budget with priorities, per-voice pitch jitter, click-free envelopes, all sequences scheduled
 *   on the audio clock (no setTimeout chains).
 * - Event director: World.logEvent → onWorldEvent → a cue for big moments (new age, tech tier,
 *   coronation, rebellion…), only for events that have no direct sound call.
 * - Adaptive music (audioMusic.js) and living ambience beds (audioAmbience.js).
 * - Volume levels (master / sfx / music / ambience) persisted; M / B mute toggles kept.
 * - The context is suspended while the tab is hidden.
 */

import { MusicDirector } from './audioMusic.js?v=1.1';
import { AmbienceBeds, sampleView, bedTargets } from './audioAmbience.js?v=1.1';

const SFX_MUTE_KEY = 're_rinascita_muted';
const BGM_MUTE_KEY = 're_rinascita_bgm_muted';
export const VOLUME_KEY = 're_rinascita_volumes';

export const DEFAULT_VOLUMES = Object.freeze({ master: 0.8, sfx: 0.8, music: 0.6, ambience: 0.7 });
/** Bus gain at 100 % of each slider (music 0.4 × default 0.6 = the old fixed 0.24). */
const BUS_BASE = Object.freeze({ sfx: 0.85, music: 0.4, ambience: 0.6 });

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
        this.brownBuffer = null;
        this.pinkBuffer = null;

        this.muted = false;
        this.bgmMuted = false;
        this.volumes = { ...DEFAULT_VOLUMES };

        this.view = null; // listener: { x, y, halfW, halfH, zoom, tileSize }
        this.budget = new VoiceBudget(28);
        this.music = new MusicDirector(this);
        this.ambience = new AmbienceBeds(this);

        this._lastPlay = new Map();
        this._pos = null;
        this._posBuf = { x: 0, y: 0, opts: null, t: 0 };
        this._voice = null;
        this._jitter = 1;
        this._ambientTimer = 0;
        this._envTimer = 0;
        this._env = {};
        this._bedTargets = { ocean: 0, wind: 0, fire: 0, birds: 0, crickets: 0 };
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
            this.limiter.threshold.value = -14;
            this.limiter.knee.value = 8;
            this.limiter.ratio.value = 8;
            this.limiter.attack.value = 0.004;
            this.limiter.release.value = 0.22;
            this.masterGain = ctx.createGain();
            this.limiter.connect(this.masterGain);
            this.masterGain.connect(ctx.destination);

            this.sfxBus = ctx.createGain();
            this.ambBus = ctx.createGain();
            this.musicBus = ctx.createGain();
            this.sfxBus.connect(this.limiter);
            this.ambBus.connect(this.limiter);
            this.musicBus.connect(this.limiter);

            this._buildBuffers();
            this.reverbSend = ctx.createGain();
            const conv = ctx.createConvolver();
            conv.buffer = this._impulse(1.9, 3.1);
            const ret = ctx.createGain();
            ret.gain.value = 0.4;
            this.reverbSend.connect(conv);
            conv.connect(ret);
            // Route reverb return through sfxBus so Effects=0 and SFX mute silence both dry audio and tail
            ret.connect(this.sfxBus);

            this._applyGains(true);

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
        const c = entry ? EVENT_CUES[entry.textKey] : null;
        if (!c || typeof this[c.cue] !== 'function') return false;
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
     * On success sets up this._voice (gain + pan + reverb send) that _tone / _noise connect to.
     */
    _canPlay(key, minGapMs = 60, opts = {}) {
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
        if (!this.budget.admit(this.ctx.currentTime, opts.dur ?? 0.5, priority)) return false;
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

    _buildBuffers() {
        const ctx = this.ctx;
        const sr = ctx.sampleRate;
        const len = Math.floor(sr * 2);
        const white = ctx.createBuffer(1, len, sr);
        const brown = ctx.createBuffer(1, len, sr);
        const pink = ctx.createBuffer(1, len, sr);
        const w = white.getChannelData(0);
        const b = brown.getChannelData(0);
        const p = pink.getChannelData(0);
        let last = 0;
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (let i = 0; i < len; i++) {
            const r = Math.random() * 2 - 1;
            w[i] = r;
            last = (last + 0.02 * r) / 1.02;
            b[i] = last * 3.5;
            b0 = 0.99886 * b0 + r * 0.0555179;
            b1 = 0.99332 * b1 + r * 0.0750759;
            b2 = 0.969 * b2 + r * 0.153852;
            b3 = 0.8665 * b3 + r * 0.3104856;
            b4 = 0.55 * b4 + r * 0.5329522;
            b5 = -0.7616 * b5 - r * 0.016898;
            p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + r * 0.5362) * 0.11;
            b6 = r * 0.115926;
        }
        // Crossfade the loop seam of the bed buffers so loops never click.
        const fade = Math.floor(sr * 0.05);
        for (const d of [b, p]) {
            for (let i = 0; i < fade; i++) {
                const k = i / fade;
                d[len - fade + i] = d[len - fade + i] * (1 - k) + d[i] * k;
            }
        }
        this.noiseBuffer = white;
        this.brownBuffer = brown;
        this.pinkBuffer = pink;
    }

    /** Stereo decaying-noise impulse response for the convolution reverb. */
    _impulse(seconds, decay) {
        const ctx = this.ctx;
        const len = Math.floor(ctx.sampleRate * seconds);
        const buf = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
            const d = buf.getChannelData(c);
            for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
        }
        return buf;
    }

    /** Oscillator voice with a click-free envelope, `delay` seconds from now, into the current voice. */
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

    /** Arpeggio of pitched notes, `gap` seconds apart. */
    _arp(notes, gap, dur, type, vol) {
        notes.forEach((n, i) => this._tone(n, n * 1.003, dur, type, vol, i * gap));
    }

    // Back-compat names used by older code paths.
    _playTone(f0, f1, dur, type, vol) {
        this._tone(f0, f1, dur, type, vol);
    }

    _playNoise(dur, freq, type, vol) {
        this._noise(dur, freq, type, vol);
    }

    // =========================================================================
    // UI
    // =========================================================================
    playClick() {
        if (!this._canPlay('click', 35, { priority: PRIORITY.EVENT, ui: true, dur: 0.07 })) return;
        this._tone(620, 820, 0.05, 'square', 0.07);
        this._tone(1240, 1240, 0.025, 'sine', 0.03);
    }

    playTabChime(domain = 'realms') {
        if (!this._canPlay('tab', 80, { priority: PRIORITY.EVENT, ui: true, dur: 0.15 })) return;
        const base =
            domain === 'genesis' ? 523.25 :
            domain === 'flora' ? 587.33 :
            domain === 'fauna' ? 493.88 :
            domain === 'myths' ? 392.0 :
            domain === 'cataclysm' ? 220.0 : 659.25;
        this._tone(base, base * 1.25, 0.11, domain === 'cataclysm' ? 'sawtooth' : 'triangle', 0.05);
        this._tone(base * 2, base * 2, 0.08, 'sine', 0.02, 0.03);
    }

    playRerollDice() {
        if (!this._canPlay('dice', 180, { priority: PRIORITY.EVENT, ui: true, dur: 0.25 })) return;
        for (let i = 0; i < 4; i++) this._noise(0.025, 1600 + Math.random() * 900, 'bandpass', 0.07, i * 0.042, 3);
    }

    playPresetSelect() {
        if (!this._canPlay('preset', 120, { priority: PRIORITY.EVENT, ui: true, dur: 0.2 })) return;
        this._tone(196, 294, 0.16, 'triangle', 0.06);
        this._tone(392, 392, 0.12, 'sine', 0.025, 0.05);
    }

    playSaveChime() {
        if (!this._canPlay('save', 200, { priority: PRIORITY.EVENT, ui: true, dur: 0.35, reverb: 0.2 })) return;
        this._tone(523.25, 783.99, 0.18, 'sine', 0.06);
        this._tone(783.99, 1046.5, 0.2, 'sine', 0.05, 0.085);
    }

    playLoadWhoosh() {
        if (!this._canPlay('load', 200, { priority: PRIORITY.EVENT, ui: true, dur: 0.3, reverb: 0.2 })) return;
        this._sweep(0.3, 300, 1800, 'bandpass', 0.08);
        this._tone(220, 523.25, 0.24, 'triangle', 0.05);
    }

    // =========================================================================
    // Tools & god powers
    // =========================================================================
    playPaint() {
        if (!this._canPlay('paint', 75, { dur: 0.08 })) return;
        this._tone(210 + Math.random() * 50, 125, 0.07, 'triangle', 0.14);
        this._noise(0.05, 700, 'lowpass', 0.05);
    }

    /** Creature voice for a spawned race (delegates; each call carries its own rate limit). */
    playSpawn(raceId) {
        const voice = CREATURE_VOICE[raceId];
        if (voice) return this[voice]();
        if (!this._canPlay('spawn', 70, { dur: 0.1 })) return;
        this._tone(360 + Math.random() * 90, 680, 0.095, 'sine', 0.18);
    }

    playRain(isAcid = false) {
        const p = this._pos;
        const px = p?.x;
        const py = p?.y;
        const popts = p?.opts ?? null;
        if (!this._canPlay('rain', 110, { dur: 0.3 })) return;
        this._noise(0.28, isAcid ? 1800 : 1300, 'bandpass', 0.16, 0, 0.7);
        this._noise(0.2, 5200, 'highpass', 0.05, 0.04);
        if (isAcid) {
            if (p) this.at(px, py, popts); // the sizzle comes from the same place as the rain
            this.playAcidSizzle();
        }
    }

    playFire() {
        if (!this._canPlay('fire', 95, { dur: 0.2 })) return;
        this._noise(0.18, 950, 'bandpass', 0.2, 0, 0.8);
        this._noise(0.03, 3800, 'highpass', 0.08, 0.05);
    }

    playLightning() {
        if (!this._canPlay('lightning', 140, { dur: 1.2, reverb: 0.45, priority: PRIORITY.EVENT })) return;
        this._noise(0.09, 4200, 'highpass', 0.4); // crack
        this._noise(0.5, 2200, 'highpass', 0.22, 0.02);
        this._tone(165, 38, 0.42, 'sawtooth', 0.18);
        this._noise(1.1, 140, 'lowpass', 0.32, 0.08); // rolling thunder
    }

    playExplosion(scale = 1.0) {
        if (!this._canPlay('explosion', 120, { dur: 1.2, reverb: 0.35, priority: PRIORITY.EVENT })) return;
        const dur = Math.min(1.1, 0.55 * scale);
        this._noise(0.06, 3000, 'highpass', Math.min(0.3, 0.2 * scale)); // transient
        this._noise(dur, 480, 'lowpass', Math.min(0.5, 0.36 * scale));
        this._tone(120, 28, dur, 'sine', Math.min(0.5, 0.38 * scale));
        this._noise(dur * 1.4, 160, 'lowpass', Math.min(0.3, 0.18 * scale), 0.08); // debris rumble
    }

    playEarthquake() {
        if (!this._canPlay('quake', 220, { dur: 1, reverb: 0.2 })) return;
        this._noise(0.9, 150, 'lowpass', 0.42);
        this._tone(58, 30, 0.85, 'triangle', 0.32);
        for (let i = 0; i < 4; i++) this._noise(0.08, 600 + Math.random() * 500, 'bandpass', 0.07, 0.1 + i * 0.17, 2); // rocks
    }

    playHeal() {
        if (!this._canPlay('heal', 140, { dur: 0.6, reverb: 0.4 })) return;
        this._tone(523.25, 659.25, 0.2, 'sine', 0.16);
        this._tone(783.99, 1046.5, 0.28, 'sine', 0.13, 0.06);
        this._tone(1567.98, 1567.98, 0.3, 'sine', 0.04, 0.12);
    }

    playPlague() {
        if (!this._canPlay('plague', 140, { dur: 0.4 })) return;
        this._tone(280, 120, 0.3, 'sawtooth', 0.12);
        this._tone(292, 128, 0.3, 'sawtooth', 0.08);
        this._noise(0.25, 900, 'bandpass', 0.05, 0.05, 3);
    }

    playMeteorFall() {
        if (!this._canPlay('meteor_fall', 500, { dur: 0.9, priority: PRIORITY.EVENT })) return;
        this._tone(1120, 190, 0.8, 'sawtooth', 0.04);
        this._sweep(0.85, 3000, 300, 'bandpass', 0.14);
    }

    playAcidSizzle() {
        if (!this._canPlay('acid', 220, { dur: 0.3 })) return;
        this._noise(0.26, 3100, 'highpass', 0.06);
        this._noise(0.18, 1500, 'bandpass', 0.04, 0.06, 6);
    }

    playSolarNova() {
        if (!this._canPlay('nova', 1000, { dur: 2.2, reverb: 0.6, priority: PRIORITY.EVENT })) return;
        this._tone(120, 860, 0.35, 'sine', 0.08);
        this._sweep(0.4, 400, 6000, 'bandpass', 0.1);
        this._noise(0.1, 3000, 'highpass', 0.3, 0.33);
        this._tone(120, 24, 1.2, 'triangle', 0.22, 0.33);
        this._noise(1.4, 320, 'lowpass', 0.3, 0.33);
        this._noise(1.6, 110, 'lowpass', 0.2, 0.6);
    }

    playUfoHum() {
        if (!this._canPlay('ufo', 1100, { dur: 0.8, reverb: 0.3 })) return;
        this._tone(260, 380, 0.45, 'sine', 0.06);
        this._tone(263, 383, 0.45, 'sine', 0.04);
        this._tone(380, 240, 0.42, 'sine', 0.05, 0.22);
    }

    playCrabzillaRoar() {
        if (!this._canPlay('crabzilla', 1400, { dur: 0.9, reverb: 0.4, priority: PRIORITY.EVENT })) return;
        this._tone(104, 42, 0.62, 'sawtooth', 0.12);
        this._tone(156, 60, 0.55, 'square', 0.04);
        this._noise(0.6, 360, 'lowpass', 0.14);
    }

    playGolemStomp() {
        if (!this._canPlay('golem', 500, { dur: 0.3 })) return;
        this._tone(76, 30, 0.24, 'triangle', 0.12);
        this._noise(0.15, 300, 'lowpass', 0.1);
    }

    playPhoenixRebirth() {
        if (!this._canPlay('phoenix_rebirth', 1400, { dur: 0.9, reverb: 0.5, priority: PRIORITY.EVENT })) return;
        this._sweep(0.6, 300, 2400, 'bandpass', 0.1);
        this._tone(523.25, 1567.98, 0.6, 'triangle', 0.07);
        this._arp([1046.5, 1318.5, 1567.98], 0.07, 0.3, 'sine', 0.035);
    }

    // =========================================================================
    // Creatures
    // =========================================================================
    playSheep() {
        if (!this._canPlay('sheep', 650, { priority: PRIORITY.CHATTER, dur: 0.35 })) return;
        // bleat: vibrato through quick pitch steps
        this._tone(390, 440, 0.12, 'triangle', 0.1);
        this._tone(430, 360, 0.2, 'triangle', 0.08, 0.1);
        this._noise(0.25, 1200, 'bandpass', 0.02, 0, 4);
    }

    playWolf() {
        if (!this._canPlay('wolf', 900, { priority: PRIORITY.CHATTER, dur: 0.9, reverb: 0.35 })) return;
        this._tone(320, 520, 0.35, 'sine', 0.07);
        this._tone(520, 470, 0.5, 'sine', 0.06, 0.33);
    }

    playDemon() {
        if (!this._canPlay('demon', 800, { priority: PRIORITY.CHATTER, dur: 0.4, reverb: 0.3 })) return;
        this._tone(120, 72, 0.28, 'sawtooth', 0.12);
        this._tone(127, 70, 0.28, 'sawtooth', 0.06);
        this._noise(0.18, 600, 'lowpass', 0.1);
    }

    playChicken() {
        if (!this._canPlay('chicken', 850, { priority: PRIORITY.CHATTER, dur: 0.2 })) return;
        this._tone(720, 980, 0.055, 'triangle', 0.05);
        this._tone(680, 560, 0.06, 'triangle', 0.045, 0.085);
    }

    playBear() {
        if (!this._canPlay('bear', 1100, { priority: PRIORITY.CHATTER, dur: 0.4 })) return;
        this._tone(105, 62, 0.34, 'sawtooth', 0.075);
        this._noise(0.28, 320, 'lowpass', 0.08);
    }

    playDeer() {
        if (!this._canPlay('deer', 1100, { priority: PRIORITY.CHATTER, dur: 0.2 })) return;
        this._tone(540, 420, 0.18, 'sine', 0.055);
    }

    playBoar() {
        if (!this._canPlay('boar', 950, { priority: PRIORITY.CHATTER, dur: 0.2 })) return;
        this._tone(150, 95, 0.14, 'sawtooth', 0.065);
        this._noise(0.11, 480, 'lowpass', 0.06);
    }

    playFox() {
        if (!this._canPlay('fox', 1000, { priority: PRIORITY.CHATTER, dur: 0.1 })) return;
        this._tone(880, 1280, 0.09, 'triangle', 0.055);
    }

    playPenguin() {
        if (!this._canPlay('penguin', 950, { priority: PRIORITY.CHATTER, dur: 0.12 })) return;
        this._tone(480, 620, 0.11, 'square', 0.035);
    }

    playSlime() {
        if (!this._canPlay('slime', 700, { priority: PRIORITY.CHATTER, dur: 0.12 })) return;
        this._tone(220, 520, 0.11, 'sine', 0.07);
    }

    playDragon() {
        if (!this._canPlay('dragon', 1400, { dur: 0.7, reverb: 0.4 })) return;
        this._tone(110, 48, 0.55, 'sawtooth', 0.11);
        this._tone(165, 70, 0.5, 'square', 0.03);
        this._noise(0.52, 560, 'lowpass', 0.14);
    }

    playPhoenix() {
        if (!this._canPlay('phoenix', 1400, { dur: 0.4, reverb: 0.3 })) return;
        this._tone(880, 1760, 0.28, 'sine', 0.065);
        this._tone(1318, 1975, 0.34, 'triangle', 0.045);
    }

    playKraken() {
        if (!this._canPlay('kraken', 1800, { dur: 0.8, reverb: 0.3 })) return;
        this._tone(72, 34, 0.72, 'sawtooth', 0.1);
        this._noise(0.65, 280, 'lowpass', 0.12);
    }

    playMagicChime() {
        if (!this._canPlay('chime', 1000, { dur: 0.4, reverb: 0.4 })) return;
        this._tone(987.77, 1318.5, 0.18, 'sine', 0.05);
        this._tone(1318.5, 1975.5, 0.24, 'sine', 0.04, 0.09);
    }

    // =========================================================================
    // Work, combat & civilisation
    // =========================================================================
    playHit() {
        if (!this._canPlay('hit', 90, { priority: PRIORITY.CHATTER, dur: 0.08 })) return;
        this._tone(160 + Math.random() * 40, 75, 0.06, 'square', 0.06);
        this._noise(0.04, 900, 'lowpass', 0.07);
    }

    playSwordClash() {
        if (!this._canPlay('sword', 110, { priority: PRIORITY.CHATTER, dur: 0.2 })) return;
        const f = 1900 + Math.random() * 700;
        this._tone(f, f * 0.97, 0.16, 'triangle', 0.035); // ring
        this._tone(f * 1.48, f * 1.45, 0.1, 'sine', 0.02);
        this._noise(0.04, 3200, 'highpass', 0.07);
        this._noise(0.05, 700, 'lowpass', 0.04);
    }

    playBow() {
        if (!this._canPlay('bow', 110, { priority: PRIORITY.CHATTER, dur: 0.2 })) return;
        this._tone(190, 150, 0.08, 'triangle', 0.05); // string
        this._sweep(0.16, 2600, 900, 'bandpass', 0.05, 0.02, 2); // arrow whoosh
    }

    playCannonFire() {
        if (!this._canPlay('cannon', 260, { dur: 0.5, reverb: 0.3 })) return;
        this._noise(0.05, 2600, 'highpass', 0.12);
        this._tone(115, 34, 0.34, 'triangle', 0.12);
        this._noise(0.38, 420, 'lowpass', 0.14);
    }

    playPlasmaZap() {
        if (!this._canPlay('plasma', 160, { priority: PRIORITY.CHATTER, dur: 0.16 })) return;
        this._tone(1480, 260, 0.14, 'sawtooth', 0.04);
        this._tone(2960, 520, 0.1, 'sine', 0.02);
    }

    playPoisonHiss() {
        if (!this._canPlay('poison', 420, { priority: PRIORITY.CHATTER, dur: 0.3 })) return;
        this._noise(0.28, 2800, 'bandpass', 0.06);
        this._tone(190, 140, 0.22, 'sawtooth', 0.03);
    }

    playFrostShatter() {
        if (!this._canPlay('frost', 360, { priority: PRIORITY.CHATTER, dur: 0.25, reverb: 0.2 })) return;
        for (let i = 0; i < 3; i++) this._tone(1760 + Math.random() * 900, 1500, 0.12, 'sine', 0.03, i * 0.03);
        this._noise(0.14, 4200, 'highpass', 0.05);
    }

    playChop() {
        if (!this._canPlay('chop', 420, { priority: PRIORITY.CHATTER, dur: 0.1 })) return;
        this._tone(185, 95, 0.06, 'triangle', 0.06);
        this._noise(0.05, 900, 'bandpass', 0.05, 0, 2);
    }

    playMine() {
        if (!this._canPlay('mine', 480, { priority: PRIORITY.CHATTER, dur: 0.12 })) return;
        this._tone(1420 + Math.random() * 240, 980, 0.07, 'sine', 0.04);
        this._noise(0.03, 2400, 'highpass', 0.04);
    }

    playAnvilStrike() {
        if (!this._canPlay('anvil', 380, { dur: 0.3 })) return;
        const f = 1180 + Math.random() * 180;
        this._tone(f, f * 0.98, 0.22, 'triangle', 0.05);
        this._tone(f * 2.4, f * 2.38, 0.14, 'sine', 0.02);
        this._noise(0.04, 2800, 'highpass', 0.05);
    }

    playBuildingDone() {
        if (!this._canPlay('build', 300, { dur: 0.35 })) return;
        this._noise(0.05, 500, 'lowpass', 0.06); // last hammer knock
        this._tone(330, 440, 0.11, 'triangle', 0.12, 0.04);
        this._tone(440, 587, 0.16, 'sine', 0.1, 0.11);
    }

    playConstruct() {
        if (!this._canPlay('construct', 700, { dur: 0.5 })) return;
        for (let i = 0; i < 3; i++) this._noise(0.05, 500 + i * 80, 'lowpass', 0.08, i * 0.14);
        this._tone(330, 495, 0.2, 'triangle', 0.06, 0.42);
    }

    playCollapse() {
        if (!this._canPlay('collapse', 600, { dur: 1, reverb: 0.3, priority: PRIORITY.EVENT })) return;
        this._noise(0.9, 260, 'lowpass', 0.3);
        for (let i = 0; i < 5; i++) this._noise(0.07, 500 + Math.random() * 900, 'bandpass', 0.06, 0.05 + i * 0.12, 2);
        this._tone(90, 40, 0.7, 'triangle', 0.14);
    }

    playSplash() {
        if (!this._canPlay('splash', 400, { dur: 0.5 })) return;
        this._sweep(0.4, 1800, 400, 'bandpass', 0.12);
        this._noise(0.3, 600, 'lowpass', 0.08, 0.05);
    }

    playVillageFounded() {
        if (!this._canPlay('village', 800, { dur: 0.9, reverb: 0.35, priority: PRIORITY.EVENT })) return;
        this._tone(392, 392, 0.18, 'triangle', 0.15);
        this._tone(523.25, 523.25, 0.26, 'triangle', 0.13, 0.12);
        this._tone(659.25, 659.25, 0.42, 'sine', 0.12, 0.24);
        this._tone(196, 196, 0.6, 'sine', 0.06, 0.24);
    }

    // =========================================================================
    // Ambience one-shots (routed through ambBus)
    // =========================================================================
    playAmbientWaves() {
        if (!this._canPlay('waves', 3200, { bus: 'ambience', priority: PRIORITY.CHATTER, dur: 1.1 })) return;
        this._sweep(1.05, 300, 700, 'lowpass', 0.06);
    }

    playBirds(level = 1) {
        if (!this._canPlay('birds', 900, { bus: 'ambience', priority: PRIORITY.CHATTER, dur: 0.3 })) return;
        this._voice.gain.value *= 0.5 + 0.5 * level;
        this._panRandom(0.8);
        const base = 1650 + Math.random() * 900;
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
            const f = base + (Math.random() - 0.3) * 500;
            this._tone(f, f + 300 + Math.random() * 400, 0.06 + Math.random() * 0.04, 'sine', 0.035, i * (0.08 + Math.random() * 0.05));
        }
    }

    playCricket(level = 1) {
        if (!this._canPlay('cricket', 250, { bus: 'ambience', priority: PRIORITY.CHATTER, dur: 0.3 })) return;
        this._voice.gain.value *= 0.4 + 0.6 * level;
        this._panRandom(0.9);
        const f = 4300 + Math.random() * 500;
        for (let i = 0; i < 3; i++) this._tone(f, f, 0.035, 'sine', 0.018, i * 0.055);
    }

    playCrackle(level = 1) {
        if (!this._canPlay('crackle', 40, { bus: 'ambience', priority: PRIORITY.CHATTER, dur: 0.05 })) return;
        this._voice.gain.value *= 0.4 + 0.6 * level;
        this._panRandom(0.6);
        this._noise(0.012 + Math.random() * 0.02, 2500 + Math.random() * 3000, 'highpass', 0.09);
    }

    playWind() {
        if (!this._canPlay('wind', 3800, { bus: 'ambience', priority: PRIORITY.CHATTER, dur: 1.2 })) return;
        this._sweep(1.1, 500, 900 + Math.random() * 220, 'bandpass', 0.05);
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
        if (!this._canPlay('coronation', 900, { dur: 1.2, reverb: 0.45, priority: PRIORITY.EVENT })) return;
        this._arp([392.0, 493.88, 587.33, 783.99], 0.095, 0.5, 'triangle', 0.07);
        this._tone(196, 196, 0.9, 'sawtooth', 0.025, 0.3);
        this._tone(293.66, 293.66, 0.9, 'sawtooth', 0.02, 0.3);
    }

    playProclaim() {
        if (!this._canPlay('proclaim', 900, { dur: 0.6, reverb: 0.3 })) return;
        this._arp([392.0, 587.33], 0.12, 0.35, 'triangle', 0.06);
    }

    playRoyalFuneral() {
        if (!this._canPlay('funeral', 1200, { dur: 1.6, reverb: 0.5, priority: PRIORITY.EVENT })) return;
        [0, 0.32, 0.64].forEach((d, i) => this._tone(196 - i * 14, 130 - i * 10, 0.6, 'sine', 0.075, d));
        this._tone(98, 98, 1.4, 'triangle', 0.04);
    }

    playWarHorn() {
        if (!this._canPlay('warhorn', 1400, { dur: 1.1, reverb: 0.45, priority: PRIORITY.EVENT })) return;
        this._tone(146.83, 138.59, 0.8, 'sawtooth', 0.07);
        this._tone(220.0, 207.65, 0.75, 'triangle', 0.06);
        this._tone(73.42, 73.42, 0.9, 'sawtooth', 0.03);
        this._noise(0.45, 320, 'lowpass', 0.05);
    }

    playWarDrums() {
        if (!this._canPlay('wardrums', 1200, { dur: 0.9, reverb: 0.3 })) return;
        [0, 0.18, 0.36, 0.45, 0.63].forEach((d, i) => {
            this._tone(i === 3 ? 140 : 110, 50, 0.18, 'sine', 0.13, d);
            this._noise(0.06, 500, 'lowpass', 0.05, d);
        });
    }

    playPeaceTreaty() {
        if (!this._canPlay('peace', 1000, { dur: 1, reverb: 0.45, priority: PRIORITY.EVENT })) return;
        this._arp([523.25, 659.25, 783.99, 1046.5], 0.075, 0.4, 'sine', 0.055);
        this._tone(261.63, 261.63, 0.8, 'triangle', 0.03, 0.1);
    }

    playCoupAlarm() {
        if (!this._canPlay('coup', 1200, { dur: 0.6, reverb: 0.25, priority: PRIORITY.EVENT })) return;
        for (let i = 0; i < 3; i++) this._tone(293.66, 207.65, 0.16, 'sawtooth', 0.06, i * 0.11);
    }

    playRebellion() {
        if (!this._canPlay('rebellion', 1200, { dur: 0.9, reverb: 0.3, priority: PRIORITY.EVENT })) return;
        this._noise(0.7, 800, 'bandpass', 0.06, 0, 0.6); // crowd roar
        for (let i = 0; i < 3; i++) this._tone(311.13, 220, 0.14, 'sawtooth', 0.05, 0.1 + i * 0.13);
    }

    playBetrayal() {
        if (!this._canPlay('betrayal', 1200, { dur: 1, reverb: 0.45, priority: PRIORITY.EVENT })) return;
        this._tone(233.08, 233.08, 0.7, 'sawtooth', 0.04);
        this._tone(329.63, 329.63, 0.7, 'sawtooth', 0.035); // tritone sting
        this._tone(116.54, 58, 0.9, 'triangle', 0.08, 0.05);
    }

    playRefused() {
        if (!this._canPlay('refused', 900, { dur: 0.4 })) return;
        this._tone(329.63, 329.63, 0.14, 'triangle', 0.05);
        this._tone(261.63, 246.94, 0.24, 'triangle', 0.05, 0.13);
    }

    playDecline() {
        if (!this._canPlay('decline', 1000, { dur: 0.7, reverb: 0.3 })) return;
        this._arp([392, 349.23, 293.66], 0.14, 0.4, 'sine', 0.045);
    }

    playCoins() {
        if (!this._canPlay('coins', 700, { dur: 0.35 })) return;
        for (let i = 0; i < 3; i++) this._tone(2400 + Math.random() * 800, 2300, 0.08, 'sine', 0.025, i * 0.06);
        this._noise(0.05, 5000, 'highpass', 0.03);
    }

    playTradeBell() {
        if (!this._canPlay('trade', 900, { dur: 0.5, reverb: 0.3 })) return;
        this._tone(1318.5, 1318.5, 0.26, 'sine', 0.05);
        this._tone(1318.5 * 2.76, 1318.5 * 2.76, 0.08, 'sine', 0.012);
        this._tone(1567.98, 1567.98, 0.28, 'sine', 0.045, 0.095);
    }

    playShipBell() {
        if (!this._canPlay('shipbell', 1200, { dur: 0.8, reverb: 0.4 })) return;
        for (let i = 0; i < 2; i++) {
            this._tone(880, 880, 0.6, 'sine', 0.04, i * 0.3);
            this._tone(880 * 2.76, 880 * 2.76, 0.15, 'sine', 0.012, i * 0.3);
        }
    }

    playFestival() {
        if (!this._canPlay('festival', 1500, { dur: 0.8, reverb: 0.3 })) return;
        this._arp([659.25, 783.99, 880, 783.99, 1046.5], 0.08, 0.14, 'triangle', 0.04);
        this._noise(0.05, 4000, 'highpass', 0.04, 0.16);
        this._noise(0.05, 4000, 'highpass', 0.04, 0.32);
    }

    playWedding() {
        if (!this._canPlay('wedding', 1500, { dur: 1, reverb: 0.45 })) return;
        [0, 0.18, 0.36].forEach((d, i) => {
            const f = [1046.5, 1318.5, 1567.98][i];
            this._tone(f, f, 0.6, 'sine', 0.04, d);
            this._tone(f * 2.76, f * 2.76, 0.12, 'sine', 0.01, d);
        });
    }

    playBirth() {
        if (!this._canPlay('birth', 1500, { priority: PRIORITY.CHATTER, dur: 0.4, reverb: 0.3 })) return;
        this._arp([783.99, 1046.5], 0.09, 0.25, 'sine', 0.03);
    }

    playCrowd() {
        if (!this._canPlay('crowd', 1500, { dur: 0.9 })) return;
        this._noise(0.8, 650, 'bandpass', 0.06, 0, 0.5);
        this._noise(0.6, 1200, 'bandpass', 0.03, 0.15, 0.8);
    }

    playRelic() {
        if (!this._canPlay('relic', 1200, { dur: 0.9, reverb: 0.5, priority: PRIORITY.EVENT })) return;
        this._noise(0.05, 2800, 'highpass', 0.05);
        this._tone(1180, 1160, 0.3, 'triangle', 0.05);
        this._arp([987.77, 1318.5, 1975.5], 0.08, 0.35, 'sine', 0.04);
    }

    playScoutReport() {
        if (!this._canPlay('scout', 600, { dur: 0.4 })) return;
        this._noise(0.08, 1800, 'bandpass', 0.04);
        this._tone(659.25, 987.77, 0.18, 'triangle', 0.055);
        this._tone(987.77, 1318.5, 0.22, 'sine', 0.045, 0.08);
    }

    playTechUp() {
        if (!this._canPlay('techup', 900, { dur: 0.9, reverb: 0.45, priority: PRIORITY.EVENT })) return;
        this._arp([523.25, 659.25, 783.99, 1046.5], 0.06, 0.45, 'triangle', 0.06);
        this._tone(1046.5, 2093, 0.4, 'sine', 0.02, 0.24);
    }

    playEraAscension() {
        if (!this._canPlay('era', 1200, { dur: 2, reverb: 0.6, priority: PRIORITY.EVENT })) return;
        this._arp([261.63, 329.63, 392.0, 523.25, 659.25, 783.99], 0.07, 0.6, 'triangle', 0.065);
        this._tone(130.81, 130.81, 1.6, 'sawtooth', 0.025, 0.1);
        this._tone(196, 196, 1.6, 'sawtooth', 0.02, 0.1);
        this._sweep(1.2, 600, 5000, 'bandpass', 0.04, 0.1);
    }

    playSeasonShift() {
        if (!this._canPlay('season', 1500, { dur: 1, reverb: 0.5, priority: PRIORITY.EVENT })) return;
        this._arp([440, 554.37, 659.25], 0.11, 0.55, 'sine', 0.04);
        this._sweep(0.9, 400, 1400, 'bandpass', 0.025);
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
            this._bedTargets = bedTargets(this._env, { night: opts.night ?? 0, zoom: this.view?.zoom ?? 1 });
        }
        this.ambience.update(dt, this._bedTargets, Boolean(opts.paused));

        if (opts.paused || !ai || !bounds) return;
        this._ambientTimer += dt;
        if (this._ambientTimer < 1.6) return;
        this._ambientTimer = 0;
        this._creatureCall(world, ai, bounds);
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

    /** Music mood from the game state (night, wars in or near the view). */
    updateMusic(dt, state) {
        this.music.update(dt, state);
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

function nowMs() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
