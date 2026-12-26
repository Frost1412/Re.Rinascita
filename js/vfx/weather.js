/**
 * Weather tied to what the camera sees: the visible tiles are sampled (season of each region, desert,
 * water) and a slow random front brings showers in spring / autumn, snowfall over winter regions, rare
 * summer storms and none over deserts. Every drop picks its type from the tile under it, so snow falls on
 * the winter quadrant while rain falls next door. Rain / acid powers open a local rain cell with its own
 * dark cloud, dense streaks and splashes. Wind-blown leaves (autumn), petals (spring) and fluff (summer),
 * drifting cloud shadows and dawn / storm mist banks complete the atmosphere. `overcast` darkens the
 * day through the light map.
 *
 * All counts scale with VFX quality and are halved under reduced motion. Preallocated typed arrays and
 * slot objects: no allocation per frame. Math.random only; reads the world, never writes it.
 */

import { TileType } from '../config.js';
import { paintBlob, imgToCanvas } from './pixelSprites.js';

const snap = (v) => Math.round(v * 2) * 0.5;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const MAX_DROPS = 480;
const MAX_LEAVES = 40;
const MAX_CELLS = 6;
const N_CLOUDS = 9;
const N_FOG = 6;
const DSTRIDE = 7; // x, y, vx, vy, groundY, kind, phase
const LSTRIDE = 7; // x, y, vx, vy, phase, palette, life

export const DROP_RAIN = 0;
export const DROP_SNOW = 1;
export const DROP_ACID = 2;

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
/** Chance a new front is wet, by dominant season. */
const WET_CHANCE = { spring: 0.4, summer: 0.18, autumn: 0.5, winter: 0.6 };
/** Leaf palettes (pixelSprites LEAF_IDS) per season. */
const LEAF_PAL = { autumn: ['amber', 'red', 'gold'], spring: ['petal', 'petal', 'white'], summer: ['white', 'green', 'white'] };

export class Weather {
    constructor() {
        this.drops = new Float32Array(MAX_DROPS * DSTRIDE);
        this.n = 0;
        this.leaves = new Float32Array(MAX_LEAVES * LSTRIDE);
        this.nLeaves = 0;
        this.leafSeq = new Int16Array(MAX_LEAVES).fill(-1); // atlas frame start of each leaf's palette
        this._leafStart = null; // palette name -> atlas frame start (setAtlas)
        this.cells = [];
        for (let i = 0; i < MAX_CELLS; i++) this.cells.push({ active: false, x: 0, y: 0, r: 0, acid: false, life: 0 });
        this.clouds = [];
        for (let i = 0; i < N_CLOUDS; i++) {
            this.clouds.push({ x: Math.random() * 2000, y: Math.random() * 2000, s: i % 3, speed: 6 + Math.random() * 8, shade: Math.random() });
        }
        this.fog = [];
        for (let i = 0; i < N_FOG; i++) this.fog.push({ x: Math.random(), y: Math.random(), s: i % 2, speed: 2 + Math.random() * 3 });

        /** Shares of the visible land by season, plus desert / water shares (0..1). */
        this.share = { spring: 0, summer: 1, autumn: 0, winter: 0, desert: 0, water: 0 };
        this.dominant = 'summer';
        this.precip = 0; // current intensity 0..1 (eases toward target)
        this.target = 0;
        this.overcast = 0; // 0..1: darkens the day (light map), thickens clouds
        this.fogAmount = 0;
        this._frontTimer = 6 + Math.random() * 10;
        this._sampleTimer = 0;
        this._forced = null;
        this._time = 0;
        this.windX = 0.6;
        this.windY = 0.2;
        this.spawnedSplashes = 0;
        this._cloudSprites = null;
        this._fogSprites = null;
    }

    /** Resolves leaf palettes to atlas frame starts once (no string keys per frame). */
    setAtlas(atlas) {
        this._leafStart = Object.create(null);
        if (!atlas) return;
        for (const k of Object.keys(atlas.seq)) if (k.startsWith('leaf:')) this._leafStart[k.slice(5)] = atlas.seq[k].start;
    }

    /** Active animated weather elements (drops + flakes + leaves). */
    get activeCount() {
        return this.n + this.nLeaves;
    }

    /** Back to a clear sky with nothing falling (new, cleared or loaded world); clouds keep drifting. */
    reset() {
        this.n = 0;
        this.nLeaves = 0;
        this.leafSeq.fill(-1);
        for (const c of this.cells) c.active = false;
        this.precip = 0;
        this.target = 0;
        this.overcast = 0;
        this.fogAmount = 0;
        this._forced = null;
        this._sampleTimer = 0;
        this._frontTimer = 6 + Math.random() * 10;
        this.share.spring = 0;
        this.share.summer = 1;
        this.share.autumn = 0;
        this.share.winter = 0;
        this.share.desert = 0;
        this.share.water = 0;
        this.dominant = 'summer';
    }

    /** Forces the front (debug, demos, tests): kind 'rain' | 'snow' | 'clear' | null (back to automatic). */
    force(kind, intensity = 1) {
        this._forced = kind ? { kind, intensity: clamp01(intensity) } : null;
        if (kind === 'clear') this.target = 0;
    }

    /** Opens (or refreshes) a local rain / acid cell over a brush (world px, radius px). */
    addCell(x, y, r, acid = false) {
        let free = null;
        let oldest = this.cells[0];
        for (const c of this.cells) {
            if (c.active && c.acid === acid && Math.abs(c.x - x) < c.r * 0.6 && Math.abs(c.y - y) < c.r * 0.6) {
                c.life = 1.4;
                c.x += (x - c.x) * 0.35;
                c.y += (y - c.y) * 0.35;
                c.r = Math.max(c.r * 0.9, r);
                return c;
            }
            if (!c.active && !free) free = c;
            if (c.life < oldest.life) oldest = c;
        }
        const c = free || oldest;
        c.active = true;
        c.x = x;
        c.y = y;
        c.r = Math.max(18, r);
        c.acid = acid;
        c.life = 1.4;
        return c;
    }

    _sample(world, l, t, r, b) {
        const ts = world.tileSize || 16;
        const sh = this.share;
        let land = 0;
        let water = 0;
        let desert = 0;
        const counts = [0, 0, 0, 0];
        for (let j = 0; j < 5; j++) {
            for (let i = 0; i < 7; i++) {
                const tile = world.getTile?.(Math.floor((l + ((i + 0.5) / 7) * (r - l)) / ts), Math.floor((t + ((j + 0.5) / 5) * (b - t)) / ts));
                if (!tile) continue;
                if (tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER) {
                    water++;
                    continue;
                }
                land++;
                if (tile.type === TileType.SAND) desert++;
                const s = SEASONS.indexOf(world.getEffectiveSeason ? world.getEffectiveSeason(tile) : 'summer');
                counts[s < 0 ? 1 : s]++;
            }
        }
        const total = Math.max(1, land);
        sh.spring = counts[0] / total;
        sh.summer = counts[1] / total;
        sh.autumn = counts[2] / total;
        sh.winter = counts[3] / total;
        sh.desert = desert / total;
        sh.water = water / Math.max(1, land + water);
        let best = 1;
        for (let k = 0; k < 4; k++) if (counts[k] > counts[best]) best = k;
        this.dominant = SEASONS[best];
    }

    /**
     * Advances the weather. view = world px bounds; ps = particle system (splashes, steam); night 0..1.
     * Returns nothing; counts are in n / nLeaves.
     */
    update(dt, world, l, t, r, b, ps, quality = 1, reducedMotion = false, night = 0) {
        if (!world || !(dt > 0)) return;
        this._time += dt;
        if (world.wind) {
            this.windX = world.wind.x;
            this.windY = world.wind.y;
        }
        this._sampleTimer -= dt;
        if (this._sampleTimer <= 0) {
            this._sampleTimer = 0.75;
            this._sample(world, l, t, r, b);
        }

        // fronts: slow random weather, wetter in spring / autumn / winter, dry over deserts
        if (this._forced) {
            this.target = this._forced.kind === 'clear' ? 0 : this._forced.intensity;
        } else {
            this._frontTimer -= dt;
            if (this._frontTimer <= 0) {
                const wet = this.target <= 0.05 && Math.random() < (WET_CHANCE[this.dominant] ?? 0.3) * (1 - this.share.desert);
                this.target = wet ? 0.45 + Math.random() * 0.55 : 0;
                this._frontTimer = wet ? 22 + Math.random() * 26 : 35 + Math.random() * 45;
            }
        }
        const ease = Math.min(1, dt * 0.35);
        this.precip += (this.target - this.precip) * ease;
        if (this.precip < 0.003) this.precip = 0;

        let cellLoad = 0;
        for (const c of this.cells) {
            if (!c.active) continue;
            c.life -= dt;
            if (c.life <= 0) c.active = false;
            else cellLoad = Math.max(cellLoad, Math.min(1, c.life));
        }
        const overTarget = Math.max(this.precip * (this.share.winter > 0.6 ? 0.65 : 1), cellLoad * 0.35);
        this.overcast += (overTarget - this.overcast) * Math.min(1, dt * 0.8);

        // mist: dawn / dusk banks, damp autumn & winter, and under heavy rain
        const twilight = night > 0.05 && night < 0.6 ? 1 - Math.abs(night - 0.3) / 0.3 : 0;
        const damp = (this.share.autumn + this.share.winter) * 0.5 + this.share.water * 0.3;
        const fogTarget = clamp01(twilight * (0.35 + damp * 0.6) + this.precip * 0.35);
        this.fogAmount += (fogTarget - this.fogAmount) * Math.min(1, dt * 0.25);

        const motion = reducedMotion ? 0.5 : 1;
        this._updateDrops(dt, world, l, t, r, b, ps, quality * motion, reducedMotion);
        this._updateLeaves(dt, world, l, t, r, b, quality * motion);

        // cloud shadows and fog drift with the wind (wrap around the world)
        const W = world.pixelWidth || 1920;
        const H = world.pixelHeight || 1920;
        const wx = this.windX >= 0 ? Math.max(0.35, this.windX) : Math.min(-0.35, this.windX);
        for (const c of this.clouds) {
            c.x += wx * c.speed * dt;
            c.y += this.windY * c.speed * 0.4 * dt;
            if (c.x > W + 200) c.x = -360;
            if (c.x < -400) c.x = W + 160;
            if (c.y > H + 160) c.y = -200;
            if (c.y < -240) c.y = H + 120;
        }
        for (const f of this.fog) {
            f.x += (wx * f.speed * dt) / Math.max(200, r - l);
            if (f.x > 1.3) f.x = -0.5;
            if (f.x < -0.6) f.x = 1.25;
        }
    }

    _dropKind(world, x, y) {
        const ts = world.tileSize || 16;
        const tile = world.getTile?.(Math.floor(x / ts), Math.floor(y / ts));
        if (!tile) return -1;
        if (tile.type === TileType.SAND || tile.type === TileType.LAVA) return -1;
        const s = world.getEffectiveSeason ? world.getEffectiveSeason(tile) : 'summer';
        return s === 'winter' || tile.type === TileType.SNOW ? DROP_SNOW : DROP_RAIN;
    }

    _spawnDrop(x, groundY, kind, fall) {
        if (this.n >= MAX_DROPS) return;
        const o = this.n * DSTRIDE;
        const d = this.drops;
        const snow = kind === DROP_SNOW;
        d[o] = x;
        d[o + 1] = groundY - fall;
        d[o + 2] = this.windX * (snow ? 10 : 38);
        d[o + 3] = snow ? 12 + Math.random() * 10 : 250 + Math.random() * 70;
        d[o + 4] = groundY;
        d[o + 5] = kind;
        d[o + 6] = Math.random() * 6.28;
        this.n++;
    }

    _updateDrops(dt, world, l, t, r, b, ps, q, reducedMotion) {
        const d = this.drops;
        const area = (r - l) * (b - t);
        // global front: density per area, capped (snow is sparser but lives longer)
        const cap = Math.floor(MAX_DROPS * Math.max(0.25, q));
        const want = Math.min(cap, Math.round((area / 380) * this.precip * q));
        let budget = Math.max(0, Math.min(48, want - this.n));
        for (let i = 0; i < budget * 3 && budget > 0; i++) {
            const x = l - 20 + Math.random() * (r - l + 40);
            const gy = t + Math.random() * (b - t + 30);
            const kind = this._dropKind(world, x, gy);
            if (kind < 0) continue;
            this._spawnDrop(x, gy, kind, kind === DROP_SNOW ? 30 + Math.random() * 80 : 40 + Math.random() * 70);
            budget--;
        }
        // local rain cells (powers): dense, regardless of the front
        for (const c of this.cells) {
            if (!c.active) continue;
            const k = Math.max(1, Math.round(c.r * c.r * 0.0036 * q * Math.min(1, c.life * 2)));
            for (let i = 0; i < k; i++) {
                const a = Math.random() * 6.283;
                const rr = Math.sqrt(Math.random()) * c.r;
                this._spawnDrop(c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr * 0.8, c.acid ? DROP_ACID : DROP_RAIN, 50 + Math.random() * 50);
            }
        }

        const ts = world.tileSize || 16;
        const time = this._time;
        let splashBudget = Math.max(1, Math.round(10 * q));
        for (let i = this.n - 1; i >= 0; i--) {
            const o = i * DSTRIDE;
            const kind = d[o + 5];
            if (kind === DROP_SNOW) {
                d[o] += (d[o + 2] + Math.sin(time * 1.7 + d[o + 6]) * (reducedMotion ? 3 : 7)) * dt;
            } else {
                d[o] += d[o + 2] * dt;
            }
            d[o + 1] += d[o + 3] * dt;
            if (d[o + 1] < d[o + 4]) continue;
            // landed: splash, ripple or acid hiss (rate-limited), then remove (swap with the last)
            const x = d[o];
            const y = d[o + 4];
            if (kind !== DROP_SNOW && ps && splashBudget > 0 && Math.random() < (kind === DROP_ACID ? 0.5 : 0.3)) {
                splashBudget--;
                const tile = world.getTile?.(Math.floor(x / ts), Math.floor(y / ts));
                const wet = tile && (tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER);
                ps._weatherSplash(x, y, wet, kind === DROP_ACID);
                this.spawnedSplashes++;
            }
            const last = (this.n - 1) * DSTRIDE;
            for (let k = 0; k < DSTRIDE; k++) d[o + k] = d[last + k];
            this.n--;
        }
        // drops far outside the view (camera jumped) are dropped
        if (this.n > 0) {
            for (let i = this.n - 1; i >= 0; i--) {
                const o = i * DSTRIDE;
                if (d[o] > l - 200 && d[o] < r + 200 && d[o + 4] > t - 200 && d[o + 1] < b + 200) continue;
                const last = (this.n - 1) * DSTRIDE;
                for (let k = 0; k < DSTRIDE; k++) d[o + k] = d[last + k];
                this.n--;
            }
        }
    }

    _updateLeaves(dt, world, l, t, r, b, q) {
        const sh = this.share;
        const L = this.leaves;
        const ts = world.tileSize || 16;
        const scale = Math.sqrt(((r - l) * (b - t)) / 114000);
        const want = Math.min(MAX_LEAVES, Math.round((sh.autumn * 22 + sh.spring * 16 + sh.summer * 5) * scale * q * (1 - this.precip * 0.5)));
        let tries = 3;
        while (this.nLeaves < want && tries-- > 0) {
            const x = l + Math.random() * (r - l);
            const y = t + Math.random() * (b - t);
            const tile = world.getTile?.(Math.floor(x / ts), Math.floor(y / ts));
            if (!tile || tile.type === TileType.DEEP_WATER || tile.type === TileType.SHALLOW_WATER || tile.type === TileType.SAND) continue;
            const season = world.getEffectiveSeason ? world.getEffectiveSeason(tile) : 'summer';
            const pals = LEAF_PAL[season];
            if (!pals) continue;
            const i = this.nLeaves++;
            const o = i * LSTRIDE;
            L[o] = x;
            L[o + 1] = y;
            L[o + 2] = this.windX * (14 + Math.random() * 12);
            L[o + 3] = 3 + Math.random() * 5;
            L[o + 4] = Math.random() * 6.28;
            L[o + 5] = 0;
            L[o + 6] = 5 + Math.random() * 6;
            const start = this._leafStart ? this._leafStart[pals[(Math.random() * pals.length) | 0]] : undefined;
            this.leafSeq[i] = start === undefined ? -1 : start;
        }
        const time = this._time;
        for (let i = this.nLeaves - 1; i >= 0; i--) {
            const o = i * LSTRIDE;
            L[o + 6] -= dt;
            const flutter = Math.sin(time * 2.3 + L[o + 4]);
            L[o] += (L[o + 2] + flutter * 6) * dt;
            L[o + 1] += (L[o + 3] + Math.cos(time * 1.9 + L[o + 4]) * 5) * dt;
            if (L[o + 6] > 0 && L[o] > l - 40 && L[o] < r + 40 && L[o + 1] > t - 40 && L[o + 1] < b + 40) continue;
            const last = (this.nLeaves - 1) * LSTRIDE;
            for (let k = 0; k < LSTRIDE; k++) L[o + k] = L[last + k];
            this.leafSeq[i] = this.leafSeq[this.nLeaves - 1];
            this.nLeaves--;
        }
    }

    _sprites() {
        if (this._cloudSprites === null) {
            this._cloudSprites = [0, 1, 2].map((k) => imgToCanvas(paintBlob(150, 70, 6, 101 + k * 7, '#08141f')));
            this._fogSprites = [0, 1].map((k) => imgToCanvas(paintBlob(140, 44, 5, 211 + k * 5, '#eef3f8')));
        }
    }

    /** Cloud shadows (and rain-cell clouds) over the world; call after the entities. */
    renderClouds(ctx, l, t, r, b) {
        this._sprites();
        const base = 0.07 + 0.12 * this.overcast;
        for (const c of this.clouds) {
            const s = this._cloudSprites[c.s];
            if (!s) continue;
            const w = 300;
            const h = 140;
            if (c.x > r || c.y > b || c.x + w < l || c.y + h < t) continue;
            ctx.globalAlpha = base * (0.75 + 0.5 * c.shade);
            ctx.drawImage(s, snap(c.x), snap(c.y), w, h);
        }
        for (const c of this.cells) {
            if (!c.active) continue;
            const s = this._cloudSprites[c.acid ? 1 : 0];
            if (!s) continue;
            const w = c.r * 3.2;
            const h = c.r * 1.6;
            ctx.globalAlpha = Math.min(1, c.life) * (c.acid ? 0.36 : 0.32);
            ctx.drawImage(s, snap(c.x - w / 2), snap(c.y - h / 2), w, h);
        }
        ctx.globalAlpha = 1;
    }

    /** Mist banks (world space, view-relative placement); call before the light map so night darkens them. */
    renderFog(ctx, l, t, r, b) {
        if (this.fogAmount < 0.02) return;
        this._sprites();
        const vw = r - l;
        const vh = b - t;
        for (let i = 0; i < this.fog.length; i++) {
            const f = this.fog[i];
            const s = this._fogSprites[f.s];
            if (!s) continue;
            const w = Math.max(220, vw * 0.55);
            const h = w * 0.32;
            const x = l + f.x * vw - w * 0.3;
            const y = t + ((f.y + i * 0.17) % 1) * vh - h * 0.5;
            ctx.globalAlpha = this.fogAmount * (0.16 + 0.06 * (i % 3));
            ctx.drawImage(s, snap(x), snap(y), w, h);
        }
        ctx.globalAlpha = 1;
    }

    /** Rain streaks, snowflakes and leaves (world space, over everything but the UI). */
    render(ctx, atlas, l, t, r, b) {
        const d = this.drops;
        if (this.n > 0) {
            // rain: slanted streaks, a blue-grey tail (reads on light ground) and a bright head
            for (let pass = 0; pass < 2; pass++) {
                let last = -1;
                for (let i = 0; i < this.n; i++) {
                    const o = i * DSTRIDE;
                    const kind = d[o + 5];
                    const x = d[o];
                    const y = d[o + 1];
                    if (x < l - 4 || x > r + 4 || y < t - 12 || y > b + 4) continue;
                    if (kind === DROP_SNOW) continue;
                    if (kind !== last) {
                        ctx.fillStyle = pass === 0
                            ? (kind === DROP_ACID ? 'rgba(96, 170, 60, 0.8)' : 'rgba(120, 156, 210, 0.72)')
                            : (kind === DROP_ACID ? 'rgba(214, 255, 150, 0.95)' : 'rgba(236, 246, 255, 0.9)');
                        last = kind;
                    }
                    const sx = d[o + 2] / d[o + 3]; // slope: dx per unit of fall
                    if (pass === 0) {
                        ctx.fillRect(snap(x - sx * 2.5), snap(y - 4.5), 0.5, 2.5);
                        ctx.fillRect(snap(x - sx * 5), snap(y - 7), 0.5, 2.5);
                    } else {
                        ctx.fillRect(snap(x), snap(y - 2), 0.5, 2);
                    }
                }
            }
            // snow: flakes of three sizes with a cool shadow pixel (reads on snow and pale stone)
            for (let pass = 0; pass < 2; pass++) {
                ctx.fillStyle = pass === 0 ? 'rgba(70, 92, 128, 0.55)' : '#ffffff';
                for (let i = 0; i < this.n; i++) {
                    const o = i * DSTRIDE;
                    if (d[o + 5] !== DROP_SNOW) continue;
                    const x = d[o];
                    const y = d[o + 1];
                    if (x < l - 2 || x > r + 2 || y < t - 2 || y > b + 2) continue;
                    const v = (d[o + 6] * 10) % 3;
                    const s = v < 1 ? 1 : v < 2 ? 1.5 : 2;
                    if (pass === 0) ctx.fillRect(snap(x) + 0.5, snap(y) + 0.5, s, s);
                    else if (s === 2) {
                        ctx.fillRect(snap(x) + 0.5, snap(y), 1, 2);
                        ctx.fillRect(snap(x), snap(y) + 0.5, 2, 1);
                    } else ctx.fillRect(snap(x), snap(y), s, s);
                }
            }
        }
        if (this.nLeaves > 0 && atlas && atlas.canvas) {
            const fr = atlas.frames;
            const time = this._time;
            const L = this.leaves;
            for (let i = 0; i < this.nLeaves; i++) {
                const o = i * LSTRIDE;
                const x = L[o];
                const y = L[o + 1];
                if (x < l - 4 || x > r + 4 || y < t - 4 || y > b + 4) continue;
                const start = this.leafSeq[i];
                if (start < 0) continue;
                const f = start + (Math.floor(time * 7 + L[o + 4] * 3) & 3);
                const fo = f * 4;
                ctx.drawImage(atlas.canvas, fr[fo], fr[fo + 1], fr[fo + 2], fr[fo + 3], snap(x), snap(y), fr[fo + 2] * 0.5, fr[fo + 3] * 0.5);
            }
        }
    }
}
