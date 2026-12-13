/**
 * Zero-asset procedural Web Audio API sound & music engine for RE.Rinascita.
 * Features:
 * - Separate SFX and Lo-Fi Background Music (BGM) gain buses & mute persistence
 * - Warm procedural Lo-Fi chillhop loop (Fmaj7 -> Em7 -> Dm7 -> Cmaj7 at 72 BPM)
 * - Living ambient environment sounds (waves, wind, fire crackle)
 * - Creature & civilization sounds (sheep, wolf, demon, combat hits, building done, village founded)
 */

const SFX_MUTE_KEY = 're_rinascita_muted';
const BGM_MUTE_KEY = 're_rinascita_bgm_muted';

// Warm Lo-Fi chord progression frequencies (Hz): Fmaj7 -> Em7 -> Dm7 -> Cmaj7
const LOFI_CHORDS = [
    { bass: 87.31, notes: [174.61, 220.0, 261.63, 329.63] }, // Fmaj7
    { bass: 82.41, notes: [164.81, 196.0, 246.94, 293.66] }, // Em7
    { bass: 73.42, notes: [146.83, 174.61, 220.0, 261.63] }, // Dm7
    { bass: 65.41, notes: [130.81, 164.81, 196.0, 246.94] }, // Cmaj7
];

export class AudioEngine {
    constructor() {
        this.ctx = null;
        this.sfxGain = null;
        this.bgmGain = null;
        this.noiseBuffer = null;

        this.muted = false;
        this.bgmMuted = false;

        this._lastPlay = new Map();
        this._bgmTimer = null;
        this._bgmStep = 0;
        this._ambientTimer = 0;

        try {
            this.muted = localStorage.getItem(SFX_MUTE_KEY) === '1';
            this.bgmMuted = localStorage.getItem(BGM_MUTE_KEY) === '1';
        } catch {
            // ignore storage errors
        }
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

    /** Lazily creates and resumes AudioContext on user gesture. */
    unlock() {
        if (typeof window === 'undefined') return false;
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return false;
            this.ctx = new AudioCtx();

            this.sfxGain = this.ctx.createGain();
            this.sfxGain.gain.value = this.muted ? 0 : 0.7;
            this.sfxGain.connect(this.ctx.destination);

            this.bgmGain = this.ctx.createGain();
            this.bgmGain.gain.value = this.bgmMuted ? 0 : 0.24;
            this.bgmGain.connect(this.ctx.destination);

            this._buildNoiseBuffer();
        }
        if (this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
        return true;
    }

    toggleMute() {
        this.muted = !this.muted;
        if (this.sfxGain && this.ctx) {
            this.sfxGain.gain.setValueAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime);
        }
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
        if (this.bgmGain && this.ctx) {
            this.bgmGain.gain.setTargetAtTime(this.bgmMuted ? 0 : 0.24, this.ctx.currentTime, 0.12);
        }
        try {
            localStorage.setItem(BGM_MUTE_KEY, this.bgmMuted ? '1' : '0');
        } catch {
            // ignore
        }
        return this.bgmMuted;
    }

    // =========================================================================
    // Procedural Lo-Fi Background Music (~72 BPM)
    // =========================================================================
    startBgm() {
        if (this._bgmTimer !== null) return;
        if (!this.unlock() || !this.ctx) return;

        // 8th note at 72 BPM ≈ 416 ms
        const stepMs = 416;
        this._scheduleBgmStep();
        this._bgmTimer = setInterval(() => this._scheduleBgmStep(), stepMs);
    }

    stopBgm() {
        if (this._bgmTimer !== null) {
            clearInterval(this._bgmTimer);
            this._bgmTimer = null;
        }
    }

    _scheduleBgmStep() {
        if (this.bgmMuted || !this.ctx || !this.bgmGain || this.ctx.state !== 'running') return;

        const step = this._bgmStep % 32; // 4 chords × 8 eighth-notes
        const chordIdx = Math.floor(step / 8);
        const beatInBar = step % 8;
        const chord = LOFI_CHORDS[chordIdx];
        const t = this.ctx.currentTime;

        // Chord pad & warm bass on bar downbeat
        if (beatInBar === 0) {
            this._playLofiChord(chord.notes, t, 3.2);
            this._playLofiBass(chord.bass, t, 1.8);
        }
        // Subtle second bass pluck halfway through the bar
        if (beatInBar === 4) {
            this._playLofiBass(chord.bass * 1.0, t, 1.2);
        }

        // Soft muted lo-fi drum groove
        if (beatInBar === 0 || beatInBar === 5) {
            this._playLofiKick(t);
        }
        if (beatInBar === 2 || beatInBar === 6) {
            this._playLofiSnare(t);
        }
        if (beatInBar % 2 === 1) {
            this._playLofiHat(t);
        }

        this._bgmStep++;
    }

    _playLofiChord(freqs, startTime, duration) {
        const ctx = this.ctx;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(880, startTime);
        filter.connect(this.bgmGain);

        for (let i = 0; i < freqs.length; i++) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = i % 2 === 0 ? 'triangle' : 'sine';
            // Subtle warm analog detune
            osc.frequency.setValueAtTime(freqs[i] * (1 + (Math.random() - 0.5) * 0.004), startTime);

            gain.gain.setValueAtTime(0.001, startTime);
            gain.gain.linearRampToValueAtTime(0.085, startTime + 0.08);
            gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

            osc.connect(gain);
            gain.connect(filter);
            osc.start(startTime);
            osc.stop(startTime + duration + 0.05);
        }
    }

    _playLofiBass(freq, startTime, duration) {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, startTime);

        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.linearRampToValueAtTime(0.16, startTime + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

        osc.connect(gain);
        gain.connect(this.bgmGain);
        osc.start(startTime);
        osc.stop(startTime + duration + 0.05);
    }

    _playLofiKick(startTime) {
        const ctx = this.ctx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(105, startTime);
        osc.frequency.exponentialRampToValueAtTime(38, startTime + 0.14);

        gain.gain.setValueAtTime(0.24, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.18);

        osc.connect(gain);
        gain.connect(this.bgmGain);
        osc.start(startTime);
        osc.stop(startTime + 0.2);
    }

    _playLofiSnare(startTime) {
        if (!this.noiseBuffer) return;
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1100, startTime);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.075, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.11);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.bgmGain);
        src.start(startTime);
        src.stop(startTime + 0.12);
    }

    _playLofiHat(startTime) {
        if (!this.noiseBuffer) return;
        const ctx = this.ctx;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(4200, startTime);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.025, startTime);
        gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.045);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.bgmGain);
        src.start(startTime);
        src.stop(startTime + 0.05);
    }

    // =========================================================================
    // Core SFX Helpers
    // =========================================================================
    _canPlay(key, minGapMs = 60) {
        if (this.muted) return false;
        if (!this.unlock() || !this.ctx || !this.sfxGain) return false;
        if (this.ctx.state !== 'running') return false;
        const now = performance.now();
        const prev = this._lastPlay.get(key) ?? 0;
        if (now - prev < minGapMs) return false;
        this._lastPlay.set(key, now);
        return true;
    }

    _buildNoiseBuffer() {
        const sr = this.ctx.sampleRate;
        const len = Math.floor(sr * 1.2);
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
        gain.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + duration);
    }

    _playNoise(duration, filterFreq = 800, filterType = 'lowpass', volume = 0.26) {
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
        gain.connect(this.sfxGain);
        src.start(t);
        src.stop(t + duration);
    }

    // =========================================================================
    // Tool, UI & God Power SFX
    // =========================================================================
    playClick() {
        if (!this._canPlay('click', 35)) return;
        this._playTone(540, 740, 0.065, 'square', 0.12);
    }

    playPaint() {
        if (!this._canPlay('paint', 75)) return;
        this._playTone(210 + Math.random() * 50, 125, 0.07, 'triangle', 0.18);
    }

    playSpawn(raceId) {
        if (!this._canPlay('spawn', 70)) return;
        if (raceId === 'sheep') return this.playSheep();
        if (raceId === 'wolf' || raceId === 'direwolf') return this.playWolf();
        if (raceId === 'demon') return this.playDemon();
        if (raceId === 'chicken') return this.playChicken();
        if (raceId === 'bear' || raceId === 'yeti') return this.playBear();
        if (raceId === 'boar') return this.playBoar();
        if (raceId === 'fox') return this.playFox();
        if (raceId === 'deer' || raceId === 'rabbit') return this.playDeer();
        if (raceId === 'penguin') return this.playPenguin();
        if (raceId === 'slime') return this.playSlime();
        if (raceId === 'dragon' || raceId === 'hydra' || raceId === 'frostwyrm') return this.playDragon();
        if (raceId === 'phoenix' || raceId === 'griffin') return this.playPhoenix();
        if (raceId === 'kraken') return this.playKraken();
        if (raceId === 'unicorn' || raceId === 'wisp') return this.playMagicChime();
        this._playTone(360 + Math.random() * 90, 680, 0.095, 'sine', 0.22);
    }

    playRain(isAcid = false) {
        if (!this._canPlay('rain', 110)) return;
        this._playNoise(0.22, isAcid ? 1800 : 1200, 'bandpass', 0.2);
    }

    playFire() {
        if (!this._canPlay('fire', 95)) return;
        this._playNoise(0.16, 950, 'bandpass', 0.24);
    }

    playLightning() {
        if (!this._canPlay('lightning', 140)) return;
        this._playNoise(0.5, 2200, 'highpass', 0.42);
        this._playTone(165, 38, 0.42, 'sawtooth', 0.28);
    }

    playExplosion(scale = 1.0) {
        if (!this._canPlay('explosion', 120)) return;
        const dur = Math.min(0.85, 0.5 * scale);
        this._playNoise(dur, 480, 'lowpass', Math.min(0.5, 0.38 * scale));
        this._playTone(120, 28, dur, 'sine', Math.min(0.48, 0.36 * scale));
    }

    playEarthquake() {
        if (!this._canPlay('quake', 220)) return;
        this._playNoise(0.6, 180, 'lowpass', 0.42);
        this._playTone(68, 30, 0.55, 'triangle', 0.32);
    }

    playHeal() {
        if (!this._canPlay('heal', 140)) return;
        this._playTone(523.25, 659.25, 0.2, 'sine', 0.2);
        this._playTone(783.99, 1046.5, 0.28, 'sine', 0.16);
    }

    playPlague() {
        if (!this._canPlay('plague', 140)) return;
        this._playTone(280, 120, 0.26, 'sawtooth', 0.18);
    }

    // =========================================================================
    // Environment, Creature & Civilization SFX
    // =========================================================================
    playSheep() {
        if (!this._canPlay('sheep', 650)) return;
        this._playTone(390, 440, 0.14, 'triangle', 0.12);
        this._playTone(430, 360, 0.16, 'triangle', 0.1);
    }

    playWolf() {
        if (!this._canPlay('wolf', 900)) return;
        this._playTone(220, 310, 0.26, 'sawtooth', 0.08);
        this._playTone(310, 190, 0.32, 'triangle', 0.07);
    }

    playDemon() {
        if (!this._canPlay('demon', 800)) return;
        this._playTone(120, 72, 0.28, 'sawtooth', 0.14);
        this._playNoise(0.18, 600, 'lowpass', 0.12);
    }

    playHit() {
        if (!this._canPlay('hit', 140)) return;
        this._playTone(160 + Math.random() * 40, 75, 0.05, 'square', 0.08);
    }

    playBuildingDone() {
        if (!this._canPlay('build', 300)) return;
        this._playTone(330, 440, 0.11, 'triangle', 0.14);
        this._playTone(440, 587, 0.16, 'sine', 0.12);
    }

    playVillageFounded() {
        if (!this._canPlay('village', 800)) return;
        this._playTone(392, 392, 0.18, 'triangle', 0.18);
        this._playTone(523.25, 523.25, 0.26, 'triangle', 0.16);
        this._playTone(659.25, 659.25, 0.38, 'sine', 0.14);
    }

    playAmbientWaves() {
        if (!this._canPlay('waves', 3200)) return;
        this._playNoise(1.05, 420, 'lowpass', 0.07);
    }

    playBirds() {
        if (!this._canPlay('birds', 2400)) return;
        const base = 1650 + Math.random() * 450;
        this._playTone(base, base + 420, 0.08, 'sine', 0.045);
        setTimeout(() => {
            if (!this.muted && this.ctx?.state === 'running') {
                this._playTone(base + 240, base + 680, 0.09, 'sine', 0.04);
            }
        }, 110);
    }

    playWind() {
        if (!this._canPlay('wind', 3800)) return;
        this._playNoise(1.1, 680 + Math.random() * 220, 'bandpass', 0.055);
    }

    playChicken() {
        if (!this._canPlay('chicken', 850)) return;
        this._playTone(720, 980, 0.055, 'triangle', 0.06);
        setTimeout(() => {
            if (!this.muted && this.ctx?.state === 'running') {
                this._playTone(680, 560, 0.06, 'triangle', 0.055);
            }
        }, 85);
    }

    playBear() {
        if (!this._canPlay('bear', 1100)) return;
        this._playTone(105, 62, 0.34, 'sawtooth', 0.085);
        this._playNoise(0.28, 320, 'lowpass', 0.08);
    }

    playDeer() {
        if (!this._canPlay('deer', 1100)) return;
        this._playTone(540, 420, 0.18, 'sine', 0.065);
    }

    playBoar() {
        if (!this._canPlay('boar', 950)) return;
        this._playTone(150, 95, 0.14, 'sawtooth', 0.075);
        this._playNoise(0.11, 480, 'lowpass', 0.07);
    }

    playFox() {
        if (!this._canPlay('fox', 1000)) return;
        this._playTone(880, 1280, 0.09, 'triangle', 0.065);
    }

    playPenguin() {
        if (!this._canPlay('penguin', 950)) return;
        this._playTone(480, 620, 0.11, 'square', 0.045);
    }

    playSlime() {
        if (!this._canPlay('slime', 700)) return;
        this._playTone(220, 520, 0.11, 'sine', 0.08);
    }

    playDragon() {
        if (!this._canPlay('dragon', 1400)) return;
        this._playTone(110, 48, 0.55, 'sawtooth', 0.12);
        this._playNoise(0.52, 560, 'lowpass', 0.15);
    }

    playPhoenix() {
        if (!this._canPlay('phoenix', 1400)) return;
        this._playTone(880, 1760, 0.28, 'sine', 0.075);
        this._playTone(1318, 1975, 0.34, 'triangle', 0.055);
    }

    playKraken() {
        if (!this._canPlay('kraken', 1800)) return;
        this._playTone(72, 34, 0.72, 'sawtooth', 0.11);
        this._playNoise(0.65, 280, 'lowpass', 0.12);
    }

    playMagicChime() {
        if (!this._canPlay('chime', 1000)) return;
        this._playTone(987.77, 1318.5, 0.18, 'sine', 0.06);
        setTimeout(() => {
            if (!this.muted && this.ctx?.state === 'running') {
                this._playTone(1318.5, 1975.5, 0.24, 'sine', 0.05);
            }
        }, 90);
    }

    playChop() {
        if (!this._canPlay('chop', 420)) return;
        this._playTone(185, 95, 0.06, 'triangle', 0.065);
        this._playNoise(0.05, 900, 'bandpass', 0.05);
    }

    playMine() {
        if (!this._canPlay('mine', 480)) return;
        this._playTone(1420 + Math.random() * 240, 980, 0.07, 'sine', 0.045);
    }

    // === v9.0 Symphony of Creation: UI, Politics, Combat, Bosses & Cataclysms ===

    playTabChime(domain = 'realms') {
        if (!this._canPlay('tab', 80)) return;
        const base =
            domain === 'genesis' ? 523.25 :
            domain === 'flora' ? 587.33 :
            domain === 'fauna' ? 493.88 :
            domain === 'myths' ? 392.0 :
            domain === 'cataclysm' ? 220.0 : 659.25;
        this._playTone(base, base * 1.25, 0.11, domain === 'cataclysm' ? 'sawtooth' : 'triangle', 0.05);
    }

    playRerollDice() {
        if (!this._canPlay('dice', 180)) return;
        for (let i = 0; i < 4; i++) {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playNoise(0.025, 1600 + Math.random() * 900, 'bandpass', 0.06);
                }
            }, i * 42);
        }
    }

    playPresetSelect() {
        if (!this._canPlay('preset', 120)) return;
        this._playTone(196, 294, 0.16, 'triangle', 0.06);
    }

    playSaveChime() {
        if (!this._canPlay('save', 200)) return;
        this._playTone(523.25, 783.99, 0.18, 'sine', 0.06);
        setTimeout(() => this._playTone(783.99, 1046.5, 0.2, 'sine', 0.05), 85);
    }

    playLoadWhoosh() {
        if (!this._canPlay('load', 200)) return;
        this._playNoise(0.24, 660, 'bandpass', 0.06);
        this._playTone(220, 523.25, 0.22, 'triangle', 0.05);
    }

    playCoronation() {
        if (!this._canPlay('coronation', 900)) return;
        const notes = [392.0, 493.88, 587.33, 783.99];
        notes.forEach((n, i) => {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playTone(n, n * 1.01, 0.42, 'triangle', 0.075);
                }
            }, i * 95);
        });
    }

    playRoyalFuneral() {
        if (!this._canPlay('funeral', 1200)) return;
        [0, 320, 640].forEach((delay, idx) => {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playTone(196 - idx * 14, 130 - idx * 10, 0.55, 'sine', 0.075);
                }
            }, delay);
        });
    }

    playWarHorn() {
        if (!this._canPlay('warhorn', 1400)) return;
        this._playTone(146.83, 138.59, 0.72, 'sawtooth', 0.07);
        this._playTone(220.0, 207.65, 0.65, 'triangle', 0.06);
        this._playNoise(0.45, 320, 'lowpass', 0.05);
    }

    playPeaceTreaty() {
        if (!this._canPlay('peace', 1000)) return;
        [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playTone(n, n, 0.35, 'sine', 0.055);
                }
            }, i * 75);
        });
    }

    playCoupAlarm() {
        if (!this._canPlay('coup', 1200)) return;
        for (let i = 0; i < 3; i++) {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playTone(293.66, 207.65, 0.16, 'sawtooth', 0.065);
                }
            }, i * 110);
        }
    }

    playEraAscension() {
        if (!this._canPlay('era', 1200)) return;
        [261.63, 329.63, 392.0, 523.25, 659.25, 783.99].forEach((n, i) => {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playTone(n, n * 1.005, 0.55, 'triangle', 0.07);
                }
            }, i * 70);
        });
    }

    playScoutReport() {
        if (!this._canPlay('scout', 600)) return;
        this._playNoise(0.08, 1800, 'bandpass', 0.045);
        this._playTone(659.25, 987.77, 0.18, 'triangle', 0.06);
        setTimeout(() => this._playTone(987.77, 1318.5, 0.22, 'sine', 0.05), 80);
    }

    playTradeBell() {
        if (!this._canPlay('trade', 900)) return;
        this._playTone(1318.5, 1318.5, 0.26, 'sine', 0.05);
        setTimeout(() => this._playTone(1567.98, 1567.98, 0.28, 'sine', 0.045), 95);
    }

    playAnvilStrike() {
        if (!this._canPlay('anvil', 380)) return;
        this._playTone(1180 + Math.random() * 180, 740, 0.16, 'triangle', 0.06);
        this._playNoise(0.04, 2800, 'highpass', 0.05);
    }

    playSwordClash() {
        if (!this._canPlay('sword', 120)) return;
        this._playTone(980 + Math.random() * 260, 420, 0.08, 'sawtooth', 0.04);
        this._playNoise(0.05, 3200, 'highpass', 0.045);
    }

    playCannonFire() {
        if (!this._canPlay('cannon', 280)) return;
        this._playTone(115, 34, 0.34, 'triangle', 0.11);
        this._playNoise(0.32, 420, 'lowpass', 0.12);
    }

    playPlasmaZap() {
        if (!this._canPlay('plasma', 180)) return;
        this._playTone(1480, 260, 0.14, 'sawtooth', 0.055);
    }

    playPoisonHiss() {
        if (!this._canPlay('poison', 420)) return;
        this._playNoise(0.28, 2800, 'bandpass', 0.065);
        this._playTone(190, 140, 0.22, 'sawtooth', 0.035);
    }

    playFrostShatter() {
        if (!this._canPlay('frost', 360)) return;
        this._playTone(1760 + Math.random() * 320, 920, 0.18, 'sine', 0.05);
        this._playNoise(0.14, 4200, 'highpass', 0.05);
    }

    playPhoenixRebirth() {
        if (!this._canPlay('phoenix_rebirth', 1400)) return;
        this._playNoise(0.55, 650, 'bandpass', 0.1);
        this._playTone(523.25, 1567.98, 0.6, 'triangle', 0.08);
    }

    playGolemStomp() {
        if (!this._canPlay('golem', 500)) return;
        this._playTone(76, 30, 0.24, 'triangle', 0.1);
    }

    playUfoHum() {
        if (!this._canPlay('ufo', 1100)) return;
        this._playTone(260, 380, 0.45, 'sine', 0.06);
        setTimeout(() => this._playTone(380, 240, 0.42, 'sine', 0.05), 220);
    }

    playCrabzillaRoar() {
        if (!this._canPlay('crabzilla', 1400)) return;
        this._playTone(104, 42, 0.62, 'sawtooth', 0.1);
        this._playNoise(0.55, 360, 'lowpass', 0.11);
    }

    playMeteorFall() {
        if (!this._canPlay('meteor_fall', 500)) return;
        this._playTone(1120, 190, 0.65, 'sawtooth', 0.055);
        this._playNoise(0.55, 850, 'bandpass', 0.06);
    }

    playAcidSizzle() {
        if (!this._canPlay('acid', 220)) return;
        this._playNoise(0.22, 3100, 'highpass', 0.06);
    }

    playSolarNova() {
        if (!this._canPlay('nova', 1000)) return;
        this._playTone(120, 860, 0.35, 'sine', 0.075);
        setTimeout(() => {
            if (!this.muted && this.ctx?.state === 'running') {
                this._playTone(120, 24, 0.9, 'triangle', 0.14);
                this._playNoise(0.85, 380, 'lowpass', 0.16);
            }
        }, 320);
    }

    playSeasonShift() {
        if (!this._canPlay('season', 1500)) return;
        [440, 554.37, 659.25].forEach((n, i) => {
            setTimeout(() => {
                if (!this.muted && this.ctx?.state === 'running') {
                    this._playTone(n, n, 0.5, 'sine', 0.045);
                }
            }, i * 110);
        });
    }

    /** Gently plays living world ambience (waves, birds, wind, fires, wildlife & mythical voices). */
    updateAmbience(dt, world, ai) {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        this._ambientTimer += dt;
        if (this._ambientTimer < 2.1) return;
        this._ambientTimer = 0;

        const r = Math.random();
        if (world.burningTiles.size > 0 && r < 0.28) {
            this.playFire();
            return;
        }
        if (ai.entities.length > 0 && r < 0.68) {
            const pick = ai.entities[Math.floor(Math.random() * ai.entities.length)];
            switch (pick.race) {
                case 'sheep': this.playSheep(); return;
                case 'wolf':
                case 'direwolf': this.playWolf(); return;
                case 'demon': this.playDemon(); return;
                case 'chicken': this.playChicken(); return;
                case 'bear':
                case 'yeti': this.playBear(); return;
                case 'deer': this.playDeer(); return;
                case 'boar': this.playBoar(); return;
                case 'fox': this.playFox(); return;
                case 'penguin': this.playPenguin(); return;
                case 'slime': this.playSlime(); return;
                case 'dragon':
                case 'hydra':
                case 'frostwyrm': this.playDragon(); return;
                case 'phoenix': this.playPhoenix(); return;
                case 'kraken': this.playKraken(); return;
                case 'unicorn':
                case 'wisp': this.playMagicChime(); return;
                default:
                    if (pick.state === 'gather') {
                        const t = world.getTile(Math.floor(pick.x), Math.floor(pick.y));
                        if (t?.type === 'forest') this.playChop();
                        else if (t?.type === 'mountain') this.playMine();
                        return;
                    }
            }
        }
        if (r < 0.82) this.playBirds();
        else if (r < 0.92) this.playWind();
        else this.playAmbientWaves();
    }
}
