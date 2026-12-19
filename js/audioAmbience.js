/**
 * Living ambience for RE.Rinascita: continuous looping beds (ocean, wind, fire) whose levels follow
 * what the camera shows, plus sparse one-shots (birds by day, crickets at night, fire crackle).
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
 * Bed levels 0..1 from a view sample. opts: { night 0..1, zoom }.
 * Zoomed far out the world reads as a map: beds thin out and wind (altitude) takes over.
 */
export function bedTargets(env, opts = {}) {
    const night = clamp01(opts.night ?? 0);
    const zoom = opts.zoom ?? 1;
    const far = clamp01((0.9 - zoom) / 0.6); // 0 at zoom >= 0.9, 1 at zoom <= 0.3
    const near = 1 - far * 0.6;
    return {
        ocean: clamp01(Math.pow(env.water, 0.7) * 0.95 * near),
        wind: clamp01(0.16 + env.high * 0.6 + env.winter * 0.3 + far * 0.35 + night * 0.08),
        fire: clamp01(((env.fires + env.lava * 0.6) / 14) * near),
        birds: clamp01((1 - night) * (env.forest * 1.1 + env.green * 0.5) * near),
        crickets: clamp01(night * env.green * 1.4 * near),
    };
}

export class AmbienceBeds {
    /** @param {import('./audio.js').AudioEngine} engine */
    constructor(engine) {
        this.engine = engine;
        this.beds = null;
        this._lvl = { ocean: -1, wind: -1, fire: -1 }; // last scheduled bed levels (-1: none yet)
        this.targets = { ocean: 0, wind: 0, fire: 0, birds: 0, crickets: 0 };
        this._birdT = 2;
        this._cricketT = 1;
        this._crackleT = 0.5;
    }

    _ensure() {
        if (this.beds) return this.beds;
        const e = this.engine;
        const ctx = e.ctx;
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
        const ocean = loop(e.brownBuffer);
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
        ocean.start(0, Math.random() * 2);

        // Wind: pink noise through a wandering band-pass.
        const wind = loop(e.pinkBuffer);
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
        wind.start(0, Math.random() * 2);

        // Fire: a breathy roar bed; crackles are one-shots on top.
        const fire = loop(e.pinkBuffer);
        const fireF = ctx.createBiquadFilter();
        fireF.type = 'bandpass';
        fireF.frequency.value = 900;
        fireF.Q.value = 0.6;
        const fireLvl = ctx.createGain();
        fireLvl.gain.value = 0;
        fire.connect(fireF);
        fireF.connect(fireLvl);
        fireLvl.connect(e.ambBus);
        fire.start(0, Math.random() * 2);

        this.beds = { oceanLvl, windLvl, fireLvl };
        return this.beds;
    }

    /** Glides bed levels to the targets and schedules the one-shots. paused: no wildlife. */
    update(dt, targets, paused) {
        const e = this.engine;
        if (!e.ctx || e.ctx.state !== 'running') return;
        const b = this._ensure();
        this.targets = targets;
        // Targets change every 0.5 s at most: reschedule a glide only when a level really moves.
        const t = e.ctx.currentTime;
        this._glide(b.oceanLvl, 'ocean', targets.ocean * 0.5, t, 0.8);
        this._glide(b.windLvl, 'wind', targets.wind * 0.26, t, 1.0);
        this._glide(b.fireLvl, 'fire', targets.fire * 0.32, t, 0.5);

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
        if (lvl.ocean === 0 && lvl.wind === 0 && lvl.fire === 0) return; // already fading out
        const t = e.ctx.currentTime;
        const b = this.beds;
        b.oceanLvl.gain.setTargetAtTime(0, t, 0.3);
        b.windLvl.gain.setTargetAtTime(0, t, 0.3);
        b.fireLvl.gain.setTargetAtTime(0, t, 0.3);
        lvl.ocean = 0;
        lvl.wind = 0;
        lvl.fire = 0;
    }
}
