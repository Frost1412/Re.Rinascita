/**
 * High-performance 2D VFX & Particle Engine with pre-allocated Object Pooling.
 * Reuses particle objects in-place to eliminate Garbage Collection spikes
 * during massive explosions, meteors, lightning storms, and continuous rain.
 *
 * Pixel-art rules: the world uses 16-unit tiles with 32px art drawn at scale 0.5, so the crisp grid is
 * 0.5 world units. Every particle, ring dot, slash dot, bolt step and projectile is snapped to it.
 *
 * Purely cosmetic: everything here uses Math.random (never the simulation RNG, see js/simContext.js)
 * and never changes simulation state. The only callbacks into game code (meteor onImpact, UFO onBeam)
 * fire whether or not the effect is on screen.
 *
 * Frame contract (engine/renderer):
 *   setView(l, t, r, b)            world-px view bounds, before the sim ticks (spawns are culled to it)
 *   update(dt) / updateAmbient(dt, world, ai, nightFactor)
 *   render(ctx, nightFactor, true) inside the world transform (base pass)
 *   renderGlow(ctx, nightFactor)   inside the world transform, after the night tint (additive light)
 *   renderScreen(ctx, w, h)        screen space, full-screen flash overlay
 * render(ctx) alone still draws everything (glow included) for older callers.
 */

/** Crisp grid of the 32px art at scale 0.5 (world units). */
const snap = (v) => Math.round(v * 2) * 0.5;
/** Quantised alpha steps for batched particle draws. */
const ALPHA_STEPS = 6;
/** Off-view margin (world px) under which cosmetic spawns are still created. */
const CULL_MARGIN = 64;

const MAX_SHOCKWAVES = 24;
const MAX_PILLARS = 12;
const MAX_SLASHES = 28;
const MAX_TEXTS = 48;
const MAX_PROJECTILES = 64;
const MAX_FLASHES = 24;
const MAX_BOLTS = 8;
const MAX_METEORS = 16;

/** Screenshake: offset = SHAKE_MAX_OFFSET × trauma². addShake(18) starts at the full offset. */
const SHAKE_MAX_OFFSET = 18;
const SCREEN_FLASH_MAX = 0.45; // peak full-screen flash alpha (photosensitivity)
const SCREEN_FLASH_GAP = 0.4; // s between flash starts: under 3 flashes per second
const BIG_FLASH_RADIUS = 60; // world px: local lights this large are paced like screen flashes
/** Trauma lost per second (linear, so decay is frame-rate independent). */
const TRAUMA_DECAY = 1.15;
/** Value-noise samples per second (smooth wobble, not per-frame white noise). */
const SHAKE_FREQ = 15;

/** Ambient emitters: particles per frame at quality 1, tiles scanned per set per frame, houses cached. */
const AMBIENT_MAX_PER_FRAME = 8;
const AMBIENT_SCAN = 48;
const MAX_HOUSES = 24;
const HOUSE_REFRESH = 0.5;
const HOUSE_SCAN_CAP = 4000;
/** BuildingType.HOUSE (js/building.js); compared as a string to keep this module import-free. */
const HOUSE_TYPE = 'house';

/** Unit circle table for pixel rings. */
const RING_N = 128;
const RING_COS = new Float32Array(RING_N);
const RING_SIN = new Float32Array(RING_N);
for (let i = 0; i < RING_N; i++) {
    RING_COS[i] = Math.cos((i / RING_N) * Math.PI * 2);
    RING_SIN[i] = Math.sin((i / RING_N) * Math.PI * 2);
}

const FIRE_COLORS = ['#ffd166', '#ff9f1c', '#ff6b00', '#e63946'];
const SMOKE_COLORS = ['rgba(43, 45, 66, 0.80)', 'rgba(66, 60, 68, 0.72)', 'rgba(90, 82, 86, 0.62)'];
const DEBRIS_COLORS = ['#5c4b3b', '#7a6a58', '#4a4440', '#8d7b68'];
const EMBER_COLORS = ['#ffb703', '#ff7b00', '#ffd166'];
const HEAL_COLORS = ['#caf0f8', '#90e0ef', '#ffd166', '#ffffff'];
const PLAGUE_COLORS = ['#9b5de5', '#b5179e', '#6a994e'];

function hash1(i, seed) {
    let h = Math.imul((i | 0) ^ seed, 0x27d4eb2d);
    h ^= h >>> 15;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967295;
}

/** Smooth 1D value noise in [-1, 1]. */
function valueNoise(x, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    const a = hash1(i, seed);
    const b = hash1(i + 1, seed);
    return (a + (b - a) * u) * 2 - 1;
}

function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    if (typeof document !== 'undefined' && document.createElement) {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
    }
    return null;
}

function parseHex(color) {
    if (typeof color !== 'string' || color[0] !== '#') return null;
    let h = color.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length < 6) return null;
    const n = parseInt(h.slice(0, 6), 16);
    if (Number.isNaN(n)) return null;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 32×32 banded radial light (pixel-art stepped falloff) in the given hex colour, or null headless. */
function buildLightSprite(color) {
    try {
        const c = makeCanvas(32, 32);
        if (!c) return null;
        const g = c.getContext('2d');
        if (!g || typeof g.createImageData !== 'function') return null;
        const [r, gr, b] = parseHex(color) || [255, 255, 255];
        const img = g.createImageData(32, 32);
        const d = img.data;
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
                const dx = (x + 0.5 - 16) / 16;
                const dy = (y + 0.5 - 16) / 16;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (dist >= 1) continue;
                const v = (1 - dist) * (1 - dist);
                const band = Math.ceil(v * 5) / 5;
                const o = (y * 32 + x) * 4;
                d[o] = r;
                d[o + 1] = gr;
                d[o + 2] = b;
                d[o + 3] = Math.round(band * 255);
            }
        }
        g.putImageData(img, 0, 0);
        return c;
    } catch {
        return null;
    }
}

function detectReducedMotion(sys) {
    try {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
        const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        const onChange = () => sys.setReducedMotion(!!mq.matches);
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
        else if (typeof mq.addListener === 'function') mq.addListener(onChange);
        return !!mq.matches;
    } catch {
        return false;
    }
}

/** Pushes into a capped array; when full, replaces the entry closest to expiring (no shift/splice). */
function capPush(arr, item, cap) {
    if (arr.length < cap) {
        arr.push(item);
        return;
    }
    let k = 0;
    for (let i = 1; i < arr.length; i++) if (arr[i].life < arr[k].life) k = i;
    arr[k] = item;
}

export class ParticleSystem {
    constructor(maxParticles = 1200) {
        this.maxParticles = maxParticles;
        this.activeCount = 0;

        // Pre-allocated flat object pool (zero GC churn on emit/expire)
        this.pool = new Array(maxParticles);
        for (let i = 0; i < maxParticles; i++) {
            this.pool[i] = {
                active: false,
                x: 0,
                y: 0,
                vx: 0,
                vy: 0,
                size: 2,
                color: '#fff',
                life: 0,
                maxLife: 1,
                gravity: 0,
                shrink: true,
                glow: false,
                floor: Infinity,
            };
        }
        this._cursor = 0;

        this.bolts = []; // Active lightning bolt visuals (branching, with afterglow)
        this.shockwaves = []; // Expanding pixel rings
        this.meteors = []; // Falling meteor projectiles with onImpact callback
        this.ufos = []; // Roaming flying UFO saucers with tractor beams (standalone VFX callers)
        this._simUfos = []; // Read-only view of simulation-owned UFOs synced from AISystem
        this.projectiles = []; // Turret/Watchtower stones, cannonballs, arrows & plasma bolts
        this.pillars = [];     // Divine vertical light beams (ascension, coronation, phoenix, nova)
        this.texts = [];       // Floating outlined damage/gold/era popups
        this.slashes = [];     // MIT-style procedural pixel melee slash arcs
        this.flashes = [];     // Additive radial light flashes (explosions, lightning, nukes)

        // View culling (world px). Infinite until the first setView: tests / headless spawn everything.
        this.viewL = -Infinity;
        this.viewT = -Infinity;
        this.viewR = Infinity;
        this.viewB = Infinity;
        this._viewW = 0;
        this._viewH = 0;
        this._viewZoom = 1;
        this._hasView = false;
        this.avoidRects = null; // Optional world-px rects (village labels) floating text shifts clear of

        // Adaptive quality: emission counts scale by this (0.5..1)
        this.quality = 1;
        this.nightFactor = 0;

        // Screenshake state (trauma model); shakeX/shakeY are read by the renderer
        this.trauma = 0;
        this.shakeIntensity = 0;
        this.shakeX = 0;
        this.shakeY = 0;
        this._shakeTime = Math.random() * 100;
        this._flashBurstAt = -Infinity; // Shared pacing clock for screen flashes and large screen-area glows
        this.flashMode = 'full'; // 'full' | 'reduced' | 'off'

        // Full-screen flash overlay drawn by the renderer after the world
        this.screenFlash = { color: '#ffffff', alpha: 0, decay: 0 };

        this.reducedMotion = false;
        this.reducedMotion = detectReducedMotion(this);

        // Ambient emitter state
        this._iters = { burn: null, lava: null };
        this._iterSets = { burn: null, lava: null };
        this._houses = new Float32Array(MAX_HOUSES * 3); // x, y, rate multiplier
        this._houseCount = 0;
        this._houseTimer = 0;
        this.ambientEmitted = 0;

        this._lightCache = new Map();
        this._projCursor = 0;
    }

    /** Backwards-compatible count of active particles. */
    get particles() {
        return { length: this.activeCount };
    }

    /** Clears all active transient VFX, shakes, flashes, and cached ambient iterators on world swap. */
    reset() {
        for (let i = 0; i < this.maxParticles; i++) this.pool[i].active = false;
        this.activeCount = 0;
        this._cursor = 0;
        this.bolts.length = 0;
        this.shockwaves.length = 0;
        this.meteors.length = 0;
        this.ufos.length = 0;
        this._simUfos.length = 0;
        this.projectiles.length = 0;
        this.pillars.length = 0;
        this.texts.length = 0;
        this.slashes.length = 0;
        this.flashes.length = 0;
        this._projCursor = 0;
        this.trauma = 0;
        this.shakeIntensity = 0;
        this.shakeX = 0;
        this.shakeY = 0;
        this._flashBurstAt = -Infinity;
        this.screenFlash = { color: '#ffffff', alpha: 0, decay: 0, startedAt: -Infinity };
        this._iters.burn = null;
        this._iters.lava = null;
        this._iterSets.burn = null;
        this._iterSets.lava = null;
        this._houseCount = 0;
        this._houseTimer = 0;
        this.ambientEmitted = 0;
    }

    /** Mirrors simulation-owned UFOs (AISystem.ufos) for cosmetic rendering without driving sim state. */
    syncUfos(simUfos) {
        this._simUfos = Array.isArray(simUfos) ? simUfos : [];
    }

    // ------------------------------------------------------------------ view, quality, motion

    /** Sets the visible world-pixel bounds (and optional screen px size for area-based flash pacing). */
    setView(left, top, right, bottom, viewW = 0, viewH = 0) {
        this.viewL = left;
        this.viewT = top;
        this.viewR = right;
        this.viewB = bottom;
        this._viewW = viewW;
        this._viewH = viewH;
        this._viewZoom = viewW > 0 && right > left ? viewW / (right - left) : 1;
        this._hasView = true;
    }

    /** Sets user flash intensity preference: 'full' | 'reduced' | 'off'. */
    setFlashMode(mode) {
        if (mode === 'full' || mode === 'reduced' || mode === 'off') this.flashMode = mode;
        if (this.flashMode === 'off') this.screenFlash.alpha = 0;
    }

    /** True when a world-space flash radius covers a large share of the viewport (or exceeds 60px headless). */
    _isBigFlash(radius) {
        if (this._viewW > 0 && this._viewH > 0) {
            const sr = radius * this._viewZoom;
            const areaFrac = (Math.PI * sr * sr) / Math.max(1, this._viewW * this._viewH);
            return areaFrac >= 0.08;
        }
        return radius >= BIG_FLASH_RADIUS;
    }

    /** Shared WCAG 2.3.1 pacing gate: coalesces same-frame bursts, blocks new starts within SCREEN_FLASH_GAP. */
    _allowFlashBurst() {
        const since = this._shakeTime - this._flashBurstAt;
        if (since > 1e-9 && since < SCREEN_FLASH_GAP) return false;
        this._flashBurstAt = this._shakeTime;
        return true;
    }

    /** True when (wx, wy) lies inside the view grown by `margin` world px. */
    isVisible(wx, wy, margin = CULL_MARGIN) {
        return wx >= this.viewL - margin && wx <= this.viewR + margin && wy >= this.viewT - margin && wy <= this.viewB + margin;
    }

    _rectVisible(l, t, r, b) {
        return r >= this.viewL && l <= this.viewR && b >= this.viewT && t <= this.viewB;
    }

    /** Emission scale 0.5..1 (adaptive quality). */
    setQuality(q) {
        const v = Number(q);
        this.quality = Number.isFinite(v) ? Math.max(0.5, Math.min(1, v)) : 1;
    }

    /**
     * Steers quality from the measured FPS: ≥55 → 1, <40 → 0.5, linear in between. Degrades fast,
     * recovers slowly, and ignores small wobbles (hysteresis). Returns the new quality.
     */
    updateQualityFromFps(fps) {
        if (!(fps > 0)) return this.quality;
        const target = fps >= 55 ? 1 : fps < 40 ? 0.5 : 0.5 + ((fps - 40) / 15) * 0.5;
        const q = this.quality;
        const diff = target - q;
        const pinned = target === 1 || target === 0.5; // clear verdicts always converge fully
        if (diff < -0.05 || (pinned && diff < 0)) this.setQuality(q + diff * 0.6);
        else if (diff > 0.1 || (pinned && diff > 0)) this.setQuality(q + diff * 0.25);
        if (Math.abs(this.quality - target) < 0.02) this.quality = target;
        return this.quality;
    }

    /** Overrides prefers-reduced-motion (no shake, dimmed flashes). */
    setReducedMotion(on) {
        this.reducedMotion = !!on;
        if (this.reducedMotion) {
            this.trauma = 0;
            this.shakeIntensity = 0;
            this.shakeX = 0;
            this.shakeY = 0;
        }
    }

    /** Scaled emission count with probabilistic rounding (keeps the expected value at low quality). */
    _n(count) {
        const v = count * this.quality;
        const f = Math.floor(v);
        return f + (Math.random() < v - f ? 1 : 0);
    }

    /** 1 inside the view, falling to 0 one view-width beyond its edge (shake / screen flash attenuation). */
    _proximity(wx, wy) {
        if (!this._hasView || !Number.isFinite(wx) || !Number.isFinite(wy)) return 1;
        const hw = Math.max(1, (this.viewR - this.viewL) * 0.5);
        const hh = Math.max(1, (this.viewB - this.viewT) * 0.5);
        const dx = (wx - (this.viewL + hw)) / hw;
        const dy = (wy - (this.viewT + hh)) / hh;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (d <= 1) return 1;
        const f = Math.max(0, 1 - (d - 1) * 0.5);
        return f * f;
    }

    // ------------------------------------------------------------------ shake & flashes

    /**
     * Adds screenshake (amount ≈ initial offset in px, callers pass 4–18). With a source position the
     * amount is attenuated by its distance from the view (an event a screen away shakes nothing).
     */
    addShake(amount, wx, wy) {
        if (this.reducedMotion || !(amount > 0)) return;
        let a = Math.min(SHAKE_MAX_OFFSET, amount);
        if (wx !== undefined && wy !== undefined) a *= this._proximity(wx, wy);
        if (a <= 0.05) return;
        const t = Math.sqrt(a / SHAKE_MAX_OFFSET);
        this.trauma = Math.min(1, Math.max(this.trauma, t) + Math.min(this.trauma, t) * 0.25);
        this.shakeIntensity = SHAKE_MAX_OFFSET * this.trauma * this.trauma;
    }

    /**
     * Full-screen flash (drawn by renderScreen). Attenuated by source distance; dimmed under reduced motion.
     * Photosensitivity guard: peak alpha is capped at SCREEN_FLASH_MAX and a new flash starts at most once
     * per SCREEN_FLASH_GAP seconds (under 3 flashes a second, WCAG 2.3.1). Any rise of the overlay counts as
     * a new flash, so re-triggering a flash that is still fading cannot make it pulse faster.
     */
    flashScreen(color = '#ffffff', alpha = 0.4, life = 0.25, wx, wy) {
        if (this.flashMode === 'off') return;
        let a = alpha;
        if (wx !== undefined && wy !== undefined) a *= this._proximity(wx, wy);
        if (this.reducedMotion || this.flashMode === 'reduced') a *= 0.3;
        a = Math.min(SCREEN_FLASH_MAX, a);
        if (a <= 0.01) return;
        const f = this.screenFlash;
        if (a <= f.alpha) return; // the overlay is already this bright
        if (!this._allowFlashBurst()) return;
        f.startedAt = this._shakeTime;
        f.color = color;
        f.alpha = a;
        f.decay = f.alpha / Math.max(0.05, life);
    }

    /**
     * Additive radial light (hex colour) at a world point; stronger at night. Large lights (projected
     * screen area >= 8%, or radius >= 60 world px headless) share the single flash-pacing clock with
     * flashScreen so alternating sources never exceed the WCAG flash budget.
     */
    spawnFlash(wx, wy, radius = 48, color = '#ffd28a', life = 0.3) {
        if (!this.isVisible(wx, wy, radius + CULL_MARGIN)) return;
        if (this._isBigFlash(radius) && !this._allowFlashBurst()) return;
        capPush(this.flashes, { x: wx, y: wy, radius, color, life, maxLife: life }, MAX_FLASHES);
    }

    // ------------------------------------------------------------------ emitters

    /** Reuses a pooled particle slot in world pixel coordinates. Returns the particle. */
    emit(wx, wy, vx, vy, size, color, life, gravity = 0, shrink = true, glow = false) {
        const p = this.pool[this._cursor];
        this._cursor = (this._cursor + 1) % this.maxParticles;

        if (!p.active) this.activeCount++;
        p.active = true;
        p.x = wx;
        p.y = wy;
        p.vx = vx;
        p.vy = vy;
        p.size = size;
        p.color = color;
        p.life = life;
        p.maxLife = life;
        p.gravity = gravity;
        p.shrink = shrink;
        p.glow = glow;
        p.floor = Infinity;
        return p;
    }

    /** Spawns an expanding pixel shockwave ring. */
    spawnRing(wx, wy, maxRadius = 36, color = '#ffd166', life = 0.55) {
        if (!this.isVisible(wx, wy, maxRadius + CULL_MARGIN)) return;
        capPush(this.shockwaves, { x: wx, y: wy, radius: 2, maxRadius, color, life, maxLife: life }, MAX_SHOCKWAVES);
    }

    /** Spawns a vertical divine light pillar (coronation, era ascension, coup, phoenix rebirth). */
    spawnPillar(wx, wy, color = '#ffe8a3', width = 18, life = 1.1) {
        if (!this._rectVisible(wx - width - CULL_MARGIN, wy - 264 - CULL_MARGIN, wx + width + CULL_MARGIN, wy + CULL_MARGIN)) return;
        capPush(this.pillars, { x: wx, y: wy, color, width, life, maxLife: life }, MAX_PILLARS);
        this.spawnFlash(wx, wy, width * 2.4 + 12, parseHex(color) ? color : '#ffe8a3', life * 0.6);
    }

    /** Spawns a crisp MIT-style procedural pixel melee slash arc. */
    spawnSlash(wx, wy, angle = 0, color = '#fff3b0', size = 11, life = 0.16) {
        if (!this.isVisible(wx, wy)) return;
        capPush(this.slashes, { x: wx, y: wy, angle, color, size, life, maxLife: life }, MAX_SLASHES);
    }

    /** Spawns a sharp diamond/cross hit impact spark cluster. */
    spawnImpact(wx, wy, color = '#ffe066') {
        if (!this.isVisible(wx, wy)) return;
        this.emit(wx, wy, 42, 0, 2, color, 0.16, 0, true, true);
        this.emit(wx, wy, -42, 0, 2, color, 0.16, 0, true, true);
        this.emit(wx, wy, 0, 42, 2, color, 0.16, 0, true, true);
        this.emit(wx, wy, 0, -42, 2, color, 0.16, 0, true, true);
        this.emit(wx, wy, 29, 29, 1.5, color, 0.16, 0, true, true);
        this.emit(wx, wy, -29, -29, 1.5, color, 0.16, 0, true, true);
    }

    /** Spawns a crisp floating pixel-outlined popup label (-24, +2g, T2!, LV UP!). */
    spawnText(wx, wy, text, color = '#fff3b0', life = 1.0) {
        if (!this.isVisible(wx, wy)) return;
        if (this.texts.length >= MAX_TEXTS) this.texts.shift();
        this.texts.push({ x: wx, y: wy, vy: -22, text: String(text), color, life, maxLife: life });
    }

    /** Spawns a visual projectile fired from a Watchtower or Turret toward a target (impact puff on arrival). */
    spawnProjectile(x1, y1, x2, y2, kind = 'stone') {
        const m = CULL_MARGIN;
        if (!this._rectVisible(Math.min(x1, x2) - m, Math.min(y1, y2) - m, Math.max(x1, x2) + m, Math.max(y1, y2) + m)) return;
        const life = kind === 'plasma' ? 0.16 : 0.34;
        const p = { x1, y1, x2, y2, kind, life, maxLife: life };
        if (this.projectiles.length < MAX_PROJECTILES) {
            this.projectiles.push(p);
        } else {
            this.projectiles[this._projCursor % MAX_PROJECTILES] = p;
            this._projCursor++;
        }
    }

    /** Generic pooled radial particle burst (used for blood splatters, rising souls, footprints). */
    spawnBurst(wx, wy, count = 4, opts = {}) {
        if (!this.isVisible(wx, wy)) return;
        const color = opts.color ?? '#ffffff';
        const minSpeed = opts.minSpeed ?? 8;
        const maxSpeed = opts.maxSpeed ?? 32;
        const size = opts.size ?? 2;
        const life = opts.life ?? 0.45;
        const gravity = opts.gravity ?? 0;
        const shrink = opts.shrink ?? true;
        const glow = opts.glow ?? false;
        const n = this._n(count);
        for (let i = 0; i < n; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = minSpeed + Math.random() * Math.max(0, maxSpeed - minSpeed);
            this.emit(
                wx,
                wy,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed,
                size,
                color,
                life * (0.75 + Math.random() * 0.45),
                gravity,
                shrink,
                glow
            );
        }
    }

    /**
     * Dramatic multi-stage layered pixel explosion: glowing core, fiery sparks, dust spray, debris chunks
     * that bounce on the ground, rising embers, charcoal smoke, heat light and two capped shockwaves.
     */
    spawnExplosion(wx, wy, scale = 1.0) {
        if (!this.isVisible(wx, wy, 52 * scale + CULL_MARGIN)) return;

        // 1. Bright core flash pixels (cream-white -> golden-yellow)
        const coreCount = this._n(12 * scale);
        for (let i = 0; i < coreCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = (10 + Math.random() * 38) * scale;
            this.emit(wx, wy, Math.cos(angle) * speed, Math.sin(angle) * speed - 8, 3 + Math.random() * 3,
                i % 2 === 0 ? '#fff8dc' : '#ffe066', 0.22 + Math.random() * 0.16, 20, true, true);
        }

        // 2. Fiery amber & crimson sparks arcing outward
        const sparkCount = this._n(24 * scale);
        for (let i = 0; i < sparkCount; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = (34 + Math.random() * 105) * scale;
            this.emit(wx, wy, Math.cos(angle) * speed, Math.sin(angle) * speed - 22, 2 + Math.random() * 2,
                FIRE_COLORS[(Math.random() * FIRE_COLORS.length) | 0], 0.32 + Math.random() * 0.42, 155, true, true);
        }

        // 3. Radial pixel dust/foam spray
        const sprayCount = this._n(20 * scale);
        for (let i = 0; i < sprayCount; i++) {
            const angle = (i / Math.max(1, sprayCount)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
            const speed = (68 + Math.random() * 44) * scale;
            this.emit(wx, wy, Math.cos(angle) * speed, Math.sin(angle) * speed, 1.5,
                i % 3 === 0 ? '#f8f9fa' : '#d6ccc2', 0.36 + Math.random() * 0.2, 35, true);
        }

        // 4. Debris chunks thrown up, falling back and bouncing on the ground around the blast
        const debrisCount = this._n(7 * scale);
        for (let i = 0; i < debrisCount; i++) {
            const p = this.emit(wx + (Math.random() - 0.5) * 6, wy, (Math.random() - 0.5) * 110 * scale,
                -70 - Math.random() * 70 * scale, 1.5 + Math.random() * 1.5, DEBRIS_COLORS[(Math.random() * DEBRIS_COLORS.length) | 0],
                0.9 + Math.random() * 0.5, 300, false);
            p.floor = wy + (Math.random() - 0.3) * 12 * scale;
        }

        // 5. Long-lived embers drifting up
        const emberCount = this._n(5 * scale);
        for (let i = 0; i < emberCount; i++) {
            this.emit(wx + (Math.random() - 0.5) * 14 * scale, wy - Math.random() * 6, (Math.random() - 0.5) * 24,
                -20 - Math.random() * 26, 1, EMBER_COLORS[i % EMBER_COLORS.length], 0.9 + Math.random() * 0.7, -8, true, true);
        }

        // 6. Billowing multi-tone charcoal smoke plumes rising skyward
        const smokeCount = this._n(14 * scale);
        for (let i = 0; i < smokeCount; i++) {
            this.emit(wx + (Math.random() - 0.5) * 16 * scale, wy + (Math.random() - 0.5) * 10 * scale,
                (Math.random() - 0.5) * 22, -26 - Math.random() * 34, 5 + Math.random() * 5,
                SMOKE_COLORS[i % SMOKE_COLORS.length], 0.72 + Math.random() * 0.62, -10, false);
        }

        // 7. Heat light and capped shockwaves
        this.spawnFlash(wx, wy, 26 + 34 * scale, '#ffc46b', 0.22 + 0.12 * scale);
        capPush(this.shockwaves, { x: wx, y: wy, radius: 4, maxRadius: 52 * scale, color: 'rgba(255, 228, 140, 0.90)', life: 0.38, maxLife: 0.38 }, MAX_SHOCKWAVES);
        capPush(this.shockwaves, { x: wx, y: wy, radius: 2, maxRadius: 34 * scale, color: 'rgba(240, 240, 245, 0.55)', life: 0.48, maxLife: 0.48 }, MAX_SHOCKWAVES);
    }

    /** Spawns falling rain or acid droplets around (wx, wy). */
    spawnRainDrops(wx, wy, spreadPx = 28, isAcid = false) {
        if (!this.isVisible(wx, wy, spreadPx + CULL_MARGIN)) return;
        const count = this._n(isAcid ? 3 : 4);
        const color = isAcid ? '#80ed99' : '#72efdd';
        for (let i = 0; i < count; i++) {
            this.emit(wx + (Math.random() - 0.5) * spreadPx * 2, wy - 18 - Math.random() * 14, isAcid ? 8 : -8,
                110 + Math.random() * 45, isAcid ? 1.5 : 1, color, 0.22 + Math.random() * 0.14, 0, false, isAcid);
        }
    }

    /** Spawns rising healing / divine light sparkles. */
    spawnHealSparkles(wx, wy, spreadPx = 22) {
        if (!this.isVisible(wx, wy, spreadPx + CULL_MARGIN)) return;
        const n = this._n(4);
        for (let i = 0; i < n; i++) {
            this.emit(wx + (Math.random() - 0.5) * spreadPx * 2, wy + (Math.random() - 0.5) * spreadPx,
                (Math.random() - 0.5) * 14, -26 - Math.random() * 24, 1.5 + Math.random() * 1.5,
                HEAL_COLORS[(Math.random() * HEAL_COLORS.length) | 0], 0.45 + Math.random() * 0.35, -10, true, true);
        }
    }

    /** Spawns rising purple-green plague spores. */
    spawnPlagueSpores(wx, wy, spreadPx = 20) {
        if (!this.isVisible(wx, wy, spreadPx + CULL_MARGIN)) return;
        const n = this._n(4);
        for (let i = 0; i < n; i++) {
            this.emit(wx + (Math.random() - 0.5) * spreadPx * 2, wy + (Math.random() - 0.5) * spreadPx,
                (Math.random() - 0.5) * 18, -18 - Math.random() * 18, 2 + Math.random() * 1.5,
                PLAGUE_COLORS[(Math.random() * PLAGUE_COLORS.length) | 0], 0.55 + Math.random() * 0.35, -5, true);
        }
    }

    /** Jagged polyline from (x0, y0) to (x1, y1) as a flat [x, y, ...] array. */
    _boltPath(x0, y0, x1, y1, steps, jitter) {
        const pts = new Float32Array((steps + 1) * 2);
        let cx = x0;
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const nx = i === steps ? x1 : i === 0 ? x0 : cx + (x1 - cx) * (1 / (steps - i + 1)) + (Math.random() - 0.5) * jitter;
            pts[i * 2] = nx;
            pts[i * 2 + 1] = i === steps ? y1 : y0 + (y1 - y0) * t;
            cx = nx;
        }
        return pts;
    }

    /** Triggers a branching sky-to-ground lightning bolt: leader, flickering strike, afterglow, scorch sparks. */
    spawnLightningBolt(wx, wy) {
        this.addShake(9, wx, wy);
        if (!this._rectVisible(wx - 60 - CULL_MARGIN, wy - 190 - CULL_MARGIN, wx + 60 + CULL_MARGIN, wy + CULL_MARGIN)) return;

        const steps = 9;
        const main = this._boltPath(wx + (Math.random() - 0.5) * 40, wy - 190, wx, wy, steps, 26);
        const branches = [];
        const forks = 1 + ((Math.random() * 3) | 0);
        for (let f = 0; f < forks; f++) {
            const k = 2 + ((Math.random() * (steps - 4)) | 0);
            const sx = main[k * 2];
            const sy = main[k * 2 + 1];
            const dir = Math.random() < 0.5 ? -1 : 1;
            const ex = sx + dir * (16 + Math.random() * 28);
            const ey = Math.min(wy - 4, sy + 22 + Math.random() * 30);
            branches.push(this._boltPath(sx, sy, ex, ey, 4, 10));
        }
        const bolt = { main, branches, x: wx, y: wy, age: 0, life: 0.55, maxLife: 0.55 };
        if (this.bolts.length >= MAX_BOLTS) {
            let k = 0;
            for (let i = 1; i < this.bolts.length; i++) if (this.bolts[i].life < this.bolts[k].life) k = i;
            this.bolts[k] = bolt;
        } else {
            this.bolts.push(bolt);
        }

        this.spawnExplosion(wx, wy, 0.85);
        this.spawnFlash(wx, wy, 78, '#bde0fe', 0.5);
        this.spawnFlash(wx, wy - 120, 110, '#caf0f8', 0.18);
        this.flashScreen('#e8f4ff', 0.32, 0.2, wx, wy);
        // Ground scorch sparks
        const n = this._n(10);
        for (let i = 0; i < n; i++) {
            const a = -Math.PI * (0.1 + Math.random() * 0.8);
            const s = 40 + Math.random() * 70;
            this.emit(wx, wy, Math.cos(a) * s, Math.sin(a) * s, 1, i % 3 === 0 ? '#ffffff' : '#bde0fe', 0.25 + Math.random() * 0.25, 220, true, true);
        }
    }

    /** Launches a diagonal falling meteor projectile that triggers onImpact on landing (even off-screen). */
    spawnMeteor(targetWx, targetWy, onImpact) {
        if (this.meteors.length >= MAX_METEORS) {
            // Resolve the one closest to landing right away so its callback still fires
            let k = 0;
            let best = Infinity;
            for (let i = 0; i < this.meteors.length; i++) {
                const m = this.meteors[i];
                const d = Math.hypot(m.tx - m.x, m.ty - m.y);
                if (d < best) { best = d; k = i; }
            }
            const old = this.meteors[k];
            this.meteors[k] = this.meteors[this.meteors.length - 1];
            this.meteors.pop();
            this._meteorImpact(old);
        }
        this.meteors.push({
            x: targetWx - 150,
            y: targetWy - 240,
            tx: targetWx,
            ty: targetWy,
            speed: 310,
            trailTimer: 0,
            onImpact,
        });
    }

    _meteorImpact(m) {
        this.spawnExplosion(m.tx, m.ty, 1.8);
        this.addShake(14, m.tx, m.ty);
        this.spawnFlash(m.tx, m.ty, 120, '#ffc46b', 0.6);
        this.flashScreen('#fff0d6', 0.3, 0.28, m.tx, m.ty);
        m.onImpact?.();
    }

    /** Launches a hovering metallic UFO saucer that fires cyan plasma beams across the map. */
    spawnUfo(startWx, startWy, onBeam) {
        const angle = Math.random() * Math.PI * 2;
        this.ufos.push({
            x: startWx,
            y: startWy,
            vx: Math.cos(angle) * 52,
            vy: Math.sin(angle) * 52,
            life: 11.0,
            maxLife: 11.0,
            beamTimer: 0.9,
            beamActive: 0,
            onBeam,
        });
    }

    /** Small arrival puff where a projectile lands. */
    _projectileImpact(p) {
        const x = p.x2;
        const y = p.y2;
        if (!this.isVisible(x, y)) return;
        if (p.kind === 'arrow') {
            const n = this._n(2);
            for (let i = 0; i < n; i++) this.emit(x, y, (Math.random() - 0.5) * 20, -6 - Math.random() * 10, 1, '#d6ccc2', 0.15, 60, false);
        } else if (p.kind === 'plasma') {
            const n = this._n(4);
            for (let i = 0; i < n; i++) {
                const a = Math.random() * Math.PI * 2;
                this.emit(x, y, Math.cos(a) * 34, Math.sin(a) * 34, 1, i % 2 ? '#72efdd' : '#ffffff', 0.2, 0, true, true);
            }
            this.spawnFlash(x, y, 14, '#72efdd', 0.12);
        } else {
            const cannon = p.kind === 'cannon';
            const n = this._n(cannon ? 4 : 3);
            for (let i = 0; i < n; i++) {
                this.emit(x + (Math.random() - 0.5) * 4, y, (Math.random() - 0.5) * 26, -8 - Math.random() * 12,
                    1.5 + Math.random(), 'rgba(190, 175, 150, 0.8)', 0.3 + Math.random() * 0.15, -4, false);
            }
            if (cannon) {
                const s = this._n(3);
                for (let i = 0; i < s; i++) {
                    const a = Math.random() * Math.PI * 2;
                    this.emit(x, y, Math.cos(a) * 40, Math.sin(a) * 40 - 10, 1, '#ff9f1c', 0.22, 120, true, true);
                }
                this.spawnFlash(x, y, 16, '#ffb35c', 0.15);
            }
        }
    }

    // ------------------------------------------------------------------ update

    /** Updates pooled particles, bolts, shockwaves, meteors, UFOs, flashes and screenshake. */
    update(dt) {
        // Screenshake: linear trauma decay (frame-rate independent), smooth value-noise wobble
        this._shakeTime += dt;
        if (this.trauma > 0 && !this.reducedMotion) {
            this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * dt);
            const mag = SHAKE_MAX_OFFSET * this.trauma * this.trauma;
            const tt = this._shakeTime * SHAKE_FREQ;
            this.shakeIntensity = mag;
            this.shakeX = Math.round(mag * valueNoise(tt, 17));
            this.shakeY = Math.round(mag * valueNoise(tt, 91));
        } else {
            this.trauma = 0;
            this.shakeIntensity = 0;
            this.shakeX = 0;
            this.shakeY = 0;
        }

        const sf = this.screenFlash;
        if (sf.alpha > 0) sf.alpha = Math.max(0, sf.alpha - sf.decay * dt);

        // In-place update over pre-allocated particle pool
        if (this.activeCount > 0) {
            const pool = this.pool;
            for (let i = 0; i < this.maxParticles; i++) {
                const p = pool[i];
                if (!p.active) continue;
                p.life -= dt;
                if (p.life <= 0) {
                    p.active = false;
                    this.activeCount--;
                    continue;
                }
                p.vy += p.gravity * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                if (p.y > p.floor && p.vy > 0) {
                    // debris bounce on the ground
                    p.y = p.floor;
                    p.vy *= -0.32;
                    p.vx *= 0.55;
                    if (p.vy > -8) {
                        p.vy = 0;
                        p.vx *= 0.5;
                        p.gravity = 0;
                    }
                }
            }
        }

        // Swap-and-pop removal for bolts
        for (let i = this.bolts.length - 1; i >= 0; i--) {
            const b = this.bolts[i];
            b.life -= dt;
            b.age += dt;
            if (b.life <= 0) {
                this.bolts[i] = this.bolts[this.bolts.length - 1];
                this.bolts.pop();
            }
        }

        for (let i = this.flashes.length - 1; i >= 0; i--) {
            this.flashes[i].life -= dt;
            if (this.flashes[i].life <= 0) {
                this.flashes[i] = this.flashes[this.flashes.length - 1];
                this.flashes.pop();
            }
        }

        for (let i = this.shockwaves.length - 1; i >= 0; i--) {
            const s = this.shockwaves[i];
            s.life -= dt;
            if (s.life <= 0) {
                this.shockwaves[i] = this.shockwaves[this.shockwaves.length - 1];
                this.shockwaves.pop();
                continue;
            }
            s.radius = s.maxRadius * (1 - s.life / s.maxLife);
        }

        for (let i = this.pillars.length - 1; i >= 0; i--) {
            this.pillars[i].life -= dt;
            if (this.pillars[i].life <= 0) {
                this.pillars[i] = this.pillars[this.pillars.length - 1];
                this.pillars.pop();
            }
        }

        for (let i = this.slashes.length - 1; i >= 0; i--) {
            this.slashes[i].life -= dt;
            if (this.slashes[i].life <= 0) {
                this.slashes[i] = this.slashes[this.slashes.length - 1];
                this.slashes.pop();
            }
        }

        for (let i = this.texts.length - 1; i >= 0; i--) {
            const t = this.texts[i];
            t.life -= dt;
            t.y += t.vy * dt;
            t.vy *= Math.pow(0.25, dt);
            if (t.life <= 0) {
                this.texts[i] = this.texts[this.texts.length - 1];
                this.texts.pop();
            }
        }

        // Falling meteors (impact callback fires even off-screen)
        for (let i = this.meteors.length - 1; i >= 0; i--) {
            const m = this.meteors[i];
            const dx = m.tx - m.x;
            const dy = m.ty - m.y;
            const dist = Math.hypot(dx, dy);
            const step = m.speed * dt;

            m.trailTimer += dt;
            const interval = 0.015 / this.quality;
            if (m.trailTimer >= interval) {
                m.trailTimer = 0;
                if (this.isVisible(m.x, m.y)) {
                    this.emit(m.x + (Math.random() - 0.5) * 8, m.y + (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 18,
                        (Math.random() - 0.5) * 18, 3 + Math.random() * 3, Math.random() < 0.5 ? '#ff7b00' : '#ffd43b',
                        0.3 + Math.random() * 0.2, -10, true, true);
                    this.emit(m.x, m.y, (Math.random() - 0.5) * 14, -14, 4, 'rgba(60, 50, 48, 0.55)', 0.45, -12, false);
                }
            }

            if (dist <= step) {
                this.meteors[i] = this.meteors[this.meteors.length - 1];
                this.meteors.pop();
                this._meteorImpact(m);
            } else {
                m.x += (dx / dist) * step;
                m.y += (dy / dist) * step;
            }
        }

        // Hovering UFO saucers (beam callback fires even off-screen)
        for (let i = this.ufos.length - 1; i >= 0; i--) {
            const u = this.ufos[i];
            u.life -= dt;
            if (u.life <= 0) {
                this.ufos[i] = this.ufos[this.ufos.length - 1];
                this.ufos.pop();
                continue;
            }
            u.x += u.vx * dt;
            u.y += u.vy * dt + Math.sin(u.life * 4) * 14 * dt;
            u.beamActive = Math.max(0, u.beamActive - dt);
            u.beamTimer -= dt;
            if (u.beamTimer <= 0) {
                u.beamTimer = 1.65;
                u.beamActive = 0.45;
                if (this.isVisible(u.x, u.y)) {
                    this.emit(u.x, u.y + 18, 0, 120, 3, '#72efdd', 0.25, 0, true, true);
                    this.spawnFlash(u.x, u.y + 26, 30, '#72efdd', 0.4);
                }
                this.addShake(4, u.x, u.y);
                u.onBeam?.(u.x, u.y);
            }
        }

        // Turret / watchtower projectiles: swap-pop, impact puff on arrival
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const p = this.projectiles[i];
            p.life -= dt;
            if (p.life <= 0) {
                this._projectileImpact(p);
                this.projectiles[i] = this.projectiles[this.projectiles.length - 1];
                this.projectiles.pop();
            }
        }
    }

    // ------------------------------------------------------------------ ambient emitters

    /**
     * View-only, rate-limited ambient life: embers + smoke from burning tiles, sparks from lava, chimney
     * smoke from houses (more in winter and at night). Never iterates the map: tile sets are walked with a
     * persistent iterator, AMBIENT_SCAN tiles per frame; houses come from a small cache refreshed twice a
     * second. Emits at most AMBIENT_MAX_PER_FRAME × quality particles. Returns the number emitted.
     */
    updateAmbient(dt, world, ai = null, nightFactor = 0) {
        this.nightFactor = nightFactor || 0;
        this.ambientEmitted = 0;
        if (!world || !(dt > 0) || !this._hasView) return 0;
        if (this.activeCount > this.maxParticles * 0.7) return 0;
        const ts = world.tileSize || 16;
        let budget = Math.max(1, Math.round(AMBIENT_MAX_PER_FRAME * this.quality));
        const windX = world.wind?.x ?? 0.5;
        const night = this.nightFactor;
        let emitted = 0;

        if (world.burningTiles && world.burningTiles.size > 0) {
            emitted += this._ambientSet(world.burningTiles, 'burn', dt, ts, 2.2 + night, budget, windX);
            budget -= emitted;
        }
        if (budget > 0 && world.lavaTiles && world.lavaTiles.size > 0) {
            const e = this._ambientSet(world.lavaTiles, 'lava', dt, ts, 0.5 + night * 0.4, budget, windX);
            emitted += e;
            budget -= e;
        }

        if (ai && ai.villages) {
            this._houseTimer -= dt;
            if (this._houseTimer <= 0) {
                this._houseTimer = HOUSE_REFRESH;
                this._refreshHouses(world, ai, ts);
            }
            const H = this._houses;
            for (let i = 0; i < this._houseCount && budget > 0; i++) {
                const rate = 0.9 * H[i * 3 + 2] * (1 + night * 0.8);
                if (Math.random() >= rate * dt) continue;
                const hx = H[i * 3];
                const hy = H[i * 3 + 1];
                if (!this.isVisible(hx, hy, 8)) continue;
                this.emit(hx + (Math.random() - 0.5) * 1.5, hy, windX * (3 + Math.random() * 5), -9 - Math.random() * 7,
                    1.5 + Math.random() * 1.5, night > 0.4 ? 'rgba(150, 150, 165, 0.5)' : 'rgba(205, 205, 212, 0.55)',
                    1.6 + Math.random() * 0.9, -3, false);
                budget--;
                emitted++;
            }
        }

        this.ambientEmitted = emitted;
        return emitted;
    }

    _ambientSet(set, key, dt, ts, rate, budget, windX) {
        const size = set.size;
        const scan = Math.min(size, AMBIENT_SCAN);
        // each tile is visited once every size/scan frames: scale the chance to keep `rate` per tile per second
        const chance = Math.min(1, rate * dt * (size / scan));
        let it = this._iters[key];
        if (!it || this._iterSets[key] !== set) {
            it = set.values();
            this._iterSets[key] = set;
        }
        const L = this.viewL - ts;
        const R = this.viewR + ts;
        const T = this.viewT - ts;
        const B = this.viewB + ts;
        let emitted = 0;
        for (let n = 0; n < scan && emitted < budget; n++) {
            let r = it.next();
            if (r.done) {
                it = set.values();
                r = it.next();
                if (r.done) break;
            }
            const tile = r.value;
            const wx = (tile.x + 0.5) * ts;
            const wy = (tile.y + 0.5) * ts;
            if (wx < L || wx > R || wy < T || wy > B) continue;
            if (Math.random() >= chance) continue;
            emitted++;
            if (key === 'lava') {
                this.emit(wx + (Math.random() - 0.5) * 10, wy - 2, (Math.random() - 0.5) * 16, -30 - Math.random() * 24,
                    1, Math.random() < 0.5 ? '#ffd166' : '#ff9f1c', 0.4 + Math.random() * 0.3, 90, true, true);
            } else if (Math.random() < 0.62) {
                this.emit(wx + (Math.random() - 0.5) * 10, wy - 4, windX * 6 + (Math.random() - 0.5) * 10, -18 - Math.random() * 18,
                    1, EMBER_COLORS[(Math.random() * EMBER_COLORS.length) | 0], 0.8 + Math.random() * 0.6, -6, true, true);
            } else {
                this.emit(wx + (Math.random() - 0.5) * 8, wy - 6, windX * 8 + (Math.random() - 0.5) * 6, -14 - Math.random() * 10,
                    3 + Math.random() * 1.5, 'rgba(70, 66, 70, 0.55)', 1.2 + Math.random() * 0.6, -4, false);
            }
        }
        this._iters[key] = it;
        return emitted;
    }

    _refreshHouses(world, ai, ts) {
        const H = this._houses;
        let n = 0;
        let checked = 0;
        const far = 32 * ts;
        const villages = ai.villages;
        outer: for (let i = 0; i < villages.length; i++) {
            const v = villages[i];
            if (!v || v.race === 'elf' || !v.buildings) continue;
            if (Number.isFinite(v.centerX) && !this.isVisible((v.centerX + 0.5) * ts, (v.centerY + 0.5) * ts, far)) continue;
            const list = v.buildings;
            for (let j = 0; j < list.length; j++) {
                if (++checked > HOUSE_SCAN_CAP) break outer;
                const b = list[j];
                if (b.type !== HOUSE_TYPE || !b.constructed || b.ruined) continue;
                const w = b.legacy1x1 ? 1 : 2;
                // chimney top of the house sprite (js/art/sprites/buildings.js rHouse): right part of the roof
                const hx = (b.x + w * 0.78) * ts;
                const hy = b.y * ts + (w === 1 ? 2 : 7);
                if (!this.isVisible(hx, hy, 16)) continue;
                let mult = 1;
                if (typeof world.getEffectiveSeason === 'function') {
                    const season = world.getEffectiveSeason(world.getTile?.(b.x, b.y));
                    if (season === 'winter') mult = 2.4;
                    else if (season === 'autumn') mult = 1.4;
                    else if (season === 'summer') mult = 0.5;
                }
                H[n * 3] = hx;
                H[n * 3 + 1] = hy;
                H[n * 3 + 2] = mult;
                if (++n >= MAX_HOUSES) break outer;
            }
        }
        this._houseCount = n;
    }

    // ------------------------------------------------------------------ render helpers

    _lightSprite(color) {
        let s = this._lightCache.get(color);
        if (s !== undefined) return s;
        if (this._lightCache.size > 32) this._lightCache.clear();
        s = buildLightSprite(color);
        this._lightCache.set(color, s);
        return s;
    }

    /** Stepped pixel polyline (no anti-aliased strokes). */
    _pixelLine(ctx, pts, size, step) {
        const h = size * 0.5;
        for (let i = 0; i + 3 < pts.length; i += 2) {
            const ax = pts[i];
            const ay = pts[i + 1];
            const dx = pts[i + 2] - ax;
            const dy = pts[i + 3] - ay;
            const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / step));
            for (let k = 0; k < n; k++) {
                const t = k / n;
                ctx.fillRect(snap(ax + dx * t - h), snap(ay + dy * t - h), size, size);
            }
        }
    }

    _drawParticles(ctx, glowPass, haloAlpha) {
        const pool = this.pool;
        const L = this.viewL - 8;
        const R = this.viewR + 8;
        const T = this.viewT - 8;
        const B = this.viewB + 8;
        let lastColor = null;
        let lastAlpha = -1;
        for (let i = 0; i < this.maxParticles; i++) {
            const p = pool[i];
            if (!p.active) continue;
            if (glowPass && !p.glow) continue;
            const x = p.x;
            const y = p.y;
            if (x < L || x > R || y < T || y > B) continue;
            const ratio = p.life / p.maxLife;
            let a = Math.ceil(ratio * ALPHA_STEPS) / ALPHA_STEPS;
            let sz = p.shrink ? p.size * ratio : p.size;
            if (glowPass) {
                a *= haloAlpha;
                sz = sz * 2 + 1;
            }
            sz = sz < 0.5 ? 0.5 : Math.round(sz * 2) * 0.5;
            if (a !== lastAlpha) {
                ctx.globalAlpha = a;
                lastAlpha = a;
            }
            if (p.color !== lastColor) {
                ctx.fillStyle = p.color;
                lastColor = p.color;
            }
            ctx.fillRect(snap(x - sz * 0.5), snap(y - sz * 0.5), sz, sz);
        }
    }

    // ------------------------------------------------------------------ render

    /**
     * Base pass inside the world transform. Pass deferGlow = true when the caller draws renderGlow itself
     * (after the night tint); otherwise the glow pass is drawn here too.
     */
    render(ctx, nightFactor = this.nightFactor, deferGlow = false) {
        const L = this.viewL;
        const R = this.viewR;
        const T = this.viewT;
        const B = this.viewB;

        // Meteor target warning shadow on the ground, under everything else
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            const rem = Math.hypot(m.tx - m.x, m.ty - m.y);
            const r = snap(Math.max(6, Math.min(26, 26 - rem * 0.08)));
            if (!this.isVisible(m.tx, m.ty, r)) continue;
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.30)';
            ctx.fillRect(snap(m.tx - r), snap(m.ty - r * 0.3), r * 2, snap(r * 0.6));
            ctx.fillRect(snap(m.tx - r * 0.75), snap(m.ty - r * 0.5), snap(r * 1.5), snap(r));
        }

        // Shockwave pixel rings (stepped dots, count from circumference)
        for (let i = 0; i < this.shockwaves.length; i++) {
            const s = this.shockwaves[i];
            const r = s.radius;
            if (r < 1) continue;
            if (s.x + r < L || s.x - r > R || s.y + r < T || s.y - r > B) continue;
            const ratio = Math.max(0, s.life / s.maxLife);
            ctx.globalAlpha = Math.ceil(ratio * ALPHA_STEPS) / ALPHA_STEPS;
            ctx.fillStyle = s.color;
            const n = Math.max(8, Math.min(RING_N, Math.ceil((Math.PI * 2 * r) / 2.5)));
            const stride = RING_N / n;
            const dot = ratio > 0.6 ? 1.5 : 1;
            const h = dot * 0.5;
            for (let k = 0; k < n; k++) {
                const idx = (k * stride) | 0;
                ctx.fillRect(snap(s.x + RING_COS[idx] * r - h), snap(s.y + RING_SIN[idx] * r - h), dot, dot);
            }
        }

        // Pooled particles (batched: quantised alpha, state set only on change)
        if (this.activeCount > 0) this._drawParticles(ctx, false, 1);
        ctx.globalAlpha = 1;

        // Falling meteors: pixel body with a hot tail
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            if (!this.isVisible(m.x, m.y, 40)) continue;
            const dx = m.tx - m.x;
            const dy = m.ty - m.y;
            const d = Math.hypot(dx, dy) || 1;
            const ux = dx / d;
            const uy = dy / d;
            for (let k = 6; k >= 1; k--) {
                const sz = snap(9 - k);
                ctx.fillStyle = k > 3 ? '#ff6b35' : '#ffb347';
                ctx.globalAlpha = 1 - k * 0.12;
                ctx.fillRect(snap(m.x - ux * k * 4 - sz * 0.5), snap(m.y - uy * k * 4 - sz * 0.5), sz, sz);
            }
            ctx.globalAlpha = 1;
            const mx = snap(m.x);
            const my = snap(m.y);
            ctx.fillStyle = '#7a2e1f';
            ctx.fillRect(mx - 5, my - 5, 10, 10);
            ctx.fillStyle = '#ff6b35';
            ctx.fillRect(mx - 4, my - 4, 8, 8);
            ctx.fillStyle = '#ffd43b';
            ctx.fillRect(snap(mx - 2.5 + ux), snap(my - 2.5 + uy), 5, 5);
            ctx.fillStyle = '#fff8dc';
            ctx.fillRect(snap(mx - 1 + ux * 2), snap(my - 1 + uy * 2), 2, 2);
        }

        // Pixel melee slash arcs (dots along the arc, rotated incrementally)
        for (let i = 0; i < this.slashes.length; i++) {
            const s = this.slashes[i];
            if (!this.isVisible(s.x, s.y, s.size + 2)) continue;
            const ratio = Math.max(0, s.life / s.maxLife);
            const sweep = 1.65;
            const start = s.angle - sweep * 0.5;
            const span = sweep * (1 - ratio * 0.45);
            ctx.globalAlpha = Math.ceil(ratio * ALPHA_STEPS) / ALPHA_STEPS;
            this._arcDots(ctx, s.x, s.y, s.size, start, span, ratio > 0.5 ? 1.5 : 1, s.color);
            this._arcDots(ctx, s.x, s.y, s.size - 1, start + 0.12, span - 0.2, 0.5, '#ffffff');
        }
        ctx.globalAlpha = 1;

        // Lightning bolt cores (white pixel steps; halo + afterglow in the glow pass)
        for (let i = 0; i < this.bolts.length; i++) {
            const b = this.bolts[i];
            const a = this._boltAlpha(b);
            if (a <= 0) continue;
            ctx.globalAlpha = a;
            ctx.fillStyle = '#ffffff';
            this._pixelLine(ctx, b.main, b.age < 0.05 ? 0.5 : 1, b.age < 0.05 ? 1 : 0.75);
            if (b.age >= 0.05) {
                ctx.fillStyle = '#e0f4ff';
                for (let k = 0; k < b.branches.length; k++) this._pixelLine(ctx, b.branches[k], 0.5, 0.5);
            }
        }
        ctx.globalAlpha = 1;

        // Hovering metallic UFO saucers with cyan plasma beam
        const drawUfo = (u) => {
            if (!this.isVisible(u.x, u.y, 40)) return;
            const x = snap(u.x);
            const y = snap(u.y);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
            ctx.fillRect(x - 14, y + 26, 28, 8);
            if (u.beamActive > 0) {
                ctx.fillStyle = 'rgba(114, 239, 221, 0.42)';
                ctx.fillRect(x - 8, y + 4, 16, 28);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
                ctx.fillRect(x - 3, y + 4, 6, 28);
            }
            ctx.fillStyle = '#2b2d42';
            ctx.fillRect(x - 16, y - 3, 32, 8);
            ctx.fillStyle = '#adb5bd';
            ctx.fillRect(x - 14, y - 2, 28, 5);
            ctx.fillStyle = '#72efdd';
            ctx.fillRect(x - 7, y - 8, 14, 6);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(x - 4, y - 7, 5, 2);
            ctx.fillStyle = Math.floor(u.life * 8) % 2 === 0 ? '#ffd166' : '#ff595e';
            ctx.fillRect(x - 10, y + 1, 3, 2);
            ctx.fillRect(x - 1, y + 1, 3, 2);
            ctx.fillRect(x + 8, y + 1, 3, 2);
        };
        for (let i = 0; i < this.ufos.length; i++) drawUfo(this.ufos[i]);
        for (let i = 0; i < this._simUfos.length; i++) drawUfo(this._simUfos[i]);

        // Turret & Watchtower projectiles (pixel stones, cannonballs, arrows, plasma beams)
        for (let i = 0; i < this.projectiles.length; i++) {
            const p = this.projectiles[i];
            const prog = 1 - Math.max(0, p.life / p.maxLife);
            if (p.kind === 'plasma') {
                ctx.fillStyle = '#ffffff';
                this._segmentDots(ctx, p.x1, p.y1, p.x2, p.y2, 1, 1.5);
                continue;
            }
            const px = p.x1 + (p.x2 - p.x1) * prog;
            if (px < L - 8 || px > R + 8) continue;
            if (p.kind === 'arrow') {
                const py = p.y1 + (p.y2 - p.y1) * prog - Math.sin(prog * Math.PI) * 10;
                const dx = p.x2 - p.x1;
                const dy = p.y2 - p.y1 - Math.cos(prog * Math.PI) * 10 * Math.PI; // tangent of the arc
                const d = Math.hypot(dx, dy) || 1;
                const ux = dx / d;
                const uy = dy / d;
                ctx.fillStyle = '#e6ccb2';
                for (let k = 1; k <= 5; k++) ctx.fillRect(snap(px - ux * k - 0.25), snap(py - uy * k - 0.25), 1, 1);
                ctx.fillStyle = '#f8f9fa';
                ctx.fillRect(snap(px - 0.75), snap(py - 0.75), 1.5, 1.5);
                ctx.fillStyle = '#72efdd';
                ctx.fillRect(snap(px - ux * 6 - 0.5), snap(py - uy * 6 - 0.5), 1, 1);
            } else {
                const arc = p.kind === 'stone' ? Math.sin(prog * Math.PI) * 18 : Math.sin(prog * Math.PI) * 6;
                const py = p.y1 + (p.y2 - p.y1) * prog - arc;
                const x = snap(px);
                const y = snap(py);
                ctx.fillStyle = p.kind === 'cannon' ? '#3d3d45' : '#ced4da';
                ctx.fillRect(x - 2, y - 1.5, 4, 3);
                ctx.fillRect(x - 1.5, y - 2, 3, 4);
                ctx.fillStyle = p.kind === 'cannon' ? '#ff7b00' : '#f8f9fa';
                ctx.fillRect(x - 1, y - 1.5, 1, 1);
            }
        }

        // Divine vertical light pillars: coloured column (white core is added in the glow pass)
        for (let i = 0; i < this.pillars.length; i++) {
            const pl = this.pillars[i];
            if (pl.x < L - pl.width || pl.x > R + pl.width || pl.y < T || pl.y - 264 > B) continue;
            const a = Math.max(0, pl.life / pl.maxLife);
            const hw = snap(pl.width * (0.4 + 0.6 * a) * 0.5);
            ctx.globalAlpha = (Math.ceil(a * ALPHA_STEPS) / ALPHA_STEPS) * 0.42;
            ctx.fillStyle = pl.color;
            ctx.fillRect(snap(pl.x) - hw, snap(pl.y - 260), hw * 2, 264);
            ctx.globalAlpha = a * 0.55;
            ctx.fillStyle = '#ffffff';
            const cw = snap(hw * 0.35) || 0.5;
            ctx.fillRect(snap(pl.x) - cw, snap(pl.y - 260), cw * 2, 262);
        }
        ctx.globalAlpha = 1;

        // Crisp floating outlined popups (-24, +2g, T2!, LV UP!) — nudged clear of village labels
        if (this.texts.length > 0) {
            const avoid = this.avoidRects;
            ctx.font = '700 10px "Be Vietnam Pro", ui-sans-serif, sans-serif';
            ctx.textAlign = 'center';
            ctx.lineJoin = 'round';
            ctx.lineWidth = 2.6;
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
            for (let i = 0; i < this.texts.length; i++) {
                const t = this.texts[i];
                if (!this.isVisible(t.x, t.y, 32)) continue;
                const x = snap(t.x);
                let y = snap(t.y);
                if (avoid && avoid.length > 0) {
                    for (let j = 0; j < avoid.length; j++) {
                        const r = avoid[j];
                        if (x >= r.x0 - 14 && x <= r.x1 + 14 && y >= r.y0 && y <= r.y1 + 10) {
                            y = snap(r.y0 - 3);
                        }
                    }
                }
                ctx.globalAlpha = Math.max(0, Math.min(1, (t.life / t.maxLife) * 1.4));
                ctx.strokeText(t.text, x, y);
                ctx.fillStyle = t.color;
                ctx.fillText(t.text, x, y);
            }
            ctx.globalAlpha = 1;
        }

        if (!deferGlow) this.renderGlow(ctx, nightFactor);
    }

    _boltAlpha(b) {
        if (b.age < 0.05) return 0.45; // leader
        if (b.age < 0.24) {
            if (this.reducedMotion || this.flashMode !== 'full') return 0.8; // steady strike: no flicker
            return (Math.floor(b.age * 40) & 1) === 0 ? 1 : 0.55; // flickering strike
        }
        return 0;
    }

    _arcDots(ctx, cx, cy, r, start, span, dot, color) {
        if (r <= 0 || span <= 0) return;
        const n = Math.max(3, Math.ceil(span * r));
        const step = span / n;
        const cs = Math.cos(step);
        const sn = Math.sin(step);
        let ux = Math.cos(start);
        let uy = Math.sin(start);
        const h = dot * 0.5;
        ctx.fillStyle = color;
        for (let k = 0; k <= n; k++) {
            ctx.fillRect(snap(cx + ux * r - h), snap(cy + uy * r - h), dot, dot);
            const nx = ux * cs - uy * sn;
            uy = ux * sn + uy * cs;
            ux = nx;
        }
    }

    _segmentDots(ctx, x1, y1, x2, y2, size, step) {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const n = Math.max(1, Math.min(160, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / step)));
        const h = size * 0.5;
        const L = this.viewL - 4;
        const R = this.viewR + 4;
        const T = this.viewT - 4;
        const B = this.viewB + 4;
        for (let k = 0; k <= n; k++) {
            const x = x1 + (dx * k) / n;
            const y = y1 + (dy * k) / n;
            if (x < L || x > R || y < T || y > B) continue;
            ctx.fillRect(snap(x - h), snap(y - h), size, size);
        }
    }

    /**
     * Additive light pass inside the world transform ('lighter'): radial flashes, glow particle halos,
     * meteor heat, lightning halo + afterglow, plasma, UFO beams and pillar cores. Brighter at night.
     */
    renderGlow(ctx, nightFactor = this.nightFactor) {
        const hasWork = this.flashes.length > 0 || this.activeCount > 0 || this.bolts.length > 0 || this.meteors.length > 0
            || this.pillars.length > 0 || this.ufos.length > 0 || this._simUfos.length > 0 || this.projectiles.length > 0;
        if (!hasWork) return;
        const night = Math.max(0, Math.min(1, nightFactor || 0));
        const prevOp = ctx.globalCompositeOperation;
        ctx.globalCompositeOperation = 'lighter';
        const dim = this.flashMode === 'off' ? 0.25 : (this.reducedMotion || this.flashMode === 'reduced' ? 0.6 : 1);

        // Radial light flashes (cached banded sprites)
        const flashGain = (0.5 + 0.7 * night) * dim;
        for (let i = 0; i < this.flashes.length; i++) {
            const f = this.flashes[i];
            if (!this.isVisible(f.x, f.y, f.radius)) continue;
            const sprite = this._lightSprite(f.color);
            if (!sprite) continue;
            const ratio = Math.max(0, f.life / f.maxLife);
            ctx.globalAlpha = Math.min(1, ratio * ratio * flashGain);
            const r = snap(f.radius);
            ctx.drawImage(sprite, snap(f.x - r), snap(f.y - r), r * 2, r * 2);
        }

        // Glow particle halos
        if (this.activeCount > 0) this._drawParticles(ctx, true, (0.2 + 0.35 * night) * dim);

        // Meteor heat
        for (let i = 0; i < this.meteors.length; i++) {
            const m = this.meteors[i];
            if (!this.isVisible(m.x, m.y, 40)) continue;
            const sprite = this._lightSprite('#ff9f45');
            if (sprite) {
                ctx.globalAlpha = (0.45 + 0.35 * night) * dim;
                ctx.drawImage(sprite, snap(m.x - 30), snap(m.y - 30), 60, 60);
            }
        }

        // Lightning halo, branches and afterglow
        for (let i = 0; i < this.bolts.length; i++) {
            const b = this.bolts[i];
            let a = this._boltAlpha(b);
            if (a <= 0) a = 0.5 * Math.max(0, b.life / (b.maxLife - 0.24)); // afterglow
            if (a <= 0.01) continue;
            ctx.globalAlpha = Math.min(1, a * (0.55 + 0.35 * night)) * dim;
            ctx.fillStyle = '#5fa8d3';
            this._pixelLine(ctx, b.main, 3, 2);
            for (let k = 0; k < b.branches.length; k++) this._pixelLine(ctx, b.branches[k], 2, 2);
        }

        // Plasma beams
        ctx.fillStyle = '#72efdd';
        for (let i = 0; i < this.projectiles.length; i++) {
            const p = this.projectiles[i];
            if (p.kind === 'plasma') {
                ctx.globalAlpha = Math.max(0, p.life / p.maxLife) * (0.7 + 0.3 * night);
                this._segmentDots(ctx, p.x1, p.y1, p.x2, p.y2, 2.5, 2);
            } else if (p.kind === 'cannon') {
                const prog = 1 - Math.max(0, p.life / p.maxLife);
                const px = p.x1 + (p.x2 - p.x1) * prog;
                const py = p.y1 + (p.y2 - p.y1) * prog - Math.sin(prog * Math.PI) * 6;
                ctx.globalAlpha = 0.35 + 0.3 * night;
                ctx.fillStyle = '#ff7b00';
                ctx.fillRect(snap(px - 3), snap(py - 3), 6, 6);
                ctx.fillStyle = '#72efdd';
            }
        }

        // UFO beams
        const drawUfoBeam = (u) => {
            if (u.beamActive <= 0 || !this.isVisible(u.x, u.y, 40)) return;
            ctx.globalAlpha = (u.beamActive / 0.45) * (0.35 + 0.35 * night);
            ctx.fillStyle = '#72efdd';
            ctx.fillRect(snap(u.x) - 6, snap(u.y) + 4, 12, 30);
        };
        for (let i = 0; i < this.ufos.length; i++) drawUfoBeam(this.ufos[i]);
        for (let i = 0; i < this._simUfos.length; i++) drawUfoBeam(this._simUfos[i]);

        // Pillar cores
        for (let i = 0; i < this.pillars.length; i++) {
            const pl = this.pillars[i];
            if (pl.x < this.viewL - pl.width || pl.x > this.viewR + pl.width || pl.y < this.viewT || pl.y - 264 > this.viewB) continue;
            const a = Math.max(0, pl.life / pl.maxLife);
            const hw = snap(pl.width * (0.4 + 0.6 * a) * 0.5);
            ctx.globalAlpha = a * (0.25 + 0.3 * night) * dim;
            ctx.fillStyle = pl.color;
            ctx.fillRect(snap(pl.x) - hw, snap(pl.y - 260), hw * 2, 264);
        }

        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = prevOp || 'source-over';
    }

    /** Screen-space full-screen flash overlay (call after the world and the night tint). */
    renderScreen(ctx, width, height) {
        const f = this.screenFlash;
        if (!(f.alpha > 0.004)) return;
        ctx.globalAlpha = f.alpha;
        ctx.fillStyle = f.color;
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = 1;
    }
}
