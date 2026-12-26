/**
 * Living ambience for RE.Rinascita: continuous stereo beds (ocean, wind, fire, rain) whose levels
 * follow what the camera shows, plus sparse one-shots (birds by day, crickets at night, crackle).
 *
 * The pure half (sampleView, bedTargets) is headless-testable; AmbienceBeds owns the Web Audio nodes.
 */

import { TileType } from './config.js';

const WATER = new Set([TileType.DEEP_WATER, TileType.SHALLOW_WATER]);
const HIGH = new Set([TileType.MOUNTAIN, TileType.SNOW]);
const GREEN = new Set([TileType.GRASS, TileType.FOREST]);

const GRID_X = 10;
const GRID_Y = 7;
const SET_SCAN_CAP = 600;

/** Share of each terrain family on a coarse grid over the view, and fires / lava in the view. */
export function sampleView(world, bounds, out = {}) {
    out.water = 0;
    out.forest = 0;
    out.green = 0;
    out.high = 0;
    out.winter = 0;
    out.fires = 0;
    out.lava = 0;
    if (!world || !bounds) return out;
    const ts = world.tileSize;
    let n = 0;
    for (let gy = 0; gy < GRID_Y; gy++) {
        const wy = bounds.top + ((gy + 0.5) / GRID_Y) * (bounds.bottom - bounds.top);
        for (let gx = 0; gx < GRID_X; gx++) {
            const wx = bounds.left + ((gx + 0.5) / GRID_X) * (bounds.right - bounds.left);
            const tile = world.getTile(Math.floor(wx / ts), Math.floor(wy / ts));
            n++;
            if (!tile) {
                out.water++; // outside the map is open sea
                continue;
            }
            if (WATER.has(tile.type)) out.water++;
            else if (HIGH.has(tile.type)) out.high++;
            if (GREEN.has(tile.type)) out.green++;
            if (tile.type === TileType.FOREST) out.forest++;
            if (world.getEffectiveSeason?.(tile) === 'winter') out.winter++;
        }
    }
    out.water /= n;
    out.forest /= n;
    out.green /= n;
    out.high /= n;
    out.winter /= n;
    out.fires = countInBounds(world.burningTiles, bounds, ts);
    out.lava = countInBounds(world.lavaTiles, bounds, ts);
    return out;
}

/** Tiles of `set` inside bounds; scans at most SET_SCAN_CAP entries and extrapolates the rest. */
function countInBounds(set, bounds, ts) {
    if (!set || set.size === 0) return 0;
    let seen = 0;
    let inside = 0;
    for (const t of set) {
        const px = (t.x + 0.5) * ts;
        const py = (t.y + 0.5) * ts;
        if (px >= bounds.left && px <= bounds.right && py >= bounds.top && py <= bounds.bottom) inside++;
        if (++seen >= SET_SCAN_CAP) break;
    }
    return seen < set.size ? Math.round((inside * set.size) / seen) : inside;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Bed levels 0..1 from a view sample. opts: { night 0..1, zoom, rain 0..1 }.
 * Zoomed far out the world reads as a map: beds thin out and wind (altitude) takes over.
 */
export function bedTargets(env, opts = {}) {
    const night = clamp01(opts.night ?? 0);
    const zoom = opts.zoom ?? 1;
    const far = clamp01((0.9 - zoom) / 0.6); // 0 at zoom >= 0.9, 1 at zoom <= 0.3
    const near = 1 - far * 0.6;
    const rain = clamp01(opts.rain ?? 0);
    const dry = 1 - 0.85 * rain; // birds and crickets shelter from the rain
    return {
        ocean: clamp01(Math.pow(env.water, 0.7) * 0.95 * near),
        wind: clamp01(0.16 + env.high * 0.6 + env.winter * 0.3 + far * 0.35 + night * 0.08 + rain * 0.12),
        fire: clamp01(((env.fires + env.lava * 0.6) / 14) * near),
        rain: rain * near,
        birds: clamp01((1 - night) * (env.forest * 1.1 + env.green * 0.5) * near * dry),
        crickets: clamp01(night * env.green * 1.4 * near * dry),
    };
}

/** Bed loop length (s) and the overlap that joins its end to its start. */
const LOOP_SEC = 9;
const JOIN_SEC = 1.5;
/** Noise of the beds and its sample rate: surf, wind and flames are low-passed anyway, rain needs its highs. */
const NOISES = Object.freeze([['brown', 24000], ['pink', 24000], ['rain', 32000]]);
/** How loud each bed is at level 1. */
const BED_GAIN = Object.freeze({ ocean: 0.2, wind: 0.2, fire: 0.14, rain: 0.09 });

/**
 * One channel of a noise bed that loops without a seam: the overlap past the end is folded into the
 * start at equal power. kind: 'brown' (surf), 'pink' (wind, flames), 'rain' (hiss and single drops).
 */
export function bedNoise(kind, sr, seconds = LOOP_SEC, join = JOIN_SEC, rnd = Math.random) {
    const n = Math.round(sr * seconds);
    const x = Math.round(sr * join);
    const y = new Float32Array(n + x);
    let a = 0;
    let b = 0;
    let c = 0;
    for (let i = 0; i < y.length; i++) {
        const r = rnd() * 2 - 1;
        if (kind === 'brown') {
            a = (a + 0.02 * r) / 1.02;
            y[i] = a * 3.5;
        } else {
            a = 0.99765 * a + r * 0.099046;
            b = 0.963 * b + r * 0.2965164;
            c = 0.57 * c + r * 1.0526913;
            y[i] = (a + b + c + r * 0.1848) * (kind === 'rain' ? 0.1 : 0.16);
        }
    }
    if (kind === 'rain') {
        const drops = Math.round((seconds + join) * 55);
        for (let k = 0; k < drops; k++) {
            const at = Math.floor(rnd() * (y.length - sr * 0.02));
            const w = (2 * Math.PI * (1400 + rnd() * 3600)) / sr;
            const amp = 0.1 + 0.5 * rnd() ** 3;
            const len = Math.round(sr * (0.004 + rnd() * 0.012));
            for (let i = 0; i < len; i++) y[at + i] += amp * Math.sin(w * i) * Math.exp((-5 * i) / len);
        }
    }
    const out = y.slice(0, n);
    for (let i = 0; i < x; i++) {
        const k = ((i / x) * Math.PI) / 2;
        out[i] = y[i] * Math.sin(k) + y[n + i] * Math.cos(k);
    }
    return out;
}

export class AmbienceBeds {
    /** @param {import('./audio.js').AudioEngine} engine */
    constructor(engine) {
        this.engine = engine;
        this.beds = null;
        this._noise = {}; // kind -> AudioBuffer, one channel rendered per frame until complete
        this._lvl = { ocean: -1, wind: -1, fire: -1, rain: -1 }; // last scheduled bed levels (-1: none yet)
        this.targets = { ocean: 0, wind: 0, fire: 0, rain: 0, birds: 0, crickets: 0 };
        this._birdT = 2;
        this._cricketT = 1;
        this._crackleT = 0.5;
    }

    /** One more channel of noise (6 to 17 ms each); true once every bed has its sound. */
    _prepare(ctx) {
        for (const [kind, sr] of NOISES) {
            const n = (this._noise[kind] ??= { buf: ctx.createBuffer(2, Math.round(sr * LOOP_SEC), sr), done: 0 });
            if (n.done === 2) continue;
            n.buf.getChannelData(n.done++).set(bedNoise(kind, sr));
            return false;
        }
        return true;
    }

    _ensure() {
        if (this.beds) return this.beds;
        const e = this.engine;
        const ctx = e.ctx;
        if (!this._prepare(ctx)) return null;
        const loop = (buffer) => {
            const s = ctx.createBufferSource();
            s.buffer = buffer;
            s.loop = true;
            s.loopStart = 0;
            s.loopEnd = buffer.duration;
            return s;
        };
        const lfo = (rate, depth, param) => {
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            o.frequency.value = rate;
            g.gain.value = depth;
            o.connect(g);
            g.connect(param);
            o.start();
            return o;
        };

        // Ocean: brown noise, low-passed, slow swell.
        const ocean = loop(this._noise.brown.buf);
        const oceanF = ctx.createBiquadFilter();
        oceanF.type = 'lowpass';
        oceanF.frequency.value = 520;
        const oceanSwell = ctx.createGain();
        oceanSwell.gain.value = 0.65;
        lfo(0.09, 0.35, oceanSwell.gain);
        lfo(0.07, 180, oceanF.frequency);
        const oceanLvl = ctx.createGain();
        oceanLvl.gain.value = 0;
        ocean.connect(oceanF);
        oceanF.connect(oceanSwell);
        oceanSwell.connect(oceanLvl);
        oceanLvl.connect(e.ambBus);
        ocean.start(0, Math.random() * LOOP_SEC);

        // Wind: pink noise through a wandering band-pass.
        const wind = loop(this._noise.pink.buf);
        const windF = ctx.createBiquadFilter();
        windF.type = 'bandpass';
        windF.frequency.value = 520;
        windF.Q.value = 0.9;
        lfo(0.045, 260, windF.frequency);
        const windSwell = ctx.createGain();
        windSwell.gain.value = 0.6;
        lfo(0.06, 0.4, windSwell.gain);
        const windLvl = ctx.createGain();
        windLvl.gain.value = 0;
        wind.connect(windF);
        windF.connect(windSwell);
        windSwell.connect(windLvl);
        windLvl.connect(e.ambBus);
        wind.start(0, Math.random() * LOOP_SEC);

        // Fire: a breathy roar bed; crackles are one-shots on top.
        const fire = loop(this._noise.pink.buf);
        const fireF = ctx.createBiquadFilter();
        fireF.type = 'bandpass';
        fireF.frequency.value = 900;
        fireF.Q.value = 0.6;
        const fireLvl = ctx.createGain();
        fireLvl.gain.value = 0;
        fire.connect(fireF);
        fireF.connect(fireLvl);
        fireLvl.connect(e.ambBus);
        fire.start(0, Math.random() * LOOP_SEC);

        // Rain: hiss and drops, breathing a little as the gusts pass.
        const rain = loop(this._noise.rain.buf);
        const rainF = ctx.createBiquadFilter();
        rainF.type = 'highpass';
        rainF.frequency.value = 420;
        const rainSwell = ctx.createGain();
        rainSwell.gain.value = 0.85;
        lfo(0.11, 0.15, rainSwell.gain);
        const rainLvl = ctx.createGain();
        rainLvl.gain.value = 0;
        rain.connect(rainF);
        rainF.connect(rainSwell);
        rainSwell.connect(rainLvl);
        rainLvl.connect(e.ambBus);
        rain.start(0, Math.random() * LOOP_SEC);

        this.beds = { oceanLvl, windLvl, fireLvl, rainLvl };
        return this.beds;
    }

    /** Glides bed levels to the targets and schedules the one-shots. paused: no wildlife. */
    update(dt, targets, paused) {
        const e = this.engine;
        if (!e.ctx || e.ctx.state !== 'running') return;
        this.targets = targets;
        const b = this._ensure();
        if (!b) return;
        // Targets change every 0.5 s at most: reschedule a glide only when a level really moves.
        const t = e.ctx.currentTime;
        this._glide(b.oceanLvl, 'ocean', targets.ocean * BED_GAIN.ocean, t, 0.8);
        this._glide(b.windLvl, 'wind', targets.wind * BED_GAIN.wind, t, 1.0);
        this._glide(b.fireLvl, 'fire', targets.fire * BED_GAIN.fire, t, 0.5);
        this._glide(b.rainLvl, 'rain', (targets.rain ?? 0) * BED_GAIN.rain, t, 0.9);

        if (targets.fire > 0.02) {
            this._crackleT -= dt;
            if (this._crackleT <= 0) {
                this._crackleT = 0.06 + Math.random() * (0.5 / (0.2 + targets.fire));
                e.playCrackle(targets.fire);
            }
        }
        if (paused) return;
        if (targets.birds > 0.05) {
            this._birdT -= dt;
            if (this._birdT <= 0) {
                this._birdT = 1.5 + Math.random() * (5 / (0.25 + targets.birds));
                e.playBirds(targets.birds);
            }
        }
        if (targets.crickets > 0.05) {
            this._cricketT -= dt;
            if (this._cricketT <= 0) {
                this._cricketT = 0.4 + Math.random() * (2.2 / (0.3 + targets.crickets));
                e.playCricket(targets.crickets);
            }
        }
    }

    _glide(node, key, v, t, tc) {
        if (Math.abs(v - this._lvl[key]) < 0.005) return;
        this._lvl[key] = v;
        node.gain.setTargetAtTime(v, t, tc);
    }

    /** Fades every bed out (muted / no world). */
    silence() {
        const e = this.engine;
        if (!this.beds || !e.ctx) return;
        const lvl = this._lvl;
        const t = e.ctx.currentTime;
        for (const key of Object.keys(lvl)) {
            if (lvl[key] === 0) continue; // already fading out
            lvl[key] = 0;
            this.beds[`${key}Lvl`].gain.setTargetAtTime(0, t, 0.3);
        }
    }
}
