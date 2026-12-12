/**
 * Lightweight zero-asset procedural Web Audio API sound engine for RE.Rinascita.
 * Synthesizes crisp retro SFX (UI clicks, terrain paint, explosions, lightning,
 * meteor boom, rain hiss, heal chimes, plague warble, spawn chirp, earthquake rumble)
 * with built-in rate limiting and mute persistence.
 */

const MUTE_KEY = 're_rinascita_muted';

export class AudioEngine {
    constructor() {
        this.ctx = null;
        this.noiseBuffer = null;
        this.muted = false;
        this._lastPlay = new Map();

        try {
            this.muted = localStorage.getItem(MUTE_KEY) === '1';
        } catch {
            this.muted = false;
        }
    }

    /** Lazily unlocks AudioContext on the first user gesture. */
    unlock() {
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return false;
            this.ctx = new AudioCtx();
            this._buildNoiseBuffer();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return true;
    }

    toggleMute() {
        this.muted = !this.muted;
        try {
            localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
        } catch {
            // ignore storage errors
        }
        if (!this.muted) {
            this.unlock();
            this.playClick();
        }
        return this.muted;
    }

    _canPlay(key, minGapMs = 60) {
        if (this.muted) return false;
        if (!this.unlock() || !this.ctx) return false;
        const now = performance.now();
        const prev = this._lastPlay.get(key) ?? 0;
        if (now - prev < minGapMs) return false;
        this._lastPlay.set(key, now);
        return true;
    }

    _buildNoiseBuffer() {
        const sr = this.ctx.sampleRate;
        const len = Math.floor(sr * 1.0);
        const buf = this.ctx.createBuffer(1, len, sr);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buf;
    }

    _playTone(freqStart, freqEnd, duration, type = 'triangle', volume = 0.08) {
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freqStart, t);
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t + duration);

        gain.gain.setValueAtTime(volume, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + duration);
    }

    _playNoise(duration, filterFreq = 800, filterType = 'lowpass', volume = 0.12) {
        if (!this.noiseBuffer) return;
        const ctx = this.ctx;
        const t = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = filterType;
        filter.frequency.setValueAtTime(filterFreq, t);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(volume, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start(t);
        src.stop(t + duration);
    }

    /** Crisp UI button / tab blip. */
    playClick() {
        if (!this._canPlay('click', 35)) return;
        this._playTone(520, 680, 0.045, 'square', 0.035);
    }

    /** Soft terrain brush pop (rate-limited for smooth drags). */
    playPaint() {
        if (!this._canPlay('paint', 75)) return;
        this._playTone(190 + Math.random() * 50, 120, 0.05, 'triangle', 0.04);
    }

    /** Subtle spawn chirp. */
    playSpawn() {
        if (!this._canPlay('spawn', 70)) return;
        this._playTone(340 + Math.random() * 80, 620, 0.07, 'sine', 0.05);
    }

    /** Rain or acid rain hiss. */
    playRain(isAcid = false) {
        if (!this._canPlay('rain', 110)) return;
        this._playNoise(0.16, isAcid ? 1800 : 1200, 'bandpass', 0.04);
    }

    /** Fire / lava crackle. */
    playFire() {
        if (!this._canPlay('fire', 95)) return;
        this._playNoise(0.12, 950, 'bandpass', 0.06);
    }

    /** Crisp sky-to-ground lightning crack + thunder roll. */
    playLightning() {
        if (!this._canPlay('lightning', 140)) return;
        this._playNoise(0.45, 2200, 'highpass', 0.16);
        this._playTone(150, 40, 0.35, 'sawtooth', 0.09);
    }

    /** Deep explosion boom for TNT and Meteor impact. */
    playExplosion(scale = 1.0) {
        if (!this._canPlay('explosion', 120)) return;
        const dur = Math.min(0.8, 0.45 * scale);
        this._playNoise(dur, 480, 'lowpass', Math.min(0.24, 0.18 * scale));
        this._playTone(115, 28, dur, 'sine', Math.min(0.22, 0.16 * scale));
    }

    /** Low trembling earthquake rumble. */
    playEarthquake() {
        if (!this._canPlay('quake', 220)) return;
        this._playNoise(0.55, 180, 'lowpass', 0.18);
        this._playTone(65, 32, 0.5, 'triangle', 0.11);
    }

    /** Sparkling ascending divine heal chime. */
    playHeal() {
        if (!this._canPlay('heal', 140)) return;
        this._playTone(523.25, 659.25, 0.16, 'sine', 0.05);
        this._playTone(783.99, 1046.5, 0.22, 'sine', 0.04);
    }

    /** Eerie descending plague warble. */
    playPlague() {
        if (!this._canPlay('plague', 140)) return;
        this._playTone(260, 120, 0.22, 'sawtooth', 0.045);
    }
}
