/**
 * Lightweight zero-asset procedural Web Audio API sound engine for RE.Rinascita.
 * Includes a master GainNode, eager user-gesture unlock (to prevent browser
 * autoplay muting), clear audible retro SFX levels, rate limiting, and mute persistence.
 */

const MUTE_KEY = 're_rinascita_muted';

export class AudioEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.noiseBuffer = null;
        this.muted = false;
        this._lastPlay = new Map();

        try {
            this.muted = localStorage.getItem(MUTE_KEY) === '1';
        } catch {
            this.muted = false;
        }
    }

    /** Attaches one-time gesture listeners to unlock Web Audio as soon as the user interacts. */
    attachAutoUnlock() {
        const handler = () => {
            this.unlock();
        };
        window.addEventListener('pointerdown', handler, { once: true, passive: true });
        window.addEventListener('keydown', handler, { once: true, passive: true });
    }

    /** Lazily creates and resumes AudioContext on user gesture. */
    unlock() {
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return false;
            this.ctx = new AudioCtx();
            this.masterGain = this.ctx.createGain();
            this.masterGain.gain.value = this.muted ? 0 : 0.65;
            this.masterGain.connect(this.ctx.destination);
            this._buildNoiseBuffer();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return true;
    }

    toggleMute() {
        this.muted = !this.muted;
        if (this.masterGain && this.ctx) {
            this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.65, this.ctx.currentTime);
        }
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
        if (!this.unlock() || !this.ctx || !this.masterGain) return false;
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

    _playTone(freqStart, freqEnd, duration, type = 'triangle', volume = 0.22) {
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
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + duration);
    }

    _playNoise(duration, filterFreq = 800, filterType = 'lowpass', volume = 0.28) {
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
        gain.connect(this.masterGain);
        src.start(t);
        src.stop(t + duration);
    }

    /** Crisp UI button / tab blip. */
    playClick() {
        if (!this._canPlay('click', 35)) return;
        this._playTone(540, 740, 0.065, 'square', 0.14);
    }

    /** Soft terrain brush pop (rate-limited for smooth drags). */
    playPaint() {
        if (!this._canPlay('paint', 75)) return;
        this._playTone(210 + Math.random() * 50, 125, 0.07, 'triangle', 0.2);
    }

    /** Cheerful entity spawn chirp. */
    playSpawn() {
        if (!this._canPlay('spawn', 70)) return;
        this._playTone(360 + Math.random() * 90, 680, 0.095, 'sine', 0.24);
    }

    /** Rain or acid rain hiss. */
    playRain(isAcid = false) {
        if (!this._canPlay('rain', 110)) return;
        this._playNoise(0.22, isAcid ? 1800 : 1200, 'bandpass', 0.22);
    }

    /** Fire / lava crackle. */
    playFire() {
        if (!this._canPlay('fire', 95)) return;
        this._playNoise(0.16, 950, 'bandpass', 0.25);
    }

    /** Crisp sky-to-ground lightning crack + thunder roll. */
    playLightning() {
        if (!this._canPlay('lightning', 140)) return;
        this._playNoise(0.5, 2200, 'highpass', 0.42);
        this._playTone(165, 38, 0.42, 'sawtooth', 0.28);
    }

    /** Deep explosion boom for TNT and Meteor impact. */
    playExplosion(scale = 1.0) {
        if (!this._canPlay('explosion', 120)) return;
        const dur = Math.min(0.85, 0.5 * scale);
        this._playNoise(dur, 480, 'lowpass', Math.min(0.5, 0.38 * scale));
        this._playTone(120, 28, dur, 'sine', Math.min(0.48, 0.36 * scale));
    }

    /** Low trembling earthquake rumble. */
    playEarthquake() {
        if (!this._canPlay('quake', 220)) return;
        this._playNoise(0.6, 180, 'lowpass', 0.42);
        this._playTone(68, 30, 0.55, 'triangle', 0.32);
    }

    /** Sparkling ascending divine heal chime. */
    playHeal() {
        if (!this._canPlay('heal', 140)) return;
        this._playTone(523.25, 659.25, 0.2, 'sine', 0.22);
        this._playTone(783.99, 1046.5, 0.28, 'sine', 0.18);
    }

    /** Eerie descending plague warble. */
    playPlague() {
        if (!this._canPlay('plague', 140)) return;
        this._playTone(280, 120, 0.26, 'sawtooth', 0.18);
    }
}
